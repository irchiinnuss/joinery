// No console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // A quick, windowless answer for the launcher and the bundle check.
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("joinery-app {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    joinery_app_lib::run()
}
