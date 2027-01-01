use crate::error::{number, text, HostError, HostResult};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{atomic::{AtomicU64, Ordering}, Mutex}};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub struct Windows {
    /// Window numbers stand in for process IDs, so they must not repeat across runs.
    next: AtomicU64,
    pub main: u64,
    /// Windows that report a close request to their page instead of closing.
    pub asks_before_close: Mutex<HashMap<String, bool>>,
}

impl Windows {
    pub fn new() -> Self {
        let start = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |time| time.as_secs());
        Self { next: AtomicU64::new(start + 1), main: start, asks_before_close: Mutex::default() }
    }
}

pub fn label(id: u64) -> String { format!("w{id}") }

fn page_url(path: &str) -> Result<tauri::Url, HostError> {
    let base = if cfg!(windows) { "http://flow.localhost" } else { "flow://localhost" };
    if !path.starts_with('/') || path.starts_with("//") { return Err(HostError::new("NE_WD_INVURL", "Window pages are local paths")); }
    format!("{base}{path}").parse().map_err(|error| HostError::new("NE_WD_INVURL", error))
}

/// Runs before each page: identifies the window and installs the host interface.
fn page_script(app: &AppHandle, id: u64) -> String {
    let host = app.state::<crate::Host>();
    let values = json!({
        "id": id, "pid": std::process::id(), "path": crate::page_path(&host.root), "args": std::env::args().collect::<Vec<_>>(),
        "os": match std::env::consts::OS { "macos" => "Darwin", "windows" => "Windows", _ => "Linux" },
    });
    format!("window.__FLOW_HOST__ = {values};\n{}", include_str!("../../host/bridge.js"))
}

pub fn create(app: &AppHandle, id: u64, url: &str, options: &Value) -> HostResult {
    let failed = |error: tauri::Error| HostError::new("NE_WD_CRFAIL", error);
    let flag = |name: &str, default: bool| options[name].as_bool().unwrap_or(default);
    let size = |name: &str| options[name].as_f64();
    let mut builder = WebviewWindowBuilder::new(app, label(id), WebviewUrl::CustomProtocol(page_url(url)?))
        .title(options["title"].as_str().unwrap_or("Entropia Flow"))
        .inner_size(size("width").unwrap_or(800.0), size("height").unwrap_or(600.0))
        .decorations(!flag("borderless", false))
        .transparent(flag("transparent", false))
        .always_on_top(flag("alwaysOnTop", false))
        .resizable(flag("resizable", true))
        .visible(!flag("hidden", false))
        .focused(!flag("hidden", false))
        .accept_first_mouse(true)
        .disable_drag_drop_handler()
        .devtools(flag("enableInspector", false) || cfg!(debug_assertions))
        .initialization_script(page_script(app, id));
    // The hidden client page serves every window, so WebKit must not slow it down.
    #[cfg(target_os = "macos")]
    { builder = builder.background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled); }
    if let (Some(width), Some(height)) = (size("minWidth"), size("minHeight")) { builder = builder.min_inner_size(width, height); }
    #[cfg(not(windows))]
    if let (Some(x), Some(y)) = (size("x"), size("y")) { builder = builder.position(x, y); }
    #[cfg(windows)]
    {
        builder = builder
            // Overlays draw their own edges over the game.
            .shadow(!flag("borderless", false))
            // The hidden client page must keep its timers running. Every window needs the same arguments.
            .additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
    }
    if flag("center", false) { builder = builder.center(); }
    app.state::<Windows>().asks_before_close.lock().unwrap().insert(label(id), !flag("exitProcessOnClose", true));
    let _window = builder.build().map_err(failed)?;
    // Saved Windows positions are screen pixels.
    #[cfg(windows)]
    if let (Some(x), Some(y)) = (size("x"), size("y")) { _window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(failed)?; }
    Ok(json!({ "pid": id }))
}

/// The handle the relay uses to resize and capture an overlay on Windows.
fn native_handle(window: &WebviewWindow) -> HostResult {
    #[cfg(windows)]
    { window.hwnd().map(|handle| json!(handle.0 as usize)).map_err(|error| HostError::new("NE_WD_NOHNDL", error)) }
    #[cfg(not(windows))]
    { let _ = window; Err(HostError::new("NE_WD_NOHNDL", "Window handles are only used on Windows")) }
}

pub fn call(window: &WebviewWindow, method: &str, args: &Value) -> HostResult {
    let app = window.app_handle();
    let failed = |error: tauri::Error| HostError::new("NE_WD_UNLTOUP", error);
    let done = |result: tauri::Result<()>| result.map(|_| Value::Null).map_err(failed);
    let target = || match args["id"].as_u64() {
        Some(id) => app.get_webview_window(&label(id)).ok_or_else(|| HostError::new("NE_WD_NOWIN", "Unknown window")),
        None => Ok(window.clone()),
    };
    // Windows positions are screen pixels; Mac positions are points.
    let scale = window.scale_factor().map_err(failed)?;
    match method {
        "create" => create(app, app.state::<Windows>().next.fetch_add(1, Ordering::Relaxed), text(args, "url")?, &args["options"]),
        "isAlive" => Ok(json!(args["id"].as_u64().is_some_and(|id| app.get_webview_window(&label(id)).is_some()))),
        "nativeHandle" => native_handle(&target()?),
        "move" => {
            let (x, y) = (number(args, "x")?, number(args, "y")?);
            done(if cfg!(windows) { window.set_position(tauri::PhysicalPosition::new(x, y)) } else { window.set_position(tauri::LogicalPosition::new(x, y)) })
        }
        "getPosition" => {
            let position = window.outer_position().map_err(failed)?;
            let divisor = if cfg!(windows) { 1.0 } else { scale };
            Ok(json!({ "x": (position.x as f64 / divisor).round() as i64, "y": (position.y as f64 / divisor).round() as i64 }))
        }
        "getSize" => {
            let size = window.inner_size().map_err(failed)?.to_logical::<f64>(scale);
            Ok(json!({ "width": size.width.round() as i64, "height": size.height.round() as i64 }))
        }
        "setSize" => {
            if let (Some(width), Some(height)) = (args["minWidth"].as_f64(), args["minHeight"].as_f64()) {
                window.set_min_size(Some(tauri::LogicalSize::new(width, height))).map_err(failed)?;
            }
            let current = window.inner_size().map_err(failed)?.to_logical::<f64>(scale);
            let width = args["width"].as_f64().unwrap_or(current.width);
            let height = args["height"].as_f64().unwrap_or(current.height);
            done(window.set_size(tauri::LogicalSize::new(width, height)))
        }
        "center" => done(window.center()),
        "show" => done(window.show()),
        "hide" => done(window.hide()),
        "focus" => done(window.set_focus()),
        "isVisible" => window.is_visible().map(|value| json!(value)).map_err(failed),
        "setTitle" => done(window.set_title(text(args, "title")?)),
        "beginDrag" => done(window.start_dragging()),
        _ => Err(HostError::new("NE_RT_NATNTIM", format!("Unknown window method: {method}"))),
    }
}
