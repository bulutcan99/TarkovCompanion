//! LAN squad, phone map server, QR, Alt+Shift+Click and in-game hotkeys (key-state polling, no hooks) (squad.js, phone.js, clickhook.js + TarkovYardimciFare.cs).
//! RULE: the game process, its memory, its network traffic and BattlEye are never touched. Click and hotkey detection ONLY READS
//! key state (it neither blocks nor alters input, sends none). No external server; squad and phone work on the local network only.
//! If called from within a Tokio runtime it uses that runtime, otherwise its own small one.
//!
//! Genel API:
//! ```ignore
//! // ---- squad (src/squad.js) ----
//! pub fn create_squad(get_self: impl Fn() -> Value + Send + Sync + 'static,
//!                     on_change: impl Fn(Value) + Send + Sync + 'static) -> Squad;
//! impl Squad {
//!     pub fn host(&self, base_port: u16) -> Value;   // state; 11 ports are tried (8766…)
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
//!     pub fn notify(&self);           // sends "event: update" to connected phones (coalesced over 300 ms)
//!     pub fn status(&self) -> Value;  // {running, port, urls:[{url,name}], clients, error}
//! }
//! pub fn qr_data_url(text: &str) -> String;           // "data:image/png;base64,…" (240 px, margin 1); on error: ""
//! pub fn phone::lan_addresses() -> Vec<Value>;        // [{address,name,score}]
//!
//! // ---- clickhook (src/clickhook.js + native/TarkovYardimciFare.cs) ----
//! pub fn create_click_hook(is_enabled: impl Fn() -> bool + Send + Sync + 'static,
//!                          on_shift_click: impl Fn() + Send + Sync + 'static) -> ClickHook;
//! impl ClickHook {
//!     pub fn start(&self) -> Value;   // state
//!     pub fn stop(&self);
//!     pub fn state(&self) -> Value;   // {running, starting, error, method: "native"|null}
//!     pub fn set_any_window(&self, any: bool); // for testing: report in any window
//! }
//! ```
mod net;

pub mod clickhook;
pub mod keyhook;
pub mod phone;
pub mod squad;

pub use clickhook::{create_click_hook, ClickHook};
pub use net::BoxFuture;
pub use phone::{create_phone_server, qr_data_url, PhoneOptions, PhoneServer};
pub use squad::{create_squad, Squad};
