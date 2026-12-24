const invitationToken = /^[0-9a-f]{64}$/;

export function readInvite(input) {
  const value = String(input ?? '').trim();
  if (invitationToken.test(value)) return value;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    const token = new URLSearchParams(url.hash.slice(1)).get('invite');
    return invitationToken.test(token ?? '') ? token : '';
  } catch {
    return '';
  }
}

export function invitationLink(origin, token) {
  return new URL('/#invite=' + token, origin).href;
}

export function newInviteToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function authEntry(location) {
  const url = new URL(location);
  const isInvite = url.hash.startsWith('#invite=');
  const invite = isInvite ? readInvite(location) : '';
  const recovery = url.searchParams.get('recover') === '1';
  const code = recovery ? url.searchParams.get('code') : null;
  if (isInvite) url.hash = '';
  if (recovery) {
    for (const param of ['recover', 'code', 'error', 'error_code', 'error_description']) url.searchParams.delete(param);
  }
  return { invite, recovery, code, clean: url.pathname + url.search + url.hash };
}

export function checkNewPassword(password, confirmation) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('Use at least eight characters.');
  if (password !== confirmation) throw new Error('The passwords do not match.');
}
