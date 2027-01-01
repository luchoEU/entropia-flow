// Prevents an extra console window on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod error;
mod files;
mod process;
mod resources;
mod storage;
mod system;
mod windows;

use error::{text, HostError, HostResult};
use serde_json::{json, Value};
use std::{fs::OpenOptions, io::Write, path::{Path, PathBuf}, sync::Arc};
use tauri::{menu::{CheckMenuItemBuilder, Menu, MenuItemBuilder, Submenu}, tray::TrayIconBuilder, AppHandle, Manager, RunEvent, WebviewWindow, WindowEvent};

pub struct Host {
    /// The directory holding resources, relay, storage, and the log.
    pub root: PathBuf,
    processes: process::Processes,
}

/// Dispatch an event to the page of one window.
fn emit(app: &AppHandle, label: &str, name: &str, detail: &Value) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.eval(format!("window.__flowHostEvent && window.__flowHostEvent({}, {detail})", json!(name)));
    }
}

fn set_tray(app: &AppHandle, args: &Value) -> HostResult {
    let failed = |error: tauri::Error| HostError::new("NE_OS_TRAYERR", error);
    let menu = Menu::new(app).map_err(failed)?;
    for item in args["menuItems"].as_array().into_iter().flatten() {
        let (id, label) = (item["id"].as_str().unwrap_or(""), item["text"].as_str().unwrap_or(""));
        let enabled = item["isDisabled"] != json!(true);
        if label == "-" {
            menu.append(&tauri::menu::PredefinedMenuItem::separator(app).map_err(failed)?).map_err(failed)?;
        } else if item["isChecked"] == json!(true) {
            menu.append(&CheckMenuItemBuilder::with_id(id, label).enabled(enabled).checked(true).build(app).map_err(failed)?).map_err(failed)?;
        } else {
            menu.append(&MenuItemBuilder::with_id(id, label).enabled(enabled).build(app).map_err(failed)?).map_err(failed)?;
        }
    }
    if let Some(tray) = app.tray_by_id("flow") {
        tray.set_menu(Some(menu)).map_err(failed)?;
        return Ok(Value::Null);
    }
    // Page paths name icons from the client directory, as `/resources/img/...`.
    let icon = text(args, "icon")?;
    let icon = resources::read(&app.state::<Host>().root, icon.strip_prefix("/resources").unwrap_or(icon))
        .ok_or_else(|| HostError::new("NE_OS_TRAYERR", "The tray icon is missing"))?;
    TrayIconBuilder::with_id("flow").menu(&menu)
        .icon(tauri::image::Image::from_bytes(&icon).map_err(failed)?)
        .icon_as_template(args["useTemplateIcon"] == json!(true))
        .on_menu_event(|app, event| {
            let main = windows::label(app.state::<windows::Windows>().main);
            emit(app, &main, "trayMenuItemClicked", &json!({ "id": event.id().as_ref() }));
        })
        .build(app).map_err(failed)?;
    Ok(Value::Null)
}

fn log(root: &Path, message: &str) -> HostResult {
    let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |value| value.as_millis());
    OpenOptions::new().create(true).append(true).open(root.join("neutralinojs.log"))
        // One write per line, so concurrent messages do not interleave.
        .and_then(|mut file| file.write_all(format!("INFO {time} {message}\n").as_bytes()))
        .map(|_| Value::Null).map_err(|error| HostError::new("NE_RT_APILOGE", error))
}

fn call(window: &WebviewWindow, method: &str, args: &Value) -> HostResult {
    let app = window.app_handle().clone();
    let host = app.state::<Host>();
    let storage_directory = host.root.join(".storage");
    let (namespace, name) = method.split_once('.').unwrap_or((method, ""));
    match (namespace, name) {
        ("storage", "getData") => storage::get(&storage_directory, text(args, "key")?),
        ("storage", "setData") => storage::set(&storage_directory, text(args, "key")?, args["data"].as_str()),
        ("storage", "getKeys") => storage::keys(&storage_directory),
        ("filesystem", _) => files::call(name, args),
        ("window", _) => windows::call(window, name, args),
        ("debug", "log") => log(&host.root, text(args, "message")?),
        ("os", "execCommand") => process::exec(text(args, "command")?),
        ("os", "spawnProcess") => {
            let (events, label) = (app.clone(), window.label().to_owned());
            host.processes.spawn(window.label(), args, Arc::new(move |event| emit(&events, &label, "spawnedProcess", &event)))
        }
        ("os", "updateSpawnedProcess") => host.processes.update(args),
        ("os", "setTray") => set_tray(&app, args),
        ("os", "getPath") => {
            let path = match text(args, "name")? { "documents" => app.path().document_dir(), "temp" => app.path().temp_dir(), _ => app.path().app_data_dir() };
            path.map(|path| json!(page_path(&path))).map_err(|error| HostError::new("NE_OS_INVKNPT", error))
        }
        // The main window is the client: leaving it ends the host and every window.
        ("app", "exit") if window.label() == windows::label(app.state::<windows::Windows>().main) => { app.exit(0); Ok(Value::Null) }
        ("app", "exit") => window.destroy().map(|_| Value::Null).map_err(|error| HostError::new("NE_WD_UNLTOUP", error)),
        // The page exits next; the new process starts independently of that.
        ("app", "restartProcess") => std::env::current_exe()
            .and_then(|executable| std::process::Command::new(executable).args(std::env::args_os().skip(1)).spawn())
            .map(|_| Value::Null).map_err(|error| HostError::new("NE_OS_UNLTOUP", error)),
        _ => system::call(method, args),
    }
}

