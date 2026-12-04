# Rust'a taşıma (Electron → Tauri 2)

Arayüz (`src/renderer`, Leaflet haritası, `src/phone`) aynı HTML/JS olarak kalır. Arka uç (Electron ana süreci, `src/*.js`) Rust'a taşınır.

## Kesin kurallar (değişmez)
- Oyun işlemine, belleğine, ağ trafiğine ya da BattlEye'a **hiçbir şekilde dokunulmaz**. Enjeksiyon yok, oyuna girdi gönderilmez ya da otomatikleştirilmez.
- Oyunun diske yazdığı dosyalar (loglar, ekran görüntüleri) yalnızca **salt okunur** açılır.
- Ekran yakalama (F3/Shift+Click tanıma) yalnızca bellekte işlenir; diske yazılmaz, hiçbir yere gönderilmez.
- Ücretli servis ya da API kullanılmaz. Çevrimiçi veri yalnızca ücretsiz tarkov.dev'den gelir, artı GitHub Releases'tan sürüm denetimi.
- Testler gerçek Tarkov klasörlerine asla yazmaz: `TQ_USERDATA` ve `TQ_SHOTS_DIR` ile ayrı klasör kullanılır.
- RatScanner Elastic License kapsamındadır: ondan yalnızca fikir alınır, kod alınmaz. GPL projelerden kod kopyalanmaz.

## Yapı (Cargo workspace)
| crate | İçerik | JS kaynağı |
|---|---|---|
| `crates/tc-core` | JSON dosyaları, zaman, HTTP (`HTTP`, `get_text`), `cached_fetch`/`cached_json`, `i18n` (`T!` makrosu), `Emit` türü | main.js yardımcıları, i18n.js |
| `crates/tc-logs` | log ayrıştırıcıları, oyun oturumu, raid izleyici | parsers.js, gamesession.js, raids.js |
| `crates/tc-data` | tarkov.dev verisi: görevler, eşya veritabanı, hideout, harita katmanları, intel, `find_interactive_map` | tarkovdata.js, itemdb.js, hideout.js, maplayers.js, extradata.js, renderer/mapcore.js |
| `crates/tc-vision` | OCR, kit yerleşimi okuma, kısa ad eşleştirme, ad tarama, ekran yakalama | ocr.js, ocr-worker.js, kits.js, scan.js |
| `crates/tc-net` | LAN ekip, telefon haritası sunucusu, QR, fare kancası (WH_MOUSE_LL) | squad.js, phone.js, clickhook.js, native/TarkovYardimciFare.cs |
| `src-tauri` | Ana uygulama: IPC dağıtımı, ayarlar/ilerleme, izleyiciler, overlay pencereleri, kısayollar, güncelleyici, self-test | main.js, overlays.js, updater.js, preload.js |

- Alan crate'leri (`tc-logs`, `tc-data`, `tc-vision`, `tc-net`) **Tauri'ye bağımlı değildir**. Arayüze bir şey göndermeleri gerekiyorsa `tc_core::Emit` (`Arc<dyn Fn(&str, Value)>`) alırlar.
- IPC: arayüz tek bir Tauri komutu çağırır, `ipc(channel, arg)`. Kanal adları Electron'dakilerle aynıdır (bkz. `src/renderer/bridge.js`). Rust'ın döndürdüğü JSON, JS'in döndürdüğüyle **aynı biçimde** olmalıdır: alan adları camelCase, `null`/eksik alan davranışı da aynı. Arayüz kodu değiştirilmez.
- Veri yapıları JSON'a birebir gidiyorsa `serde_json::Value` kullanılabilir. Biçim sabitse `#[serde(rename_all = "camelCase")]` struct tercih edilir.
- Kullanıcıya görünen metinler: `tc_core::T!("Türkçe kaynak", n = 3)`. Anahtar JS'tekiyle birebir aynı olmalıdır ki `src/locales/en/*.json` çevirileri çalışsın.
- Testler: `test/*.test.js` içindeki doğrulamalar ilgili crate'te `#[cfg(test)]` olarak yeniden yazılır.
