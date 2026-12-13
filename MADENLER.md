# Madenler

Bu gece iki maden açık. Kırık Köprü derin ve kişiye özel bir veri madenidir; Blok Madeni ise her 15 dakikada yenilenen, sonu olmayan bir optimizasyon yarışıdır.

---

## Kırık Köprü

İki zincir arasında bir köprü var. Kullanıcılar A zincirinde token kilitler, köprü aynı miktarı B zincirinde basar. Gece boyunca köprüde hatalar oluştu: bazı transferler hiç basılmadı, bazıları birden fazla basıldı, bazılarında eksik miktar basıldı ve fazladan basılan tokenler B zincirinde el değiştirdi. Görevin, neyin ne kadar kaybolduğunu bulmak.

Dosyaları indir: `node hackhane.mjs kopru indir`

### Dosyalar

**`kilit.csv`**: A zincirindeki kilitleme kayıtları.

| Sütun | Açıklama |
| --- | --- |
| `transfer_id` | Transferin kimliği. Her kilit kaydında tektir. |
| `from` | Kilitleyen adres |
| `amount_wei` | Kilitlenen miktar, en küçük birimde. A zinciri 18 ondalık basamak kullanır. |
| `timestamp` | Kilitleme zamanı, ISO 8601 |

**`basim.csv`**: B zincirindeki basım kayıtları.

| Sütun | Açıklama |
| --- | --- |
| `transfer_id` | Basımın ait olduğu transfer kimliği |
| `to` | Tokenlerin basıldığı adres |
| `amount` | Basılan miktar, en küçük birimde. B zinciri 6 ondalık basamak kullanır. |
| `timestamp` | Basım zamanı, ISO 8601 |

**`b-zinciri-transferler.csv`**: B zinciri içindeki transferler (`from`, `to`, `amount`, `timestamp`). Miktarlar 6 ondalık basamaklı en küçük birimdedir.

### Köprünün kuralları

- Köprü, kilitlenen miktarı B zincirinin 6 ondalık basamağına **aşağı yuvarlayarak** basar. Beklenen basım miktarı: `amount_wei / 10^12`, tam sayı bölmesi. Yuvarlamadan doğan fark eksik basım değildir.
- Bir transfer, kilitlendikten sonra en geç 60 dakika içinde basılmalıdır.

### Katmanlar

Katmanlar sırayla açılır. Her katman için her blokta 3 deneme hakkın vardır.

#### 1. Yüzey (100 puan)

Kaç transfer zamanında basılmadı? Zamanında basılmayan transfer: kilit kaydı olup hiç basılmamış ya da ilk basımı kilitlemeden 60 dakikadan daha geç yapılmış transferdir.
Cevap biçimi: tam sayı. Örnek: `87`

#### 2. Derinlik (200 puan)

Aynı transfer kimliğiyle birden fazla kez basılan transferlerde, ilk basımdan sonraki basımların toplam miktarı kaç tokendir? "İlk basım", o transfer kimliği için `timestamp`'i en eski olan basım kaydıdır; eşit timestamp durumunda `basim.csv` içindeki satır sırası esas alınır.
Cevap biçimi: token cinsinden, nokta ile en fazla 6 ondalık. Örnek: `12345.678901`

#### 3. Tuzak (300 puan)

Yalnızca bir kez basılmış transferlerde basılan miktar beklenenden azsa, aradaki fark eksik basımdır. Toplam eksik basım kaç tokendir?
Cevap biçimi: token cinsinden, nokta ile en fazla 6 ondalık.

#### 4. Çekirdek (400 puan)

Fazladan basılan tokenler, yani aynı transfer kimliğiyle yapılan ikinci ve sonraki basımlar ile kilit kaydında karşılığı olmayan basımlar, B zincirinde el değiştirdi. Bu tokenlerin en büyük kısmı sonunda hangi cüzdanda toplandı?

Takip kuralı: fazladan basılan tokenlerin ilk gittiği cüzdandan başlayarak `b-zinciri-transferler.csv` üzerindeki transferler izlenir. Bir cüzdan elindeki bakiyeyi başka bir adrese gönderdiğinde, fazladan kaynaklı kısım da aynı oranda o adrese taşınmış sayılır (oranlı izleme). Tokenler bu şekilde birden fazla adım dolaşabilir; cevap, bu izlemenin sonunda en çok fazladan kaynaklı bakiyeyi elinde tutan cüzdandır.
Cevap biçimi: cüzdan adresi. Örnek: `0x3f...`

