#!/usr/bin/env node
// Hackhane komut satırı aracı. Komutsuz ya da tanımsız bir komutla çalıştırıldığında aşağıdaki yardım metni basılır.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, saveConfig, createClient } from './lib/hackhane.js';

const [cmd, sub, ...rest] = process.argv.slice(2);
const cfg = loadConfig();
const api = createClient(cfg);
const VERI = path.resolve('veri');
const fmt = (n) => Number(n).toLocaleString('tr-TR');
const saat = (ms) => new Date(ms).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });

function flag(name) {
  const i = rest.indexOf('--' + name);
  return i >= 0 ? rest[i + 1] : undefined;
}

const help = `
Hackhane madenci aracı

  node hackhane.mjs sunucu <adres>            Etkinlik sunucusunu ayarla
  node hackhane.mjs kayit <takma-ad> [--cuzdan 0x...]
  node hackhane.mjs durum                     Puanın, sıran, blok saati

  node hackhane.mjs kopru indir               Kırık Köprü dosyalarını veri/kopru/ altına indir
  node hackhane.mjs kopru gonder <katman> <cevap>

  node hackhane.mjs blok cek                  Şu anki bloğun mempool'unu veri/blok/ altına kaydet
  node hackhane.mjs blok gonder <dosya.json>  Blok şablonunu gönder ({"height":..,"txs":[...]} ya da kimlik dizisi)

  node hackhane.mjs deneme cek                Puansız deneme mempool'u
  node hackhane.mjs deneme gonder <dosya.json>
`;

