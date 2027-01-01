//! Dialogs, notifications, clipboard, environment, and update manifests.
use crate::error::{text, HostError, HostResult};
use serde_json::{json, Value};

fn dialog(args: &Value) -> rfd::FileDialog {
    let mut dialog = rfd::FileDialog::new();
    if let Some(title) = args["title"].as_str() { dialog = dialog.set_title(title); }
    for filter in args["filters"].as_array().into_iter().flatten() {
        let extensions: Vec<&str> = filter["extensions"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|value| *value != "*").collect();
        if !extensions.is_empty() { dialog = dialog.add_filter(filter["name"].as_str().unwrap_or("Files"), &extensions); }
    }
    if let Some(path) = args["defaultPath"].as_str() {
        let path = std::path::Path::new(path);
        if path.is_dir() { dialog = dialog.set_directory(path); }
        else {
            if let Some(parent) = path.parent().filter(|parent| parent.is_dir()) { dialog = dialog.set_directory(parent); }
            if let Some(name) = path.file_name() { dialog = dialog.set_file_name(name.to_string_lossy()); }
        }
    }
    dialog
}

fn message_box(args: &Value) -> HostResult {
    use rfd::{MessageButtons as Buttons, MessageDialogResult as Answer, MessageLevel};
    let buttons = match args["choice"].as_str() {
        Some("OK_CANCEL") => Buttons::OkCancel,
        Some("YES_NO") => Buttons::YesNo,
        Some("YES_NO_CANCEL") => Buttons::YesNoCancel,
        _ => Buttons::Ok,
    };
    let level = match args["icon"].as_str() { Some("ERROR") => MessageLevel::Error, Some("WARNING") => MessageLevel::Warning, _ => MessageLevel::Info };
    let answer = rfd::MessageDialog::new().set_title(args["title"].as_str().unwrap_or("Entropia Flow"))
        .set_description(args["content"].as_str().unwrap_or("")).set_buttons(buttons).set_level(level).show();
    Ok(json!(match answer { Answer::Yes => "YES", Answer::No => "NO", Answer::Cancel => "CANCEL", _ => "OK" }))
}

pub fn call(method: &str, args: &Value) -> HostResult {
    let failed = |error: &dyn std::fmt::Display| HostError::new("NE_OS_UNLTOUP", error);
    match method {
        "os.showOpenDialog" => {
            let paths = if args["multiSelections"] == json!(true) { dialog(args).pick_files().unwrap_or_default() }
                else { dialog(args).pick_file().into_iter().collect() };
            Ok(json!(paths.iter().map(|path| path.to_string_lossy()).collect::<Vec<_>>()))
        }
        "os.showSaveDialog" => Ok(json!(dialog(args).save_file().map(|path| path.to_string_lossy().into_owned()).unwrap_or_default())),
        "os.showFolderDialog" => Ok(json!(dialog(args).pick_folder().map(|path| path.to_string_lossy().into_owned()).unwrap_or_default())),
        "os.showMessageBox" => message_box(args),
        "os.showNotification" => notify_rust::Notification::new().summary(text(args, "title")?).body(text(args, "content")?)
            .show().map(|_| Value::Null).map_err(|error| failed(&error)),
        "os.open" => open::that_detached(text(args, "url")?).map(|_| Value::Null).map_err(|error| failed(&error)),
        "os.getEnv" => Ok(json!(std::env::var(text(args, "key")?).unwrap_or_default())),
        "clipboard.writeText" => {
            let data = text(args, "data")?.to_owned();
            arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_text(data)).map(|_| Value::Null).map_err(|error| failed(&error))
        }
        "updater.checkForUpdates" => {
            let failed = |error: &dyn std::fmt::Display| HostError::new("NE_UP_CUPDERR", error);
            let body = ureq::get(text(args, "url")?).timeout(std::time::Duration::from_secs(15)).call().map_err(|error| failed(&error))?
                .into_string().map_err(|error| failed(&error))?;
            serde_json::from_str(&body).map_err(|error| HostError::new("NE_UP_CUPDERR", error))
        }
        _ => Err(HostError::new("NE_RT_NATNTIM", format!("Unknown method: {method}"))),
    }
}
