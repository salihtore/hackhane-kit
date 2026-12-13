# Hackhane #02 · Fırat: Kazı çözümü

Bu repo, [Hackhane Kazı Kiti](https://github.com/Team1-Turkiye/hackhane-kit) üzerine 12–13 Aralık 2026 hack gecesi için kurduğum madenci ve Kırık Köprü çözücüsüdür. Gece boyunca bir bulut sunucusunda kendi başına çalıştı: her 15 dakikada blok çözüp gönderdi, her yeni Kırık Köprü vakasını indirip çözdü.

**Sonuç: 55 katılımcı içinde 22. sıra, 9367 puan.** Rozetler: Tuzak Avcısı, Usta Madenci, Kâşif, Şimşek (vaka #8'de 4. katmanı ilk çözen).

Oyunun kuralları ve görev tanımları için kitin kendi belgesine bakın: [MADENLER.md](MADENLER.md).

## Mimari

```
bekci.mjs ── madenci.mjs ── bnb.mjs (ana iş parçacığı, hızlı aşama)
   │              ├──────── bnb-isci.mjs (işçi iş parçacığı, uzun aşama)
   │              ├──────── kesin.py + kesin2.py (HiGHS yedeği, ayrı süreçler)
   │              └──────── saat.mjs (sunucu saati)
   ├──────── kopru-otomatik.mjs ── kopru-coz.mjs (1–3. katman)
   │                          └── aday.py (4. katman adayları)
   └──────── (gözlem) gozlem.mjs, duyuru-izle.mjs
```

- **bekci.mjs** madenciyi ve köprü sürecini başlatır, çökünce 2 sn içinde yeniden başlatır, kazı bitince kapatır. `veri/rol.txt` hangi işin bu makinede çalışacağını belirler (`ikisi`, `madenci`, `kopru`, `yok`). Aynı token iki makinede aynı işi yapmasın diye var.
- Sunucuda (DigitalOcean, 2 vCPU, Frankfurt) cron ile her dakika bekçinin ayakta olduğu kontrol edildi.

## Blok Madeni

Görev: ~300 işlemlik mempool'dan gas limitine sığan, gönderen başına nonce öneki kuralına ve "aynı çakışma etiketinden en fazla bir işlem" kuralına uyan en yüksek ücretli kümeyi seçmek. Aynı ücreti önce gönderen öne geçtiği için iş hem kesin optimum hem de milisaniye yarışı.

### Çözüm hattı

1. Blok gelir gelmez mempool **işçi iş parçacığına** 3000 ms süreyle gönderilir, aynı anda ana iş parçacığı **25 ms** sınırla çözer (2 vCPU: biri ana, biri işçi).
2. Hızlı çözüm hemen gönderilir. Optimal kanıtlandıysa işçinin sonucu yok sayılır.
3. Kanıtlanmadıysa işçinin bulduğu daha iyi çözüm de gönderilir (blok başına 20 hak var, en iyisi sayılır).
4. İşçi 150 ms içinde kanıtlayamazsa ve sınırdan 1 sn geçtiyse HiGHS (`kesin.py` scipy, `kesin2.py` highspy + başlangıç çözümü) yedek olarak yarışır.

`bnb.mjs`: çakışmaları Lagrange çarpanlarıyla gevşeten, zincir önek zarfı + kesirli sırt çantası sınırıyla dal-sınır yapan kesin çözücü. 18 gerçek mempool üzerinde (2 vCPU sunucu, paralel akış) optimum hazır olma süresi 4–160 ms, en zor blokta 487 ms. Eski akış (sezgisel + HiGHS) 100–270 ms sürüyordu.

Süre sınırı yeniden başlatmadan değiştirilebilir: `veri/bnb-ms.txt` > `BNB_MS` ortam değişkeni > 25.

### Ağ tarafı

- **Saat:** `/api/state` içindeki `now` alanı önbellekten ~1 sn eski gelebiliyor. `saat.mjs` sunucu saatini bunun yerine `Date` başlığının saniye geçişlerinden ölçer (50 ölçüm, ±~90 ms).
- **Yoklama:** Sınırdan ~290 ms önce başlar; sınıra 300 ms'den fazla varken 50 ms, sonra 10 ms arayla; en fazla 4 eşzamanlı istek. Yeni blok gelince uçuştaki istekler iptal edilir. Sunucu 5xx/429 dönerse yoklama hemen durur.
- **Gönderim:** Ayrı bir keep-alive havuzundaki 2 bağlantı yalnızca gönderime ayrılır ve sınırdan önce ısıtılır; yoklama trafiği gönderimi bekletmez.
- **Sınır anında CPU:** Isınma, HiGHS ve köprü işleri sınırın ±1–2 sn'si dışına alındı. `sinir-cpu.py` her :00/:30 sınırında hangi sürecin CPU harcadığını ölçer.

Son blokta (#27) ölçülen akış: mempool sınırdan +178 ms sonra alındı, çözüm 12 ms, gönderim sınırdan +192 ms'de çıktı, cevap 101 ms. Kalan gecikmenin çoğu ağ: sunucuya bağlantı 10 ms (Railway Amsterdam ucu) ama ilk bayt ~135 ms, yani uygulama sunucusu uzakta.

## Kırık Köprü

`kopru-otomatik.mjs` vaka sınırından 2 sn sonra dosyaları indirir (yarım indirmelere karşı 1,5 ve 4 sn'de yedek kopya ister), `kopru-coz.mjs` ile 1–3. katmanları çözüp gönderir, her gönderimin sunucu cevabını ham haliyle loglar.

Gece 02:00'de kurallar değişti ("KARA PARA 2.0", vakalar 30 dakikaya indi). Değişiklik `/api/state` içindeki `announcement` alanında yayımlandı:

| Katman | İlk kural | KARA PARA 2.0 (vaka #7–#9) |
| --- | --- | --- |
| 1 | Zamanında basılmayan transfer sayısı | Yanlış cüzdana giden basım sayısı: kilit kaydındaki `from`'dan farklı alıcıya yapılan basım + kilit karşılığı olmayan basım |
| 2 | Mükerrer basımların toplamı | En çok fazladan alan 3 yardımcı cüzdanın toplamı |
| 3 | Eksik basım toplamı | Değişmedi |
| 4 | Fazladan basımın oranlı izlemede biriktiği cüzdan | Her vakada kanalda yeniden tanımlandı (aşağıda) |

`kopru-coz.mjs` yeni kuralları uygular; eski kural sonuçlarını da `eski` alanında döndürür. Yeni kural reddedilirse 2. denemede eski kural otomatik gönderilir, 3. hak elle kullanılır.

4. katman vakadan vakaya değiştiği için otomatik gönderilmez. `aday.py` vaka açılınca bütün olası yorumları (zincirin başı, en çok kirli alan, ara hub, borsaya en çok aktaran, en çok farklı kirli kaynaktan alan…) ilk 3 cüzdanla `adaylar.txt` dosyasına yazar; duyuru gelince doğru satır seçilip `kopru-ham.mjs` ile gönderilir. Sunucunun kabul ettiği yorumlar:

| Vaka | Duyuru | Kabul edilen yorum |
| --- | --- | --- |
| #8 | BORSA KAPISI: kirli parayı en çok borsaya aktaran | Kirli/temiz ayırmadan borsaya (en çok gelen + en çok farklı gönderenli cüzdan) **toplam** en çok aktaran |
| #9 | İKİNCİ HUB: 2. en büyük ara toplayıcı | Son durak (kirli parayı tutan) hariç, kirli parayı toplayıp ileri gönderen hub'ların 2. büyüğü |

## Kurulum

```bash
node hackhane.mjs sunucu https://hackhane-server-production.up.railway.app
node hackhane.mjs kayit <takma-ad> --cuzdan 0x...     # token .hackhane.json'a yazılır, paylaşma
HACKHANE_HOST=root@<ip> bash dagit.sh                 # sunucuya Node 20, scipy, highspy kurar ve dosyaları kopyalar
ssh root@<ip> 'cd hackhane && tmux new -d -s hh node bekci.mjs'
```

Yerelde çalıştırmak için `node bekci.mjs` yeterli (Windows'ta bilgisayarın uykuya geçmesini de engeller).

## Dosyalar

| Dosya | İş |
| --- | --- |
| `madenci.mjs` | Blok yoklama, çözüm hattı, gönderim, ayrıntılı aşama logu (`veri/madenci.log`, `veri/yoklama-N.json`) |
| `bnb.mjs`, `bnb-isci.mjs` | Kesin dal-sınır çözücü ve işçi iş parçacığı |
| `kesin.py`, `kesin2.py` | HiGHS MILP yedekleri (`--sunucu` modunda sürekli açık) |
| `saat.mjs` | Sunucu saati senkronu |
| `kopru-otomatik.mjs`, `kopru-coz.mjs` | Köprü vakalarını izleme, indirme, çözme, gönderme |
| `kopru-coz.eski.mjs` | Köprü çözücünün 02:00 öncesi kurallarla çalışan hali |
| `kopru_capraz.py` | Bağımsız çapraz kontrol (ilk kurallarla) |
| `aday.py` | 4. katman aday motoru |
| `kopru-ham.mjs` | Elle köprü gönderimi, ham cevap `veri/kopru-ham.log`'a |
| `bekci.mjs`, `gozlem.mjs`, `duyuru-izle.mjs` | Süreç yönetimi, durum anlık görüntüleri, duyuru izleme |
| `dagit.sh`, `dosya-kontrol.sh`, `sinir-cpu.py` | Sunucuya kurulum, vaka dosyası değişim kontrolü, sınır anı CPU ölçümü |
| `hackhane.mjs`, `lib/hackhane.js`, `ornekler/` | Kitin orijinal komut satırı aracı, istemcisi ve örnek madencisi |

## Dersler

- **Sunucunun duyuru alanını baştan izleyin.** `gozlem.mjs` duyuru değişikliğini logluyordu ama o logu kimse okumadı; vaka #7 bu yüzden 0 puanla geçti.
- **Strateji varsayımlarını kurallara bağlamayın.** Bilet havuzu küçük diye 2–4. katmanları :30 bloğuna erteliyorduk; vakalar 30 dakikaya inince vaka #6'nın bu katmanları kaçtı.
- **Sunucunun verdiği saate körü körüne güvenmeyin.** Önbellekten gelen saat yüzünden yoklamaya gece boyunca 0,3–1 sn geç başladık; blok puanlarındaki farkın büyük kısmı buradan.
- **Ücret sırası zaman sırası değildir.** Gönderim cevabındaki "sıra 1/N" yalnızca ücrete göre; aynı optimumu gönderen herkes 1. görünür, puanı gönderim zamanı belirler.
- **ssh içinde iç içe heredoc yazmayın.** Bir tırnak hatası komutun yarısını yerel makinede çalıştırdı; betikleri dosya olarak yazıp kopyalamak daha güvenli.

## Lisans

Kitin lisansı: [LICENSE](LICENSE).
