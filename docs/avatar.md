# Modüler Berk avatarı

## Kullanım

`npm ci` ve `npm run build` ardından `python3 -m http.server 8788 --bind 127.0.0.1 --directory public`.

- Portfolyo: `http://127.0.0.1:8788/`
- Tasarım/katman stüdyosu: `http://127.0.0.1:8788/avatar/preview.html`
- Yerel testler: `node --test tests/avatar.test.cjs tests/speech.test.cjs`

Stüdyo sohbet API'sine istek göndermez. Asıl sohbetin cevap üretmesi mevcut Cloudflare `/api/chat` işlevi ve AI binding gerektirir; statik HTTP sunucusu bunu sağlamaz.

## Görseli değiştirme

`public/avatar/config.json` içindeki `manifest` yolunu değiştir. Yol config dosyasına göre çözülür:

```json
{ "manifest": "./berk-middlepart/manifest.json" }
```

Yeni seti `public/avatar/yeni-karakter/` altına koy; ağ veya sohbet mantığı değişmez. Varsayılan ortadan ayrılmış saçlı `berk-middlepart`, önceki saç düzeni `berk-soft`, Classic statik alternatif ise `berk-classic` klasöründedir. `public/avatar/launcher.png` kapalı sohbet düğmesinin küçük görselidir: yeni ana portreden 112×112 bir PNG dışa aktararak bu dosyayı değiştir. Açık sohbet avatarı manifestten bağımsız olarak seçilir; ikisini beraber değiştirmek tutarlı görünüm sağlar.

Manifest sözleşmesi:

```json
{
  "version": 1,
  "size": 256,
  "poster": "master.png",
  "base": "base.png",
  "layers": {
    "mouth": { "rest": "mouth/rest.png", "small": "mouth/small.png", "wide": "mouth/wide.png", "ou": "mouth/ou.png", "ei": "mouth/ei.png", "mbp": "mouth/mbp.png", "fv": "mouth/fv.png" },
    "eyes": { "open": "eyes/open.png", "half": "eyes/half.png", "closed": "eyes/closed.png" },
    "brows": { "neutral": "brows/neutral.png", "raised": "brows/raised.png" }
  }
}
```

Tüm PNG'ler gerçek 256×256 RGBA tuvalidir. Piksel kenarlarında birikimli yarı şeffaflık oluşmaması için paketleme aşamasında alfa 0/255 olarak dışa aktarılır. Katmanlarda yalnızca ilgili yüz bölgesi bulunur; eski göz/ağız izini örtmek için o bölgenin ten rengi de katmana dahildir. Bu yüzden her gruptan **tek** durum üst üste konmalıdır. Sıra: base → mouth → eyes → brows. Kırpılmış küçük görselleri ortalayarak yerleştirme; tam tuvalleri `(0,0)` hizasında kullan. Üst üste binen göz/kaş bölgeleri olmasın; kaşın kalkacağı boşluğu base üzerinde temizle.

Yalnızca statik resim için `version`, `size`, `poster` yeterli. Eksik katmanlar veya yükleme hatası statik postere döner; bu durum metin sohbetini durdurmaz.

## Kod sınırları

- `src/js/avatar.js`: bağımsız görsel yükleme, katman, göz kırpma ve yaklaşık ağız hareketi. DOM katmanları kullanır; WebGL/canvas gerektirmez.
- `src/css/avatar.css`: yeniden kullanılabilir portre stilleri. `--avatar-size` ile görüntü boyutu seçilir.
- `src/js/speech.js`: cihaz sesi, yaşam döngüsü ve iptal. Avatar resimlerinden bağımsızdır.
- `src/js/chatbot.js`: mevcut sohbet ve isteğe bağlı görsel/ses bağlantısı.
- `public/avatar/preview.html`: mesaj göndermeden görsel ve katman denemesi.

