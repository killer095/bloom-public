export function phonePlatform(browser) {
  const reported = browser.userAgentData?.platform;
  if (reported === 'Android' || /Android/i.test(browser.userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(browser.userAgent) ||
      (browser.platform === 'MacIntel' && browser.maxTouchPoints > 1)) return 'apple';
  return 'other';
}

export function onHomeScreen(browser, standalone) {
  return standalone || browser.standalone === true;
}

// Which install path this browser has. iPhone and iPad only offer "Add to Home Screen" from the Share menu of
// Safari (and, from iOS 16.4, Chrome, Edge and Firefox); an app's built-in browser (WhatsApp, Gmail, Instagram…)
// has no such option, so the page has to send people to Safari first.
export function installRoute(browser) {
  const agent = browser.userAgent ?? '';
  const platform = phonePlatform(browser);
  if (platform === 'apple') {
    if (/FBAN|FBAV|Instagram|Line\/|LinkedInApp|Snapchat|GSA\/|WhatsApp|Twitter|MicroMessenger|KAKAOTALK|Pinterest/i.test(agent)
      || !/Safari\//.test(agent)) return 'apple-in-app';
    if (/CriOS|FxiOS|EdgiOS|OPiOS|Brave/i.test(agent)) return 'apple-other-browser';
    return 'apple-safari';
  }
  if (platform === 'android') {
    if (/; wv\)|FBAN|FBAV|Instagram|Line\/|WhatsApp|Snapchat/i.test(agent)) return 'android-in-app';
    return 'android';
  }
  return 'desktop';
}
