use crate::error::{text, HostError, HostResult};
use serde_json::{json, Value};
use std::{collections::HashMap, io::{Read, Write}, process::{Child, ChildStdin, Command, Stdio}, sync::{atomic::{AtomicU32, Ordering}, Arc, Mutex}, thread};

/// Delivers a spawned process event to the window that started it.
pub type Emit = Arc<dyn Fn(Value) + Send + Sync>;

struct Spawned {
    owner: String,
    stdin: Option<ChildStdin>,
    child: Arc<Mutex<Child>>,
}

#[derive(Default)]
pub struct Processes {
    next: AtomicU32,
    running: Arc<Mutex<HashMap<u32, Spawned>>>,
}

fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut process = Command::new("cmd.exe");
        // CREATE_NO_WINDOW keeps command windows from flashing over the game.
        process.raw_arg(format!("/c {command}")).creation_flags(0x0800_0000);
        process
    }
    #[cfg(not(windows))]
    {
        let mut process = Command::new("/bin/sh");
        process.args(["-c", command]);
        process
    }
}

pub fn exec(command: &str) -> HostResult {
    let child = shell(command).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|error| HostError::new("NE_OS_UNLTOUP", error))?;
    let pid = child.id();
    let output = child.wait_with_output().map_err(|error| HostError::new("NE_OS_UNLTOUP", error))?;
    Ok(json!({ "pid": pid, "stdOut": String::from_utf8_lossy(&output.stdout), "stdErr": String::from_utf8_lossy(&output.stderr),
        "exitCode": output.status.code().unwrap_or(-1) }))
}

impl Processes {
    pub fn spawn(&self, owner: &str, args: &Value, emit: Emit) -> HostResult {
        let mut child = shell(text(args, "command")?).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().map_err(|error| HostError::new("NE_OS_UNLTOUP", error))?;
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let pid = child.id();
        let stdin = child.stdin.take();
        let mut readers = Vec::new();
        let pipes: [(&str, Option<Box<dyn Read + Send>>); 2] = [
            ("stdOut", child.stdout.take().map(|pipe| Box::new(pipe) as Box<dyn Read + Send>)),
            ("stdErr", child.stderr.take().map(|pipe| Box::new(pipe) as Box<dyn Read + Send>)),
        ];
        let child = Arc::new(Mutex::new(child));
        self.running.lock().unwrap().insert(id, Spawned { owner: owner.to_owned(), stdin, child: child.clone() });
        for (action, pipe) in pipes {
            let Some(mut pipe) = pipe else { continue };
            let emit = emit.clone();
            readers.push(thread::spawn(move || {
                let mut buffer = [0u8; 65536];
                let mut pending = Vec::new();
                while let Ok(length) = pipe.read(&mut buffer) {
                    if length == 0 { break; }
                    pending.extend_from_slice(&buffer[..length]);
                    // Hold back a character split between two reads.
                    let end = match std::str::from_utf8(&pending) {
                        Err(error) if error.error_len().is_none() => error.valid_up_to(),
                        _ => pending.len(),
                    };
                    if end == 0 { continue; }
                    let data = String::from_utf8_lossy(&pending[..end]).into_owned();
                    pending.drain(..end);
                    emit(json!({ "id": id, "pid": pid, "action": action, "data": data }));
                }
            }));
        }
        let running = self.running.clone();
        thread::spawn(move || {
            for reader in readers { let _ = reader.join(); }
            // Output is closed, so polling here does not hold up a kill for long.
            let code = loop {
                if let Ok(Some(status)) = child.lock().unwrap().try_wait() { break status.code().unwrap_or(-1); }
                thread::sleep(std::time::Duration::from_millis(20));
            };
            running.lock().unwrap().remove(&id);
            emit(json!({ "id": id, "pid": pid, "action": "exit", "data": code }));
        });
        Ok(json!({ "id": id, "pid": pid }))
    }

    pub fn update(&self, args: &Value) -> HostResult {
        let id = crate::error::number(args, "id")? as u32;
        let action = text(args, "event")?;
        let mut running = self.running.lock().unwrap();
        let spawned = running.get_mut(&id).ok_or_else(|| HostError::new("NE_OS_NOSPRID", "Unknown process"))?;
        match action {
            "stdIn" => {
                let stdin = spawned.stdin.as_mut().ok_or_else(|| HostError::new("NE_OS_NOSPRID", "Input is closed"))?;
                stdin.write_all(text(args, "data")?.as_bytes()).and_then(|_| stdin.flush())
                    .map_err(|error| HostError::new("NE_OS_UNLTOUP", error))?;
            }
            "stdInEnd" => spawned.stdin = None,
            "exit" => { let _ = spawned.child.lock().unwrap().kill(); }
            _ => return Err(HostError::new("NE_RT_NATRTER", "Unknown process action")),
        }
        Ok(Value::Null)
    }

    /// Stop the processes of a closed window, or all of them when the client exits.
    pub fn stop(&self, owner: Option<&str>) {
        for spawned in self.running.lock().unwrap().values() {
            if owner.is_none_or(|owner| spawned.owner == owner) { let _ = spawned.child.lock().unwrap().kill(); }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    #[cfg(unix)]
    fn a_spawned_process_reads_input_and_reports_output_before_exit() {
        // Arrange
        let processes = Processes::default();
        let (send, receive) = mpsc::channel();
        let send = Mutex::new(send);
        let emit: Emit = Arc::new(move |event| { let _ = send.lock().unwrap().send(event); });
        // Act
        let id = processes.spawn("w1", &json!({ "command": "cat" }), emit).unwrap()["id"].clone();
        processes.update(&json!({ "id": id, "event": "stdIn", "data": "hello" })).unwrap();
        processes.update(&json!({ "id": id, "event": "stdInEnd" })).unwrap();
        let events: Vec<Value> = std::iter::from_fn(|| receive.recv_timeout(std::time::Duration::from_secs(5)).ok()).take(2).collect();
        // Assert
        assert_eq!((events[0]["action"].as_str(), events[0]["data"].as_str()), (Some("stdOut"), Some("hello")));
        assert_eq!((events[1]["action"].as_str(), events[1]["data"].as_i64()), (Some("exit"), Some(0)));
    }
}
