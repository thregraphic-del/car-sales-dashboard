// Values the owner changed in the control panel (see data/settings-registry.js). They live in memory, loaded from the
// database at most every 20 s, and win over the defaults in config.js — so a change needs no deploy.
// This file imports nothing, so config.js can use it.
const map = new Map();
/** The owner's value for a setting, or the fallback. */
export const ov = (key, fallback) => (map.has(key) ? map.get(key) : fallback);
export const setOverrides = (entries) => { map.clear(); for (const [k, v] of entries) map.set(k, v); };