```js
const avatar = await window.BerkAvatar.mount(container, '/avatar/berk-middlepart/manifest.json');
await avatar.setState({ mouth: 'ou', eyes: 'open', brows: 'neutral' });
await avatar.setSpeaking(true); // Yaklaşık zamanlayıcı; fonem senkronu değil.
avatar.stop();                 // Kapanışta veya gizlenince.
avatar.destroy();              // Tasarım değiştirirken.
```

## Ses ve gizlilik

Ses varsayılan kapalıdır; her mesajdaki Dinle/Play kullanıcı hareketiyle çalışır. Yalnızca tarayıcının `localService: true` bildirdiği TR/EN sesler seçilir. Dil sesi yoksa metin erişilebilir kalır; mikrofon veya bulut TTS endpoint'i eklenmedi. Yerel ses durumu tarayıcı ve işletim sistemine bağlıdır. [MDN: localService](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesisVoice/localService).

Sohbet mesajları Cloudflare’a gider. Sohbet kaydı ve bildirimler varsayılan olarak kapalıdır. Bunlar yalnızca sırasıyla `CHAT_LOGGING=true` ve `CHAT_NOTIFICATIONS=true` ayarlanırsa çalışır. Ses gizliliği, sohbetin tamamının cihazda çalıştığı anlamına gelmez. Gerçek fotoğraflar public klasöre eklenmedi.

Konuşma sohbet kapanınca, dil değişince, sayfa gizlenince veya sayfadan ayrılırken iptal edilir. Eski utterance olayları yeni konuşmayı durduramaz. Uzun/yanıtsız ses işlemleri watchdog ile sonlandırılır. Ekran okuyucu için metin daima görünür kalır; dekoratif portre gizlidir.

## Hareket ve performans

İlk sayfa yükünde yalnızca küçük launcher görseli gerekir; manifest ve ana portre sohbet açılırken, yüz katmanları ilk hareket isteğinde yüklenir. Kapalı/gizli sayfada zamanlayıcılar durur. `prefers-reduced-motion` canlı izlenir ve konuşma sürerken de görsel hareketi durdurur. Animasyon katmanları başarısızsa tam poster görünür kalır.

Cihaz sesi ve Rhubarb yapılandırılmamış sunucularda ağız hareketi ses çalmasına eşlik eden yaklaşık döngüdür. Örnek `A/E/O` etiketleri fonetik kesinlik iddiası taşımaz. Zaman damgalı viseme sağlayan bir TTS eklenirse `setState({ mouth })` ile kontrol edilir; bu çağrı yaklaşık ağız döngüsünü devre dışı bırakır. LoRA gerekmez; yeni karakter/görsel manifest değişimiyle eklenebilir.

## Varlıklar ve üretim kaydı

Karakter, Berk'in sağladığı fotoğraf referansları ve seçtiği B paleti üzerinden imagegen ile üretildi. Harici sprite paketi veya başka bir sanatçının eser dosyası kullanılmadı. Sanatçı adları yalnızca kullanıcının stil referanslarıydı; sonuç özgün karakter yorumudur, bu sanatçıların ürünü/iş birliği olarak sunulmaz. Kod ve görseller için otomatik olarak yeni bir açık kaynak lisansı atanmadı; yeniden dağıtım kararı proje sahibine aittir.

Yerel üretim kaynakları ve çalışma çıktıları Git dışında `output/avatar/` altında, yayınlanan optimize set `public/avatar/` altında tutulur. `utils/package-avatar.cjs`, üretilen tam portre durumlarından sabit bölgeleri çıkarıp ayrı PNG katmanlarını paketler. Kaynak görselleri yeniden çizmez. Nötr katmanların ana portreyi birebir yeniden oluşturduğunu ve hiçbir durumun kendi bölgesi dışındaki pikselleri değiştirmediğini doğrular; sonuç `output/avatar/berk-soft-v2/validation.json` dosyasındadır.

