// Kırık Köprü otomatik döngüsü: vaka değişince indir, çöz, çözülmemiş katmanları gönder.
//   node kopru-otomatik.mjs
// Vaka sınırında (sunucu saatiyle) 250 ms'de bir sorgular; ilk çözen bonusu için hız önemli.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { hackhane } from './lib/hackhane.js';
import { solve } from './kopru-coz.mjs';
import { senkron, sunucuNow, tazele } from './saat.mjs';

const DIR = path.resolve('veri/kopru');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toLocaleTimeString('tr-TR') + '.' + String(Date.now() % 1000).padStart(3, '0');
const log = (...a) => console.log(now(), ...a);
const yanlis = new Set(); // "vaka:katman": yanlış çıktı, elle incelenecek
const cozuldu = new Set(); // "vaka:katman"
// Bilet stratejisi: vaka açılışındaki blokta herkes köprüyü çözdüğü için bilet havuzu ~5 kat şişiyor
// (ör. 514'e karşı ~105). İlk çözen bonusu yoksa 2-4. katmanları vakanın :30 bloğuna erteleriz.
const ERTELE_MS = 30 * 60000;
const yaris = new Set();       // vaka: 1. katmanda ilk-3'e girdik, bonus yarışındayız -> erteleme yok
const vakaBas = new Map();     // vaka -> vakanın başladığı sunucu zamanı
const caprazFark = new Map();  // vaka -> çapraz kontrolde uyuşmayan katmanlar (Set)
const ertelemeLog = new Set();
const vakaYasi = (v) => sunucuNow() - (vakaBas.get(v) ?? (vakaBitis - 3600000));
const gonderilebilir = (v, k) => k === 1 || yaris.has(v) || vakaYasi(v) >= ERTELE_MS;
let vakaBitis = 0, isinan = 0, hataArt = 0;
const hataBekle = () => Math.min(15000, 1000 * 2 ** Math.min(hataArt, 4)); // 1,2,4,8,15 sn
// Isıtma: fetch boşta bağlantıyı ~4 sn'de kapatıyor. Vaka sınırından önce 3 paralel bağlantıyı sıcak tut
// ki 3 dosya indirmesi soğuk TLS el sıkışması ödemesin.
const isit = () => { hackhane.kopru().catch(() => {}); };

const yerelVaka = () => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'vaka.json'), 'utf8')).vaka; } catch { return undefined; } };

// Sunucu kuyruğu yavaşsa aynı dosyanın ek kopyalarını kademeli iste (1,5 sn ve 4 sn'de); ilk ineni al.
function kademeliIndir(f) {
  return new Promise((resolve, reject) => {
    let bitti = false, bekleyen = 0, sonHata = null;
    const timers = [];
    const dene = () => {
      if (bitti) return;
      bekleyen++;
      hackhane.kopruFile(f).then((t) => {
        if (!bitti && typeof t === 'string' && t.length > 0) { bitti = true; timers.forEach(clearTimeout); resolve(t); }
      }, (e) => { sonHata = e; }).finally(() => {
        bekleyen--;
        if (!bitti && bekleyen === 0 && timers.every((x) => x.ran)) { bitti = true; reject(sonHata || new Error('indirme başarısız: ' + f)); }
      });
    };
    dene();
    for (const ms of [1500, 4000]) { const t = setTimeout(() => { t.ran = true; dene(); }, ms); timers.push(t); }
  });
}

async function indir(info) {
  const v = info.vaka ?? 1;
  const txts = await Promise.all(info.dosyalar.map((f) => kademeliIndir(f)));
  const arsiv = path.resolve(`veri/kopru-vaka-${v}`);
  fs.mkdirSync(arsiv, { recursive: true }); fs.mkdirSync(DIR, { recursive: true });
  info.dosyalar.forEach((f, i) => { fs.writeFileSync(path.join(DIR, f), txts[i]); fs.writeFileSync(path.join(arsiv, f), txts[i]); });
  fs.writeFileSync(path.join(DIR, 'vaka.json'), JSON.stringify({ vaka: v }));
  if (info.vakaBitis) vakaBitis = info.vakaBitis;
  return v;
}

// Bağımsız çözücüyle (kopru_capraz.py) çapraz kontrol; gönderimi geciktirmez.
const kontrolEdilen = new Set();
function caprazKontrol(vaka, out) {
  if (kontrolEdilen.has(vaka)) return; kontrolEdilen.add(vaka);
  execFile('python', ['kopru_capraz.py', path.resolve(`veri/kopru-vaka-${vaka}`)], { encoding: 'utf8', timeout: 60000 }, (err, stdout) => {
    if (err) { log(`UYARI vaka #${vaka} çapraz kontrol çalışmadı: ${err.message}`); return; }
    try {
      const c = JSON.parse(stdout.trim().split('\n').pop());
      const fark = [1, 2, 3, 4].filter((k) => String(c[k]).toLowerCase() !== String(out[k]).toLowerCase());
      caprazFark.set(vaka, new Set(fark));
      if (fark.length) log(`UYARI vaka #${vaka} çapraz kontrol UYUŞMAZLIK katman ${fark.join(',')}: biz ${JSON.stringify(fark.map((k) => out[k]))} / bağımsız ${JSON.stringify(fark.map((k) => c[k]))} · notlar ${JSON.stringify(c.notes)}`);
      else log(`vaka #${vaka} çapraz kontrol: 4 katman uyuşuyor`);
    } catch (e) { log(`UYARI vaka #${vaka} çapraz kontrol çıktısı okunamadı: ${e.message}`); }
  });
}

