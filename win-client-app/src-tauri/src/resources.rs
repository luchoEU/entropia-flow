//! Client pages: loose files under `resources`, or the Windows `resources.neu` archive.
use serde_json::Value;
use std::{fs, io::{Read, Seek, SeekFrom}, path::Path};

/// The archive is in asar format: sizes, a JSON directory, then the file contents.
fn archived(archive: &Path, parts: &[String]) -> Option<Vec<u8>> {
    let mut file = fs::File::open(archive).ok()?;
    let mut sizes = [0u8; 16];
    file.read_exact(&mut sizes).ok()?;
    let number = |at: usize| u32::from_le_bytes(sizes[at..at + 4].try_into().unwrap()) as u64;
    let (start, length) = (8 + number(4), number(12));
    let mut header = Vec::new();
    (&mut file).take(length).read_to_end(&mut header).ok()?;
    let mut entry: &Value = &serde_json::from_slice(&header).ok()?;
    for part in parts { entry = entry.get("files")?.get(part)?; }
    let offset: u64 = entry.get("offset")?.as_str()?.parse().ok()?;
    let size = entry.get("size")?.as_u64()?;
    file.seek(SeekFrom::Start(start + offset)).ok()?;
    let mut data = Vec::new();
    file.take(size).read_to_end(&mut data).ok()?;
    (data.len() as u64 == size).then_some(data)
}

/// The decoded segments of a page request, refusing anything that could leave `resources`.
fn segments(request: &str) -> Option<Vec<String>> {
    let mut decoded = Vec::new();
    let mut bytes = request.bytes();
    while let Some(byte) = bytes.next() {
        if byte != b'%' { decoded.push(byte); continue; }
        let hex = [bytes.next()?, bytes.next()?];
        decoded.push(u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?);
    }
    let mut parts = vec!["resources".to_owned()];
    for part in String::from_utf8(decoded).ok()?.split('/').filter(|part| !part.is_empty()) {
        if part == ".." || part.contains(['\\', ':']) { return None; }
        parts.push(part.to_owned());
    }
    Some(parts)
}

/// Read the file behind a page request such as `/img/appIcon.png`.
pub fn read(root: &Path, request: &str) -> Option<Vec<u8>> {
    let parts = segments(request)?;
    let archive = root.join("resources.neu");
    if archive.is_file() { return archived(&archive, &parts); }
    fs::read(parts.iter().fold(root.to_owned(), |path, part| path.join(part))).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_cannot_leave_resources() {
        // Arrange
        let requests = ["/../secret", "/%2e%2e/secret", "/a%5c..%5cb"];
        // Act
        let page = segments("/img/a%20b.svg");
        let escapes = requests.map(segments);
        // Assert
        assert_eq!(page.unwrap(), ["resources", "img", "a b.svg"]);
        assert_eq!(escapes, [None, None, None]);
    }

    #[test]
    fn pages_come_from_the_archive_when_there_is_one() {
        // Arrange
        let root = std::env::temp_dir().join(format!("flow-resources-{}", std::process::id()));
        fs::create_dir_all(root.join("resources")).unwrap();
        fs::write(root.join("resources/a.html"), "loose").unwrap();
        let loose = read(&root, "/a.html").unwrap();
        let header = br#"{"files":{"resources":{"files":{"a.html":{"offset":"0","size":6}}}}}"#;
        let padded = header.len().div_ceil(4) * 4;
        let mut archive: Vec<u8> = [4, padded as u32 + 8, padded as u32 + 4, header.len() as u32].iter().flat_map(|value| value.to_le_bytes()).collect();
        archive.extend_from_slice(header);
        archive.resize(16 + padded, 0);
        archive.extend_from_slice(b"packed");
        fs::write(root.join("resources.neu"), archive).unwrap();
        // Act
        let packed = read(&root, "/a.html").unwrap();
        let missing = read(&root, "/b.html");
        // Assert
        assert_eq!((loose.as_slice(), packed.as_slice(), missing), (&b"loose"[..], &b"packed"[..], None));
        let _ = fs::remove_dir_all(&root);
    }
}
