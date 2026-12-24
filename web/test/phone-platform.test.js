import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onHomeScreen, phonePlatform } from '../src/phone-platform.js';

test('phone guidance recognizes Apple mobile devices, including desktop-mode iPads', () => {
  assert.equal(phonePlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0)' }), 'apple');
  assert.equal(phonePlatform({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }), 'apple');
  assert.equal(phonePlatform({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 }), 'other');
});

test('Android reporting and standalone mode work without browser-specific APIs', () => {
  assert.equal(phonePlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 15)' }), 'android');
  assert.equal(phonePlatform({ userAgent: 'Linux', userAgentData: { platform: 'Android' } }), 'android');
  assert.equal(phonePlatform({ userAgent: 'unknown' }), 'other');
  assert.equal(onHomeScreen({ standalone: true }, false), true);
  assert.equal(onHomeScreen({}, true), true);
  assert.equal(onHomeScreen({}, false), false);
});

test('install route separates Safari, other iOS browsers, in-app browsers and Android', async () => {
  const { installRoute } = await import('../src/phone-platform.js');
  const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  assert.equal(installRoute({ userAgent: ios + ' Version/18.2 Mobile/15E148 Safari/604.1' }), 'apple-safari');
  assert.equal(installRoute({ userAgent: ios + ' CriOS/131.0 Mobile/15E148 Safari/604.1' }), 'apple-other-browser');
  assert.equal(installRoute({ userAgent: ios + ' Mobile/15E148' }), 'apple-in-app');
  assert.equal(installRoute({ userAgent: ios + ' Mobile/15E148 Instagram 360.0 Safari/604.1' }), 'apple-in-app');
  assert.equal(installRoute({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile Safari/537.36' }), 'android');
  assert.equal(installRoute({ userAgent: 'Mozilla/5.0 (Linux; Android 15; wv) Chrome/131.0 Mobile Safari/537.36' }), 'android-in-app');
  assert.equal(installRoute({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36' }), 'desktop');
});
