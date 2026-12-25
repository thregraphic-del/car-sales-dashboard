// Links to YouTube and ChatGPT: on Android they open the app first (the website if it is not there). On iPhone/iPad the plain
// https link is left alone: iOS itself hands it to the app when the app is installed, and opens the website when it is not.
// (The old «app://» trick asked «open in the app?» and, while the learner was answering, opened the website in a second page too.)
// On a computer nothing changes.
const ANDROID = /Android/i.test(navigator.userAgent);
const YOUTUBE = /^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i;
const CHATGPT = /^https?:\/\/(www\.)?(chatgpt\.com|chat\.openai\.com)(\/|$)/i;

/** The address that opens the app, or null (a computer, or a site that has no app link). */
function appUrl(href) {
  let x;
  try { x = new URL(href); } catch { return null; }
  if (YOUTUBE.test(href)) {
    if (ANDROID) return `intent://${x.host}${x.pathname}${x.search}#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  }
  if (CHATGPT.test(href)) {
    if (ANDROID) return `intent://${x.host}${x.pathname}${x.search}#Intent;scheme=https;package=com.openai.chatgpt;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  }
  return null;
}

/** Open a link: the app first (phones, tablets), else the website. Returns true if something was opened/attempted. */
export function openLinkApp(href) {
  const app = appUrl(href);
  if (!app) return !!window.open(href, '_blank', 'noopener');
  location.href = app;
  return true;
}

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || !appUrl(a.href)) return;
  e.preventDefault();
  openLinkApp(a.href);
}, true);
