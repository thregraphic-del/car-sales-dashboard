// 💰 The sales ledger. A payment through TuwaiqPay is written here BY ITSELF when its notice arrives (auto: true, with the transaction id so
// it is never written twice); the owner can still add a sale by hand (cash, a transfer). Totals, the periods and the net (sales − team commission −
// AI cost × the exchange rate) are computed from it. Nothing is invented.
import { get, run } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { ov } from '../lib/overrides.js';

const KEY = 'sales:ledger';
async function read() { try { return JSON.parse((await get('SELECT value FROM app_settings WHERE key = ?', KEY))?.value || '[]'); } catch { return []; } }
async function write(list) { await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(list.slice(0, 5000))); }

export const listSales = async () => (await read());

export async function addSale({ amount, plan, who, note, date, tx, uid, method, auto }) {
  const a = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(a) || a <= 0 || a > 1_000_000) throw httpError(400, 'اكتبي مبلغًا صحيحًا بالريال.');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : new Date().toISOString().slice(0, 10);
  const list = await read();
  if (tx && list.some((s) => s.tx === tx)) return 0; // this payment is already in the ledger
  const id = (list.reduce((m, s) => Math.max(m, s.id || 0), 0) || 0) + 1;
  list.unshift({ id, date: d, amount: a, plan: String(plan || '').trim().slice(0, 40), who: String(who || '').trim().slice(0, 60), note: String(note || '').trim().slice(0, 120), ...(tx ? { tx: String(tx) } : {}), ...(uid ? { uid: Number(uid) } : {}), ...(method ? { method: String(method).slice(0, 20) } : {}), ...(auto ? { auto: true } : {}) });
  await write(list);
  return id;
}
export async function deleteSale(id) { await write((await read()).filter((s) => s.id !== Number(id))); }

export async function ledgerSummary() {
  const list = await read();
  const month = new Date().toISOString().slice(0, 7);
  return {
    total: list.reduce((n, s) => n + s.amount, 0),
    month: list.filter((s) => String(s.date).startsWith(month)).reduce((n, s) => n + s.amount, 0),
    count: list.length,
    rate: ov('finance.usd_to_sar', 3.75),
  };
}
