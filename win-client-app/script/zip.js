const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");

const { version } = require("../package.json");

const distDir = "dist/EntropiaFlowClient";
const exeFiles = fs.readdirSync(distDir).filter(f => f === "EntropiaFlowClient-win_x64.exe");

if (exeFiles.length === 0) {
    console.error("No EntropiaFlowClient executable found in " + distDir);
    process.exit(1);
}

const zip = new AdmZip();

zip.addLocalFile(path.join(distDir, exeFiles[0]), "/", "EntropiaFlowClient.exe");
zip.addLocalFile(path.join(distDir, "resources.neu"), "/");
for (const file of ["AccountLogin.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll"]) {
    const name = path.join("relay/login", file);
    if (!fs.existsSync(name) || !fs.statSync(name).isFile() || fs.statSync(name).size === 0) throw new Error(`Missing login runtime file: ${file}`);
}
zip.addLocalFolder("relay/login", "/relay/login");
for (const file of ["RapidOcrOnnx.exe", "RapidOcrWorker.exe", "RapidOcrArmDetector.exe", "onnxruntime-arm64.dll", "ONNXRUNTIME-LICENSE.txt", "ONNXRUNTIME-THIRD-PARTY.txt", "models/ch_PP-OCRv4_det_infer.onnx", "models/ch_PP-OCRv4_rec_infer.onnx", "models/ch_ppocr_mobile_v2.0_cls_infer.onnx", "models/ppocr_keys_v1.txt"]) {
    if (!fs.existsSync(path.join("relay/rapidocr", file))) throw new Error(`Missing RapidOCR runtime file: ${file}`);
}
zip.addLocalFolder("relay/rapidocr", "/relay/rapidocr");
for (const file of ["tesseract.exe", "libtesseract-5.dll", "libleptonica-6.dll", "tessdata/eng.traineddata"]) {
    if (!fs.existsSync(path.join("relay", file))) throw new Error(`Missing Tesseract runtime file: ${file}`);
}
zip.addLocalFile("relay/tesseract.exe", "/relay");
for (const file of fs.readdirSync("relay").filter(file => file.toLowerCase().endsWith(".dll"))) zip.addLocalFile(path.join("relay", file), "/relay");
zip.addLocalFolder("relay/tessdata", "/relay/tessdata");

function relayMachine(file) {
    const bytes = fs.readFileSync(file);
    if (bytes.length < 64 || bytes.toString('ascii', 0, 2) !== 'MZ') throw new Error(`Invalid Windows executable: ${file}`);
    const pe = bytes.readUInt32LE(0x3c);
    if (pe + 6 > bytes.length || bytes.readUInt32LE(pe) !== 0x4550) throw new Error(`Invalid PE header: ${file}`);
    return bytes.readUInt16LE(pe + 4);
}
const nativeFiles = [
    [path.join(distDir, exeFiles[0]), 0x8664],
    ['relay/login/AccountLogin.exe', 0x8664],
    ['relay/login/WebView2Loader.dll', 0x8664],
    ['relay/tesseract.exe', 0x8664],
    ...fs.readdirSync('relay').filter(file => file.toLowerCase().endsWith('.dll')).map(file => [path.join('relay', file), 0x8664]),
    ...['RapidOcrOnnx.exe', 'RapidOcrWorker.exe'].map(file => [path.join('relay/rapidocr', file), 0x8664]),
    ...['RapidOcrArmDetector.exe', 'onnxruntime-arm64.dll'].map(file => [path.join('relay/rapidocr', file), 0xaa64]),
];
for (const [file, machine] of nativeFiles) {
    if (relayMachine(file) !== machine) throw new Error(`Native component architecture mismatch: ${file}`);
}
for (const [arch, goarch, machine] of [['x64', 'amd64', 0x8664], ['arm64', 'arm64', 0xaa64]]) {
    const relay = `relay/EntropiaFlowClient-relay-${goarch}.exe`;
    if (relayMachine(relay) !== machine) throw new Error(`Relay architecture mismatch: ${relay}`);
    zip.addLocalFile(relay, '/relay', 'EntropiaFlowClient-relay.exe');
    const zipName = `dist/EntropiaFlowClient_v${version}-${arch}.zip`;
    zip.writeZip(zipName);
    console.log(`Created ${zipName}`);
    // Legacy clients understand only binaryURL; x64 also runs under ARM64 emulation.
    if (arch === 'x64') fs.copyFileSync(zipName, `dist/EntropiaFlowClient_v${version}.zip`);
    zip.deleteFile('relay/EntropiaFlowClient-relay.exe');
}

// Copy standalone resources.neu for auto-update releases
const resourcesSrc = path.join(distDir, "resources.neu");
const resourcesDst = path.join("dist", "resources.neu");
fs.copyFileSync(resourcesSrc, resourcesDst);
console.log("Copied dist\\resources.neu");

// Update update-manifest.json with current version and zip filename
const manifestPath = path.join(__dirname, "..", "update-manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.version = version;
const currentUrl = manifest.resourcesURL || "";
const baseUrl = currentUrl.replace(/\/dist\/[^/]+$/, "");
if (baseUrl !== currentUrl) {
    manifest.resourcesURL = `${baseUrl}/dist/resources.neu`;
    manifest.binaryURL = `${baseUrl}/dist/EntropiaFlowClient_v${version}.zip`;
    manifest.binaryURLs = {
        x64: `${baseUrl}/dist/EntropiaFlowClient_v${version}-x64.zip`,
        arm64: `${baseUrl}/dist/EntropiaFlowClient_v${version}-arm64.zip`,
    };
}
// Sync binaryVersion from const.ts so it never drifts
const constTs = fs.readFileSync(path.join(__dirname, "..", "src", "const.ts"), "utf8");
const binaryVersionMatch = constTs.match(/clientBinaryVersion\s*=\s*'([^']+)'/);
if (binaryVersionMatch) manifest.binaryVersion = binaryVersionMatch[1];
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`Updated update-manifest.json to v${version} (binaryVersion=${manifest.binaryVersion})`);
