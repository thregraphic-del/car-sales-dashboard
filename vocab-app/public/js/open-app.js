// Links to YouTube and ChatGPT: on a phone or tablet they open the app first; if the app is not there
// (the page is still visible a moment later) the website opens instead. On a computer nothing changes.
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ANDROID = /Android/i.test(navigator.userAgent);
const YOUTUBE = /^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i;
const CHATGPT = /^https?:\/\/(www\.)?(chatgpt\.com|chat\.openai\.com)(\/|$)/i;

/** The address that opens the app, or null (a computer, or a site that has no app link). */
function appUrl(href) {
  let x;
  try { x = new URL(href); } catch { return null; }
  if (YOUTUBE.test(href)) {
    if (IOS) return `youtube://${x.host.replace(/^m\./, 'www.')}${x.pathname}${x.search}`;
    if (ANDROID) return `intent://${x.host}${x.pathname}${x.search}#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  }
  if (CHATGPT.test(href)) {
    if (IOS) return 'chatgpt://'; // the message is copied before, so it can be pasted in the app
    if (ANDROID) return `intent://${x.host}${x.pathname}${x.search}#Intent;scheme=https;package=com.openai.chatgpt;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  }
  return null;
}

/** Open a link: the app first (phones, tablets), else the website. Returns true if something was opened/attempted. */
export function openLinkApp(href) {
  const app = appUrl(href);
  if (!app) return !!window.open(href, '_blank', 'noopener');
  location.href = app;
  if (!ANDROID) setTimeout(() => { if (!document.hidden) window.open(href, '_blank', 'noopener'); }, 1300); // no app: the website
  return true;
}

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || !appUrl(a.href)) return;
  e.preventDefault();
  openLinkApp(a.href);
}, true);
