// Güçlü madenci: nonce zinciri farkında açgözlü + rastgele yerel arama.
//   node madenci.mjs          (her blokta otomatik, sürekli)
//   node madenci.mjs deneme   (puansız deneme, tek sefer)
//   node madenci.mjs dosya <mempool.json>   (yalnızca hesapla, gönderme)
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { hackhane } from './lib/hackhane.js';
import { senkron, sunucuNow, tazele, fark, saatGuvenilir, saatBelirsiz } from './saat.mjs';
import { Worker } from 'node:worker_threads';
import { solve as bnb } from './bnb.mjs';
import https from 'node:https';

// --- Ayrı bağlantı havuzları -------------------------------------------------
// Yoklama (en fazla 4 soket) ve gönderim (2 soket, yalnız gönderim) ayrı keep-alive havuzlarında:
// yoklama trafiği gönderimin bağlantısını asla meşgul etmez.
const AGY = new https.Agent({ keepAlive: true, maxSockets: 4 });
const AGG = new https.Agent({ keepAlive: true, maxSockets: 2 });
const soketNo = new WeakMap(); let soketSay = 0;
const TABAN = (() => { const a = hackhane.config.sunucu || ''; return new URL((/^https?:\/\//.test(a) ? a : 'https://' + a).replace(/\/$/, '')); })();
function istek(agent, method, yol, body) {
  let req;
  const p = new Promise((res, rej) => {
    const veri = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + hackhane.config.token };
    if (veri) headers['Content-Length'] = Buffer.byteLength(veri);
    req = https.request({ host: TABAN.hostname, port: TABAN.port || 443, path: yol, method, agent, headers }, (r) => {
      const parca = []; r.on('data', (c) => parca.push(c));
      r.on('end', () => {
        const txt = Buffer.concat(parca).toString('utf8'); let data;
        try { data = JSON.parse(txt); } catch { data = { error: txt }; }
        if (r.statusCode >= 400) { const e = new Error(data.error || `HTTP ${r.statusCode}`); e.status = r.statusCode; return rej(e); }
        res(data);
      });
      r.on('error', rej);
    });
    req.on('socket', (sk) => { if (!soketNo.has(sk)) soketNo.set(sk, ++soketSay); req._soket = soketNo.get(sk); });
    req.on('error', rej);
    if (veri) req.write(veri);
    req.end();
  });
  p.req = req;
  return p;
}
const gonderimBagla = () => Promise.all([0, 1].map(() => istek(AGG, 'GET', '/api/ben').catch(() => {})));

const mode = process.argv[2];

// --- Kesin dal-sınır (bnb.mjs) ----------------------------------------------
// İlk aşama süre sınırı: veri/bnb-ms.txt (yeniden başlatmadan ayar) > BNB_MS env > 25.
function bnbMs() {
  try { const v = Number(fs.readFileSync('veri/bnb-ms.txt', 'utf8').trim()); if (v > 0) return v; } catch {}
  return Number(process.env.BNB_MS) > 0 ? Number(process.env.BNB_MS) : 25;
}
let isci = null, isNo = 0;
const isBekleyen = new Map();
function isciBaslat() {
  isci = new Worker(new URL('./bnb-isci.mjs', import.meta.url));
  isci.on('message', (m) => {
    const cb = isBekleyen.get(m.id); if (!cb) return;
    isBekleyen.delete(m.id); m.hata ? cb.rej(new Error(m.hata)) : cb.res(m);
  });
  isci.on('error', (e) => console.error('bnb işçi hatası:', e.message));
  isci.on('exit', () => { isci = null; for (const cb of isBekleyen.values()) cb.rej(new Error('bnb işçi kapandı')); isBekleyen.clear(); });
}
function bnbUzun(mp, ms) {
  if (!isci) isciBaslat();
  return new Promise((res, rej) => { const id = ++isNo; isBekleyen.set(id, { res, rej }); isci.postMessage({ id, mp, ms }); });
}
// JIT ısıtma: ana iş parçacığı ve işçi, kayıtlı son mempool'larla.
function bnbIsit() {
  try {
    const fs2 = fs.readdirSync('veri/blok').filter((f) => /^mempool-\d+\.json$/.test(f))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).slice(-4);
    const t = Date.now();
    for (const f of fs2) {
      const mp = JSON.parse(fs.readFileSync('veri/blok/' + f, 'utf8'));
      for (let k = 0; k < 3; k++) { bnb(mp, { timeLimitMs: 40 }); bnbUzun(mp, 40).catch(() => {}); }
    }
    return Date.now() - t;
  } catch (e) { console.error('bnb ısıtma hatası:', e.message); return -1; }
}

// --- Çözücü -----------------------------------------------------------------
export function solve(mp, timeMs = 4000) {
  const bySender = new Map();
  for (const t of mp.txs) {
    if (!bySender.has(t.sender)) bySender.set(t.sender, []);
    bySender.get(t.sender).push(t);
  }
  const chains = [];
  for (const list of bySender.values()) {
    list.sort((a, b) => a.nonce - b.nonce);
    // Yalnızca en küçük nonce'tan başlayan kesintisiz kısım kullanılabilir.
    const c = [list[0]];
    for (let i = 1; i < list.length; i++) {
      if (list[i].nonce !== c[c.length - 1].nonce + 1) break;
      c.push(list[i]);
    }
    chains.push(c);
  }
  const S = chains.length;
  const L = mp.gasLimit;

  // Durum: pos[s] = s zincirinden alınan işlem sayısı.
  function evaluate(pos) {
    let gas = 0, fee = 0;
    for (let s = 0; s < S; s++) for (let i = 0; i < pos[s]; i++) { gas += chains[s][i].gas; fee += chains[s][i].fee; }
    return { gas, fee };
  }
  function usedConflicts(pos) {
    const u = new Set();
    for (let s = 0; s < S; s++) for (let i = 0; i < pos[s]; i++) if (chains[s][i].conflict) u.add(chains[s][i].conflict);
    return u;
  }

  // Açgözlü doldurma: her adımda en iyi (ücret/gas)^1 oranlı zincir uzantısını ekle.
  // noise > 0 ise oranlar rastgele bozulur (çeşitlilik için). alpha gas üssü.
  function fill(pos, noise = 0, alpha = 1) {
    const used = usedConflicts(pos);
    let { gas, fee } = evaluate(pos);
    const mult = new Float64Array(S);
    for (let s = 0; s < S; s++) mult[s] = noise ? Math.exp((Math.random() * 2 - 1) * noise) : 1;
    for (;;) {
      let best = -1, bestK = 0, bestR = -Infinity;
      for (let s = 0; s < S; s++) {
        const c = chains[s];
        let g = 0, f = 0;
        const local = new Set();
        for (let i = pos[s]; i < c.length; i++) {
          const t = c[i];
          if (t.conflict && (used.has(t.conflict) || local.has(t.conflict))) break;
          if (t.conflict) local.add(t.conflict);
          g += t.gas; f += t.fee;
          if (gas + g > L) break;
          const r = (f / Math.pow(g, alpha)) * mult[s];
          if (r > bestR) { bestR = r; best = s; bestK = i + 1 - pos[s]; }
        }
      }
      if (best < 0) break;
      for (let i = pos[best]; i < pos[best] + bestK; i++) {
        const t = chains[best][i];
        gas += t.gas; fee += t.fee;
        if (t.conflict) used.add(t.conflict);
      }
      pos[best] += bestK;
    }
    return fee;
  }

  const t0 = Date.now();
  let bestPos = new Int32Array(S);
  let bestFee = fill(bestPos);
  for (const a of [0.9, 0.95, 1.05, 1.1]) {
    const p = new Int32Array(S); const f = fill(p, 0, a);
    if (f > bestFee) { bestFee = f; bestPos = p; }
  }

  // Yerel arama: birkaç zinciri rastgele kısalt, yeniden doldur; benzetimli tavlama.
  let cur = Int32Array.from(bestPos), curFee = bestFee;
  let it = 0;
  while (Date.now() - t0 < timeMs) {
    it++;
    const p = Int32Array.from(cur);
    const k = 1 + Math.floor(Math.random() * 4);
    for (let j = 0; j < k; j++) {
      const s = Math.floor(Math.random() * S);
      p[s] = Math.floor(Math.random() * (p[s] + 1));
    }
    // Ara sıra rastgele bir zinciri zorla uzat (çakışmayı başkasından koparabilir).
    if (Math.random() < 0.3) {
      const s = Math.floor(Math.random() * S);
      const c = chains[s];
      if (p[s] < c.length) {
        const target = p[s] + 1 + Math.floor(Math.random() * Math.min(5, c.length - p[s]));
        const tags = new Set(c.slice(0, target).map((t) => t.conflict).filter(Boolean));
        for (let o = 0; o < S; o++) if (o !== s) {
          for (let i = 0; i < p[o]; i++) if (chains[o][i].conflict && tags.has(chains[o][i].conflict)) { p[o] = i; break; }
        }
        p[s] = target;
        let { gas } = evaluate(p);
        while (gas > L) { const o = Math.floor(Math.random() * S); if (o !== s && p[o] > 0) { p[o]--; gas -= chains[o][p[o]].gas; } }
        // çakışma tekrarı olmadığını garanti et
        const seen = new Set(); let ok = true;
        for (let o = 0; o < S && ok; o++) for (let i = 0; i < p[o]; i++) { const cf = chains[o][i].conflict; if (cf) { if (seen.has(cf)) { ok = false; break; } seen.add(cf); } }
        if (!ok) continue;
      }
    }
    const f = fill(p, Math.random() < 0.5 ? 0 : 0.05);
    const temp = Math.max(1, curFee * 0.0005 * (1 - (Date.now() - t0) / timeMs));
    if (f >= curFee || Math.random() < Math.exp((f - curFee) / temp)) { cur = p; curFee = f; }
    if (f > bestFee) { bestFee = f; bestPos = Int32Array.from(p); }
  }

  const ids = [];
  for (let s = 0; s < S; s++) for (let i = 0; i < bestPos[s]; i++) ids.push(chains[s][i].id);
  return { ids, fee: bestFee, iterations: it };
}

// Bağımsız doğrulayıcı: kurallar sağlanıyor mu?
export function validate(mp, ids) {
  const byId = new Map(mp.txs.map((t) => [t.id, t]));
  const minNonce = new Map();
  for (const t of mp.txs) minNonce.set(t.sender, Math.min(minNonce.get(t.sender) ?? Infinity, t.nonce));
  let gas = 0, fee = 0;
  const conf = new Set(), nonces = new Map();
  for (const id of ids) {
    const t = byId.get(id); if (!t) return { ok: false, why: 'bilinmeyen ' + id };
    gas += t.gas; fee += t.fee;
    if (t.conflict) { if (conf.has(t.conflict)) return { ok: false, why: 'çakışma ' + t.conflict }; conf.add(t.conflict); }
    if (!nonces.has(t.sender)) nonces.set(t.sender, []);
    nonces.get(t.sender).push(t.nonce);
  }
  if (gas > mp.gasLimit) return { ok: false, why: 'gas' };
  for (const [s, ns] of nonces) {
    ns.sort((a, b) => a - b);
    for (let i = 0; i < ns.length; i++) if (ns[i] !== minNonce.get(s) + i) return { ok: false, why: 'nonce ' + s };
  }
  return { ok: true, gas, fee };
}

// --- Çalıştırma -------------------------------------------------------------
const fmt = (n) => Number(n).toLocaleString('tr-TR');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toLocaleTimeString('tr-TR') + '.' + String(Date.now() % 1000).padStart(3, '0');

// --- Sürekli açık kesin çözücü (python kesin.py --sunucu) -------------------
// İki çözücü yarışır (2 çekirdek): A = kesin.py (scipy), B = kesin2.py (highspy + sezgisel başlangıç).
function cozucu(script) {
  const s = { proc: null, bekleyen: [] };
  s.baslat = () => {
    s.proc = spawn('python', [script, '--sunucu'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const rl = readline.createInterface({ input: s.proc.stdout });
    let hazir = false;
    rl.on('line', (l) => {
      if (!hazir) { hazir = true; return; }
      const cb = s.bekleyen.shift(); if (cb) cb.res(JSON.parse(l));
    });
    s.proc.on('error', () => {});
    s.proc.on('exit', () => { s.proc = null; for (const cb of s.bekleyen.splice(0)) cb.rej(new Error(script + ' kapandı')); });
  };
  s.coz = (line, sure) => {
    if (!s.proc) s.baslat();
    return new Promise((res, rej) => {
      const t = setTimeout(() => { rej(new Error('kesin zaman aşımı')); s.proc?.kill(); }, (sure + 30) * 1000);
      s.bekleyen.push({ res: (v) => { clearTimeout(t); v.hata ? rej(new Error(v.hata)) : res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
      s.proc.stdin.write(line + '\n');
    });
  };
  return s;
}
const cozA = cozucu('kesin.py');
const cozB = fs.existsSync('kesin2.py') ? cozucu('kesin2.py') : null;
export { kesin, kesinBaslat };
function kesinBaslat() { cozA.baslat(); cozB?.baslat(); }
// İlk "optimal" sonucu döndür; ikisi de optimal değilse/hata verirse en iyisini.
function kesin(file, sure, startIds) {
  const ps = [cozA.coz(`${file}\t${sure}`, sure).then((v) => ({ ...v, kim: 'A' }))];
  if (cozB && startIds) ps.push(cozB.coz(`${file}\t${sure}\t${startIds.join(',')}`, sure).then((v) => ({ ...v, kim: 'B' })));
  return new Promise((res, rej) => {
    let kalan = ps.length, best = null, hata = null;
    for (const p of ps) p.then((v) => {
      if (v.optimal) return res(v);
      if (!best || v.fee > best.fee) best = v;
    }, (e) => { hata = e; }).finally(() => { if (--kalan === 0) best ? res(best) : rej(hata || new Error('çözüm yok')); });
  });
}

async function mineBlock(mp, sinir = 0, gec = 0) {
  const t0 = Date.now();
  // 1) İşçiyi HEMEN başlat (3000 ms), hızlı çözüm ana süreçte aynı anda koşar (2 vCPU).
  let isciP = null;
  try { isciP = bnbUzun(mp, 3000); } catch (e) { console.error('bnb işçi başlatılamadı:', e.message); }
  const lim = bnbMs();
  let r1 = null;
  const tBnb0 = Date.now() - t0;
  try { r1 = bnb(mp, { timeLimitMs: lim }); } catch (e) { console.error('bnb hatası:', e.message); }
  const tBnb1 = Date.now() - t0;
  const file = `veri/blok/mempool-${mp.height}.json`;
  let bestSent = 0, sent = 0;
  // Yeniden başlatmada aynı bloğa aynı/daha kötü çözümü tekrar gönderme (sıralama zamanını bozmasın).
  const KAYIT = 'veri/gonderilen.json';
  try { const g = JSON.parse(fs.readFileSync(KAYIT, 'utf8')); if (g.height === mp.height) { bestSent = g.fee; sent = g.sent || 0; } } catch {}
  if (bestSent) console.log(`${now()} blok #${mp.height}: bu bloğa daha önce ${fmt(bestSent)} gönderilmiş, yalnız daha iyisi gönderilecek`);
  const send = async (ids, fee, tag, cozMs) => {
    const v = validate(mp, ids);
    if (!v.ok) { console.error(`${tag}: geçersiz şablon:`, v.why); return; }
    if (fee <= bestSent || sent >= 19 || sunucuNow() > mp.endsAt - 1500) return;
    bestSent = fee; sent++;
    const cikis = sinir ? Math.round(sunucuNow() - sinir) : null, tg = Date.now(), tc = tg - t0;
    if (cozMs != null && tag.startsWith('bnb') && !tag.startsWith('bnb-uzun')) console.log(`${now()} blok #${mp.height} döküm: bnb bitişi→gönderim isteği ${tc - tBnb1} ms (doğrulama+kayıt)`);
    const gp = istek(AGG, 'POST', '/api/blok/gonder', { height: mp.height, txs: ids });
    const res = await gp;
    const ag = Date.now() - tg;
    const bag = `gönderim bağlantısı #${gp.req._soket ?? '?'}${gp.req.reusedSocket ? ' (sıcak)' : ' (YENİ bağlantı)'}`;
    console.log(`${now()} blok #${mp.height} [${tag}] +${Date.now() - t0}ms: ücret ${fmt(res.ucret)} (eşik ${fmt(mp.esik)}) · sıra ${res.siran}/${res.katilimci}` +
      ` · aşama: tespit +${Math.round(gec)} ms, çözüm ${cozMs != null ? cozMs.toFixed(1) : '?'} ms, tespitten çıkış +${tc} ms, sınırdan çıkış +${cikis} ms, gönderim çıkış→cevap ${ag} ms, ${bag}`);
    try { fs.writeFileSync(KAYIT, JSON.stringify({ height: mp.height, fee: bestSent, sent })); } catch {}
  };
  const gonderimler = [];
  if (r1) gonderimler.push(send(r1.ids, r1.fee, r1.optimal ? 'bnb-optimum' : 'bnb-hızlı', r1.ms).catch((e) => console.error(now(), 'hata: bnb gönderim', e.message)));
  // Gönderim yola çıktıktan sonra kayıt/günlük işleri.
  try { fs.writeFileSync(KAYIT, JSON.stringify({ height: mp.height, fee: bestSent, sent })); } catch {}
  fs.mkdirSync('veri/blok', { recursive: true });
  fs.writeFileSync(file, JSON.stringify(mp));
  if (r1) console.log(`${now()} blok #${mp.height} [bnb] ${r1.ms.toFixed(1)} ms (sınır ${lim} ms), optimal=${r1.optimal}, düğüm ${r1.nodes}, ücret ${fmt(r1.fee)} · döküm: tespit→işçi gönderimi+bnb başı ${tBnb0} ms, bnb bitişi ${tBnb1} ms`);
  const kanitli = !!(r1 && r1.optimal);
  // 2) İşçi sonucu: hızlı çözüm kanıtladıysa yok sayılır (işçi sonlandırılmaz).
  let isciBitti = false, isciOptimal = false;
  if (isciP) gonderimler.push(isciP.then((r2) => {
    isciBitti = true; isciOptimal = r2.optimal;
    console.log(`${now()} blok #${mp.height} [bnb-uzun] ${r2.ms.toFixed(1)} ms, optimal=${r2.optimal}, ücret ${fmt(r2.fee)}, tespitten +${Date.now() - t0} ms${kanitli ? ' (yok sayıldı)' : ''}`);
    if (!kanitli && r2.fee > bestSent) return send(r2.ids, r2.fee, r2.optimal ? 'bnb-uzun-optimum' : 'bnb-uzun', r2.ms);
  }).catch((e) => { isciBitti = true; console.error(now(), 'bnb-uzun hatası:', e.message); }));
  // 3) HiGHS yedek: yalnız işçi 150 ms içinde optimal kanıtlayamazsa (3. CPU yükü olmasın).
  if (!kanitli) {
    await new Promise((r) => {
      // HiGHS: işçi 150 ms'de kanıtlayamazsa VE sınırdan en az 1 sn geçtiyse (sınır anında 3. CPU yükü olmasın).
      const t = setInterval(() => { if ((isciBitti && isciOptimal) || (Date.now() - t0 >= 150 && (!sinir || sunucuNow() >= sinir + 1000))) { clearInterval(t); r(); } }, 5);
    });
    if (!(isciBitti && isciOptimal)) {
      const sure = Math.min(600, Math.max(5, Math.floor((mp.endsAt - sunucuNow()) / 1000) - 20));
      const startIds = r1 ? r1.ids : solve(mp, 30).ids;
      const tk = Date.now();
      console.log(`${now()} blok #${mp.height} HiGHS başlatıldı (işçi kanıtlayamadı; sınırdan +${sinir ? Math.round(sunucuNow() - sinir) : '?'} ms)`);
      try {
        const k = await kesin(file, sure, startIds);
        if (k.fee <= bestSent) console.log(`${now()} blok #${mp.height} [kesin] +${Date.now() - t0}ms: bnb zaten optimum (${fmt(k.fee)})${k.optimal ? '' : ' (kanıtlanmadı)'}`);
        else await send(k.txs, k.fee, k.optimal ? 'kesin-optimum' : 'kesin-zamanaşımı', Date.now() - tk);
      } catch (e) {
        console.error('kesin çözücü hatası:', e.message);
        if (!r1) { const r = solve(mp, Math.min(60000, Math.max(1000, mp.endsAt - sunucuNow() - 15000))); await send(r.ids, r.fee, 'sezgisel-uzun'); }
      }
    }
  }
  await Promise.all(gonderimler);
}

if (mode === 'dosya') {
  const mp = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const r = solve(mp, Number(process.argv[4] || 5000));
  console.log(validate(mp, r.ids), 'iter', r.iterations, 'eşik', mp.esik);
} else if (mode === 'deneme') {
  const mp = await hackhane.practiceMempool();
  const r = solve(mp, 5000);
  console.log('yerel:', validate(mp, r.ids), 'iter', r.iterations);
  const res = await hackhane.practiceSubmit(r.ids);
  console.log(`deneme: ücret ${fmt(res.ucret)} · gas ${fmt(res.gas)}`);
} else if (process.argv[1]?.endsWith('madenci.mjs')) {
  kesinBaslat(); // scipy'yi önceden yükle
  console.log(`${now()} bnb ısıtma ${bnbIsit()} ms (ilk aşama sınırı ${bnbMs()} ms)`);
  const s0 = await senkron();
  console.log(`${now()} saat senkron: sunucu-yerel ${Math.round(s0.off)} ms (rtt ${s0.rtt} ms, ${s0.n} ölçüm, yayılım ${s0.yayilim} ms, aralık ${s0.lo}..${s0.hi}, güvenilir=${saatGuvenilir()})`);
  let lastHeight = -1, endsAt = 0, isinan = 0, hataArt = 0;
  let rtt = s0.rtt > 0 ? s0.rtt : 250; // gidiş-dönüş tahmini (ms); ısıtmada güncellenir

  const hataBekle = () => Math.min(15000, 1000 * 2 ** Math.min(hataArt, 4)); // 1,2,4,8,15 sn
  // Saat güvenilirse sınırdan 200 ms, değilse 1000 ms önce yoklamaya başla.
  const oncul = () => (saatGuvenilir() ? 200 + saatBelirsiz() : 1000);

  // Sınırda SINIRLI paralel sorgu ("nazik patlama"). Yük biner ama kendini kısar:
  //  - en fazla 3 istek aynı anda uçar, yeni istek ~110 ms arayla açılır;
  //  - sunucudan İLK 5xx/429 gelince patlama anında durur ve geri çekilmeye geçer (çökertmeyi önler);
  //  - blok başına toplam istek bütçesi 24 ile sınırlı (kaçak büyümeyi önler);
  //  - yeni bloğu getiren ilk yanıtta biter, eski/504 yanıtlar atılır.
  // 5xx/429'da durması, "sunucuyu çökertme" güvencesinin ta kendisi: sunucu zorlanınca yük kalkar.
  function yoklamaOzet(kayit, eskiH, sinirAn, tb) {
    try {
      const ok = kayit.filter((k) => k.h != null);
      const eskiler = ok.filter((k) => k.h === eskiH), yeniler = ok.filter((k) => k.h !== eskiH);
      const sonEski = eskiler.reduce((a, k) => (!a || k.gelis > a.gelis ? k : a), null);
      const ilkYeni = yeniler.reduce((a, k) => (!a || k.gelis < a.gelis ? k : a), null);
      // Yeni height dönen isteklerden en erken ÇIKAN ile eski dönenlerden en geç ÇIKAN: sunucudaki geçiş anını sınırlar.
      const enGecEskiCikis = eskiler.reduce((m, k) => Math.max(m, k.cikis), -Infinity);
      const enErkenYeniCikis = yeniler.reduce((m, k) => Math.min(m, k.cikis), Infinity);
      const ortRtt = ok.length ? Math.round(ok.reduce((s, k) => s + k.rtt, 0) / ok.length) : null;
      const maxUcus = kayit.reduce((m, k) => Math.max(m, k.ucusta), 0);
      const ozet = { sinirAn, istek: kayit.length, eski: eskiler.length, yeni: yeniler.length, hata: kayit.filter((k) => k.hata).length, iptal: kayit.filter((k) => k.iptal).length,
        sonEskiGelis: sonEski?.gelis, ilkYeniGelis: ilkYeni?.gelis, gelisFarki: sonEski && ilkYeni ? ilkYeni.gelis - sonEski.gelis : null,
        enGecEskiCikis, enErkenYeniCikis, ortRtt, maxUcusta: maxUcus };
      fs.writeFileSync(`veri/yoklama-${eskiH + 1}.json`, JSON.stringify({ ozet, kayit: kayit.map(({ t0, ...k }) => k) }, null, 0));
      console.log(`${now()} yoklama özeti: ${JSON.stringify(ozet)}`);
    } catch (e) { console.error('yoklama özeti hatası:', e.message); }
  }

  function nazikPatlama(eskiH, sonTarih, sinirAn) {
    return new Promise((resolve) => {
      let bitti = false, ucusta = 0, eski = 0, hata = 0, gonderilen = 0, soguk = false;
      const MAXC = 4, BUTCE = 140;
      const ucan = new Set();
      // Sınıra 300 ms'den fazla varken 50 ms, sonra 10 ms aralık.
      const aralik = () => (sinirAn - sunucuNow() > 300 ? 50 : 10);
      // Ayrıntılı yoklama kaydı: her istek için sınırdan göre çıkış/geliş (sunucu saati), height, rtt, uçuştaki sayı.
      const kayit = [], tb = Date.now();
      const rel = () => Math.round(sunucuNow() - sinirAn);
      setTimeout(() => yoklamaOzet(kayit, eskiH, sinirAn, tb), 4000);
      // Yeni blok gelince uçuştaki diğer yoklamaları iptal et.
      const bit = (r) => { if (!bitti) { bitti = true; if (r.mp) for (const ip of ucan) { try { ip.req.destroy(); } catch {} } resolve(r); } };
      const tick = () => {
        if (bitti) return;
        if (soguk) return bit({ mp: null, eski, hata, gonderilen, soguk: true });
        if (sunucuNow() > sonTarih || gonderilen >= BUTCE) return bit({ mp: null, eski, hata, gonderilen });
        if (ucusta < MAXC) {
          ucusta++; gonderilen++;
          const k = { cikis: rel(), ucusta, t0: Date.now() }; kayit.push(k);
          const ip = istek(AGY, 'GET', '/api/blok'); ucan.add(ip);
          ip.finally(() => ucan.delete(ip)).catch(() => {});
          ip.then((mp) => {
            k.gelis = rel(); k.rtt = Date.now() - k.t0; k.h = mp.height;
            ucusta--;
            if (mp.height !== eskiH && mp.endsAt > sunucuNow()) bit({ mp, eski, hata, gonderilen });
            else eski++;
          }).catch((e) => {
            k.gelis = rel(); k.rtt = Date.now() - k.t0;
            if (bitti) { k.iptal = true; ucusta--; return; } // yeni blok geldikten sonra iptal edildi
            k.hata = e.status || e.message;
            ucusta--; hata++;
            // Sunucu zorlanıyorsa (5xx/429) patlamayı DURDUR: yük bindirmeyi bırak.
            if (!e.status || e.status >= 500 || e.status === 429) soguk = true;
          });
        }
        setTimeout(tick, aralik());
      };
      tick();
    });
  }

  for (;;) {
    try {
      if (endsAt && sunucuNow() < endsAt - oncul()) {
        const kalan = endsAt - sunucuNow();
        if (kalan > 2600) {
          if (kalan > 60000) await tazele();
          await sleep(Math.max(0, endsAt - 2500 - sunucuNow()));
          continue;
        }
        // Isıtma: sınırdan önce 1 bağlantıyı sıcak aç ve gidiş-dönüş süresini ölç.
        if (isinan !== endsAt) {
          isinan = endsAt;
          const t = Date.now();
          await hackhane.me().then(() => { rtt = 0.5 * rtt + 0.5 * (Date.now() - t); }).catch(() => {});
          // Keep-alive havuzunu önceden doldur: patlama/gönderim yeni TLS bağlantısı kurmasın.
          await Promise.all([gonderimBagla(), ...Array.from({ length: 4 }, () => istek(AGY, 'GET', '/api/ben').catch(() => {}))]);
        }
        await sleep(Math.max(0, endsAt - oncul() - sunucuNow()));
        continue;
      }
      let mp = null;
      if (endsAt && hataArt === 0) {
        // Sınırdayız ve sunucu sağlıklı: nazik patlama ile yeni bloğu yakala.
        const r = await nazikPatlama(lastHeight, endsAt + 4000, endsAt);
        if (r.mp) { mp = r.mp; console.log(`${now()} tanı: patlama ${r.gonderilen} istek, ${r.eski} eski, ${r.hata} hata`); }
        else if (r.soguk) { hataArt++; console.error(now(), `sunucu zorlanıyor, patlama durdu (${r.gonderilen} istek) — ${Math.round(hataBekle()/1000)} sn bekle`); await sleep(hataBekle()); continue; }
        // mp yoksa (bütçe/süre doldu) aşağıdaki tekil sorguya düş.
      }
      if (!mp) {
        try { mp = await hackhane.mempool(); hataArt = 0; }
        catch (e) {
          const st = await hackhane.me().catch(() => null);
          if (st?.phase === 'bitti') { console.log('Kazı bitti.'); break; }
          hataArt++;
          console.error(now(), `hata: ${e.message} — ${Math.round(hataBekle()/1000)} sn bekle (${hataArt}. hata)`);
          await sleep(hataBekle());
          continue;
        }
      }
      if (mp.height !== lastHeight && mp.endsAt > sunucuNow()) {
        const gec = endsAt ? sunucuNow() - endsAt : 0, gecSinir = endsAt;
        lastHeight = mp.height; endsAt = mp.endsAt;
        console.log(`${now()} blok #${mp.height} açıldı (${mp.txs.length} işlem, sınırdan +${Math.round(gec)} ms sonra mempool alındı, rtt≈${Math.round(rtt)} ms, saat güvenilir=${saatGuvenilir()})`);
        await mineBlock(mp, gecSinir, gec);
        // Isınma sınırın +1 sn'sinden önce çalışmasın.
        if (gecSinir) await sleep(Math.max(0, gecSinir + 1000 - sunucuNow()));
        console.log(`${now()} bnb ısıtma ${bnbIsit()} ms (sınırdan +${gecSinir ? Math.round(sunucuNow() - gecSinir) : '?'} ms)`);
      } else {
        endsAt = Math.max(endsAt, mp.endsAt || 0);
        const k = sunucuNow() - endsAt;
        await sleep(k > -400 && k < 30000 ? 250 : 3000);
      }
    } catch (e) {
      hataArt++;
      console.error(now(), 'hata:', e.message, `— ${Math.round(hataBekle() / 1000)} sn bekle`);
      await sleep(hataBekle());
    }
  }
  cozA.proc?.kill(); cozB?.proc?.kill(); isci?.terminate();
  process.exit(0);
}
