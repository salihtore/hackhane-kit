# Hackhane Kazı Kiti

Hackhane, yapay zekâ araçlarını ne kadar iyi kullandığını gösterdiğin bireysel bir hack gecesidir. Bu gecenin oyunu **Kazı**: gece bir blok zinciri gibi işler, sen bir madencisin ve bu repo senin aracın.

Yapay zekâ kullanmak serbest değil, beklenen bir şeydir. Ölçülen şey, araçlarını ne kadar iyi kullandığındır: görevi doğru parçalara ayırmak, yapay zekânın yanlışını yakalamak, büyük veriyle başa çıkmak, hızlı olmak ve birden fazla aracı birlikte kullanmak.

## Gecenin kuralları

- Oyun bireyseldir. Herkes kendi adına kazar.
- Her katılımcının verisi kendisine özel üretilir. Cevap paylaşmak işe yaramaz.
- Gece 15 dakikalık bloklara bölünür. Her blok kapanışında perdede bir çekiliş yapılır.
- Sunucuya ya da başka bir katılımcıya yönelik her türlü saldırı diskalifiye sebebidir.
- Son 60 dakikada puan tablosu kararır. Sonuçlar finalde açıklanır.

## Hızlı başlangıç

Gereksinim: Node.js 18 ya da üzeri. Başka bir paket kurmana gerek yok.

```bash
git clone https://github.com/Team1-Turkiye/hackhane-kit.git
cd hackhane-kit
node hackhane.mjs sunucu https://hackhane-server-production.up.railway.app
node hackhane.mjs kayit <takma-adin> --cuzdan 0x...   # cüzdan isteğe bağlı, AVAX ödülü için
node hackhane.mjs durum
```

Kayıt olduğunda token `.hackhane.json` dosyasına yazılır. Bu dosyayı kimseyle paylaşma ve repoya ekleme.

## Yol haritası

Bu aşamalar seni ısınmadan ustalığa taşır. Sırayla ilerlemek zorunda değilsin, ama önerilen yol budur.

1. **Kurulum.** Sunucuya bağlan, kayıt ol, `durum` komutunun çalıştığını gör.
2. **Deneme bloğu.** `node hackhane.mjs deneme cek` ile puansız bir mempool indir. `ornekler/acgozlu-madenci.mjs deneme` ile ilk şablonunu gönder. Kurulumun hazır.
3. **Kırık Köprü'ye gir.** `node hackhane.mjs kopru indir` ile kişisel dosyalarını indir. [MADENLER.md](MADENLER.md) içindeki görevi oku ve ilk katmanı çöz.
4. **Kendi madencini yaz.** Örnek madenci bilerek zayıf yazıldı. Onu geçen bir madenci kur ve her blokta otomatik çalıştır.
5. **Derine in.** Kırık Köprü'nün tuzak ve çekirdek katmanlarına geç. Bu katmanlarda yapay zekânın ilk cevabına güvenmek seni yanıltır.
6. **Strateji.** Zamanını iki maden arasında nasıl paylaşacağına sen karar ver. Son iki saatin blokları iki kat değerlidir.

## Puanlama

| Kaynak | Puan |
| --- | --- |
| Kırık Köprü 1. katman (Yüzey) | 100 |
| Kırık Köprü 2. katman (Derinlik) | 200 |
| Kırık Köprü 3. katman (Tuzak) | 300 |
| Kırık Köprü 4. katman (Çekirdek) | 400 |
| Kırık Köprü: bir katmanı ilk çözen üç kişi | +50, +30, +20 |
| Blok Madeni, her blokta sıralamaya göre | 10 ile 100 arası (son iki saatte iki kat) |
| Blok çekilişi kazananı | 100 (son iki saatte 200) |

Katman açılma sırası ve deneme hakları için bkz. [MADENLER.md](MADENLER.md).

**Çekiliş biletleri.** Her blok kapanışında bilet sahipleri arasında bir çekiliş yapılır. Bilet kazanmanın iki yolu vardır:

- O bloğun Blok Madeni sıralamasında ilk %10'a girersen 5, ilk %30'a girersen 3, eşiği geçen bir şablon gönderirsen 1 bilet.
- O blokta Kırık Köprü'nün bir katmanını çözersen katman numarası kadar bilet (3. katman 3 bilet).

Çekiliş, blok verisinden üretilen bir hash ile yapılır ve perdede gösterilir. Şans her blokta rol oynar; gece boyunca ise beceri belirleyici olur.

## Komutlar

| Komut | Ne yapar |
| --- | --- |
| `node hackhane.mjs sunucu <adres>` | Etkinlik sunucusunu ayarlar |
| `node hackhane.mjs kayit <takma-ad> [--cuzdan 0x...]` | Kayıt olur |
| `node hackhane.mjs durum` | Puanını, sıranı ve blok saatini gösterir |
| `node hackhane.mjs kopru indir` | Kırık Köprü dosyalarını `veri/kopru/` altına indirir |
| `node hackhane.mjs kopru gonder <katman> <cevap>` | Bir katmanın cevabını gönderir |
| `node hackhane.mjs blok cek` | Şu anki bloğun mempool'unu `veri/blok/` altına kaydeder |
| `node hackhane.mjs blok gonder <dosya.json>` | Blok şablonunu gönderir |
| `node hackhane.mjs deneme cek` / `deneme gonder <dosya.json>` | Puansız deneme |

Kendi kodundan doğrudan çağırmak için `lib/hackhane.js` istemcisini kullanabilirsin:

```js
import { hackhane } from './lib/hackhane.js';
const mp = await hackhane.mempool();
const sonuc = await hackhane.submitBlock(mp.height, ['b12_a1b2c3', '...']);
```

## Gece sonunda

Herkes sıralamasını, rozetlerini ve katılım sertifikasını alır. Sıralamada ilk beşe girenler perdede madencilerini nasıl kurduklarını kısaca gösterir.

Rozetler: **Tuzak Avcısı** (3. katman), **Usta Madenci** (4. katman), **Şimşek** (bir katmanı ilk çözen), **Blok Kazıcı** (bir çekiliş kazanan), **Rekortmen** (bir blokta en yüksek ücreti toplayan).
