// «Install the app» (Android Chrome): the browser offers it once through `beforeinstallprompt`; we keep that offer so a button can use it.
// Installed, the site appears in the phone's Share sheet (see manifest.json share_target) — the easiest way to add a YouTube video.
let offer = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; });
window.addEventListener('appinstalled', () => { offer = null; });

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
export const platform = () => (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios' : /android/i.test(navigator.userAgent) ? 'android' : 'other');
export const canInstall = () => !!offer;
/** Show the browser's install dialog; true when the learner accepted. */
export async function promptInstall() {
  if (!offer) return false;
  const o = offer;
  offer = null;
  o.prompt();
  try { return (await o.userChoice)?.outcome === 'accepted'; } catch { return false; }
}
