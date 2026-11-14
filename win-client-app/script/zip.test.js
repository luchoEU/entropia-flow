const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const AdmZip = require('adm-zip');

describe('Windows update archive', () => {
    it('includes Tesseract dependencies and rejects a missing fallback model', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entropia-zip-test-'));
        const put = (name, value = 'test') => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); };
        const rapid = ['RapidOcrOnnx.exe', 'RapidOcrWorker.exe', 'RapidOcrArmDetector.exe', 'onnxruntime-arm64.dll', 'ONNXRUNTIME-LICENSE.txt', 'ONNXRUNTIME-THIRD-PARTY.txt', 'models/ch_PP-OCRv4_det_infer.onnx', 'models/ch_PP-OCRv4_rec_infer.onnx', 'models/ch_ppocr_mobile_v2.0_cls_infer.onnx', 'models/ppocr_keys_v1.txt'];
        try {
            put('package.json', JSON.stringify({ version: '0.0.0-test' }));
            put('update-manifest.json', JSON.stringify({ applicationId: 'test', version: 'old', resourcesURL: 'http://localhost:9147/dist/resources_old.neu', binaryVersion: '1', binaryURL: 'http://localhost:9147/dist/old.zip' }));
            put('src/const.ts', "const clientBinaryVersion = '1';");
            const pe = machine => { const bytes = Buffer.alloc(128); bytes.write('MZ'); bytes.writeUInt32LE(64, 0x3c); bytes.writeUInt32LE(0x4550, 64); bytes.writeUInt16LE(machine, 68); return bytes; };
            put('dist/EntropiaFlowClient/EntropiaFlowClient-win_x64.exe', pe(0x8664)); put('dist/EntropiaFlowClient/resources.neu');
            put('relay/EntropiaFlowClient-relay-amd64.exe', pe(0x8664));
            put('relay/EntropiaFlowClient-relay-arm64.exe', pe(0xaa64));
            for (const name of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']) put(`relay/login/${name}`);
            put('relay/login/AccountLogin.exe', pe(0x8664));
            put('relay/login/WebView2Loader.dll', pe(0x8664));
            for (const file of rapid) put('relay/rapidocr/' + file, /ArmDetector|arm64\.dll/.test(file) ? pe(0xaa64) : /\.exe$/.test(file) ? pe(0x8664) : 'test');
            for (const file of ['tesseract.exe', 'libtesseract-5.dll', 'libleptonica-6.dll', 'libadditional.dll', 'tessdata/eng.traineddata']) put('relay/' + file, /\.(exe|dll)$/.test(file) ? pe(0x8664) : 'test');
            fs.mkdirSync(path.join(dir, 'script'), { recursive: true });
            fs.copyFileSync(path.join(__dirname, 'zip.js'), path.join(dir, 'script/zip.js'));
            fs.cpSync(path.dirname(require.resolve('adm-zip/package.json')), path.join(dir, 'node_modules/adm-zip'), { recursive: true });
            // ============================================================================
            // ACT
            // ============================================================================
            execFileSync('node', [path.join(dir, 'script/zip.js')], { cwd: dir, stdio: 'pipe' });
            const zip = new AdmZip(path.join(dir, 'dist/EntropiaFlowClient_v0.0.0-test-x64.zip'));
            const arm = new AdmZip(path.join(dir, 'dist/EntropiaFlowClient_v0.0.0-test-arm64.zip'));
            const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'update-manifest.json')));
            fs.rmSync(path.join(dir, 'relay/rapidocr/RapidOcrWorker.exe'));
            let workerFailed = false;
            try { execFileSync('node', [path.join(dir, 'script/zip.js')], { cwd: dir, stdio: 'pipe' }); } catch { workerFailed = true; }
            put('relay/rapidocr/RapidOcrWorker.exe', pe(0x8664));
            fs.rmSync(path.join(dir, 'relay/tessdata/eng.traineddata'));
            let failed = false;
            try { execFileSync('node', [path.join(dir, 'script/zip.js')], { cwd: dir, stdio: 'pipe' }); } catch { failed = true; }
            put('relay/tessdata/eng.traineddata');
            put('relay/EntropiaFlowClient-relay-arm64.exe', pe(0x8664));
            let wrongArchitectureFailed = false;
            try { execFileSync('node', [path.join(dir, 'script/zip.js')], { cwd: dir, stdio: 'pipe' }); } catch { wrongArchitectureFailed = true; }
            put('relay/EntropiaFlowClient-relay-arm64.exe', pe(0xaa64));
            fs.rmSync(path.join(dir, 'relay/login/Microsoft.Web.WebView2.Core.dll'));
            let missingLoginFailed = false;
            try { execFileSync('node', [path.join(dir, 'script/zip.js')], { cwd: dir, stdio: 'pipe' }); } catch { missingLoginFailed = true; }
            put('relay/login/Microsoft.Web.WebView2.Core.dll');
            put('relay/login/AccountLogin.exe', pe(0x014c));
            let incompatibleLoginFailed = false;
            try { execFileSync('node', [path.join(dir, 'script/zip.js')], { cwd: dir, stdio: 'pipe' }); } catch { incompatibleLoginFailed = true; }
            // ============================================================================
            // ASSERT
            // ============================================================================
            for (const entry of ['relay/tesseract.exe', 'relay/libtesseract-5.dll', 'relay/libleptonica-6.dll', 'relay/libadditional.dll', 'relay/tessdata/eng.traineddata']) expect(zip.getEntry(entry)).toBeTruthy();
            expect(zip.getEntry('relay/rapidocr/RapidOcrWorker.exe')).toBeTruthy();
            expect(zip.getEntry('relay/rapidocr/RapidOcrArmDetector.exe')).toBeTruthy();
            expect(zip.getEntry('relay/rapidocr/onnxruntime-arm64.dll')).toBeTruthy();
            expect(zip.readFile('relay/EntropiaFlowClient-relay.exe').readUInt16LE(68)).toBe(0x8664);
            expect(arm.readFile('relay/EntropiaFlowClient-relay.exe').readUInt16LE(68)).toBe(0xaa64);
            expect(manifest.binaryURLs.arm64).toEndWith('-arm64.zip');
            expect(manifest.binaryURL).toBe(manifest.binaryURLs.x64);
            expect(fs.existsSync(path.join(dir, 'dist/EntropiaFlowClient_v0.0.0-test.zip'))).toBe(false);
            expect(workerFailed).toBe(true);
            expect(failed).toBe(true);
            expect(wrongArchitectureFailed).toBe(true);
            expect(missingLoginFailed).toBe(true);
            expect(incompatibleLoginFailed).toBe(true);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
});
