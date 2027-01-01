//! One file per key, in the format the Neutralino client wrote. Live data stays in memory.
use crate::error::{HostError, HostResult};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::ErrorKind, path::{Path, PathBuf}, sync::{atomic::{AtomicU64, Ordering}, LazyLock, Mutex, MutexGuard}};

const EXTENSION: &str = ".neustorage";
/// Republished several times a second and rebuilt on every start, so never written to disk.
const TRANSIENT: [&str; 2] = ["stream", "streamVer"];

fn memory() -> MutexGuard<'static, HashMap<PathBuf, String>> {
    static MEMORY: LazyLock<Mutex<HashMap<PathBuf, String>>> = LazyLock::new(Default::default);
    MEMORY.lock().unwrap()
}

fn valid(key: &str) -> bool {
    (1..=50).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn path(directory: &Path, key: &str) -> Result<PathBuf, HostError> {
    if !valid(key) { return Err(HostError::new("NE_ST_INVSTKY", "Invalid storage key")); }
    Ok(directory.join(format!("{key}{EXTENSION}")))
}

pub fn get(directory: &Path, key: &str) -> HostResult {
    let target = path(directory, key)?;
    if TRANSIENT.contains(&key) {
        return memory().get(&target).map(|data| json!(data))
            .ok_or_else(|| HostError::new("NE_ST_NOSTKEX", "Storage key does not exist"));
    }
    match fs::read_to_string(target) {
        Ok(data) => Ok(Value::String(data)),
        Err(error) if error.kind() == ErrorKind::NotFound => Err(HostError::new("NE_ST_NOSTKEX", "Storage key does not exist")),
        Err(error) => Err(HostError::new("NE_ST_STKEYRE", error)),
    }
}

/// `None` removes the key. Readers in other windows never see a partial value.
pub fn set(directory: &Path, key: &str, data: Option<&str>) -> HostResult {
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let target = path(directory, key)?;
    let failed = |error: std::io::Error| HostError::new("NE_ST_STKEYWE", error);
    if TRANSIENT.contains(&key) {
        let first = match data {
            Some(data) => memory().insert(target.clone(), data.to_owned()).is_none(),
            None => { memory().remove(&target); true }
        };
        // Drop the file an earlier client left behind.
        if first { let _ = fs::remove_file(target); }
        return Ok(Value::Null);
    }
    match data {
        None => match fs::remove_file(target) {
            Err(error) if error.kind() != ErrorKind::NotFound => return Err(failed(error)),
            _ => {}
        },
        Some(data) => {
            fs::create_dir_all(directory).map_err(failed)?;
            let temporary = directory.join(format!(".{key}.{}.{}.tmp", std::process::id(), SEQUENCE.fetch_add(1, Ordering::Relaxed)));
            fs::write(&temporary, data).map_err(failed)?;
            if let Err(error) = fs::rename(&temporary, &target) {
                let _ = fs::remove_file(&temporary);
                return Err(failed(error));
            }
        }
    }
    Ok(Value::Null)
}

pub fn keys(directory: &Path) -> HostResult {
    let entries = match fs::read_dir(directory) {
        Ok(entries) => Some(entries),
        Err(error) if error.kind() == ErrorKind::NotFound => None,
        Err(error) => return Err(HostError::new("NE_ST_NOSTDIR", error)),
    };
    let mut keys: Vec<String> = entries.into_iter().flatten().flatten()
        .filter_map(|entry| entry.file_name().to_str()?.strip_suffix(EXTENSION).filter(|key| valid(key) && !TRANSIENT.contains(key)).map(str::to_owned))
        .collect();
    let memory = memory();
    keys.extend(TRANSIENT.iter().filter(|key| memory.contains_key(&directory.join(format!("{key}{EXTENSION}")))).map(|key| (*key).to_owned()));
    Ok(json!(keys))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn directory(name: &str) -> PathBuf {
        let directory = std::env::temp_dir().join(format!("flow-storage-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        directory
    }

    #[test]
    fn reads_files_written_by_the_neutralino_client() {
        // Arrange
        let directory = directory("existing");
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("settings.neustorage"), "{\"a\":1}").unwrap();
        // Act
        let value = get(&directory, "settings").unwrap();
        // Assert
        assert_eq!(value, json!("{\"a\":1}"));
        assert_eq!(keys(&directory).unwrap(), json!(["settings"]));
    }

    #[test]
    fn writes_removes_and_reports_a_missing_key() {
        // Arrange
        let directory = directory("write");
        set(&directory, "a-key_1", Some("value")).unwrap();
        let written = fs::read_to_string(directory.join("a-key_1.neustorage")).unwrap();
        // Act
        set(&directory, "a-key_1", None).unwrap();
        set(&directory, "a-key_1", None).unwrap();
        // Assert
        assert_eq!(written, "value");
        assert_eq!(get(&directory, "a-key_1").unwrap_err().code, "NE_ST_NOSTKEX");
        assert_eq!(keys(&directory).unwrap(), json!([]));
    }

    #[test]
    fn live_stream_data_is_never_written_to_disk() {
        // Arrange
        let directory = directory("memory");
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("stream.neustorage"), "previous run").unwrap();
        let stale = get(&directory, "stream").unwrap_err().code;
        // Act
        set(&directory, "stream", Some("live")).unwrap();
        set(&directory, "streamVer", Some("2")).unwrap();
        let read = get(&directory, "stream").unwrap();
        let mut listed: Vec<String> = serde_json::from_value(keys(&directory).unwrap()).unwrap();
        listed.sort();
        let files = fs::read_dir(&directory).unwrap().count();
        set(&directory, "stream", None).unwrap();
        // Assert
        assert_eq!((stale, read, files), ("NE_ST_NOSTKEX", json!("live"), 0));
        assert_eq!(listed, ["stream", "streamVer"]);
        assert_eq!(get(&directory, "stream").unwrap_err().code, "NE_ST_NOSTKEX");
    }

    #[test]
    fn rejects_keys_that_could_leave_the_directory() {
        // Arrange
        let directory = directory("invalid");
        // Act
        let codes = ["../x", "a/b", "", &"k".repeat(51)].map(|key| set(&directory, key, Some("x")).unwrap_err().code);
        // Assert
        assert_eq!(codes, ["NE_ST_INVSTKY"; 4]);
    }
}