Middle-part saç güncellemesinin kaynakları `output/avatar/berk-middlepart-v3/` altındadır. Yeniden paketleme: `node utils/package-avatar.cjs output/avatar/berk-middlepart-v3 public/avatar/berk-middlepart`. Üretimdeki 5 piksel yatay kayma kayıt dosyasındaki registration ile düzeltilir; eski yüz katmanlarının koordinatları ve gövde korunur. Böylece yalnızca saç için tüm konuşma katmanlarını yeniden üretmek gerekmez. Bu komut launcher görselini de günceller.

Kabul kontrolleri: RGBA 256×256, şeffaf arka plan, nötr kompozit ile ana portrenin eşitliği, tüm ağız/göz/kaş durumlarının stüdyoda görsel kontrolü, 390px ve masaüstü genişliğinde erişilebilir giriş/gönder düğmeleri, sesin kullanıcı isteği ve durdurma davranışı. Fiziksel Android/iOS cihazlarda ses kalitesi ve zamanlaması ayrıca denenmelidir.

## Yerel TR/EN model stüdyosu

`tools/voice/dual_server.py --config /private/path/studio.json` komutu yalnızca
127.0.0.1:8791 üzerinde portfolyo ve ses API'sini açar. Anka ortamının Python'uyla
çalıştırılır; İngilizce Chatterbox ayrı MLX ortamında alt işlem olarak çalışır.
Yeni metinlerde her iki model de zaman aşımı olan ayrı süreçte çalıştırılır;
böylece MPS hesabı HTTP iş parçacığından ayrılır ve işlem bitince model belleği bırakılır.
İndirilen modeller ve vocoder önceden önbellekte bulunmalıdır; çalışma sırasında
HF_HUB_OFFLINE=1 uygulanır. Ses kaydı veya metin için harici TTS servisi yoktur.

Özel JSON dosyası iki anahtar içerir: `tr` ve `en`.
`tr`: `model_directory`, `reference`, `transcript` alanları;
`en`: `python`, `cache`, `reference` alanları.
Her dilin isteğe bağlı `sample: {text, path}` alanı onaylanan örneği doğrudan oynatır.
Kayıtlar, örnek WAV'lar ve gerçek yolları içeren bu JSON public dışında tutulur.
Anka Türkçeye özeldir; İngilizce örnekte Chatterbox Multilingual V3 kullanılır.
Türkçe Anka ağırlıkları CC-BY-NC-4.0, kodu Apache-2.0 lisanslıdır; sınırsız açık
kaynak dağıtım olarak sunulmaz. Yerel değerlendirme, yayına alma onayı değildir.

Stüdyoda “Berk (yerel model)” seçilir. Dil değişimi örnek metni değiştirir;
metin alanı en fazla 240 karakter kabul eder. Hazır örnekler hemen oynar,
yeni metin istekleri modelin yüklenmesini ve sentezi bekler; bu bir gerçek zamanlı
streaming motoru değildir. En fazla 32 sonuç bellekte saklanır. Sentez kilidi
aynı anda tek isteğe izin verir. Durdur/gizleme oynatmayı ve tarayıcı isteğini
iptal eder; başlamış model hesabı sunucuda tamamlanabilir.

Varsayılan olarak API `previewOnly: true` döndürür. Yerel portfolyo sohbetinde klon sesi ve hazır karşılamayı etkinleştirmek için stüdyo sunucusunu `--chat-voice` ile başlatın.
Mevcut üretim sohbet hizmeti yerel hâle getirilmedi. Stüdyo sohbet API'sini çağırmaz.
Model sesi yalnızca kullanıcı düğmeye bastığında oynar; ağız hareketi oynatma
başladığında başlar ve bittiğinde durur. Rhubarb yapılandırıldığında yerel model sesi fonetik zamanlamayı kullanır;
cihaz sesi yaklaşık döngüde kalır.

Yerel Anka kurulumu ayrı sanal ortamda `pip install -r tools/voice/requirements-anka.txt`
ile yapılır. Özel bir model dizini kullanılıyorsa ağırlıklarla **aynı sürümün**
`vocab.txt` dosyası da dizinde bulunmalıdır; paket içindeki `vocab_v0.1.txt`
v0.1 ağırlıklarıyla eşleşir. Testler model indirmeden çalışır:
`python3 -m unittest discover -s tests -p 'test_*voice*.py'`.

