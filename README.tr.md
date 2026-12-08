# Tarkov Companion

Escape from Tarkov için ücretsiz, açık kaynak yardımcı. Ekran görüntüsünden konum ve yön, loglardan harita algılama ve görev takibi.

[English](README.md) · Görselli kılavuz (İngilizce): [docs/](docs/README.md)

## Güvenlik kuralları
- Oyun işlemine, belleğe, ağ trafiğine ve BattlEye'a **dokunmaz**. Enjeksiyon yok, oyuna tuş/fare göndermez.
- Sadece oyunun diske yazdığı dosyaları **salt okunur** okur:
  - Ekran görüntüleri: `Belgeler\Escape from Tarkov\Screenshots`. Raid içindekilerin sadece **adı** okunur (konum). Menüde alınanlar sadece kit kontrolü ve görev içe aktarma için resim olarak bu bilgisayarda okunur; değiştirilmez, gönderilmez.
  - Tek istisna isteğe bağlı ve varsayılan olarak kapalı: **Ayarlar → Genel**'de açarsan, raid bitip menüye dönünce o raid'de (transitler dahil) konum için alınan ekran görüntüleri **Geri Dönüşüm Kutusu**'na taşınır. Sadece adında konum olan dosyalar taşınır, kalıcı silinmez; diğer ekran görüntülerine dokunulmaz. Transit, yeniden bağlanma ya da oyunun kapanması bunu tetiklemez.
  - Loglar: oyunun `Logs` klasörü (ör. `…\Battlestate Games\Escape from Tarkov\Logs`). Uygulama yerini BSG launcher'ın kayıt defteri girdisinden okur; bulamazsa sürücülerde arar.
