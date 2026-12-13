// Sunucu saatiyle senkron: yerel saat sunucudan saniyelerce sapabilir.
// sunucuNow() sunucunun şu anki saatini (ms) tahmin eder.
// Son başarılı fark veri/saat.json'a kaydedilir; sunucu kapalıyken senkron başarısız olursa
// çökmek yerine kayıtlı farkı kullanır (ve 30 sn sonra yeniden dener).
import fs from 'node:fs';
import { hackhane } from './lib/hackhane.js';

const DOSYA = 'veri/saat.json';
let offset = 0, last = 0, aday = null, guvenilir = false, belirsiz = 500;
try { offset = JSON.parse(fs.readFileSync(DOSYA, 'utf8')).offset ?? 0; } catch {}

export async function senkron() {
  try {
    // /api/state'in 'now' alanı önbellekten ~1 sn eski gelebiliyor (yayılım 800 ms ölçüldü) → kullanılmıyor.
    // Date başlığının saniye geçişlerinden fark aralığı: sunucu zamanı [s, s+1000) ve [t0+off, t1+off] içinde
    // => off ∈ (s - t1, s + 1000 - t0). Farklı alt-saniye anlarında ölçerek aralık daraltılır.
    let lo = -Infinity, hi = Infinity, n = 0, minRtt = Infinity;
    const adres = hackhane.config.sunucu.replace(/\/$/, '');
    const url = (/^https?:\/\//.test(adres) ? adres : 'https://' + adres) + '/api/blok';
    for (let i = 0; i < 50; i++) {
      const t0 = Date.now();
      const r = await fetch(url, { method: 'HEAD' });
      const t1 = Date.now();
      const sh = Date.parse(r.headers.get('date'));
      if (!Number.isNaN(sh)) { n++; lo = Math.max(lo, sh - t1); hi = Math.min(hi, sh + 1000 - t0); minRtt = Math.min(minRtt, t1 - t0); }
      await new Promise((res) => setTimeout(res, 23 + Math.random() * 30));
    }
    if (n < 10 || !(hi >= lo)) throw new Error(`Date ölçümü yetersiz (n=${n}, ${lo}..${hi})`);
    const best = { rtt: minRtt, off: (lo + hi) / 2, n, yayilim: Math.round(hi - lo), lo, hi };
    belirsiz = (hi - lo) / 2;
    guvenilir = hi - lo <= 250;
    // Ani büyük sıçrama (ör. önbellekten gelmiş eski /api/state) → art arda iki ölçüm doğrulamadan kabul etme.
    if (last && Math.abs(best.off - offset) > 3000 && !(aday != null && Math.abs(best.off - aday) < 1000)) {
      aday = best.off; last = Date.now() - 570000; guvenilir = false;
      return { ...best, off: offset, reddedildi: true };
    }
    aday = null; offset = best.off; last = Date.now();
    try { fs.mkdirSync('veri', { recursive: true }); fs.writeFileSync(DOSYA, JSON.stringify({ offset, at: Date.now() })); } catch {}
    return best;
  } catch (e) {
    last = Date.now() - 570000; // ~30 sn sonra tazele() yeniden denesin
    guvenilir = false;
    return { rtt: -1, off: offset, kayitli: true, hata: e.message };
  }
}
export const sunucuNow = () => Date.now() + offset;
export const fark = () => offset;
export const saatGuvenilir = () => guvenilir;
export const saatBelirsiz = () => belirsiz;
// 10 dakikada bir tazele (sessizce).
export async function tazele() { if (Date.now() - last > 600000) await senkron(); }
