// Kırık Köprü çözücü: bir vaka klasöründeki CSV'leri okuyup 4 katmanın cevabını üretir.
//   node kopru-coz.mjs [klasör]      (varsayılan veri/kopru)
// Beklenmedik veri biçimlerinde "uyarilar" listesine not düşer.
import fs from 'node:fs';
import path from 'node:path';

const TOK = 1000000n; // B zinciri: 6 ondalık
const SCALE = 1000000000000n; // 10^12: 18 -> 6 ondalık

function parseCsv(txt) {
  txt = txt.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) {
      if (ch === '"') { if (txt[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && txt[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else f += ch;
  }
  row.push(f);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

export function solve(dir = 'veri/kopru') {
  const DIR = path.resolve(dir);
  const uyarilar = [];
  const uyar = (m) => { if (!uyarilar.includes(m)) uyarilar.push(m); };
  const notlar = [];
  const not = (m) => { if (!notlar.includes(m)) notlar.push(m); };

  function csv(name, need) {
    const rows = parseCsv(fs.readFileSync(path.join(DIR, name), 'utf8'));
    const head = rows[0].map((h) => h.trim().toLowerCase());
    for (const n of need) if (!head.includes(n)) throw new Error(`${name}: '${n}' sütunu yok (${head})`);
    return rows.slice(1).map((v, idx) => {
      if (v.length !== head.length) uyar(`${name}: ${idx + 2}. satır ${v.length} sütun`);
      const o = { _row: idx };
      head.forEach((h, i) => (o[h] = (v[i] ?? '').trim()));
      return o;
    });
  }
  const ts = (s, where) => {
    let x = s.trim();
    if (/^\d+(\.\d+)?$/.test(x)) { const n = Number(x); uyar(`${where}: sayısal zaman`); return n < 1e11 ? n * 1000 : n; }
    if (/^\d{4}-\d\d-\d\d \d/.test(x)) { x = x.replace(' ', 'T'); uyar(`${where}: boşluklu zaman`); }
    if (/T\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(x)) { uyar(`${where}: saat dilimsiz zaman (UTC varsayıldı)`); x += 'Z'; }
    const t = Date.parse(x);
    if (Number.isNaN(t)) throw new Error(`${where}: çözülemeyen zaman '${s}'`);
    return t;
  };
  const big = (s, where) => {
    const x = s.replace(/[_\s]/g, '');
    if (/^\d+$/.test(x)) return BigInt(x);
    if (/^\d+\.0+$/.test(x)) { uyar(`${where}: '.0' ile biten miktar`); return BigInt(x.split('.')[0]); }
    if (/^\d+(\.\d+)?e\+?\d+$/i.test(x)) { uyar(`${where}: bilimsel gösterimli miktar`); const [m, e] = x.toLowerCase().split('e'); const [a, b = ''] = m.split('.'); return BigInt(a + b) * 10n ** BigInt(Number(e) - b.length); }
    throw new Error(`${where}: çözülemeyen miktar '${s}'`);
  };
  const id = (s) => { const r = s.trim(); if (r !== r.toLowerCase()) uyar('büyük harfli transfer kimliği'); return r.toLowerCase(); };
  const adr = (s) => s.trim().toLowerCase();

  const locks = csv('kilit.csv', ['transfer_id', 'amount_wei', 'timestamp']).map((r) => ({ id: id(r.transfer_id), wei: big(r.amount_wei, 'kilit'), ts: ts(r.timestamp, 'kilit'), from: adr(r.from ?? '') }));
  const mints = csv('basim.csv', ['transfer_id', 'to', 'amount', 'timestamp']).map((r) => ({ id: id(r.transfer_id), to: adr(r.to), amt: big(r.amount, 'basim'), ts: ts(r.timestamp, 'basim'), row: r._row }));
  const xfers = csv('b-zinciri-transferler.csv', ['from', 'to', 'amount', 'timestamp']).map((r) => ({ from: adr(r.from), to: adr(r.to), amt: big(r.amount, 'transfer'), ts: ts(r.timestamp, 'transfer'), row: r._row }));

  const lockById = new Map();
  for (const l of locks) {
    if (lockById.has(l.id)) { uyar('tekrarlanan kilit kimliği (ilki kullanıldı)'); continue; }
    lockById.set(l.id, l);
  }
  const mintsById = new Map();
  for (const m of mints) {
    if (!mintsById.has(m.id)) mintsById.set(m.id, []);
    mintsById.get(m.id).push(m);
  }
  for (const list of mintsById.values()) list.sort((a, b) => a.ts - b.ts || a.row - b.row);

  // 1. Zamanında basılmayanlar: hiç basılmamış ya da ilk basımı > 60 dk sonra.
  const H = 60 * 60 * 1000;
  let late = 0, never = 0, lateOnly = 0, early = 0, exact60 = 0;
  for (const l of lockById.values()) {
    const ms = mintsById.get(l.id);
    if (!ms) { late++; never++; continue; }
    const d = ms[0].ts - l.ts;
    if (d < 0) early++;
    if (d === H) exact60++;
    if (d > H) { late++; lateOnly++; }
  }
  if (early) uyar(`${early} transferin ilk basımı kilitten önce`);
  if (exact60) uyar(`${exact60} transfer tam 60 dk (zamanında sayıldı)`);

  // 2. İlk basımdan sonraki basımlar. 4 için fazladan basımlar da toplanır.
  let dupSum = 0n;
  const excess = new Set();
  let orphanN = 0;
  for (const [tid, ms] of mintsById) {
    for (const m of ms.slice(1)) { dupSum += m.amt; excess.add(m); }
    if (!lockById.has(tid)) { orphanN++; excess.add(ms[0]); }
  }

  // 3. Tek basımlılarda eksik basım.
  let shortSum = 0n, shortN = 0, overN = 0;
  for (const [tid, ms] of mintsById) {
    const l = lockById.get(tid);
    if (!l || ms.length !== 1) continue;
    const exp = l.wei / SCALE;
    if (ms[0].amt < exp) { shortSum += exp - ms[0].amt; shortN++; }
    else if (ms[0].amt > exp) overN++;
  }
  if (overN) not(`${overN} tek basımda fazla basım (3'te yok sayıldı)`);

  // 4. Oranlı izleme. Basım ve transferler zaman sırasıyla; eşit zamanda basım önce, sonra dosya sırası.
  const ev = [
    ...mints.map((m) => ({ k: 0, ts: m.ts, row: m.row, m })),
    ...xfers.map((x) => ({ k: 1, ts: x.ts, row: x.row, x })),
  ].sort((a, b) => a.ts - b.ts || a.k - b.k || a.row - b.row);
  const bal = new Map(), taint = new Map();
  const g = (mp, a) => mp.get(a) ?? 0;
  let excessTotal = 0;
  for (const e of ev) {
    if (e.k === 0) {
      const a = Number(e.m.amt);
      bal.set(e.m.to, g(bal, e.m.to) + a);
      if (excess.has(e.m)) { taint.set(e.m.to, g(taint, e.m.to) + a); excessTotal += a; }
    } else {
      const { from, to } = e.x; const a = Number(e.x.amt);
      if (from === to) continue;
      const b = g(bal, from), tf = g(taint, from);
      if (tf > 0 && b < a - 0.5) not('boyalı cüzdan bakiyesinden fazla gönderiyor (tüm boya taşındı)');
      const moved = b > 0 ? tf * Math.min(1, a / b) : 0;
      bal.set(from, b - a); bal.set(to, g(bal, to) + a);
      taint.set(from, tf - moved); taint.set(to, g(taint, to) + moved);
    }
  }
  const ranked = [...taint].filter(([, t]) => t > 0).sort((a, b) => b[1] - a[1]);
  const kalan = ranked.reduce((s, [, t]) => s + t, 0);
  if (Math.abs(kalan - excessTotal) > 1) uyar('boya korunmadı');
  if (ranked.length > 1 && ranked[1][1] > ranked[0][1] * 0.95) uyar('4: ilk iki cüzdan çok yakın');

  const tok = (n) => {
    const neg = n < 0n; if (neg) n = -n;
    const s = (n / TOK).toString() + '.' + (n % TOK).toString().padStart(6, '0');
    return (neg ? '-' : '') + s.replace(/\.?0+$/, '');
  };
  // KARA PARA 2.0 (02:03 duyurusu, vaka #8'de doğrulandı):
  //  1: YANLIŞ cüzdana giden basım sayısı = kilitteki from'dan farklı alıcıya basım + kilitsiz basım.
  //  2: en çok (fazladan) alan 3 yardımcı cüzdanın toplamı. Yardımcı = fazladan basımların (mükerrer + kilitsiz) alıcısı.
  //  3: değişmedi. 4: her vakada değişiyor -> otomatik gönderilmez (kopru-otomatik).
  let yanlisN = 0;
  for (const m of mints) { const l = lockById.get(m.id); if (!l || (l.from && m.to !== l.from)) yanlisN++; }
  const yard = new Map();
  for (const m of excess) yard.set(m.to, (yard.get(m.to) ?? 0n) + m.amt);
  const ilk3 = [...yard.values()].sort((a, b) => (b > a ? 1 : b < a ? -1 : 0)).slice(0, 3).reduce((s, v) => s + v, 0n);
  return {
    1: String(yanlisN), 2: tok(ilk3), 3: tok(shortSum), 4: ranked[0]?.[0] ?? '',
    eski: { 1: String(late), 2: tok(dupSum) },
    uyarilar, notlar,
    info: {
      kilit: locks.length, basim: mints.length, transfer: xfers.length, never, lateOnly,
      dupIds: [...mintsById.values()].filter((m) => m.length > 1).length, orphans: orphanN, shortN,
      excessToken: tok(BigInt(Math.round(excessTotal))),
      top: ranked.slice(0, 3).map(([a, t]) => [a, tok(BigInt(Math.round(t)))]),
    },
  };
}

if (process.argv[1]?.endsWith('kopru-coz.mjs')) {
  console.log(JSON.stringify(solve(process.argv[2] || 'veri/kopru'), null, 2));
}
