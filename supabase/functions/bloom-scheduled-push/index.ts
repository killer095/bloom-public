import { timingSafeEqual } from 'node:crypto';
import webPush from 'npm:web-push@3.6.7';

type Delivery = { lease: string; endpoint: string; key: string; auth: string; tag: string };
type Outcome = 'sent' | 'gone' | 'discard' | 'retry';

const schedulerKey = Deno.env.get('BLOOM_PUSH_SCHEDULER_KEY') ?? '';
const project = Deno.env.get('SUPABASE_URL') ?? '';
const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const subject = Deno.env.get('BLOOM_PUSH_SUBJECT') ?? '';
const publicKey = Deno.env.get('BLOOM_PUSH_PUBLIC_KEY') ?? '';
const privateKey = Deno.env.get('BLOOM_PUSH_PRIVATE_KEY') ?? '';
const encoder = new TextEncoder();

async function rpc(name: string, input: object) {
  const response = await fetch(new URL('/rest/v1/rpc/' + name, project), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(3500),
    headers: { apikey: serviceRole, Authorization: 'Bearer ' + serviceRole, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error('Push database request failed');
  return response;
}

function pushHost(endpoint: string) {
  const url = new URL(endpoint);
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
    (/^(?:[a-z0-9-]+\.)+push\.apple\.com$/.test(url.hostname) || url.hostname === 'fcm.googleapis.com' ||
      url.hostname === 'updates.push.services.mozilla.com');
}

async function send(delivery: Delivery): Promise<Outcome> {
  let details;
  try {
    if (!pushHost(delivery.endpoint)) return 'discard';
    details = webPush.generateRequestDetails({ endpoint: delivery.endpoint, keys: { p256dh: delivery.key, auth: delivery.auth } },
      JSON.stringify({ kind: 'bloom-reminder', tag: delivery.tag }), {
        TTL: 120, urgency: 'high', topic: delivery.tag.slice(0, 32),
        vapidDetails: { subject, publicKey, privateKey },
      });
  } catch {
    return 'discard';
  }
  try {
    const response = await fetch(details.endpoint, {
      method: 'POST',
      headers: details.headers,
      body: details.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (response.ok) return 'sent';
    if (response.status === 404 || response.status === 410) return 'gone';
    if ([408, 429].includes(response.status) || response.status >= 500) return 'retry';
    return 'discard';
  } catch {
    return 'retry';
  }
}

Deno.serve(async (request) => {
  const supplied = encoder.encode(request.headers.get('X-Bloom-Schedule') ?? '');
  const expected = encoder.encode(schedulerKey);
  if (request.method !== 'POST' || !expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response(null, { status: 404 });
  }
  if (!project || !serviceRole || !publicKey || !privateKey || !subject) return new Response(null, { status: 503 });
  try {
    const claim = await rpc('bloom_web_claim_push', {});
    const deliveries: Delivery[] = await claim.json();
    if (deliveries.length) {
      const results = await Promise.all(deliveries.map(async (delivery) => ({
        lease: delivery.lease, outcome: await send(delivery),
      })));
      await rpc('bloom_web_finish_push', { p_results: results });
    }
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
});
