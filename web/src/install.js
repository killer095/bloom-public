import { installRoute, onHomeScreen, phonePlatform } from './phone-platform.js';

const detected = phonePlatform(navigator);
const requested = new URLSearchParams(location.search).get('device');
const device = detected === 'other' && ['apple', 'android'].includes(requested) ? requested : detected;
const button = document.querySelector('#install-planner');
const help = document.querySelector('#install-help');
const installed = () => onHomeScreen(navigator, matchMedia('(display-mode: standalone)').matches);

if (device === 'apple') {
  document.querySelector('#apple').hidden = false;
  help.textContent = installRoute(navigator) === 'apple-in-app'
    ? 'This app’s built-in browser can’t add Bloom to your Home Screen. Open this link in Safari, then tap Share → Add to Home Screen.'
    : 'Open this link in Safari. Tap Share → Add to Home Screen, turn on Open as Web App if shown, then tap Add.';
  if (installed()) document.querySelector('#online-alert-help').textContent =
    'Sign in and enable scheduled notifications under Family settings → Phone alerts and calendars.';
} else if (device === 'android') {
  document.querySelector('#android').hidden = false;
  help.textContent = 'In Chrome, tap Install planner when offered, or use the browser menu to add Bloom to your Home Screen.';
} else {
  document.querySelector('#phone-choice').hidden = false;
}
if (installed()) help.textContent = 'Bloom is on this device’s Home Screen.';

let prompt;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  prompt = event;
  button.hidden = installed();
});
window.addEventListener('appinstalled', () => {
  prompt = null;
  button.hidden = true;
  help.textContent = 'Bloom is on this device’s Home Screen.';
});
button.addEventListener('click', async () => {
  if (!prompt) return;
  const pending = prompt;
  prompt = null;
  button.hidden = true;
  try { await pending.prompt(); }
  catch { help.textContent = 'Open Bloom and use your browser menu to add it to your Home Screen.'; }
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
if (device === 'android') {
  const download = document.querySelector('#download');
  fetch('/downloads/bloom-alarms.json', { cache: 'no-store' }).then((response) => {
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) return response.json();
  }).then((release) => {
    if (release?.available !== true) return;
    if (/^\d+\.\d+(?:\.\d+)?$/.test(release.version ?? '')) {
      const url = new URL(download.href);
      url.searchParams.set('v', release.version);
      download.href = url.href;
      download.textContent = 'Download Bloom Alarms ' + release.version;
    }
    download.hidden = false;
    document.querySelector('#download-help').hidden = true;
  }).catch(() => {});
}
