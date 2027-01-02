// Links to YouTube and ChatGPT: on Android they open the app first (the website if it is not there). On iPhone/iPad the plain
// https link is opened by «tapping» a real link: iOS itself hands it to the app when the app is installed, and opens the website when it is not.
// (The old «app://» trick asked «open in the app?» and, while the learner was answering, opened the website in a second page too.)
// On a computer nothing changes.
const ANDROID = /Android/i.test(navigator.userAgent);
const IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // (an iPad says «Mac» in Safari)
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
  if (app) { location.href = app; return true; }
  // iPhone/iPad: a link TAPPED by the learner is handed to the installed app by iOS (and opens the website when there is no app), but a script's window.open() is
  // treated as a plain new tab and stays in Safari. So the script taps a real link for them, in the same tap.
  if (IOS && (CHATGPT.test(href) || YOUTUBE.test(href))) {
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  }
  return !!window.open(href, '_blank', 'noopener');
}

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || !appUrl(a.href)) return;
  e.preventDefault();
  openLinkApp(a.href);
}, true);
