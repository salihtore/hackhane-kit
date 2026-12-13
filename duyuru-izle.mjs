// /api/state duyuru + çarpan izleyici. Başlangıçta mevcut değeri yazar; :29:30 / :59:30'dan sonra 5 sn,
// diğer zamanlarda 30 sn arayla sorgular; duyuru metni ya da çarpan değişince bir satır yazar.
import { hackhane } from './lib/hackhane.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let son = null, sonMult = null;
const tr = (ms) => new Date(ms + 3 * 3600e3).toISOString().slice(11, 19);
for (;;) {
  try {
    const s = await hackhane.state();
    const a = s.announcement ? `${s.announcement.text} (yayın ${tr(s.announcement.at)} TR)` : '(duyuru yok)';
    if (son === null) console.log(`BAŞLANGIÇ çarpan=${s.mult} · bitiş ${tr(s.endAt)} TR · vaka #${s.vaka}/${s.toplamVaka} · duyuru: ${a}`);
    else if (a !== son) console.log(`YENİ DUYURU ${tr(Date.now())} TR: ${a}`);
    if (sonMult !== null && s.mult !== sonMult) console.log(`ÇARPAN DEĞİŞTİ: ${sonMult} -> ${s.mult}`);
    son = a; sonMult = s.mult;
  } catch (e) { /* geçici hata: sessiz geç */ }
  const d = new Date(), sn = d.getUTCMinutes() % 30 * 60 + d.getUTCSeconds();
  await sleep(sn >= 29 * 60 + 30 || sn < 3 * 60 ? 5000 : 30000);
}
