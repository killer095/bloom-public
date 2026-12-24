import { driveScope as scope } from '../../supabase/functions/_shared/drive-api.mjs';
export * from '../../supabase/functions/_shared/drive-api.mjs';

const clientId = import.meta.env?.VITE_GOOGLE_DRIVE_CLIENT_ID;
export const driveConfigured = Boolean(clientId);
let googleLoader;
let grant;

export function warmGoogleDrive() {
  if (!driveConfigured) return Promise.reject(new Error('Google Drive setup is pending.'));
  googleLoader ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = () => {
      const oauth = window.google?.accounts?.oauth2;
      if (oauth) resolve(oauth);
      else { googleLoader = undefined; script.remove(); reject(new Error('Could not load Google sign-in.')); }
    };
    script.onerror = () => { googleLoader = undefined; script.remove(); reject(new Error('Could not load Google sign-in.')); };
    document.head.append(script);
  });
  return googleLoader;
}

export function clearGoogleDrive() { grant = undefined; }

export function requestFamilyDriveCode(oauth) {
  return new Promise((resolve, reject) => {
    if (!oauth) { reject(new Error('Google sign-in could not load. Reopen Google Drive in Family settings.')); return; }
    oauth.initCodeClient({
      client_id: clientId, scope, include_granted_scopes: false, ux_mode: 'popup', select_account: true,
      callback(response) {
        if (response.code) resolve(response.code);
        else reject(new Error('Google Drive access was not granted.'));
      },
      error_callback: () => reject(new Error('Google sign-in was closed.')),
    }).requestCode();
  });
}

export function authorizeGoogleDrive(oauth, workspace) {
  if (grant?.workspace === workspace && grant.until > Date.now()) return Promise.resolve(grant.token);
  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({ client_id: clientId, scope, include_granted_scopes: false,
      callback(response) {
        if (!response.access_token || !oauth.hasGrantedAllScopes(response, scope)) {
          reject(new Error('Google Drive access was not granted.'));
          return;
        }
        grant = { workspace, token: response.access_token, until: Date.now() + Math.max(0, Number(response.expires_in) - 120) * 1000 };
        resolve(grant.token);
      },
      error_callback: () => reject(new Error('Google sign-in was closed.'))
    });
    client.requestAccessToken({ prompt: '' });
  });
}
