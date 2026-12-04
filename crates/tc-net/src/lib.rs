//! LAN ekip, telefon haritası sunucusu, QR, fare kancası (squad.js, phone.js, clickhook.js + TarkovYardimciFare.cs).
//! KURAL: oyun işlemine, belleğine, ağ trafiğine, BattlEye'a dokunulmaz. Fare kancası SADECE DİNLER
//! (olayı engellemez/değiştirmez, girdi göndermez). Dış sunucu yok; ekip ve telefon yalnızca yerel ağda.
//! Tokio ortamı içinden çağrılırsa o ortamı, değilse kendi küçük ortamını kullanır.
//!
//! Genel API:
//! ```ignore
//! // ---- squad (src/squad.js) ----
//! pub fn create_squad(get_self: impl Fn() -> Value + Send + Sync + 'static,
//!                     on_change: impl Fn(Value) + Send + Sync + 'static) -> Squad;
//! impl Squad {
//!     pub fn host(&self, base_port: u16) -> Value;   // state; 11 port denenir (8766…)
//!     pub fn join(&self, code: &str) -> Value;        // "TYS1-<host>-<port>-<token32>"
//!     pub fn leave(&self);
//!     pub fn update(&self);
//!     pub fn state(&self) -> Value;                   // {role, selfId, port, codes:[{code,name,vpn}], connected, error, members, max}
//! }
//! pub fn squad::clean_member(m: &Value) -> Option<Value>;
//! pub fn squad::parse_code(code: &str) -> Option<(String, u16, String)>;
//! pub fn squad::lan_addresses() -> Vec<Value>;        // [{address,name,vpn,score}]
//!
//! // ---- phone (src/phone.js) ----
//! pub struct PhoneOptions { pub get_token: Arc<dyn Fn() -> String + Send + Sync>,
//!                           pub build_state: Arc<dyn Fn() -> BoxFuture<anyhow::Result<Value>> + Send + Sync>,
//!                           pub get_svg: Arc<dyn Fn(String) -> BoxFuture<anyhow::Result<String>> + Send + Sync>,
//!                           pub base_port: u16 }   // BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>
//! pub fn create_phone_server(opts: PhoneOptions) -> PhoneServer;
//! impl PhoneServer {
//!     pub fn start(&self) -> Value;   // status
//!     pub fn stop(&self) -> Value;    // status
//!     pub fn notify(&self);           // bağlı telefonlara "event: update" (300 ms birleştirilir)
//!     pub fn status(&self) -> Value;  // {running, port, urls:[{url,name}], clients, error}
//! }
//! pub fn qr_data_url(text: &str) -> String;           // "data:image/png;base64,…" (240 px, kenar 1); hata: ""
//! pub fn phone::lan_addresses() -> Vec<Value>;        // [{address,name,score}]
//!
//! // ---- clickhook (src/clickhook.js + native/TarkovYardimciFare.cs) ----
//! pub fn create_click_hook(is_enabled: impl Fn() -> bool + Send + Sync + 'static,
//!                          on_shift_click: impl Fn() + Send + Sync + 'static) -> ClickHook;
//! impl ClickHook {
//!     pub fn start(&self) -> Value;   // state
//!     pub fn stop(&self);
//!     pub fn state(&self) -> Value;   // {running, starting, error, method: "native"|null}
//!     pub fn set_any_window(&self, any: bool); // deneme: her pencerede bildir
//! }
//! ```
mod net;

pub mod clickhook;
pub mod phone;
pub mod squad;

pub use clickhook::{create_click_hook, ClickHook};
pub use net::BoxFuture;
pub use phone::{create_phone_server, qr_data_url, PhoneOptions, PhoneServer};
pub use squad::{create_squad, Squad};
