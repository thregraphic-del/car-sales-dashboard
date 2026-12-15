// THE CONTROL PANEL'S SETTINGS: one list. Every setting is defined here once (name, kind, limits, default) and the panel draws its
// edit field by itself — adding a setting is adding one line. Values are saved in the database (app_settings, key «cfg:…») and take
// effect within seconds, without a deploy. Every change is written to the audit log, with the old value, so it can be undone.
import { all, get, run } from '../db/index.js';
import { setOverrides } from '../lib/overrides.js';
import { httpError } from '../lib/errors.js';

/** type: text | int | bool | longtext. `def` is shown as the default; the code's own default applies when nothing is saved. */
export const GROUPS = [
  ['ai', '🤖 الذكاء الاصطناعي والتكلفة'],
  ['learning', '🎯 التعلّم والتمرين'],
  ['site', '🌐 الموقع'],
  ['finance', '💰 المال'],
];
export const REGISTRY = [
  { key: 'ai.paused', group: 'ai', type: 'bool', def: false, label: 'إيقاف الذكاء الاصطناعي (طوارئ)', help: 'يوقف كل طلبات الذكاء الاصطناعي فورًا. الموقع يكمل بالقاموس المحلي والنتائج المحفوظة.' },
  { key: 'ai.model', group: 'ai', type: 'text', def: '', max: 120, label: 'النموذج العادي', help: 'اسم النموذج في OpenRouter. فاضي = المتغير في Netlify (أو الاختيار التلقائي).' },
  { key: 'ai.model_quality', group: 'ai', type: 'text', def: '', max: 120, label: 'النموذج القوي (المعاني والترجمة)', help: 'يُستخدم لمعاني الكلمات وشرحها واختيار الكلمات والترجمة. فاضي = النموذج العادي. أغلى لكن أدق.' },
  { key: 'ai.daily_limit', group: 'ai', type: 'int', min: 0, max: 5000, def: 100, label: 'حد الأوامر اليومي لكل مستخدم', help: '٠ = بلا حد. معاني الكلمات وترجمة المقاطع غير محسوبة.' },
  { key: 'ai.translate_lanes', group: 'ai', type: 'int', min: 1, max: 4, def: 3, label: 'مسارات الترجمة المتوازية', help: 'أكثر = أسرع وأكثر استهلاكًا في نفس اللحظة. ١ = مسار واحد.' },
  { key: 'ai.translate_batch', group: 'ai', type: 'int', min: 5, max: 30, def: 15, label: 'عدد الأسطر في كل طلب ترجمة', help: 'أقل = أسرع وأدق، لكن طلبات أكثر.' },
  { key: 'practice.size', group: 'learning', type: 'int', min: 5, max: 30, def: 15, label: 'عدد كلمات تمرين المقطع', help: 'كم كلمة تطلع في «تدرّب» آخر المقطع، وفي كل «كلمات أخرى».' },
  { key: 'clip.first_minutes', group: 'learning', type: 'int', min: 1, max: 10, def: 3, label: 'الجزء الأول من المقطع (دقائق)', help: 'يفتح المقطع بهذا الجزء بسرعة، والباقي يكمل بالخلفية.' },
  { key: 'finance.usd_to_sar', group: 'finance', type: 'num', min: 1, max: 10, def: 3.75, label: 'سعر الدولار بالريال', help: 'يُستخدم لتحويل تكلفة الذكاء الاصطناعي (بالدولار) لحساب الصافي التقريبي في لوحة المال.' },
  { key: 'share.ios_shortcut_url', group: 'site', type: 'text', def: '', max: 300, label: 'رابط اختصار الآيفون (مشاركة من يوتيوب)', help: 'الصقي هنا رابط الاختصار (iCloud) بعد ما تسوينه مرة وحدة في تطبيق «الاختصارات». يظهر زر «أضف الاختصار» لمستخدمي الآيفون في صفحة «أضف».' },
  { key: 'site.maintenance', group: 'site', type: 'bool', def: false, label: 'وضع الصيانة', help: 'يوقف الموقع عن كل المستخدمين ويطلع لهم الرسالة تحت. أنتِ (المالك) تدخلين عادي.' },
  { key: 'site.maintenance_message', group: 'site', type: 'longtext', def: 'الموقع تحت صيانة قصيرة، نرجع لك بعد قليل.', max: 300, label: 'رسالة الصيانة', help: 'تطلع للمستخدمين لما يكون وضع الصيانة شغّال.' },
];
const BY_KEY = new Map(REGISTRY.map((r) => [r.key, r]));
const AUDIT_KEY = 'audit:log';
const TTL_MS = 20000;
let loadedAt = 0;

