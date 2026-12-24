import { rpc } from './api.js';

export function applicationServerKey(value) {
  if (typeof value !== 'string' || !/^B[A-Za-z0-9_-]{86}$/.test(value)) return null;
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='), (byte) => byte.charCodeAt(0));
}

export async function browserPush(user) {
  const manager = (await navigator.serviceWorker.getRegistration())?.pushManager;
  if (!manager) return null;
  const subscription = await manager.getSubscription();
  const config = await rpc('bloom_web_push_config', { p_endpoint: subscription?.endpoint ?? null }, user);
  return { manager, subscription, key: applicationServerKey(config?.key), profiles: config?.profiles };
}

export async function enableBrowserPush(setup, profiles, user) {
  let subscription = setup.subscription;
  if (!subscription) {
    // Start the subscription immediately inside the button's user gesture.
    subscription = await setup.manager.subscribe({ userVisibleOnly: true, applicationServerKey: setup.key });
  }
  try {
    const { endpoint, keys } = subscription.toJSON();
    await rpc('bloom_web_save_push', { p_endpoint: endpoint, p256dh: keys.p256dh, p_auth: keys.auth, p_profiles: profiles }, user);
  } catch (error) {
    if (!setup.subscription) await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disableBrowserPush(subscription, user) {
  if (!subscription) return;
  if (navigator.onLine) await rpc('bloom_web_remove_push', { p_endpoint: subscription.endpoint }, user);
  await subscription.unsubscribe();
}