/// The single native entry point of the client pages.
#[tauri::command]
async fn host(window: WebviewWindow, method: String, args: Value) -> Result<Value, Value> {
    tauri::async_runtime::spawn_blocking(move || call(&window, &method, &args).map_err(|error| error.to_value()))
        .await.unwrap_or_else(|error| Err(HostError::new("NE_RT_APIFAIL", error).to_value()))
}

/// Pages receive paths with forward slashes on every platform.
pub fn page_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    if cfg!(windows) { path.replace('\\', "/") } else { path.into_owned() }
}

fn argument(name: &str) -> Option<String> {
    std::env::args().find_map(|value| value.strip_prefix(name).map(str::to_owned))
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|value| value.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8", "js" => "text/javascript; charset=utf-8", "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json", "svg" => "image/svg+xml", "png" => "image/png", "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif", "webp" => "image/webp", "ico" => "image/x-icon", "woff2" => "font/woff2", "woff" => "font/woff",
        "ttf" => "font/ttf", "wasm" => "application/wasm", "mp3" => "audio/mpeg", "wav" => "audio/wav", _ => "application/octet-stream",
    }
}

#[cfg(target_os = "macos")]
extern "C" {
    fn flow_mac_window_start();
    fn flow_mac_menu_start();
}

fn main() {
    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        rfd::MessageDialog::new().set_title("Entropia Flow").set_level(rfd::MessageLevel::Error)
            .set_description("The Microsoft Edge WebView2 Runtime is missing. Install it from https://developer.microsoft.com/microsoft-edge/webview2 and start the client again.").show();
        return;
    }
    let root = argument("--path=").map(PathBuf::from)
        .or_else(|| std::env::current_exe().ok()?.parent().map(Path::to_owned))
        .expect("The client directory is unavailable");
    let url = argument("--url=").unwrap_or_else(|| "/index.html".to_owned());
    // Native behavior must be installed before the first window exists.
    #[cfg(target_os = "macos")]
    unsafe { flow_mac_window_start() };
    let served = root.clone();
    let builder = tauri::Builder::default()
        .manage(Host { root, processes: Default::default() })
        .manage(windows::Windows::new())
        .register_uri_scheme_protocol("flow", move |_, request| {
            let path = request.uri().path();
            let found = resources::read(&served, path).map(|data| (content_type(Path::new(path)), data));
            let (status, kind, body) = match found { Some((kind, data)) => (200, kind, data), None => (404, "text/plain", Vec::new()) };
            tauri::http::Response::builder().status(status).header("Content-Type", kind).header("Cache-Control", "no-store").body(body).unwrap()
        })
        .invoke_handler(tauri::generate_handler![host])
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if app.state::<windows::Windows>().asks_before_close.lock().unwrap().get(window.label()) == Some(&true) {
                        api.prevent_close();
                        emit(app, window.label(), "windowClose", &Value::Null);
                    }
                }
                WindowEvent::Destroyed => {
                    app.state::<windows::Windows>().asks_before_close.lock().unwrap().remove(window.label());
                    app.state::<Host>().processes.stop(Some(window.label()));
                }
                _ => {}
            }
        });
    // The Mac menu library adds the client's menus beside this application menu.
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| Menu::with_items(app, &[&Submenu::new(app, "Entropia Flow", true)?]));
    builder
        .setup(move |app| {
            let main = app.state::<windows::Windows>().main;
            windows::create(app.handle(), main, &url, &json!({ "title": "Entropia Flow", "hidden": true, "exitProcessOnClose": false }))
                .map_err(|error| error.message)?;
            #[cfg(target_os = "macos")]
            unsafe { flow_mac_menu_start() };
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("The client could not start")
        .run(|_, event| {
            // Closing the last visible window must not end the client.
            if let RunEvent::ExitRequested { code: None, api, .. } = event { api.prevent_exit(); }
        });
}