async function cozVeGonder(vaka, katmanlar, t0) {
  // veri/kopru-elle.txt içindeki vakalar elle yönetilir: otomatik gönderim yok.
  try { if (fs.readFileSync("veri/kopru-elle.txt", "utf8").split(/\s+/).includes(String(vaka))) { log(`vaka #${vaka}: elle yönetiliyor, otomatik gönderim atlandı`); return; } } catch {}
  let out = solve(DIR);
  setTimeout(() => caprazKontrol(vaka, out), 0);
  log(`vaka #${vaka} çözüm (+${Date.now() - t0}ms):`, JSON.stringify({ 1: out[1], 2: out[2], 3: out[3], 4: out[4] }), JSON.stringify(out.info), 'notlar:', JSON.stringify(out.notlar));
  if (out.uyarilar.length) log(`UYARI vaka #${vaka}:`, out.uyarilar.join(' | '));
  for (const k of [...katmanlar].sort((a, b) => a - b)) {
    const key = `${vaka}:${k}`;
    if (cozuldu.has(key) || yanlis.has(key)) continue;
    if (!out[k]) { log(`UYARI vaka #${vaka} katman ${k}: cevap boş`); continue; }
    if (false && !gonderilebilir(vaka, k)) { // 30 dk vakalar: erteleme KAPALI
      if (!ertelemeLog.has(vaka)) { ertelemeLog.add(vaka); log(`vaka #${vaka}: ilk çözen bonusu yok -> katman ${k}+ sakin :30 bloğuna ertelendi (bilet havuzu küçük)`); }
      break; // katmanlar sırayla: sonrakiler de bekler
    }
    // Ertelenmiş gönderimde çapraz kontrol uyuşmazsa otomatik gönderme.
    // 4. katman her vakada yeni tanım: otomatik gönderilmez (duyuruya göre elle).
    if (k === 4) { log(`vaka #${vaka} katman 4: otomatik gönderilmedi (tanım vakaya göre değişiyor) — elle gönder`); break; }
    // Python çapraz kontrol eski kurallarla: KARA PARA 2.0'da gönderimi engellemez.
    if (false && !yaris.has(vaka) && k > 1 && caprazFark.get(vaka)?.has(k)) {
      yanlis.add(key); log(`UYARI vaka #${vaka} katman ${k}: çapraz kontrol uyuşmadığı için gönderilmedi — elle incele`); break;
    }
    const gonder = async (cevap) => {
      let rr;
      try { rr = await hackhane.kopruSubmit(k, cevap, vaka); }
      catch (e) { log(`HAM vaka #${vaka} katman ${k} cevap ${cevap} -> HTTP ${e.status ?? "?"} ${JSON.stringify(e.data ?? e.message)}`); throw e; }
      log(`HAM vaka #${vaka} katman ${k} cevap ${cevap} -> HTTP 200 ${JSON.stringify(rr)}`);
      return rr;
    };
    let r = await gonder(out[k]);
    // Yeni kural reddedilirse 2. denemede yazılı ESKİ kural (yalnız farklıysa). 3. hak kullanıcıya sorulur.
    const yedek = out.eski?.[k];
    if (!r.dogru && yedek && yedek !== out[k] && r.kalanDeneme > 1) {
      log(`vaka #${vaka} katman ${k}: yeni kural (${out[k]}) reddedildi -> eski kural yedeği gönderiliyor: ${yedek}`);
      out = { ...out, [k]: yedek };
      r = await gonder(yedek);
    }
    if (r.dogru) {
      cozuldu.add(key);
      if (k === 1 && r.ilkCozen) yaris.add(vaka);
      log(`vaka #${vaka} katman ${k}: DOĞRU +${r.puan}${r.ilkCozen ? ` (${r.ilkCozen}. çözen)` : ''} · ${r.bilet} bilet · +${Date.now() - t0}ms · vaka yaşı ${Math.round(vakaYasi(vaka) / 1000)} sn`);
    } else { yanlis.add(key); log(`vaka #${vaka} katman ${k}: YANLIŞ (${out[k]}), kalan ${r.kalanDeneme} — elle incele (son hak kullanıcıya sorulacak)`); break; }
  }
}