/** Read the saved values into memory (at most every 20 s; `force` after a change here). */
export async function refreshOverrides(force = false) {
  if (!force && Date.now() - loadedAt < TTL_MS) return;
  loadedAt = Date.now();
  try {
    const rows = await all("SELECT key, value FROM app_settings WHERE key LIKE 'cfg:%'");
    const blocked = new Set((await all("SELECT key FROM app_settings WHERE key LIKE 'blocked:%'")).map((r) => Number(r.key.slice(8))));
    setOverrides([...rows.map((r) => [r.key.slice(4), JSON.parse(r.value)]).filter(([k]) => BY_KEY.has(k)), ['blocked', blocked]]);
  } catch { /* the defaults keep working */ }
}

/** Check and normalise a value for a setting (throws a 400 in Arabic). */
export function cleanValue(def, raw) {
  if (def.type === 'bool') return raw === true || raw === 'true' || raw === 1 || raw === '1';
  if (def.type === 'num') {
    const n = Math.round(Number(raw) * 100) / 100;
    if (!Number.isFinite(n) || n < def.min || n > def.max) throw httpError(400, `«${def.label}»: اكتب رقمًا من ${def.min} إلى ${def.max}.`);
    return n;
  }
  if (def.type === 'int') {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < def.min || n > def.max) throw httpError(400, `«${def.label}»: اكتب رقمًا من ${def.min} إلى ${def.max}.`);
    return n;
  }
  const t = String(raw ?? '').trim();
  if (t.length > (def.max || 200)) throw httpError(400, `«${def.label}»: النص طويل (الحد ${def.max || 200} حرف).`);
  if (def.key.startsWith('ai.model') && t && !/^[A-Za-z0-9._:/@+-]+$/.test(t)) throw httpError(400, 'اسم النموذج يحتوي حروفًا غير مسموحة.');
  if (def.key === 'share.ios_shortcut_url' && t && !/^https:\/\/(www\.)?icloud\.com\/shortcuts\/[A-Za-z0-9]+\/?$/.test(t)) throw httpError(400, 'الصقي رابط الاختصار كما هو من «الاختصارات» (يبدأ بـ https://www.icloud.com/shortcuts/).');
  return t;
}

async function saved() {
  const rows = await all("SELECT key, value FROM app_settings WHERE key LIKE 'cfg:%'");
  return new Map(rows.map((r) => [r.key.slice(4), JSON.parse(r.value)]));
}

/** Everything the panel draws: groups with each setting's current value, default, and whether it was changed. */
export async function listSettings() {
  const now = await saved();
  return GROUPS.map(([id, title]) => ({
    id, title,
    items: REGISTRY.filter((r) => r.group === id).map((r) => ({ ...r, value: now.has(r.key) ? now.get(r.key) : r.def, changed: now.has(r.key) })),
  }));
}

export async function audit(actor, what, detail = {}) {
  const row = await get('SELECT value FROM app_settings WHERE key = ?', AUDIT_KEY);
  const log = row ? JSON.parse(row.value) : [];
  log.unshift({ at: new Date().toISOString(), by: actor?.name || actor?.username || 'المالك', what, ...detail });
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', AUDIT_KEY, JSON.stringify(log.slice(0, 300)));
}
export async function auditLog(limit = 100) {
  const row = await get('SELECT value FROM app_settings WHERE key = ?', AUDIT_KEY);
  return (row ? JSON.parse(row.value) : []).slice(0, limit);
}

export async function saveSetting(key, raw, actor) {
  const def = BY_KEY.get(key);
  if (!def) throw httpError(404, 'إعداد غير معروف.');
  const value = cleanValue(def, raw);
  const old = (await saved()).get(key);
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `cfg:${key}`, JSON.stringify(value));
  await audit(actor, `غيّر «${def.label}»`, { key, from: old === undefined ? def.def : old, to: value });
  await refreshOverrides(true);
  return value;
}
export async function resetSetting(key, actor) {
  const def = BY_KEY.get(key);
  if (!def) throw httpError(404, 'إعداد غير معروف.');
  const old = (await saved()).get(key);
  await run('DELETE FROM app_settings WHERE key = ?', `cfg:${key}`);
  if (old !== undefined) await audit(actor, `رجّع «${def.label}» للافتراضي`, { key, from: old, to: def.def });
  await refreshOverrides(true);
  return def.def;
}
