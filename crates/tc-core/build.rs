// The English strings are embedded with include_dir!, which doesn't tell Cargo about new files.
// Watching the folder rebuilds this crate when a locale file is added, removed or changed.
fn main() {
    println!("cargo:rerun-if-changed=../../src/locales/en");
}
