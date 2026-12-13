// Örnek madenci: her blokta mempool'u çeker, basit bir açgözlü seçimle şablon gönderir.
// Bilerek zayıf yazıldı. Nonce zincirlerindeki yüksek ücretleri ve çakışmaların etkisini hesaba katmıyor.
// Görevin: bunu geçmek.
//
//   node ornekler/acgozlu-madenci.mjs          (gerçek blok)
//   node ornekler/acgozlu-madenci.mjs deneme   (puansız deneme)
import { hackhane } from '../lib/hackhane.js';

const practice = process.argv[2] === 'deneme';

function select(mp) {
  const bySender = new Map();
  for (const t of mp.txs) {
    if (!bySender.has(t.sender)) bySender.set(t.sender, []);
    bySender.get(t.sender).push(t);
  }
  for (const list of bySender.values()) list.sort((a, b) => a.nonce - b.nonce);
  const next = new Map([...bySender.keys()].map((s) => [s, 0]));
  const usedGroups = new Set();
  const chosen = [];
  let gas = 0;
  for (;;) {
    let best = null;
    for (const [s, list] of bySender) {
      const t = list[next.get(s)];
      if (!t || gas + t.gas > mp.gasLimit) continue;
      if (t.conflict && usedGroups.has(t.conflict)) continue;
      const ratio = t.fee / t.gas;
      if (!best || ratio > best.ratio) best = { t, s, ratio };
    }
    if (!best) break;
    chosen.push(best.t.id);
    gas += best.t.gas;
    if (best.t.conflict) usedGroups.add(best.t.conflict);
    next.set(best.s, next.get(best.s) + 1);
  }
  return chosen;
}

async function once() {
  const mp = practice ? await hackhane.practiceMempool() : await hackhane.mempool();
  const txs = select(mp);
  const r = practice ? await hackhane.practiceSubmit(txs) : await hackhane.submitBlock(mp.height, txs);
  console.log(`${practice ? 'deneme' : 'blok #' + mp.height}: ücret ${r.ucret.toLocaleString('tr-TR')}${r.siran ? ` · sıra ${r.siran}/${r.katilimci}` : ''}`);
  return mp;
}

if (practice) {
  await once();
} else {
  for (;;) {
    try {
      const mp = await once();
      const wait = Math.max(5000, mp.endsAt - Date.now() + 3000);
      console.log(`sonraki blok için ${Math.round(wait / 1000)} sn bekleniyor`);
      await new Promise((r) => setTimeout(r, wait));
    } catch (e) {
      console.error('hata:', e.message);
      await new Promise((r) => setTimeout(r, 15000));
    }
  }
}
