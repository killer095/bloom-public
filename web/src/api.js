const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const canConnect = Boolean(url && key);
let clientPromise;
let adminGrant;

export function setAdminGrant(user, token, expires) {
  adminGrant = { user, token, expires: Date.parse(expires) };
}

export function clearAdminGrant() {
  adminGrant = undefined;
}

function activeAdminToken(user) {
  return adminGrant?.user === user && adminGrant.expires > Date.now() ? adminGrant.token : null;
}

export function supabase() {
  if (!canConnect) return Promise.resolve(null);
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(url, key, { auth: { detectSessionInUrl: false, flowType: 'pkce' } }),
  );
  return clientPromise;
}

export async function rpc(name, parameters, expectedUser) {
  const grant = adminGrant;
  const client = await supabase();
  const request = client.rpc(name, parameters);
  if (expectedUser || grant) {
    const { data: { session } } = await client.auth.getSession();
    if (expectedUser && session?.user?.id !== expectedUser) throw new Error('The shared account changed.');
    // Bind queued edits to their account if another tab switches users.
    if (session) request.setHeader('Authorization', 'Bearer ' + session.access_token);
    const token = grant?.user === session?.user?.id && grant.expires > Date.now() ? grant.token : null;
    if (token) request.setHeader('x-bloom-admin', token);
  }
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

export async function familyDriveRequest(action, expectedUser, fields = {}) {
  const client = await supabase();
  const { data: { session } } = await client.auth.getSession();
  if (session?.user?.id !== expectedUser) throw new Error('The shared account changed.');
  const { file, ...parameters } = fields;
  const headers = { Authorization: 'Bearer ' + session.access_token, apikey: key, 'x-bloom-drive': '1' };
  const adminToken = activeAdminToken(expectedUser);
  if (adminToken) headers['x-bloom-admin'] = adminToken;
  let body;
  if (file) {
    body = new FormData();
    body.set('action', action);
    Object.entries(parameters).forEach(([name, value]) => body.set(name, value));
    body.set('file', file);
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ action, ...parameters });
  }
  const response = await fetch(url + '/functions/v1/bloom-family-drive', {
    method: 'POST', headers, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error || 'Bloom could not open the family Drive connection.');
  }
  const filename = response.headers.get('x-bloom-filename');
  if (filename) {
    const blob = await response.blob();
    return new File([blob], decodeURIComponent(filename), { type: blob.type });
  }
  return response.json();
}
