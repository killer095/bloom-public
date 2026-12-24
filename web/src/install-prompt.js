// Detects the device on every visit and, when Bloom is not installed yet, shows one dismissible install hint.
import { installRoute, onHomeScreen } from './phone-platform.js';
import { safe } from './view.js';
import { t } from './i18n.js';

const snoozeKey = 'bloom-install-snoozed-until';
const snoozeDays = 14;
const standalone = () => onHomeScreen(navigator, matchMedia('(display-mode: standalone)').matches);

function snoozed() {
  try { return Number(localStorage.getItem(snoozeKey)) > Date.now(); } catch { return false; }
}

function snooze() {
  try { localStorage.setItem(snoozeKey, String(Date.now() + snoozeDays * 86_400_000)); } catch { /* private mode */ }
}

// Chrome on Android reports an installed copy of this same web app here, even while browsing in a tab.
async function installedElsewhere() {
  try {
    const apps = await navigator.getInstalledRelatedApps?.();
    return Boolean(apps?.some((app) => app.platform === 'webapp'));
  } catch {
    return false;
  }
}

const copy = {
  'apple-safari': ['Add Bloom to your Home Screen', 'Tap the Share button, then Add to Home Screen. Turn on Open as Web App if you see it, then tap Add.'],
  'apple-other-browser': ['Add Bloom to your Home Screen', 'Tap the Share button in the address bar, then Add to Home Screen. If you don’t see it, open this page in Safari.'],
  'apple-in-app': ['Open Bloom in Safari to install it', 'This app’s built-in browser can’t add Bloom to your Home Screen. Copy the link, open Safari, paste it, then use Share → Add to Home Screen.'],
  'android-in-app': ['Open Bloom in Chrome to install it', 'This app’s built-in browser can’t install Bloom. Use its menu to open the page in Chrome, then tap Install.'],
  android: ['Install Bloom on this phone', 'Tap Install, or use Chrome’s menu → Add to Home screen.'],
  desktop: ['Install Bloom on this computer', 'Install Bloom to open it in its own window.'],
  installed: ['Bloom is already installed', 'Open Bloom from your Home Screen or app list for alerts and the full-screen app.'],
};

function render(route, canPrompt) {
  document.querySelector('#install-hint')?.remove();
  const [title, body] = copy[route];
  const hint = document.createElement('aside');
  hint.id = 'install-hint';
  hint.className = 'install-hint';
  hint.setAttribute('aria-label', t('Install Bloom'));
  hint.innerHTML = `<div><strong>${safe(t(title))}</strong><p>${safe(t(body))}</p></div>
    <div class="install-hint-actions">
      ${canPrompt ? `<button type="button" class="button primary-button" data-install="prompt">${safe(t('Install'))}</button>` : ''}
      ${route === 'apple-in-app' ? `<button type="button" class="button primary-button" data-install="copy">${safe(t('Copy link'))}</button>` : ''}
      <button type="button" class="button" data-install="dismiss">${safe(t('Not now'))}</button>
    </div>`;
  document.body.append(hint);
  return hint;
}

export function startInstallPrompt() {
  // Automated browsers (release smoke tests) never install apps; keep the page uncovered for them.
  if (standalone() || navigator.webdriver) return;
  const route = installRoute(navigator);
  let deferred;
  let hint;
  const show = (which, canPrompt = false) => {
    if (snoozed() || standalone()) return;
    hint = render(which, canPrompt);
    hint.addEventListener('click', async (event) => {
      const action = event.target.closest('[data-install]')?.dataset.install;
      if (action === 'dismiss') { snooze(); hint.remove(); }
      if (action === 'copy') {
        try { await navigator.clipboard.writeText(location.origin + '/'); event.target.textContent = t('Link copied'); }
        catch { event.target.textContent = location.host; }
      }
      if (action === 'prompt' && deferred) {
        const pending = deferred;
        deferred = null;
        hint.remove();
        try { await pending.prompt(); } catch { /* the browser declined to show it */ }
      }
    });
  };
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event;
    show(route === 'desktop' ? 'desktop' : 'android', true);
  });
  window.addEventListener('appinstalled', () => { deferred = null; hint?.remove(); });
  // iPhone and iPad never fire beforeinstallprompt, so explain the Share menu (or the way out of an in-app browser).
  if (route.startsWith('apple') || route === 'android-in-app') { show(route); return; }
  installedElsewhere().then((installed) => { if (installed && !deferred) show('installed'); });
}