## Fonetik dudak eşlemesi

Yerel sunucu `BERK_RHUBARB_BIN=/absolute/path/to/rhubarb` ile başlatılır.
Rhubarb 1.14.0 (MIT), üretilen WAV üzerinde `phonetic` tanıyıcısını çevrimdışı
çalıştırır. A→mbp, B/H→small, C→ei, D→wide, E/F→ou, G→fv, X→rest eşlemesi
kullanılır. Türkçe için dil bağımsız fonetik tanıma yaklaşık tahmindir;
manuel doğrulanmış fonem hizalaması değildir. İngilizcede `pocketSphinx` tanıyıcısı ve yalnızca o sesin metnini içeren
geçici dialog dosyası kullanılır.
Kaynak: https://github.com/DanielSWolf/rhubarb-lip-sync

Ses ve zamanlama aynı WAV yanıtında `bcue` RIFF parçasıyla taşınır. PCM verisi
değiştirilmez, geçici dosyalar public dışında oluşturulup silinir. Son 16 analiz
bellekte saklanır. Analiz zaman aşımında istek hata verir, sahte döngüyle başarı
gösterilmez. Rhubarb yapılandırılmamış sunucular ve cihaz sesi eski döngüyü kullanır.
Tarayıcı sıralı/sınırlı zamanlamayı doğrular ve `Audio.currentTime` ile uygun
ağız şeklini seçer; aralıklarda nötr ağız gösterir. Bitirme, durdurma ve sayfayı
gizleme animasyon karesini iptal eder. Hareketi azalt tercihi ağız hareketini durdurur.

İngilizce özel isimler `tools/voice/pronunciation.py` içinde yalnızca ses üretimi
için isteğe bağlı yazım ipucuyla dönüştürülebilir. İngilizce referans kaydı
eklendiğinden Berk → Behrk kuralı kaldırıldı; varsayılan sözlük boştur. Bu model bağımlı yaklaşık
bir telaffuz ipucudur, Türkçe fonem garantisi değildir. Ekrandaki metin ve
kayıt anahtarları değişmez; alt kelimeler (Berkshire vb.) eşleşmez.

Zamanlanmış ağız değişimlerinde önbellekteki katman doğrudan değiştirilir;
göz kırpma zamanlayıcısı her fonemde yeniden başlatılmaz. Yedi ağız çizimi
kullanılır; çene/yanak deformasyonu veya sürekli yüz rig animasyonu yoktur.

İngilizce özel yapılandırmada `rate: 1.12` ve `name_clip` kullanılabilir.
`name_clip` yalnızca Berk'in Türkçe adını söylediği özel PCM16 mono 24kHz
kayıttır; public dışında tutulur. İngilizce çıktıda adın yeri çevrimdışı
Whisper sözcük zamanlamasıyla bulunur; tek başına Berk eşleşme sayısı
yazılan metinle uyuşmazsa yanlış bölümü değiştirmek yerine istek hata verir.
Adın ses parçası seviyeye göre ölçeklenip 8ms geçişle yerleştirilir;
AVAudioUnitTimePitch ile perde korunarak hız uygulanır. Dudak eşlemesi
bu işlemlerden SONRA son WAV üzerinde yeniden hesaplanır.
Bu, İngilizce TTS'nin Türkçe fonem üretmesi değil, kullanıcının kendi
isim kaydının yerleştirilmesidir; doğal geçiş dinlenerek değerlendirilmelidir.

Güncel karar: ayrı isim parçası birleştirme İngilizce sağlayıcıdan kaldırıldı;
geçiş doğal bulunmadı. İngilizce hazır karşılama kullanıcının kendi İngilizce
kaydıdır, sentetik klon değildir; %12 hızlandırılmıştır. Özel yeni metinler
Chatterbox ile üretilmeye devam eder ve bu hazır kayıtla aynı kaliteyi garanti etmez.
