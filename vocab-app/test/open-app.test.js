// iPad/iPhone: YouTube and ChatGPT links open ONCE, as the plain https link (iOS hands it to the app itself) — never a second page.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36';

async function load(userAgent) {
  const opened = []; const loc = { href: 'https://site/' };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent, platform: 'iPad', maxTouchPoints: 5 }, configurable: true });
  globalThis.document = {
    addEventListener() {}, hidden: false,
    // a real link the script «taps» (iOS treats a tapped link as the learner's own tap and hands it to the app)
    createElement: () => { const a = { style: {}, click() { opened.push(a.href); }, remove() {} }; return a; },
    body: { appendChild() {} },
  };
  globalThis.window = { open: (u) => { opened.push(u); return {}; } };
  globalThis.location = loc;
  const m = await import(`../public/js/core/open-app.js?ua=${encodeURIComponent(userAgent)}`);
  return { m, opened, loc };
}

test('iPad: a YouTube link and a ChatGPT link are opened by tapping a real https link, once (iOS hands it to the app, or opens the website when there is no app), without an app-scheme jump', async () => {
  const { m, opened, loc } = await load(IPAD);
  await new Promise((r) => { m.openLinkApp('https://youtu.be/abc'); m.openLinkApp('https://chatgpt.com/?q=hi'); setTimeout(r, 1500); });
  assert.deepEqual(opened, ['https://youtu.be/abc', 'https://chatgpt.com/?q=hi'], 'one open each, no second page after a delay');
  assert.equal(loc.href, 'https://site/', 'the page itself did not jump to youtube:// or chatgpt://');
});

test('Android: still tries the app first (intent link with the website as its fallback)', async () => {
  const { m, opened, loc } = await load(ANDROID);
  m.openLinkApp('https://youtu.be/abc');
  assert.ok(loc.href.startsWith('intent://youtu.be/abc'), loc.href);
  assert.ok(loc.href.includes('S.browser_fallback_url='), 'the website is the fallback');
  assert.equal(opened.length, 0);
});
