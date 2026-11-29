// 🎬 the explainer video button (top bar): shown only when the owner has set a Google Drive link; opens it in a new tab.
import { api } from './api.js';

(async () => {
  let url = '';
  try { url = (await api.helpVideo()).help_video || ''; } catch { return; }
  if (!/^https:\/\/drive\.google\.com\//.test(url)) return;
  for (const id of ['helpVidBtn', 'helpVidBtnDesk']) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.hidden = false;
    b.addEventListener('click', () => window.open(url, '_blank', 'noopener'));
  }
})();
