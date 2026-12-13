// Gözlemci: sunucunun herkese açık durumunu izler.
// - Her blok değişiminde anlık görüntüyü veri/durum/blok-N.json olarak saklar (puan analizi için).
// - Duyuru (announcement) değişirse "DUYURU" satırı yazar.
//   node gozlem.mjs
import fs from 'node:fs';
import { hackhane } from './lib/hackhane.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toLocaleTimeString('tr-TR'), ...a);
fs.mkdirSync('veri/durum', { recursive: true });

let sonYukseklik = null, sonDuyuru = null;
for (;;) {
  try {
    const s = await hackhane.state();
    const d = s.announcement ? JSON.stringify(s.announcement) : null;
    if (d !== sonDuyuru) { if (d) log('DUYURU:', d); sonDuyuru = d; }
    if (s.height !== sonYukseklik) {
      fs.writeFileSync(`veri/durum/blok-${s.height}.json`, JSON.stringify(s));
      const ben = s.leaderboard?.find((x) => x.handle === hackhane.config.handle);
      log(`blok #${s.height} · faz ${s.phase} · çarpan ${s.mult} · sis ${s.fog} · ${s.participants} madenci · ben: ${ben ? `${ben.points} puan, ${ben.rank}. sıra` : 'gizli'}`);
      sonYukseklik = s.height;
    }
    if (s.phase === 'bitti') { fs.writeFileSync('veri/durum/son.json', JSON.stringify(s)); log('Kazı bitti.'); break; }
    // Blok bitiminden 20 sn sonra bir görüntü daha al (puanlar dağıtılmış olur), aksi halde 60 sn'de bir.
    const kalan = s.blockEndsAt - s.now;
    await sleep(kalan > 0 && kalan < 60000 ? kalan + 20000 : 60000);
  } catch (e) {
    log('hata:', e.message);
    await sleep(30000);
  }
}
