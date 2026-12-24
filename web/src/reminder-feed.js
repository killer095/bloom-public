import { CALENDAR_DAYS, CALENDAR_LIMIT } from './model.js';
import { MAX_DAILY_TIMES } from './schedule.js';

const privateHeaders = {
  'Cache-Control': 'private, no-cache',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
};

export async function reminderFeed({ request, params, env }, { extension, contentType, format, device = false }) {
  const headersForFeed = device ? { ...privateHeaders, 'Cache-Control': 'private, no-store' } : privateHeaders;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', ...headersForFeed } });
  }
  const secret = device ? (request.headers.get('Authorization') ?? '').match(/^Bearer ([a-f0-9]{64})$/)?.[1] : null;
  const [token, suffix, extra] = (device ? (secret ? secret + '.json' : '') : params.feed ?? '').split('.');
  if (!/^[a-f0-9]{64}$/.test(token) || suffix !== extension || extra !== undefined) {
    return new Response(null, { status: 404, headers: headersForFeed });
  }

  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: key } = env;
  if (!SUPABASE_URL || !key) return new Response(null, { status: 503, headers: headersForFeed });

  try {
    const details = device && request.headers.get('X-Bloom-Alarm-Details') === '1';
    const expanded = details && request.headers.get('X-Bloom-Alarm-Schedule') === '2';
    const procedure = expanded ? 'bloom_web_alarm_detail_snapshot_v2' : details ? 'bloom_web_alarm_detail_snapshot'
      : device ? 'bloom_web_alarm_device_snapshot' : extension === 'ics' ? 'bloom_web_calendar_snapshot_v2' : 'bloom_web_calendar_snapshot';
    const endpoint = new URL('/rest/v1/rpc/' + procedure, SUPABASE_URL);
    const remote = await fetch(endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token }),
    });
    if (!remote.ok) return new Response(null, { status: 503, headers: headersForFeed });
    const snapshot = await remote.json();
    if (!snapshot) return new Response(null, { status: 404, headers: headersForFeed });
    const occurrences = device ? snapshot.occurrences : snapshot;
    const maximum = expanded ? 350 : extension === 'ics' ? CALENDAR_DAYS * CALENDAR_LIMIT * MAX_DAILY_TIMES : CALENDAR_DAYS * CALENDAR_LIMIT;
    if (!Array.isArray(occurrences) || occurrences.length > maximum) {
      return new Response(null, { status: 503, headers: headersForFeed });
    }

    const body = format(occurrences, device ? snapshot : null, details);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
    const etag = '"' + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('') + '"';
    const headers = { ...headersForFeed, ETag: etag, 'Content-Type': contentType };
    const validators = (request.headers.get('If-None-Match') ?? '').split(',')
      .map((validator) => validator.trim().replace(/^W\//, ''));
    if (validators.includes(etag) || validators.includes('*')) return new Response(null, { status: 304, headers });
    return new Response(request.method === 'HEAD' ? null : body, { headers });
  } catch {
    return new Response(null, { status: 503, headers: headersForFeed });
  }
}
