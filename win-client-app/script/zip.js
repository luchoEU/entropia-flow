const fs = require("fs");
const path = require("path");
const AdmZip = require("adm-zip");

const { version } = require("../package.json");

const distDir = "dist/EntropiaFlowClient";
const exeFiles = fs.readdirSync(distDir).filter(f => f.startsWith("EntropiaFlowClient-win") && f.endsWith(".exe"));

if (exeFiles.length === 0) {
    console.error("No EntropiaFlowClient executable found in " + distDir);
    process.exit(1);
}

const zip = new AdmZip();

zip.addLocalFile(path.join(distDir, exeFiles[0]), "/", "EntropiaFlowClient.exe");
zip.addLocalFile(path.join(distDir, "resources.neu"), "/");
zip.addLocalFile("relay/EntropiaFlowClient-relay.exe", "/relay");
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

const zipName = `dist/EntropiaFlowClient_v${version}.zip`;
zip.writeZip(zipName);
console.log(`Created ${zipName.replace(/\//g, "\\")}`);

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
}
// Sync binaryVersion from const.ts so it never drifts
const constTs = fs.readFileSync(path.join(__dirname, "..", "src", "const.ts"), "utf8");
const binaryVersionMatch = constTs.match(/clientBinaryVersion\s*=\s*'([^']+)'/);
if (binaryVersionMatch) manifest.binaryVersion = binaryVersionMatch[1];
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`Updated update-manifest.json to v${version} (binaryVersion=${manifest.binaryVersion})`);
