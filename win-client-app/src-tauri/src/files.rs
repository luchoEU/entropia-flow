use crate::error::{text, HostError, HostResult};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{fs, io::ErrorKind, path::Path, time::UNIX_EPOCH};

fn fail(code: &'static str) -> impl Fn(std::io::Error) -> HostError {
    move |error| HostError::new(if error.kind() == ErrorKind::NotFound { "NE_FS_NOPATHE" } else { code }, error)
}

pub fn call(method: &str, args: &Value) -> HostResult {
    let path = || text(args, "path");
    match method {
        "readFile" => Ok(json!(String::from_utf8_lossy(&fs::read(path()?).map_err(fail("NE_FS_FILRDER"))?))),
        "readBinaryFile" => Ok(json!(STANDARD.encode(fs::read(path()?).map_err(fail("NE_FS_FILRDER"))?))),
        "writeFile" => fs::write(path()?, text(args, "data")?).map(|_| Value::Null).map_err(fail("NE_FS_FILWRER")),
        "writeBinaryFile" => {
            let data = STANDARD.decode(text(args, "data")?).map_err(|error| HostError::new("NE_FS_FILWRER", error))?;
            fs::write(path()?, data).map(|_| Value::Null).map_err(fail("NE_FS_FILWRER"))
        }
        "remove" => {
            let path = Path::new(path()?);
            let result = if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
            result.map(|_| Value::Null).map_err(fail("NE_FS_REMVERR"))
        }
        "createDirectory" => {
            let path = Path::new(path()?);
            if path.exists() { return Err(HostError::new("NE_FS_DIRCRER", "Path already exists")); }
            fs::create_dir_all(path).map(|_| Value::Null).map_err(fail("NE_FS_DIRCRER"))
        }
        "readDirectory" => {
            let entries = fs::read_dir(path()?).map_err(fail("NE_FS_NOPATHE"))?;
            Ok(Value::Array(entries.flatten().map(|entry| json!({
                "entry": entry.file_name().to_string_lossy(),
                "path": entry.path().to_string_lossy(),
                "type": if entry.path().is_dir() { "DIRECTORY" } else { "FILE" },
            })).collect()))
        }
        "getStats" => {
            let stats = fs::metadata(path()?).map_err(fail("NE_FS_NOPATHE"))?;
            let millis = |time: std::io::Result<std::time::SystemTime>| time.ok()
                .and_then(|value| value.duration_since(UNIX_EPOCH).ok()).map_or(0, |value| value.as_millis() as u64);
            Ok(json!({ "size": stats.len(), "isFile": stats.is_file(), "isDirectory": stats.is_dir(),
                "createdAt": millis(stats.created()), "modifiedAt": millis(stats.modified()) }))
        }
        "copy" => fs::copy(text(args, "source")?, text(args, "destination")?).map(|_| Value::Null).map_err(fail("NE_FS_COPYERR")),
        "move" => fs::rename(text(args, "source")?, text(args, "destination")?).map(|_| Value::Null).map_err(fail("NE_FS_MOVEERR")),
        _ => Err(HostError::new("NE_RT_NATNTIM", format!("Unknown filesystem method: {method}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_the_error_codes_the_client_checks() {
        // Arrange
        let directory = std::env::temp_dir().join(format!("flow-files-{}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        let args = json!({ "path": directory.to_string_lossy() });
        // Act
        let missing = call("readFile", &args).unwrap_err().code;
        call("createDirectory", &args).unwrap();
        let repeated = call("createDirectory", &args).unwrap_err().code;
        // Assert
        assert_eq!(missing, "NE_FS_NOPATHE");
        assert_eq!(repeated, "NE_FS_DIRCRER");
        assert_eq!(call("getStats", &args).unwrap()["isDirectory"], json!(true));
    }
}