// Vaka sınırında sınırlı paralel sorgu: yeni vakayı hızlı yakala, sunucu zorlanınca (5xx/429) dur.
// En fazla 3 eşzamanlı, ~110 ms arayla, 24 istek bütçeli. İlk çözen bonusu için.
function vakaPatlama(sonTarih) {
  return new Promise((resolve) => {
    let bitti = false, ucusta = 0, gonderilen = 0, soguk = false;
    const MAXC = 3, ARALIK = 110, BUTCE = 24;
    const bit = (r) => { if (!bitti) { bitti = true; resolve(r); } };
    const tick = () => {
      if (bitti) return;
      if (soguk) return bit({ info: null, soguk: true, gonderilen });
      if (sunucuNow() > sonTarih || gonderilen >= BUTCE) return bit({ info: null, gonderilen });
      if (ucusta < MAXC) {
        ucusta++; gonderilen++;
        hackhane.kopru().then((info) => {
          ucusta--;
          if ((info.vaka ?? 1) !== yerelVaka()) bit({ info, gonderilen });
        }).catch((e) => { ucusta--; if (!e.status || e.status >= 500 || e.status === 429) soguk = true; });
      }
      setTimeout(tick, ARALIK);
    };
    tick();
  });
}

const s0 = await senkron().catch(() => ({ off: 0, rtt: -1 }));
log(`saat senkron: sunucu-yerel ${Math.round(s0.off)} ms`);

for (;;) {
  let k = vakaBitis ? sunucuNow() - vakaBitis : -Infinity; // vaka sınırına göre konum
  // Sınır anında CPU madencinin: köprü vaka işine sınırdan 2 sn SONRA başlar (köprüde ms yarışı yok).
  if (k > -1500 && k <= 2000) { await sleep(Math.max(5, vakaBitis + 2000 - sunucuNow() + 5)); continue; }
  try {
    if (k > -500 && k < 60000) {
      // Sınır penceresi: sunucu sağlıklıysa nazik patlama, değilse tekil sorgu.
      let info;
      if (hataArt === 0 && k > -500 && k < 10000) {
        const r = await vakaPatlama(vakaBitis + 10000);
        if (r.soguk) { hataArt++; log(`sunucu zorlanıyor, vaka patlaması durdu (${r.gonderilen} istek) — ${Math.round(hataBekle()/1000)} sn bekle`); await sleep(hataBekle()); continue; }
        info = r.info ?? await hackhane.kopru();
      } else {
        info = await hackhane.kopru();
      }
      if ((info.vaka ?? 1) !== yerelVaka()) {
        const t0 = Date.now(), sinir = vakaBitis;
        const v = await indir(info);
        if (sinir) vakaBas.set(v, sinir);
        log(`vaka #${v} indirildi (+${Date.now() - t0}ms, sınırdan ${Math.round(sunucuNow() - sinir)} ms sonra)`);
        await cozVeGonder(v, [1, 2, 3, 4], t0);
        // 4. katman aday motoru: tüm aday satırlarını hazırla (duyuru gelince doğru satır elle gönderilir).
        execFile('python3', ['aday.py', path.resolve(`veri/kopru-vaka-${v}`)], { encoding: 'utf8', timeout: 60000 }, (err, out) => {
          const dosya = `veri/kopru-vaka-${v}/adaylar.txt`;
          try { fs.writeFileSync(dosya, err ? String(err) : out); } catch {}
          log(`vaka #${v} 4. katman adayları hazır (+${Date.now() - t0}ms): ${dosya}${err ? ' HATA ' + err.message : ''}`);
        });
      }
    } else {
      const me = await hackhane.me();
      if (me.vakaBitis) vakaBitis = me.vakaBitis;
      if (me.phase === 'bitti') { log('Kazı bitti.'); break; }
      for (const kk of me.kopru) if (kk.cozuldu) cozuldu.add(`${me.vaka}:${kk.katman}`);
      const acik = me.kopru.filter((x) => !x.cozuldu && !yanlis.has(`${me.vaka}:${x.katman}`)).map((x) => x.katman).sort();
      if (me.phase === 'kazi' && acik.length) {
        const t0 = Date.now();
        if (yerelVaka() !== me.vaka) {
          const info = await hackhane.kopru();
          if ((info.vaka ?? 1) === me.vaka) { await indir(info); log(`vaka #${me.vaka} indirildi`); }
        }
        const hazir = acik.filter((k) => gonderilebilir(me.vaka, k));
        if (yerelVaka() === me.vaka && hazir.length) await cozVeGonder(me.vaka, hazir, t0);
      }
      await tazele();
    }
    hataArt = 0;
  } catch (e) {
    hataArt++;
    log('hata:', e.message, `— ${Math.round(hataBekle() / 1000)} sn bekle`);
    await sleep(hataBekle());
    continue;
  }
  k = vakaBitis ? sunucuNow() - vakaBitis : -Infinity;
  if (k > -500 && k < 60000) await sleep(400);
  else if (k <= -500) {
    if (-k > 2600) await sleep(Math.max(50, Math.min(15000, -k - 2500)));
    else {
      // Sınırdan ~1,5 sn önce 1 bağlantı ısıt, sonra sık sorgu penceresine kadar uyu.
      await sleep(Math.max(0, (vakaBitis + 2000) - sunucuNow()));
    }
  }
  else await sleep(15000);
}
