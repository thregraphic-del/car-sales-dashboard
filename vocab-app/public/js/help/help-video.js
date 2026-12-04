// 🎬 the explainer video button (top bar): shown only when the owner has set a Google Drive link; opens it in a new tab.
import { api } from '../core/api.js';

// The link is remembered on this phone and shown at once; it is asked for a few seconds after the page opened
// (not at the same moment as everything else: every extra request at opening starts its own cold function).
const KEY = 'lt.helpvid';
let shown = '';
const show = (url) => {
  if (!/^https:\/\/drive\.google\.com\//.test(url) || url === shown) return;
  shown = url;
  for (const id of ['helpVidBtn', 'helpVidBtnDesk']) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.hidden = false;
    b.onclick = () => window.open(url, '_blank', 'noopener');
  }
};
try { show(localStorage.getItem(KEY) || ''); } catch { /* no storage */ }
setTimeout(async () => {
  let url = '';
  try { url = (await api.helpVideo()).help_video || ''; } catch { return; }
  try { localStorage.setItem(KEY, url); } catch { /* ignore */ }
  if (!/^https:\/\/drive\.google\.com\//.test(url) && shown) { shown = ''; for (const id of ['helpVidBtn', 'helpVidBtnDesk']) { const b = document.getElementById(id); if (b) b.hidden = true; } } // the owner removed it
  show(url);
}, 5000);
