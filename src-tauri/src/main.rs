// No console window behind the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod wire;

use std::{sync::Arc, thread};
use tauri::Manager;

fn main() {
    let engine = Arc::new(engine::Engine::default());
    let shared = engine.clone();
    tauri::Builder::default()
        // Two copies would overwrite each other's project.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .register_asynchronous_uri_scheme_protocol("engine", move |_, request, responder| {
            let engine = shared.clone();
            // Models take a while, and the window must stay free.
            thread::spawn(move || responder.respond(engine.answer(request)));
        })
        .setup(move |app| {
            engine.start(app.path().resource_dir()?.join("onnxruntime.dll"));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("EliteCut could not start");
}
