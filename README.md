# BALTools

FRC takımları için atölye araçları. Powered by **BALTA10213**.

**Kullan:** https://baltools-production.up.railway.app

- **Kayış hesabı:** HTD5 kasnaklar için merkez mesafesinden kayış uzunluğu ya da kayış uzunluğundan merkez mesafesi, animasyonlu önizleme.
- **Stüdyo:** STL, STEP, IGES ve DXF dosyalarını tarayıcıda açma, döndürme, mesafe ve delik çapı ölçme. Dosyalar bilgisayardan çıkmaz.
- **CAM:** DXF'ten delik (dalma / spiral), iç ve dış kontur takım yolu; rampa girişi, tutucu tablar, 5 mm uca uymayan bölge uyarıları, polikarbon hız ön ayarı (ya da manuel hız), önizlemede tek tek, kutu ile ya da benzerlerine göre toplu obje seçip kaldırma, simülasyon ve SMC4-4-16A16B için G-code.

## SMC4 çıktısı

Çıktı, PureLogic SMC4-4-16A16B kılavuzundan türetilen kurallara uyar: `G54` yazılmaz (bu kontrolcüde koordinatları sıfırlar), `O`/`N`/yorum/`M30`/`G21` yazılmaz, S ve M kodları ayrı satırda, F yalnızca kesme satırlarında, dosya sonunda boş satır. Helisel inişler varsayılan olarak kısa G01 parçalarına bölünür. Z sıfırı malzemenin üstüdür.

**Gerçek makinede ilk denemeyi havada (Z sıfırını yukarı alarak) ve düşük hızda yapın.**

## Çalıştırma

```bash
npm install
npm run dev
```

Testler: `npm test` (üretilen G-code metinden yeniden okunur, takımın parçaya girmediği ve derinlikler kontrol edilir).

Üretim derlemesi: `npm run build`, yayında çalıştırma: `npm start` (bağımlılıksız `server.mjs`, `PORT` ortam değişkenini kullanır). `main` dalına gönderilen her değişiklik Railway'de otomatik yayına alınır.

## Lisans

MIT. STEP okuyucu olarak LGPL-2.1 lisanslı [occt-import-js](https://github.com/kovacsv/occt-import-js) kullanılır.