async function main() {
  switch (cmd) {
    case 'sunucu': {
      if (!sub) throw new Error('Adres ver: node hackhane.mjs sunucu https://...');
      cfg.sunucu = sub; saveConfig(cfg);
      const s = await createClient(cfg).state();
      console.log(`Bağlandı: ${s.event.name} · ${s.participants} madenci · kazı ${saat(s.startAt)} - ${saat(s.endAt)}`);
      return;
    }
    case 'kayit': {
      if (!sub) throw new Error('Takma ad ver: node hackhane.mjs kayit <takma-ad>');
      if (cfg.token) throw new Error('Bu klasörde zaten kayıtlısın (.hackhane.json). Yeniden kayıt gerekmiyor.');
      const r = await api.register(sub, flag('cuzdan'));
      cfg.token = r.token; cfg.handle = r.handle; saveConfig(cfg);
      console.log(`Hoş geldin ${r.handle}. Token .hackhane.json dosyasına kaydedildi; kimseyle paylaşma.`);
      return;
    }
    case 'durum': {
      const m = await api.me();
      const ph = { once: 'Kazı henüz başlamadı', kazi: `Blok #${m.height}, bitiş ${saat(m.endsAt)}`, bitti: 'Kazı bitti' }[m.phase];
      console.log(`${m.handle} · ${ph}`);
      console.log(`Puan: ${m.puan ?? 'gizli'} · Sıra: ${m.sira ?? 'gizli'}`);
      const vakaBas = m.toplamVaka > 1
        ? `Kırık Köprü · Vaka #${m.vaka}/${m.toplamVaka}${m.vakaBitis ? ` (yeni vaka ${saat(m.vakaBitis)})` : ''}: `
        : 'Kırık Köprü: ';
      console.log(vakaBas + m.kopru.map((k) => `${k.katman}.${k.ad} ${k.cozuldu ? 'çözüldü' : 'açık'}`).join(' · '));
      if (m.rozetler.length) console.log('Rozetler: ' + m.rozetler.join(', '));
      return;
    }
    case 'kopru': {
      if (sub === 'indir') {
        const dir = path.join(VERI, 'kopru');
        fs.mkdirSync(dir, { recursive: true });
        const info = await api.kopru();
        for (const f of info.dosyalar) {
          const txt = await api.kopruFile(f);
          fs.writeFileSync(path.join(dir, f), txt);
          // -2: başlık satırı ve CSV sonundaki boş satır veri satırı değildir.
          console.log(`indirildi: veri/kopru/${f} (${fmt(txt.split('\n').length - 2)} satır)`);
        }
        // İndirilen verinin ait olduğu vakayı kaydet; gonder bunu otomatik yollar.
        fs.writeFileSync(path.join(dir, 'vaka.json'), JSON.stringify({ vaka: info.vaka ?? 1 }));
        if (info.toplamVaka > 1) {
          console.log(`Aktif vaka: #${info.vaka}/${info.toplamVaka}${info.vakaBitis ? ` · yeni vaka ${saat(info.vakaBitis)} saatinde açılıyor` : ''}`);
        }
        return;
      }
      if (sub === 'gonder') {
        const [katman, cevap] = rest;
        if (!katman || cevap === undefined) throw new Error('Kullanım: node hackhane.mjs kopru gonder <katman> <cevap>');
        // İndirdiğin verinin vakasını gönder; vaka döndüyse sunucu yeniden indirmeni söyler.
        let vaka;
        try { vaka = JSON.parse(fs.readFileSync(path.join(VERI, 'kopru', 'vaka.json'), 'utf8')).vaka; } catch { /* vaka.json yoksa sunucu aktif vakayı kullanır */ }
        const r = await api.kopruSubmit(Number(katman), cevap.trim(), vaka);
        if (r.dogru) console.log(`Doğru. +${r.puan} puan${r.ilkCozen ? ` (bu katmanı ${r.ilkCozen}. çözen sensin)` : ''}. Bu blok için ${r.bilet} bilet kazandın.`);
        else console.log(`Yanlış. Bu blokta bu katman için ${r.kalanDeneme} deneme hakkın kaldı.`);
        return;
      }
      throw new Error('kopru indir | kopru gonder <katman> <cevap>');
    }
    case 'blok':
    case 'deneme': {
      const practice = cmd === 'deneme';
      if (sub === 'cek') {
        const mp = practice ? await api.practiceMempool() : await api.mempool();
        const dir = path.join(VERI, 'blok');
        fs.mkdirSync(dir, { recursive: true });
        const name = practice ? 'deneme.json' : `mempool-${mp.height}.json`;
        fs.writeFileSync(path.join(dir, name), JSON.stringify(mp, null, 2));
        if (!practice) fs.writeFileSync(path.join(dir, 'son.json'), JSON.stringify(mp, null, 2));
        console.log(`veri/blok/${name} · ${mp.txs.length} işlem · gas limiti ${fmt(mp.gasLimit)}${mp.endsAt ? ` · blok ${saat(mp.endsAt)} saatinde kapanıyor` : ''}`);
        return;
      }
      if (sub === 'gonder') {
        const file = rest[0];
        if (!file) throw new Error('Şablon dosyasını ver: ... gonder sablon.json');
        let body = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(body)) {
          let height;
          if (!practice) {
            const sonYolu = path.join(VERI, 'blok', 'son.json');
            if (!fs.existsSync(sonYolu)) throw new Error('Blok yüksekliği bilinmiyor. Önce: node hackhane.mjs blok cek');
            height = JSON.parse(fs.readFileSync(sonYolu, 'utf8')).height;
          }
          body = { height, txs: body };
        }
        const r = practice ? await api.practiceSubmit(body.txs) : await api.submitBlock(body.height, body.txs);
        if (practice) console.log(`Geçerli. Ücret ${fmt(r.ucret)} · gas ${fmt(r.gas)} (deneme, puan yok)`);
        else console.log(`Geçerli. Ücret ${fmt(r.ucret)} · en iyin ${fmt(r.enIyin)} · bu blokta ${r.katilimci} madenci arasında ${r.siran}. sıradasın`);
        return;
      }
      throw new Error(`${cmd} cek | ${cmd} gonder <dosya.json>`);
    }
    case undefined:
      console.log(help);
      return;
    default:
      throw new Error(`Bilinmeyen komut: ${cmd}\n${help}`);
  }
}

main().catch((e) => { console.error('Hata: ' + e.message); process.exit(1); });
