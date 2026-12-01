// YouTube links: on a phone or tablet they open the YouTube app first; if the app is not there
// (the page is still visible a moment later) the website opens instead. On a computer nothing changes.
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ANDROID = /Android/i.test(navigator.userAgent);
const isYoutube = (u) => /^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(u);

function appUrl(href) {
  const x = new URL(href);
  if (IOS) return `youtube://${x.host.replace(/^m\./, 'www.')}${x.pathname}${x.search}`;
  if (ANDROID) return `intent://${x.host}${x.pathname}${x.search}#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  return null;
}

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || !isYoutube(a.href)) return;
  const app = appUrl(a.href);
  if (!app) return; // a computer: the normal link
  e.preventDefault();
  if (ANDROID) { location.href = app; return; } // the intent has its own web fallback
  location.href = app;
  setTimeout(() => { if (!document.hidden) window.open(a.href, '_blank', 'noopener'); }, 1300); // the app did not open: the website
}, true);
