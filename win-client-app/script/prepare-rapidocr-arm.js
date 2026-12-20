const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const VERSION = '1.22.0';
const URL = `https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${VERSION}/microsoft.ml.onnxruntime.${VERSION}.nupkg`;
const ARCHIVE_SHA256 = 'd571e63a2329baacb713f441e65ad75284de354db6e1ac435fe4bebbb417986a';
const RUNTIME_ENTRY = 'runtimes/win-arm64/native/onnxruntime.dll';
const MAX_ARCHIVE_BYTES = 150 * 1024 * 1024;
const DLL_SHA256 = '79281671a386ed1baab9dbdbb09fe55f99577011472e9526cf9d0b468bb6bcc7';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function verify(bytes, expected) { if (digest(bytes) !== expected) throw new Error('ARM detector runtime integrity verification failed'); }
function verifyArmExe(bytes) {
    if (bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') throw new Error('Invalid ARM detector executable');
    const offset = bytes.readUInt32LE(0x3c);
    if (offset + 6 > bytes.length || bytes.toString('binary', offset, offset + 4) !== 'PE\0\0' || bytes.readUInt16LE(offset + 4) !== 0xaa64) throw new Error('ARM detector executable has the wrong architecture');
}
async function prepare(options = {}) {
    if (process.platform !== 'win32' && !options.allowOtherPlatform) throw new Error('ARM detector must be prepared on Windows');
    const relay = options.relay || path.join(__dirname, '..', 'relay');
    const output = path.join(relay, 'rapidocr');
    const cache = options.cache || path.join(os.tmpdir(), 'entropia-flow-onnxruntime-arm64');
    fs.mkdirSync(cache, { recursive: true });
    fs.mkdirSync(output, { recursive: true });
    const cached = path.join(cache, `${DLL_SHA256}.dll`);
    let dll;
    if (fs.existsSync(cached)) { try { dll = fs.readFileSync(cached); verify(dll, DLL_SHA256); } catch { dll = undefined; } }
    if (!dll) {
        console.log('[arm-detector] Downloading pinned ONNX Runtime.');
        const response = await (options.fetch || fetch)(URL, { signal: AbortSignal.timeout(180000) });
        if (!response.ok) throw new Error(`ARM detector runtime download failed (HTTP ${response.status})`);
        const archive = Buffer.from(await response.arrayBuffer());
        if (archive.length > MAX_ARCHIVE_BYTES) throw new Error('ARM detector archive is too large');
        verify(archive, ARCHIVE_SHA256);
        const zip = new (require('adm-zip'))(archive);
        const entry = zip.getEntry(RUNTIME_ENTRY);
        if (!entry) throw new Error('ARM detector runtime is missing from archive');
        dll = entry.getData(); verify(dll, DLL_SHA256); fs.writeFileSync(cached, dll);
    }
    fs.writeFileSync(path.join(output, 'onnxruntime-arm64.dll'), dll);
    const exe = path.join(output, 'RapidOcrArmDetector.exe');
    (options.run || execFileSync)('go', ['build', '-buildvcs=false', '-o', exe, './rapidocr/armdetector'], { cwd: relay, stdio: 'inherit', windowsHide: true, env: { ...process.env, GOOS: 'windows', GOARCH: 'arm64', CGO_ENABLED: '0' } });
    verifyArmExe(fs.readFileSync(exe));
    console.log('[arm-detector] Prepared native helper.');
}
if (require.main === module) prepare().catch(error => { console.error(`[arm-detector] ${error.message}`); process.exitCode = 1; });
module.exports = { prepare, verify, verifyArmExe, ARCHIVE_SHA256, DLL_SHA256, URL, RUNTIME_ENTRY, MAX_ARCHIVE_BYTES };