Gönder: `node hackhane.mjs kopru gonder <katman> <cevap>`

### Yuvarlanan vakalar

Kırık Köprü tek seferlik değildir. Sunucu belirli aralıklarla (etkinlikte saatte bir) **yeni bir vaka** açar: taze veri, katmanlar sıfırlanır ve ilk-çözen yarışı yeniden başlar. Her vakayı ayrı çözerek tekrar puan ve bilet kazanırsın; birden çok vakada Çekirdek'e ulaşmak "Kâşif" rozetini verir.

- Aktif vakayı `node hackhane.mjs durum` ile görürsün (Vaka #n/N ve yeni vakanın açılma saati).
- Yeni vaka açıldığında **dosyaları yeniden indir** (`node hackhane.mjs kopru indir`) ve yeniden çöz; eski verinin cevapları yeni vakada geçmez.
- `kopru indir`, indirdiğin verinin vaka numarasını `veri/kopru/vaka.json` içine kaydeder; `kopru gonder` bunu otomatik yollar. Vaka döndükten sonra eski cevabı gönderirsen sunucu seni uyarır.

Kendi çözücünü yazarken bunu bir döngü olarak kur: durumu izle, vaka değişinde indir-ve-çöz, cevapları gönder. Blok Madeni gibi, en iyi strateji bir kez çözücü yazıp her vakaya otomatik uygulamaktır. `EPOCH_MINUTES=0` iken tek vaka vardır ve bu bölüm geçerli değildir — kit yine aynı şekilde çalışır.

---

## Blok Madeni

Her blokta sunucu herkese aynı mempool'u yayımlar. Görevin, kurallara uyan ve toplamda en yüksek ücreti getiren blok şablonunu kurmak. Skorun bilinen bir üst sınırı yoktur; gece boyunca her blokta yeni bir mempool gelir.

Mempool'u çek: `node hackhane.mjs blok cek`

### Mempool biçimi

```json
{
  "height": 12,
  "gasLimit": 20192038,
  "endsAt": 1765569600000,
  "esik": 594000000,
  "txs": [
    { "id": "b12_a1b2c3", "sender": "0x...", "nonce": 41, "gas": 21000, "fee": 840000, "conflict": null },
    { "id": "b12_d4e5f6", "sender": "0x...", "nonce": 42, "gas": 154000, "fee": 3080000, "conflict": "arb_7" }
  ]
}
```

### Kurallar

1. **Gas limiti.** Seçilen işlemlerin `gas` toplamı `gasLimit` değerini aşamaz.
2. **Nonce sırası.** Bir gönderenin işlemlerinden seçtiklerin, o gönderenin mempool'daki en küçük nonce'undan başlayan kesintisiz bir dizi olmalı. 41 ve 43'ü seçip 42'yi atlayamazsın.
3. **Çakışmalar.** Aynı `conflict` etiketini taşıyan işlemlerden en fazla biri bloğa girebilir.
4. **Skor.** Seçilen işlemlerin `fee` toplamı.
5. **Eşik.** Mempool'daki `esik` değeri, örnek madencinin bu bloktaki skorunun %80'idir. Eşiğin altındaki şablonlar kabul edilmez; puan ve bilet yalnızca eşiği geçen şablonlara verilir.

### Gönderim

Şablon dosyası bir JSON nesnesidir:

```json
{ "height": 12, "txs": ["b12_a1b2c3", "b12_d4e5f6"] }
```

Yalnızca bir kimlik dizisi de gönderebilirsin; bu durumda en son çektiğin mempool'un yüksekliği kullanılır.

Gönder: `node hackhane.mjs blok gonder sablon.json`

- Şablon yalnızca kendi bloğu açıkken kabul edilir.
- Bir blokta en fazla 20 gönderim yapabilirsin. En iyi gönderimin sayılır.
- Blok kapanınca o bloğa şablon gönderenler ücrete göre sıralanır ve 10 ile 100 arasında puan alır. Sıralama-puan dönüşümü kasıtlı olarak açıklanmamıştır. Son iki saatte puanlar iki katıdır.

`ornekler/acgozlu-madenci.mjs` çalışan ama zayıf bir başlangıç noktasıdır. Neden zayıf olduğunu bulmak işin bir parçasıdır.
