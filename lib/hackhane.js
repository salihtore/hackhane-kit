// Hackhane istemcisi. Kendi madencinde bu dosyayı içe aktarabilirsin:
//   import { hackhane } from './lib/hackhane.js';
import fs from 'node:fs';
import path from 'node:path';

const CONFIG_FILE = path.resolve(process.cwd(), '.hackhane.json');

export function loadConfig() {
  let cfg = {};
  if (fs.existsSync(CONFIG_FILE)) cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  if (process.env.HACKHANE_SUNUCU) cfg.sunucu = process.env.HACKHANE_SUNUCU;
  if (process.env.HACKHANE_TOKEN) cfg.token = process.env.HACKHANE_TOKEN;
  return cfg;
}
export function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

export function createClient(cfg = loadConfig()) {
  const base = () => {
    if (!cfg.sunucu) throw new Error('Sunucu adresi yok. Önce: node hackhane.mjs sunucu <adres>');
    const adres = /^https?:\/\//.test(cfg.sunucu) ? cfg.sunucu : 'https://' + cfg.sunucu;
    return adres.replace(/\/$/, '');
  };
  async function call(method, p, body, raw = false) {
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token;
    const res = await fetch(base() + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (raw && res.ok) return text;
    let data;
    try { data = JSON.parse(text); } catch { data = { error: text }; }
    if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; e.data = data; throw e; }
    return data;
  }
  return {
    config: cfg,
    state: () => call('GET', '/api/state'),
    register: (handle, wallet) => call('POST', '/api/kayit', { handle, wallet }),
    me: () => call('GET', '/api/ben'),
    kopru: () => call('GET', '/api/kopru'),
    kopruFile: (name) => call('GET', '/api/kopru/dosya/' + encodeURIComponent(name), null, true),
    // vaka: indirilen verinin ait olduğu Kırık Köprü vakası. Sunucu vaka döndüyse uyarır.
    kopruSubmit: (katman, cevap, vaka) => call('POST', '/api/kopru/gonder', { katman, cevap, vaka }),
    mempool: () => call('GET', '/api/blok'),
    submitBlock: (height, txs) => call('POST', '/api/blok/gonder', { height, txs }),
    practiceMempool: () => call('GET', '/api/blok/deneme'),
    practiceSubmit: (txs) => call('POST', '/api/blok/deneme', { txs }),
  };
}

export const hackhane = createClient();