- **Eşya tanıma (F3)** sadece tuşa bastığında imlecin çevresinden küçük bir ekran parçası alır. Bu parça bellekte işlenir, diske yazılmaz, hiçbir yere gönderilmez.
- İnternetten sadece ücretsiz tarkov.dev verisi alınır (api.tarkov.dev, json.tarkov.dev, assets.tarkov.dev, GitHub'daki tarkov.dev harita ayarları). Aktif görevlerin (arka planda, açınca beklemeden görünsün diye) ve haritada açtığın görevin rehber sayfası ve fotoğrafları Escape from Tarkov wiki'sinden (escapefromtarkov.fandom.com, static.wikia.nocookie.net) okunur; giden tek şey sayfa adı ve fotoğraf adresleridir. Kurulu sürüm ayrıca GitHub Releases'a en son sürümü sorar (güncelleme denetimi).
  Tek istisna isteğe bağlı **wipe istatistikleri**: sen izin kutusunu işaretlersen hesap kimliğin players.tarkov.dev'e gönderilir.
- **Dürüst bir not:** Battlestate Games üçüncü taraf araçları onaylamaz; bu yüzden kimse bir aracın hiç risk taşımadığını garanti edemez. Bu uygulama hile korumasının baktığı şeylerden uzak duracak şekilde yapıldı (oyun belleği yok, enjeksiyon yok, girdi yok) ve kodunun her satırı burada okunabilir. Kullanmak senin sorumluluğunda.
- İlerlemen sadece bu bilgisayarda saklanır: `%APPDATA%\tarkov-yardimci\progress.json` (raid geçmişi: `raids.json`).

## Neden bu uygulama
- **Ücretsiz ve açık kaynak** (TarkovQuestie aylık ücretli).
- **Dil:** arayüz varsayılan olarak **İngilizce**; **Ayarlar → Genel → Dil** ile **Türkçe** seçilebilir (görev ve eşya adları da o dilde gelir). Ayrıntı: `docs/i18n.md`.
- Konum, harita, görev takibi, minimap, GPS, telefon haritası, görev ağacı, tüccarlar, hideout, eşya takibi, raid geçmişi tek uygulamada.
- Her yerden arama (**Ctrl+K**), oyun üstünde **eşya bul** penceresi, haritada **raid planı**.

## Kurulum ve çalıştırma
- **Arkadaşlar için:** [Releases](https://github.com/bulutcan99/TarkovCompanion/releases) sayfasından `TarkovCompanion-Setup-<sürüm>.exe` dosyasını indir (ya da bir kere gönder); sonraki sürümler kendiliğinden gelir. Çift tıkla → kurulum klasörünü seç → masaüstü ve Başlat menüsü kısayolu oluşur. Program Ekle/Kaldır'dan kaldırılır; ilerleme (`%APPDATA%\tarkov-yardimci`) kaldırınca silinmez.
  Dosya imzasız olduğu için Windows SmartScreen ilk açılışta "Windows bilgisayarınızı korudu" diyebilir: **Ek bilgi → Yine de çalıştır**.
- **Geliştirirken:** bu klasörde `npx tauri dev` (Rust araç zinciri gerekir: `winget install Rustlang.Rustup`). Arayüz `src/renderer`, uygulama `src-tauri`, iş mantığı `crates/` altındaki Rust kitaplıklarında.
- **Kurulum dosyasını yeniden üretmek:** bu klasörde `powershell -ExecutionPolicy Bypass -File build-installer.ps1`. Çıktı `dist\` klasörüne yazılır: kurulum `.exe`, imzası `.exe.sig` ve `latest.json`. Sürümü `src-tauri\tauri.conf.json` içindeki `version` belirler (`Cargo.toml` içindeki `workspace.package.version` ile aynı tut). Kurulum sihirbazının görselleri `build\make-installer-art.ps1` ile üretilir.
- **Güncelleme:** Kurulu uygulama açılıştan birkaç saniye sonra, sonra da 30 dakikada bir GitHub Releases'tan `latest.json` dosyasını okur. Yeni sürüm varsa bir Windows bildirimi (raid bitene kadar bekletilir), **Şimdi güncelle** düğmeli bir mesaj ve durum çubuğunda yeşil **Güncelle** düğmesi çıkar. Kullanıcı tıklayana kadar hiçbir şey indirilmez; tıklayınca güncelleme indirilir, imzası denetlenir, kurulur ve uygulama yeniden açılır. İlerleme korunur. Ayarlar → Gizlilik ve hakkında bölümünde **Şimdi denetle** düğmesi var.
  - **İmza anahtarı:** güncellemeler `%USERPROFILE%\.tauri\tarkov-companion.key` ile imzalanır, açık anahtar `tauri.conf.json` içindedir. Bu dosyayı **asla** depoya koyma ve yedekle: kaybolursa kurulu uygulamalar yeni sürümleri kabul etmez.
  - **Yeni sürüm yayınlamak:**
    1. `src-tauri\tauri.conf.json` ve `Cargo.toml` içindeki sürümü artır (ör. 1.1.0 → 1.1.1).
    2. `build-installer.ps1` ile derle.
    3. GitHub'da `v1.1.1` etiketiyle yeni bir Release aç.
    4. `dist\` içindeki **üç dosyayı** yükle: `TarkovCompanion-Setup-1.1.1.exe`, `TarkovCompanion-Setup-1.1.1.exe.sig` ve `latest.json`. `latest.json` olmadan uygulamalar yeni sürümü göremez.

## Kullanım
İlk açılışta **kurulum sihirbazı** açılır: klasörler, seviye ve görevlerin: önce loglardan, loglar yetmezse Görevler ekranının ekran görüntüleriyle (önceki zincir otomatik tamamlanır). Sonra açmak için sol paneldeki **Kurulum sihirbazı** düğmesi.

1. Raid'e gir. Harita loglardan otomatik seçilir (olmazsa üstten elle seç).
2. Oyunda ekran görüntüsü tuşuna bas (varsayılan PrtScn). Ok işareti konumunu ve baktığın yönü gösterir; çok katlı haritalarda kat otomatik seçilir.
3. Görevler sol panelde: Aktif / Alınabilir / Tamamlanan / Tümü. Bir göreve tıkla, hedefleri işaretle ya da durumunu elle değiştir.
   Görev başladı/tamamlandı/başarısız olayları loglardan otomatik işlenir ("log" rozeti).
   Görev kartında: hedef ilerleme çubuğu, çok adımlı hedeflerde **−/+ sayaç** (ör. 2/5 kill), ödüller (XP, itibar, eşya), Göreve tıklayınca harita ilk bitmemiş hedefine gider (gerekirse haritayı ve katı değiştirir); bir hedefe ya da ◎'ye tıklarsan o hedefi gösterir. Haritada görevin hedefleri numaralı, seçilen hedef yanıp söner, bölgesi çizilir, yazısı yanında durur; anahtar gereken kapılar anahtar adıyla işaretlenir. Haritanın sağ altındaki **kart** görevin hedeflerini numaralı adımlar olarak listeler (tıklayınca o hedefi gösterir) ve görevin **Escape from Tarkov wiki rehberindeki fotoğrafları** açıklamalarıyla gösterir: haritada işaretli yer, bina, oda, eşyanın durduğu yer. Bulunduğun haritanınkiler önce gelir. Fotoğrafa tıklayınca büyür, altında wiki'nin o kısım için tarifi yazar (İngilizce); ← → ile gezilir, Esc kapatır. ▾ kartı küçültür, ✕ odağı kapatır. Fotoğraflar ve tarif wiki'nindir (CC BY-NC-SA), sayfaya bağlantı verilir. Raid sürerken başka haritadaki görev haritayı değiştirmez, çubukta "… haritasında · aç" çıkar.
   Görevler **tüccara göre gruplu** (başlığa tıkla → aç/kapa). **Alınabilir** sekmesinin başında **Önerilen** görevler (çok görev açanlar, Kappa, aktif görevlerinle aynı harita). Haritası şu anki haritaysa harita etiketi yeşil.
4. Üst çubuk: sayfalar, arama, **Overlay'ler** menüsü (oyun üstü pencereler), mod (sağ üstteki mod rozetine tıklayıp PvP, PvP Season, PvE ya da otomatik seçilir). ☰ veya **Ctrl+B** görev panelini gizler. **Ctrl+0…9** sayfaları üst çubuktaki sırayla açar (Genel bakış Ctrl+0), **Ctrl+G** Silahlar'ı açar, **?** tüm kısayolları gösterir. Pencere dar olunca sığmayan sekmeler **Daha fazla ▾** menüsündedir. **Ayarlar → Genel → Arayüz boyutu** her şeyi büyütür ya da küçültür.
5. Konum kartında: **⌖** konumuna gider, altında **en yakın 3 çıkış** (düz mesafe, yön oku; PMC/Scav seçilebilir, tıkla → haritada göster). Aynı raid'deki (son 60 dk) ekran görüntülerin haritada kesikli **iz** olarak çizilir.
6. Alttaki **durum çubuğu**: oyun açık mı / raid'de mi (kaç dakikadır), loglar ve ekran görüntüsü klasörü çalışıyor mu, son görüntü ne zaman, veri yüklendi mi. Kırmızı olana tıkla → Ayarlar. Raid bitince bildirim gelir. **Scav** düğmesi Scav bekleme sayacını başlatır (oyun raidin PMC mi Scav mı olduğunu loglara yazmadığı için elle); süre dolunca bildirim gelir. **Sunucular** tarkov.dev'den EFT sunucu durumunu gösterir, sorun olunca uyarır.
7. Bildirimler sağ altta üst üste dizilir; görev olaylarında **Göster** düğmesi görevi açar. Üzerine gelince kapanmaz.
8. **Ayarlar** (⚙): Genel (mod, klasörler, sihirbazı yeniden aç, ilerleme ve yedekler), Kısayollar (eşya tanıma tuşu dahil), Gizlilik ve hakkında.

## İlerleme, yedek ve yeni wipe
**Ayarlar → Genel → İlerleme ve yedekler:**
- Her gün ilk açılışta ilerlemen otomatik yedeklenir (son 10 gün, `%APPDATA%\tarkov-yardimci\backups`).
- **Dışa aktar / İçe aktar:** ilerlemeni tek bir JSON dosyasına kaydet ya da başka bir bilgisayardan geri yükle. İçe aktarmadan önce mevcut hâl yedeklenir.
- **Yeni wipe / prestige:** sadece etkin modun görev, hedef, hideout ve eşya ilerlemesini sıfırlar; istersen oyuncu seviyeni korur. Önce yedek alınır.
  Diğer modlar, raid geçmişi, işaretlerin ve ayarlar değişmez. Sıfırlamadan önceki log olayları bu moda bir daha işlenmez.

## Arama (Ctrl+K)
**Ctrl+K** (veya **/**) her yerden arar: sayfalar, komutlar (minimap/GPS aç), haritalar, görevler, tüccarlar, hideout istasyonları, ~5000 eşya. Türkçe harf yazmasan da bulur ("gorev" → "Görev"). ↑↓ seç, Enter aç.

## Raid planı (harita)
Haritanın sol altında: seçili haritadaki **aktif görev hedeflerin** (tıkla → haritada göster), yanına alman gereken **anahtarlar** ve **yerleştirilecek / işaretleyici eşyalar**. **Notlar** kutusunda bu harita için ya da tüm haritalar için kendi notların durur (bu bilgisayarda saklanır).

## Eşyalar
**Eşyalar** sayfası, dört sekme:
- **Bana gerekenler**: bitmemiş görevlerin ve yapılmamış hideout seviyelerin için gereken her eşya (süzgeç: **Hepsi**, **Kappa görevleri**, **Diğer görevler**, **Hideout**, **Sadece FiR**); FiR (raid'de bulunmuş) sayısı, fiyat. **−/+** ile kaç tane topladığını işaretle (Shift = 10'ar). Eksiklerin toplam maliyeti üstte.
- **Anahtarlar**: bitmemiş görevlerinde gereken anahtarlar, haritaya göre gruplu; aktif görevdekiler önce. Üstte özet: gereken, elimde, eksik, eksiklerin fiyatı, artık gerekmeyen. Her anahtarda **Elimde** düğmesi ve süzgeçler (gereken, eksik, elimde, aktif görevde, artık gerekmeyen).
- **Takip**: ☆ ile yıldızladığın eşyalar, her biri için kendi hedef sayın ve isteğe bağlı **fiyat alarmı**: bit pazarı fiyatı yazdığın değere inince bir kez bildirim gelir. F3 bilgi kutusu, taranan eşya bu listedeyse söyler; taranan anahtar bir görevde gerekiyorsa ve elinde olup olmadığını da yazar.
- **Tüm eşyalar**: arama.

Her satırda ☆ ile takibe ekleyebilirsin. Eşyaya sağ tıklayınca takip et ve **fiyat alarmı kur** seçenekleri çıkar.

## Bit pazarı
**Bit pazarı** sayfası (Ctrl+6) tüm fiyat alarmlarını bir arada gösterir: şu anki bit pazarı fiyatı, senin sınırın ve fiyatın sınırın altında olup olmadığı. Eşya arayıp alarm ekleyebilir, değiştirip kaldırabilirsin. Fiyat, tarkov.dev'in seçili mod için 24 saatlik bit pazarı ortalamasıdır; uygulama açılınca, 30 dakikada bir ve alarm kurunca kontrol edilir. Uygulamanın açık olması gerekir (tepside olması yeter). Canlı ilan takibi yapılmaz.
Sağda eşya ayrıntısı: bit pazarı / tüccar fiyatı, bit pazarı ücreti, en iyi satış, hücre başı değer, hangi görevler ve hideout seviyeleri istiyor, takasla nasıl alınır, tüccardan alımını hangi görev açar, takasta / üretimde nerede kullanılır.

## Eşya bul (oyun üstü, Ctrl+Shift+F)
Oyundayken **Ctrl+Shift+F** küçük bir pencere açar: eşya adını yaz (ör. "gpu"), görev/hideout ihtiyacını ve fiyatını gör, topladığını +/− ile işaretle. **Esc** kapatır, oyuna dönersin.

## Eşya tanıma (F3)
Envanterde, stash'te veya tüccar ekranında farenin imlecini bir eşyanın üstüne getir ve **F3**'e bas. İmlecin yanında küçük bir **bilgi kutusu** çıkar (oyuna odak çalmaz, tıklamaları engellemez, 7 saniye sonra kaybolur): eşyanın adı, en iyi satış fiyatı (hücre başı da), görev/hideout ihtiyacı, FiR gerekip gerekmediği, ekip ihtiyacı.
- İstersen bilgi kutusu yerine büyük **Eşya bul** penceresini açtırabilirsin: Ayarlar → Kısayollar → "Tanınan eşyayı göster".
- Uygulama imlecin çevresinden küçük bir ekran parçası alır. Eşyanın çerçevesini (1×1, 2×1, döndürülmüş…) bulur ve tarkov.dev'in eşya resimleriyle karşılaştırır. Benzer paketleri (ör. M61 / M80 / TCW SP) ayırmak için sağ üstteki kısa ada da bakar.
- **Ad okuma:** Simgeden emin olamazsa imlecin olduğu satırdaki yazıyı okur (ör. eşyanın inceleme penceresinin başlığı) ve eşya adlarıyla eşleştirir. Yazı tanıma Windows'un kendi OCR motoruyla (Windows.Media.Ocr) bu bilgisayarda yapılır; hiçbir şey indirilmez ya da gönderilmez.
- Emin değilse "emin değilim" der ve benzer adayları listeler; yanlışsa listeden doğrusunu seç.
- **Tarama geçmişi:** son 40 tanıma Eşya bul penceresinde (arama kutusu boşken) listelenir. Ayrıntıda **Wiki ↗** ve **tarkov.dev ↗** bağlantıları var; son taranan eşyanın sayfasını açmak için Ayarlar → Kısayollar'dan tuş atayabilirsin.
- Eşya bul penceresi 9 saniye sonra kendiliğinden gizlenir (alttaki ince çizgi kalan süreyi gösterir). Farenle üstüne gelirsen ya da tıklarsan açık kalır.
- İlk açılışta eşya resimleri bir kez indirilir ve dizin hazırlanır (durum çubuğunda "Tanıma hazır · F3" yazana kadar).
- Tuşu Ayarlar → Kısayollar'dan değiştirebilirsin. Oyunun ekranını sürekli izlemez, belleğini okumaz.
- F3 oyun öndeyken de çalışır: uygulama tuş durumuna (`GetAsyncKeyState`) saniyede yaklaşık 60 kez bakar ve sadece öndeki pencere Escape from Tarkov'a aitse tepki verir. Klavye ya da fare kancası yoktur, oyuna hiçbir girdi gönderilmez. Kod: [crates/tc-net/src/keyhook.rs](crates/tc-net/src/keyhook.rs).
- Test: gerçek bir stash ekran görüntüsündeki 12 farklı eşyanın 12'si doğru tanındı.

## Harita katmanları
Haritanın sağ üstündeki **Katmanlar** panelinden aç/kapa (seçim harita başına saklanır):
çıkışlar (PMC yeşil, Scav mavi, ikisi birden beyaz, ortak / co-op sarı; altındaki **PMC / Scav / Ortak** seçimleriyle sadece kullanabildiklerin; iki tarafın kullandığı çıkış konumuna göre tek işaret olur, adları farklıysa ikisi de yazar, tek tarafa ait gereksinim hangi taraf olduğunu söyler), geçişler, **aktif görev hedefleri** (★ kesin yer, • olası yer),
kendi işaretlerin, tehlikeli bölgeler (mayın vb.), kilitli kapılar ve anahtar adları, oyuncu spawn noktaları (**PMC / Scav** ayrı seçilir; aynı taraftan yaklaşık 20 m içindeki noktalar tek ikon, üstüne gelince kaç nokta olduğu yazar), konteynerler (türe göre süzülebilir),
sabit silahlar, şalterler, **yerdeki eşyalar** (varsayılan kapalı; süzgeç: bana gerekenler / anahtarlar / değerli ≥50k / tümü). Seçili katta olmayan işaretler soluk görünür.
Çıkışların üstüne gelince gereksinim rozeti çıkar: para (₽ $ €), gereken eşya, ortak (co-op), ip / kapak gibi özel koşullar. Haritanın yakınlaştırma ve konumu harita başına saklanır.
**Kendi işaretin:** haritada sağ tıkla, ad ver. İşarete tıklayıp adını değiştirebilir veya silebilirsin.
Veri: json.tarkov.dev (oyun moduna göre), 24 saat önbellekte.

## Oyun üstü pencereler (minimap ve GPS)
Ana penceredeki **Oyun üstü** düğmeleri veya kısayollar:
| Tuş | İş |
|---|---|
| F10 | Minimap aç/kapa (seni takip eden küçük harita) |
| F9 | GPS aç/kapa (baktığın yön hep yukarıda; en yakın aktif görev hedefine çizgi, mesafe ve ▲/▼ kat farkı; en yakın çıkışa yeşil kesikli çizgi) |
| F3 | İmlecin altındaki eşyayı tanı (ya da eşyaya Shift + sol tık) |
| F6 | Minimap'i yarı saydam yap |
| F7 | Oyuncuya yakınlaş (her basışta yakın / orta) |
| F8 | Tüm harita (tekrar basınca oyuncuya döner) |
| Ctrl+Shift+L | Kilitle / taşınabilir yap |
| Ctrl+Shift+F | Eşya bul penceresi |

Tuşları **Ayarlar (⚙) → Kısayollar**'dan değiştirebilirsin: kutuya tıkla, yeni tuşa bas (Sil/Backspace = kapalı).
Atadığın tuş oyuna gitmez (Windows onu bu uygulamaya verir), bu yüzden oyunda kullandığın bir tuşu seçme.
Harf/rakam/ok tuşları tek başına atanamaz; Ctrl, Alt veya Shift ile birlikte basılmalı.

- **Kilitliyken** pencerelere tıklanmaz, tıklamalar oyuna geçer. Kilidi açınca üstteki sarı şeritten sürükle, köşeden boyutlandır; yer ve boyut saklanır.
- Kısayollar sadece basıldığını dinler, oyuna tuş göndermez. Başka program aynı tuşu kullanıyorsa uygulama uyarır.
- Tarkov'da **Ekran modu: Borderless** olmalı; "Fullscreen" modunda Windows hiçbir pencereyi oyunun üstünde gösteremez.
- Konum canlı değildir: her ekran görüntüsünde güncellenir. GPS son konumun kaç dakika önce alındığını yazar.
- Harita, katman seçimleri ve işaretlerin ana pencereyle aynıdır.

## Genel bakış
Uygulama ilk seferde **Genel bakış** sayfasında açılır (sonra en son kullandığın sayfada; yeni raid başlayınca harita öne gelir. Kısayol **Ctrl+0**).
- **Sıradaki raid:** aktif görevlerinin en çok bitmemiş hedefinin olduğu harita, o görevler ve **Haritayı aç** düğmesi; altında sıradaki haritalar.
- **Sıradaki görev:** alınabilir en iyi görev, nedeni (kaç görev açtığı, Kappa, aktif görevlerinle aynı harita), **Aktif yap**; altında diğer iyi seçenekler.
- **İlerleme:** görevler, Kappa ve Lightkeeper görevleri, Kappa eşyaları, görev ve hideout için toplanan eşyalar, hideout seviyeleri.
- **Hedefler:** Kappa ya da Lightkeeper kartına tıkla: Collector'a (Kappa) ya da Keeper's Word'e (Lightkeeper) giden yoldaki tüm görevler tüccara göre, Collector'ın istediği eşyalar ve kaçının elinde olduğu.
- **Prestij:** şu anki prestij seviyeni seç; bir sonrakinin koşulları (seviye, görevler, hideout) işaretlenir. Uygulamanın bilemediği koşullar (ruble, beceri) "?" ile gösterilir.
- **Sezon:** PvP sezon modunda sezonun bitişine kalan süre.
- **Tüccar sadakati** ve **haftalık tempo:** son 8 haftada her hafta bitirdiğin görevler ve bu tempoyla Kappa'nın kaç hafta süreceği, görevlerden kazandığın XP ve ruble, son tamamladıkların.

## Görev listesi
- ☆ ile göreve **favori** ekle: favoriler her sekmenin en üstünde durur. Görevi açıp **Gizle** dersen listeden çıkar; listenin sonundaki bağlantı gizlileri tekrar gösterir.
- **Tüccara göre / Haritaya göre** gruplama (haritaya göre, görevin bitmemiş hedeflerinin haritalarını kullanır).
- Kartta **N açar**: bu görev bitince (dolaylı dahil) kaç görev açılır. Görevi açınca **Açtığı görevler** listelenir: başka engeli yoksa **hazır**, yoksa **bekliyor** ve neyin eksik olduğu.
- Görev detayında hedeflerin istediği **eşyalar ve anahtarlar** (kaçı elinde) ve görevin **açtığı tüccar teklifleri ve takaslar**.

## Görev ağacı ve önerilen görevler
Sol üstte **Görev ağacı**: tüccar seç, görevler ön koşul zinciriyle soldan sağa dizilir. Renkler: yeşil bitti, sarı aktif, mavi alınabilir, gri kilitli.
Kesikli çizgi = önceki görevin sadece *başlamış* olması yeter. "+1 başka tüccar" = başka tüccarın görevi de gerekiyor (üstüne gelince yazar).
Bir göreve tıkla: soldaki listede açılır, oradan Aktif yap / Tamamlandı de.
**Sıradaki önerilen görevler**: alınabilir görevler; en çok görev açan, Kappa için gereken ve aktif görevlerinle aynı haritada olan önce.

## Tüccarlar
**Tüccarlar** sayfası: stok yenileme geri sayımı (tarkov.dev tahmini; "haber ver" işaretlersen Windows bildirimi gelir),
sadakat seviyeni (LL) seçersen bir sonraki seviye için gereken oyuncu seviyesi ve itibar, tüccarın görevlerinden kaçı bitti.
**Kârlı al-sat** sekmesi sadece yapılabilir işlemleri gösterir. Tüccardan alınan eşya raid'de bulunmuş (FiR) sayılmaz, bu yüzden bit pazarında satılamaz. İki görünüm var:
- **Bit pazarından ucuz alım:** bit pazarı fiyatından en az 500 ₽ ucuz tüccar teklifleri; ihtiyacın olanlar önce.
- **Tüccardan al → tüccara sat:** başka bir tüccarın daha pahalıya geri aldığı teklifler. Tüccarlar genelde buna izin vermeyen fiyat koyar, liste çoğu zaman boştur.

Sadakat seviyesi veya görev kilidi olanlar işaretlenir. Listenin üstünde tüccarların stok yenileme sayaçları var. Bit pazarı fiyatı 24 saatlik ortalamadır; çok almadan önce fiyatı oyunda kontrol et.
**Envanter** düğmesi tüccarın sattığı her şeyi açar: nakit / takas sekmeleri, arama, "sadece açık olanlar". Her satırda LL ve görev kilidi, alım limiti gösterilir. Bit pazarından ucuzsa "bit pazarından %x ucuz" yazar, ihtiyacın olan eşyalar işaretlenir. Takaslarda kâr / zarar hesaplanır.

## Hideout
**Hideout** sayfası, iki sekme:
- **İnşa**: üstteki **istasyon şeridi** her istasyonu seviyesiyle gösterir (yükseltmeye hazır, eşya eksik, kilitli, son seviye); tıklayınca istasyona gider. **Yükselt** istasyonu bir seviye artırır; **yükseltince eşyaları düş** işaretliyse gereken eşyalar önce toplanan sayılarından düşülür. **Aktif bonuslar** kurulu istasyonların toplam bonuslarını listeler.
  Her istasyonun yanındaki listeden şu anki seviyeni seç (bir kerelik; moda göre ayrı saklanır). Bir sonraki seviye için gereken eşyalar (FiR = raid'de bulunmuş olmalı),
  istasyon / tüccar LL / beceri koşulları (✓/✗), inşa süresi ve yaklaşık maliyet. Koşulları tamam olanlar yeşil çerçeveli.
  Üstteki **Alışveriş listesi** tüm istasyonların bir sonraki seviyesi için gereken her şeyin toplamı.
  Her istasyonda şu anki seviyenin bonusları ("Şu an") ve bir sonraki seviyenin kazandırdıkları ("Kazanırsın").
  **Bitcoin farm hesaplayıcı**: GPU sayına göre 1 BTC süresi, günlük BTC ve gelir, GPU'ların kendini kaç günde ödediği.
- **Üretim**: yapabildiğin üretimler saatlik kâra göre sıralı. Maliyet = en ucuz alış (bit pazarı veya tüccar), değer = en iyi satış (bit pazarı ücreti düşülmüş, veya tüccar). Aletler maliyete katılmaz. **Meşgul istasyonları gizle**, zamanlayıcısı çalışan istasyonların üretimlerini saklar.
  Seviyen bit pazarı seviyesinin altındaysa sadece tüccar fiyatları kullanılır.
  Oyunda bir üretimi başlattığında **Başlattım**'a bas: zamanlayıcı kurulur, bitince Windows bildirimi gelir (uygulama açık olmalı).
  **+ Zamanlayıcı** ile Scav Case, su toplayıcı ya da başka bir şey için kendi süreli zamanlayıcını kurabilirsin (tarkov.dev'de Scav Case süreleri yok).
- Sınırlar: süreler temel süredir (Hideout Management, yakıt, Bitcoin farm'daki ekran kartı sayısı değiştirir); bit pazarı ücreti tarkov.dev formülüyle yaklaşıktır;
  oyun üretim başlatmayı loglara yazmadığı için zamanlayıcı elle başlatılır. Fiyatlar json.tarkov.dev'den, 3 saatte bir yenilenir.

## Raid geçmişi
**Raid'ler** sayfası: oyunun loglarından okunan raid'ler (harita, mod, başlangıç–bitiş saati, süre), günlere göre listelenir.
Üstte özet: raid sayısı, raid'de geçen toplam süre, ortalama raid, ortalama bekleme + yükleme, en çok oynanan harita; altta harita başına sayı ve süre.
Raid'deyken üstte "Şu an raid'de: … · 8 dk" görünür. Süzgeç: bu mod / tüm modlar, son 7 gün / 30 gün / tümü.
- Süre = oyuncunun haritada belirdiği an (`GameStarted`) ile menüye dönüş (`GC mode switched to Enabled`) arası.
- Oyun raid sırasında kapanırsa bitiş bilinmez ("bitişi bilinmiyor"); iptal edilen eşleşmeler raid sayılmaz.
- **Sonuç (hayatta kaldın / öldün), kill ve XP gösterilmez**: oyun bunları loglara yazmıyor.
- Raid'ler `%APPDATA%\tarkov-yardimci\raids.json` dosyasında saklanır; oyun veya "Clear Cache" eski logları silse de geçmiş kalır.
- **Wipe istatistikleri (isteğe bağlı)**: raid sayısı, hayatta kalma oranı, K/D, kill, en uzun seri, oyun süresi. Bu bilgiler loglarda yok, tarkov.dev'in herkese açık oyuncu profilinden gelir.
  Bunun için hesap kimliğin gönderilir ve bu **sadece izin kutusunu işaretlersen** olur. **Loglardan bul** kimliği bilgisayarında bulur, hiçbir yere göndermez. **İzni kaldır** gönderimi durdurur.
  Profilin tarkov.dev'de yoksa "bulunamadı" der. Not: yanıt biçimi gerçek bir profille henüz doğrulanmadı.

## Silahlar (silah listesi ve dizilim kurucu)
**Silahlar** sayfası silahları kalibreye ya da sınıfa göre gruplar (ya da sıralanabilir tablo); ana silah/tabanca, atış modu (otomatik, tek atış, seri) ve sınıf filtresi var. Her kutucuk silahın satıldığı hâlini gösterir: atış hızı, ergonomi, ağırlık, en ucuz fiyat, hazır dizilim sayısı ve kayıtlı dizilimlerin için ★. Fiyatlar istersen sadece tüccar seviyelerindeki tekliflerden, istersen bit pazarı olmadan hesaplanır.

**Dizilim kurucu:** iki sekme var: **Dizilim** (elle kurarsın, hazır dizilim de yüklenir) ve **Dizilim üretici**. Dizilim silahın resminin çevresine çizilir: her parça silahta durduğu yerde bir kutuda (nişangâh ve montajlar üstte, namlu tarafı solda, kabza ve dipçik sağda, şarjör ve mermi altta), ikonu, kısa adı ve ergonomi/tepme etiketiyle; kutuya tıklayınca o parçayı değiştirirsin. Ayrıca parça ağacı (silahla gelen parçalar işaretli), ergonomi, dikey/yatay tepme, isabet, namlu çıkış hızı (seçtiğin mermiyle) ve ağırlık çubukları, her biri karşılaştırdığın dizilime göre farkıyla. Bir slota tıkla: uyan parçalar kategori sekmeleri ve sıralanabilir sütunlarla (ergo, tepme, isabet, hız, ağırlık, zoom, kapasite, fiyat) listelenir, çakışanlar gri ve nedeni yazar. Geri al / yinele ve küçük değişiklik grafiği, oyunun hazır dizilimleri, adlı kayıtlar, kayıtlı bir dizilimle karşılaştırma ve arkadaşına gönderebileceğin bir dizilim kodu var. Parça listesi her parçanın en ucuz nereden alındığını, toplam alış fiyatını ve tüccara satış değerini gösterir.

**Dizilim üretici:** ergonomi, tepme ve fiyat arasındaki en iyi dizilimleri bulur. Koşullar: susturucu, nişangâh türü (yok, kolimatör, ≤4×, uzak), en az bir taktik cihaz, namlu, şarjör kapasitesi, sadece satın alınabilen parçalar, ağırlık; istediğin parçayı yasakla ya da zorunlu yap, 🔒 ile slotu koru. Sonuçlar ergonomi × tepme grafiğinde fiyata göre renkli noktalar olarak çizilir; bütçe kaydırıcısı pahalıları gizler. Bir noktaya tıklayınca o dizilim grafiğin altında silahın üstüne yerleşmiş hâliyle ve şimdiki dizilime göre farklarıyla gösterilir; **Silaha uygula** onu takar. Her dizilimde şarjör vardır. Grafik geniştir, eksenler gösterilen dizilimlere göre ayarlanır; çizgi her ergonomi için bütçeyle ulaşılabilen en düşük tepmeyi gösterir, önerilen dizilimler yanda kartlar hâlindedir. Yanında dengeli, en az tepme, en yüksek ergonomi ve varsayılandan iyi en ucuz seçenekleri var. Hepsi bu bilgisayarda hesaplanır.

**Ekipman:** Kitler sayfasının Ekipman sekmesinde raid ekipmanını kur: başlık, yüz örtüsü, gözlük, kulaklık, zırh, yelek, sırt çantası ve silah (kurduğun dizilimiyle). Toplam ağırlık, hareket, dönüş ve ergonomi cezaları, ekipmanla silahın ergonomisi, kafa ve gövde koruma sınıfı, alış ve satış fiyatı hesaplanır. Her slot için zırh sınıfına göre gruplu tablo (dayanıklılık, korunan bölgeler, sekme, ses kısma, hücre, cezalar, ağırlık, fiyat) ve en az sınıf / en fazla kg / en fazla ceza filtreleri var. Birlikte giyilemeyenler oyundaki gibi: kulaklığı engelleyen kask kulaklığı çıkarır, zırhlı yelek zırhın yerini alır, oyunun çakışan saydığı eşyalar (ör. Altyn ile çoğu maske ve kulaklık) birlikte takılamaz: önce taktığın kalır, onunla uyumsuz olanlar diğer slotların tablosunda gizlenir (bir kutucukla gri olarak gösterilebilir) ve seçilemez. Ekipmanı adıyla kaydedebilirsin.

## Kitler (raid öncesi eksik kontrolü)
**Kitler** sayfası (Ctrl+8): her raid'e girmek istediğin eşyaları bir kere listele (ör. "Customs kiti": Gamma, 2× 1911 şarjör, CMS, Grizzly, Salewa, 2× Morphine). Birden çok kit tutabilirsin, ★ ile biri aktif.
- Oyunda **Karakter → Ekipman** (ya da raid öncesi envanter) ekranını aç, ekran görüntüsü tuşuna bas. Uygulama birkaç saniye içinde görüntüyü okur ve eksikleri söyler (bildirim + ses): "Customs kit: 2 eksik — Salewa, Morphine 0/2".
- **Eşleşme bulununca / harita yüklenirken** son kontrolde eksik varsa tekrar hatırlatır (kapatılabilir).
- **Görev eşyaları:** işaretliyse, seçili haritadaki aktif görevlerin anahtarları ve yerleştirilecek eşyaları da kontrol edilir (anahtarlar anahtar kutusunda olabilir, görüntüde görünmeyebilir).
- **Ekran görüntüsünden kit oluştur:** mevcut ekipmanının görüntüsünden kiti otomatik doldurur; fazlaları ✕ ile kaldırırsın.
- Nasıl tanıyor: ızgaradaki eşyalar (cepler, yelek, çanta, güvenli kap içi, açık kutu pencereleri) simgeden; ekipman yuvalarındaki eşyalar (silah, zırh, kask, kulaklık, güvenli kap, bıçak) ve özel yuvalar (CMS, pusula…) sağ üstteki kısa ad yazısından. Sağdaki depo ve alttaki hızlı kullanım çubuğu sayılmaz.
- Sınırlar: kutuların (enjektör, doküman çantası) içi sadece açıkken görünür — kutuyu açıp ikinci bir görüntü al, ikisi birlikte sayılır. Mermi yığınlarında adet değil yığın sayılır. Silahın üzerindeki parçalar (nişangah, şarjör) ayrıca sayılmaz.
- Sadece menüde alınan görüntüler kullanılır (raid içindekilerin adında konum vardır, onlar haritaya gider). Görüntüler bu bilgisayarda okunur, hiçbir yere gönderilmez.

## Raid Intel ve sesli uyarılar
**Raid Intel** sayfası üç sekme:
- **Oturum** (loglardan): son kuyruk süresi ve harita başına ortalama bekleme, bağlandığın sunucunun bölgesi/şehri, ping ve paket kaybı (`network-connection` logu), son 24 saatte flea satışların ve kazancın, sigorta dönüşleri.
- **Bosslar**: her haritada boss'ların çıkma şansı, bölgeleri, korumaları; Goons'un en son görüldüğü harita (tarkov.dev oyuncu ihbarları).
- **Mermi tablosu**: kalibre seç, penetrasyon / hasar / zırh hasarı / parçalanma / hız ile sırala; zırh sınıfı 1–6 için renkli kaba tahmin ve fiyat.

**Sesli uyarılar** (Windows'un kendi konuşma motoru, internet gerekmez; Ayarlar → Genel'den aç/kapa): eşleşme bulundu, raid başladı, raid süresinin son 10/5/2 dakikası, flea'da eşya satıldı / süresi doldu, sigorta geldi. Durum çubuğunda raid geri sayımı görünür.
Sınır: raid sonucu (hayatta kaldın/öldün) ve çıkış adı loglara yazılmadığı için gösterilmez. Flea ve sigorta mesaj biçimleri belgelere göre yazıldı, gerçek logla henüz doğrulanmadı.

## Ekip
Üst çubuktaki **Ekip** düğmesi. Arkadaşların haritada renkli ok ve adla görünür. Eşya ayrıntısında "Ekipte gereken: Ali 2 · Ayşe 1" yazar, ekibin toplam ihtiyaç listesini de görebilirsin.
- **Dış sunucu yok.** Biri **Ekip kur** der, bilgisayarı küçük bir sunucu açar (8766 portu) ve bir kod (`TYS1-…`) verir. Diğerleri bu kodla **Katıl**ır. En fazla 10 kişi.
- Aynı ev ağında doğrudan çalışır. Farklı evlerdeyseniz ücretsiz bir VPN (Radmin VPN, ZeroTier, Tailscale) kurun ya da kuran kişi modeminde 8766 portunu yönlendirsin.
- Paylaşılan: seçtiğin takma ad, harita, son konum ve yön, (istersen) gereken eşya listen ve aktif görevlerin. Konum her ekran görüntüsünde güncellenir.
- **Ekip raid planı:** haritadaki Raid planı panelinde ekip arkadaşlarının o haritada kalan görev hedefleri, kendi renkleriyle listelenir. Sende de aktif olan görevler "ortak" etiketiyle en üstte çıkar. Tıkla → haritada göster.
- Kod gizli bir anahtar içerir; bilmeyen bağlanamaz. Ekibi kapatınca kod geçersiz olur.

## Telefon haritası
Ana penceredeki **Telefon** düğmesi → **Aç** → telefon kamerasıyla QR kodu okut. Telefon bilgisayarla aynı ağda (aynı modem/Wi-Fi) olmalı.
- Varsayılan **kapalı**. Açınca sadece ev ağında, 8765 portunda küçük bir sayfa sunulur.
- Adreste gizli bir anahtar var; anahtarı bilmeyen açamaz. **Yeni anahtar** eski QR kodlarını geçersiz yapar.
- Telefon **sadece görür**: harita, konum ve yön, çıkışlar, geçişler, aktif görev hedefleri (mesafeyle), kendi işaretlerin. Hiçbir şeyi değiştiremez.
- Her yeni ekran görüntüsünde ve görev değişikliğinde kendiliğinden güncellenir. ◎ beni takip et, ▢ tüm harita.
- İlk açılışta Windows Güvenlik Duvarı sorarsa **Özel ağlar**'a izin ver.

## Bir kerelik kurulum (neden gerekli)
Oyun tam görev listeni loglara yazmaz; sadece "başladı / tamamlandı / başarısız" olaylarını yazar ve eski logları siler
(launcher'daki "Clear Cache" de siler). Bu yüzden ilk açılışta:
1. Seviyeni yaz (Alınabilir sekmesi buna göre süzülür).
2. Görevlerin: sihirbaz önce loglarda ne olduğunu gösterir (oturum sayısı, aktif / tamamlanan / başarısız görevler). Loglar profilin başına kadar gidiyorsa (Debut gibi ilk görevlerden biri loglarda varsa) listeyi kontrol edip **Bitir**'e basman yeter.
   Gitmiyorsa logların hangi tarihten başladığını söyler ve bir kez ekran görüntüsü ister: oyunda Tüccarlar → Görevler ekranını aç, **Show completed** ve **Show locked** işaretli olsun, soldaki oklarla alt görevleri aç; sonra her tüccarı seçip ekran görüntüsü tuşuna bas (liste uzunsa kaydırıp tekrar bas). Uygulamaya dönmen gerekmez: bu adım açıkken alınan her yeni görüntü kendiliğinden, bu bilgisayarda okunur. Görevin durumu satırın renginden okunur: mavi-gri tamamlandı, kahverengi aktif, yeşil tik alınabilir, kırmızı ve kilitli kilitli. Aktifler aktif listesine, tamamlananlar **Tamamlandı olarak işaretlenecek** listesine düşer; emin olunamayanlar **Kontrol et** altında **Aktif**, **Tamamlandı** ya da **Hiçbiri** diyene kadar bekler. Raid içinde alınan konum görüntüleri atlanır. Eski görüntüler için "Dosya seç…", elle aramak da mümkün; yanlışı ✕ ile kaldır.
   Aktif ve tamamlanan görevlerden önceki zincir tamamlanmış sayılır; ekranda alınmamış görünen görev aktif sayılmaz.
3. Sonrasını uygulama loglardan takip eder; ilerleme `%APPDATA%\tarkov-yardimci\progress.json` içinde saklanır.

Lightkeeper ve BTR Driver görevleri raid içinde loglara her zaman yazılmaz; bunları elle işaretle.

### Yeni açılan görevler
Bir görev tamamlanınca (loglardan ya da elle) uygulama, o göreve bağlı ve diğer ön koşulları da tamam olan görevleri bulur: "Yeni açılan görev: …" bildirimi çıkar, **Göster** ile listede açılır, görev Alınabilir sekmesinde 24 saat **yeni** rozetiyle işaretli kalır.
Seviyen yetmiyorsa "(Sv 25'te)" yazar; tüccarda gecikmeyle çıkan görevler için (ör. 10 saat) "~10 saat sonra" yazar. Hesap aktif moda göre yapılır (PvP, PvE, PvP Season).
Sınır: oyunun yeni sürümünde birçok görev başka bir görevle değil sunucu tarafındaki bir değişkenle ya da diyalogla açılıyor; tarkov.dev verisinde bunların ön koşulu yok, bu yüzden onların ne zaman açılacağı önceden bilinemez.

## Oyun modları
PvP, PvP Season ve PvE ilerlemesi ayrı tutulur. Mod, backend logundaki `client/game/start` sunucusundan otomatik algılanır
(`gw-pvp-season` → Season, `gw-pve` → PvE). Oturum içinde mod değişirse her görev olayı o andaki moda yazılır.
Ayarlar (⚙) penceresinden modu sabitleyebilir, log ve ekran görüntüsü klasörlerini seçebilir veya otomatik buldurabilirsin.

## Doğrulanmış dosya formatları (Tarkov 1.3.5.1)
- Ekran görüntüsü: `2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png` → tarih[SS-DD]_x, y, z_dönüş(quaternion)_…
- Harita: `application_000.log` → `scene preset path:maps/customs_preset.bundle rcid:bigmap…`
- Görev: `push-notifications_000.log` → `ChatMessageReceived` JSON, `message.type` 10 = başladı (11 = başarısız, 12 = tamamlandı: henüz gerçek logda görülmedi), `templateId` = görev kimliği.

## Veri kaynağı notu
Oyunun güncel sürümünde birçok görev ön görevle değil, oyun içi değişken veya diyalogla açılıyor; tarkov.dev verisinde bu görevlerin ön koşulu yok (~300 görev). Bu yüzden **Alınabilir** listesi gerçekte açık olandan geniş olabilir; seviyeni girmek listeyi daraltır.

2026-12-03'te api.tarkov.dev "GraphQL server unavailable" veriyordu. Uygulama önce tarkov.dev sitesinin kendi kullandığı json.tarkov.dev dosyalarını kullanır, onlara ulaşılamazsa GraphQL'i dener (ikisi de ücretsiz). Sezon tarihleri ve EFT sunucu durumu da json.tarkov.dev'den gelir. Veri 6 saat önbellekte tutulur.

## Geliştirici
- `cargo test --workspace --exclude tarkov-companion` — ayrıştırıcı, ekip, telefon, veri, yazı tanıma ve kit testleri (Rust). Yapı ve kurallar: `docs/architecture.md`.
- Çeviri: Türkçe metinler anahtar, İngilizcesi `src/locales/en/*.json`. `TQ_LANG=en|tr` test modunda dili zorlar; `summary.json` eksik çevirileri `i18nMissing` olarak listeler.
- Araştırma ve yol haritası: `docs/arastirma-yol-haritasi.md`.
- Test modu: `TQ_SELFTEST=<klasör>` ile açılır, `summary.json` ve `screen.png` kaydedip kapanır. `TQ_USERDATA`, `TQ_SHOTS_DIR` ile ayrı klasörler kullanılabilir. `TQ_SELFTEST_OVERLAYS=minimap,gps` overlay pencerelerini de açıp `minimap.png`/`gps.png` kaydeder. `TQ_PHONE_PORT=<port>` test modunda telefon sunucusunu o portta açar.
- `TQ_SELFTEST_OVERLAYS=finder` + `TQ_SELFTEST_FINDER_Q=<arama>` eşya bul penceresini dener; `TQ_SELFTEST_WIZARD=1` sihirbazı test modunda da açar.
- `TQ_SELFTEST_SCAN=<png>|x,y` simgeden tanımayı, `TQ_SELFTEST_NAMESCAN=<png>|x,y` ad okumayı (`namescan.json`) dener; `TQ_SELFTEST_EVAL=<js>` arayüzde bir betik çalıştırıp sonucunu (`window.__selftest`) `summary.json`'a yazar.
- Yazı tanıma Windows'un kendi OCR motoruyla (Windows.Media.Ocr) yapılır; ek dil verisi indirilmez. Ekran yakalama yalnızca bellekte işlenir.
- Kullanılan açık kaynak paketler: Tauri (MIT/Apache-2.0), Leaflet (BSD-2), tokio, reqwest, serde, image, qrcode ve diğer Rust kitaplıkları (`Cargo.lock`).
- Eşya tarama, tarama geçmişi, bilgi kutusu ve hızlı bağlantılar fikir olarak RatScanner'dan alındı; RatScanner'ın kodu (Elastic License 2.0 tabanlı) kopyalanmadı, hepsi bu projede yazıldı.
- Uygulama simgesi `src/assets/icon.png` bu projede çizildi (pusula). Durum çubuğu ana süreçteki `status:get` IPC'sinden 5 sn'de bir okur.

Harita çizimleri, projeksiyon ve oyun verisi: [tarkov.dev](https://tarkov.dev) (açık kaynak). Görev fotoğrafları ve açıklamaları: [Escape from Tarkov wiki](https://escapefromtarkov.fandom.com), [CC BY-NC-SA](https://www.fandom.com/licensing). Ayrıntı: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Bu proje Battlestate Games ile bağlantılı değildir.
