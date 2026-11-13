const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const PROJECT_URL = 'https://github.com/RapidAI/RapidOcrOnnx/releases/download/1.2.2/Project_RapidOcrOnnx-1.2.2.7z';
const PROJECT_SHA256 = '5049d4c9caf0143a9f35e618f80f7e5946b8df1e57a90b3ca8e9cc105fc8a6ae';
const PROJECT_DIR = 'Project_RapidOcrOnnx-1.2.2';
const CMAKE_URL = 'https://github.com/Kitware/CMake/releases/download/v3.28.6/cmake-3.28.6-windows-x86_64.zip';
const CMAKE_SHA256 = 'a8f2e684ead94a64fd3517a38857a5b3f7f8d68d15c49ca1143d18797eaf9cac';
const BUILD_REVISION = 'windows-msvc-static-v4-native-detector-experimental';
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const workerConfigureArgs = (project, output) => ['-S', project, '-B', output, '-A', 'x64', '-DOCR_OUTPUT=BIN', '-DOCR_BUILD_CRT=True', '-DCMAKE_BUILD_TYPE=Release', '-DOpenCV_ARCH=x64', '-DOpenCV_RUNTIME=vc16'];

function configureInferenceThreads(source) {
    const old = '//sessionOptions.SetIntraOpNumThreads(numThread);';
    if (source.split(old).length !== 2) throw new Error('Unexpected RapidOCR thread configuration');
    return source.replace(old, 'sessionOptions.SetIntraOpNumThreads(numThread);');
}

function configureNativeDetector(source) {
    const include = '#include "DbNet.h"';
    const model = '    std::wstring detPath = strToWstr(pathStr);';
    const original = `    auto outputTensor = session->Run(Ort::RunOptions{nullptr}, inputNames.data(), &inputTensor,
                                     inputNames.size(), outputNames.data(), outputNames.size());
    assert(outputTensor.size() == 1 && outputTensor.front().IsTensor());
    std::vector<int64_t> outputShape = outputTensor[0].GetTensorTypeAndShapeInfo().GetShape();
    int64_t outputCount = std::accumulate(outputShape.begin(), outputShape.end(), 1,
                                          std::multiplies<int64_t>());
    float *floatArray = outputTensor.front().GetTensorMutableData<float>();
    std::vector<float> outputData(floatArray, floatArray + outputCount);`;
    if ([include, model, original].some(part => source.split(part).length !== 2)) throw new Error('Unexpected RapidOCR detector source');
    source = source.replace(include, `${include}\n#include "native_detector_bridge.h"\n#ifdef _WIN32\nstatic std::wstring efNativeDetectorModel;\n#endif`);
    source = source.replace(model, `${model}\n    efNativeDetectorModel = detPath;`);
    const fallback = original.replace('std::vector<int64_t> outputShape =', 'outputShape =').replace('std::vector<float> outputData(floatArray, floatArray + outputCount);', 'outputData.assign(floatArray, floatArray + outputCount);');
    return source.replace(original, `    std::vector<int64_t> outputShape;
    std::vector<float> outputData;
    bool nativeDetected = false;
#ifdef _WIN32
    nativeDetected = ef_native_detector::run(efNativeDetectorModel, inputTensorValues, inputShape, outputData, outputShape);
#endif
    if (!nativeDetected) {
${fallback}
    }`);
}

function configureRecognitionCache(header, source) {
    const include = '#include <opencv2/opencv.hpp>';
    const access = 'private:';
    const recognize = 'TextLine textLine = getTextLine(partImg[i]);';
    if (header.split(include).length !== 2 || header.split(access).length !== 2 || source.split(recognize).length !== 2) throw new Error('Unexpected RapidOCR recognition source');
    header = header.replace(include, `${include}\n#include <list>\n#include <string>\n#include <utility>`).replace(access, `${access}\n    std::list<std::pair<std::string, TextLine>> recognitionCache;\n    size_t recognitionCacheBytes = 0;`);
    source = source.replace(recognize, `auto &image = partImg[i];
        std::string key = std::to_string(image.rows) + ":" + std::to_string(image.cols) + ":" + std::to_string(image.type()) + ":";
        const size_t rowBytes = static_cast<size_t>(image.cols) * image.elemSize();
        for (int y = 0; y < image.rows; ++y) key.append(reinterpret_cast<const char *>(image.ptr(y)), rowBytes);
        auto hit = recognitionCache.begin();
        while (hit != recognitionCache.end() && hit->first != key) ++hit;
        TextLine textLine;
        if (hit != recognitionCache.end()) {
            textLine = hit->second;
            recognitionCache.splice(recognitionCache.begin(), recognitionCache, hit);
        } else {
            textLine = getTextLine(image);
            if (key.size() <= 512 * 1024) {
                while (!recognitionCache.empty() && (recognitionCache.size() >= 128 || recognitionCacheBytes + key.size() > 16 * 1024 * 1024)) {
                    recognitionCacheBytes -= recognitionCache.back().first.size();
                    recognitionCache.pop_back();
                }
                recognitionCacheBytes += key.size();
                recognitionCache.emplace_front(std::move(key), textLine);
            }
        }`);
    return { header, source };
}

function verifyArchive(data, expected = PROJECT_SHA256) {
    if (digest(data) !== expected) throw new Error('RapidOCR source archive failed integrity verification');
}

function cleanupWorkerBuild(dir, options = {}) {
    const remove = options.remove || fs.rmSync;
    const warn = options.warn || console.warn;
    try { remove(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch (error) { warn(`[rapidocr-worker] Temporary build cleanup failed: ${error.message}`); }
}

function cleanupStaleWorkerBuilds(root = os.tmpdir()) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith('entropia-rapidocr-build-')) continue;
        const dir = path.join(root, entry.name);
        try { if (Date.now() - fs.statSync(dir).mtimeMs > 24 * 60 * 60 * 1000) cleanupWorkerBuild(dir); }
        catch (error) { console.warn(`[rapidocr-worker] Could not inspect temporary build: ${error.message}`); }
    }
}

function smokeWorker(executable, models, image, options = {}) {
    let output;
    try {
        output = (options.run || ((exe, args, config) => execFileSync(exe, args, config)))(executable, ['--models', models], { input: `${image}\n${image}\n`, encoding: 'utf8', timeout: 90000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    } catch (error) { throw new Error(`RapidOCR worker smoke test failed: ${error.message}`); }
    const normalized = String(output).replace(/\r\n/g, '\n');
    let cursor = 0;
    for (let i = 0; i < 2; i++) {
        const begin = normalized.indexOf('@@EFBEGIN\n', cursor);
        const complete = normalized.indexOf('=====End detect=====\n', begin);
        const end = normalized.indexOf('@@EFEND\n', begin);
        if (begin < 0 || complete < begin || end < complete) throw new Error('RapidOCR worker smoke test returned incomplete output');
        cursor = end + '@@EFEND\n'.length;
    }
}

async function portableCmake(cache, download = fetch) {
    const installed = path.join(cache, 'cmake-3.28.6-windows-x86_64');
    const executable = path.join(installed, 'bin', 'cmake.exe');
    const complete = root => fs.existsSync(path.join(root, 'bin', 'cmake.exe')) && fs.existsSync(path.join(root, 'share', 'cmake-3.28', 'Modules', 'CMake.cmake'));
    if (complete(installed)) return executable;
    if (fs.existsSync(installed)) {
        console.warn('[rapidocr-worker] Removing incomplete cached CMake.');
        fs.rmSync(installed, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    console.log('[rapidocr-worker] Downloading pinned portable CMake.');
    const response = await download(CMAKE_URL, { signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error(`CMake download failed (HTTP ${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 100 * 1024 * 1024) throw new Error('CMake archive is too large');
    verifyArchive(bytes, CMAKE_SHA256);
    const staging = fs.mkdtempSync(path.join(cache, 'cmake-install-'));
    try {
        const AdmZip = require('adm-zip');
        new AdmZip(bytes).extractAllTo(staging, true);
        const extracted = path.join(staging, 'cmake-3.28.6-windows-x86_64');
        if (!complete(extracted)) throw new Error('CMake archive is incomplete');
        if (!fs.existsSync(installed)) fs.renameSync(extracted, installed);
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
    return executable;
}

async function prepareWorker(options = {}) {
    if (process.platform !== 'win32' && !options.allowOtherPlatform) throw new Error('The RapidOCR worker must be built on Windows');
    const tempRoot = options.tempRoot || os.tmpdir();
    cleanupStaleWorkerBuilds(tempRoot);
    const source = options.source || path.join(__dirname, '..', 'relay', 'rapidocr', 'worker.cpp');
    const destination = options.destination || path.join(__dirname, '..', 'relay', 'rapidocr', 'RapidOcrWorker.exe');
    const models = options.models || path.join(__dirname, '..', 'relay', 'rapidocr', 'models');
    const fixture = options.fixture || path.join(__dirname, '..', 'resources', 'img', 'appIcon.png');
    const smoke = options.smoke || smokeWorker;
    const cache = options.cache || path.join(os.tmpdir(), 'entropia-flow-rapidocr-1.2.2');
    fs.mkdirSync(cache, { recursive: true });
    const bridge = options.bridge || path.join(__dirname, '..', 'relay', 'rapidocr', 'native_detector_bridge.h');
    const buildKey = digest(Buffer.concat([Buffer.from(PROJECT_SHA256 + BUILD_REVISION), fs.readFileSync(source), fs.readFileSync(bridge)]));
    const cachedWorker = path.join(cache, `${buildKey}.exe`);
    if (fs.existsSync(cachedWorker) && fs.statSync(cachedWorker).size > 1024 * 1024) {
        smoke(cachedWorker, models, fixture);
        fs.copyFileSync(cachedWorker, destination);
        console.log('[rapidocr-worker] Using cached worker.');
        return;
    }
    const archive = path.join(cache, `${PROJECT_SHA256}.7z`);
    let bytes;
    if (fs.existsSync(archive)) {
        bytes = fs.readFileSync(archive);
        try { verifyArchive(bytes); } catch { fs.rmSync(archive); bytes = undefined; }
    }
    if (!bytes) {
        console.log('[rapidocr-worker] Downloading pinned upstream build dependencies.');
        const response = await (options.fetch || fetch)(PROJECT_URL, { signal: AbortSignal.timeout(180000) });
        if (!response.ok) throw new Error(`RapidOCR source download failed (HTTP ${response.status})`);
        bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length > 100 * 1024 * 1024) throw new Error('RapidOCR source archive is too large');
        verifyArchive(bytes);
        fs.writeFileSync(archive, bytes);
    }
    const buildDir = fs.mkdtempSync(path.join(tempRoot, 'entropia-rapidocr-build-'));
    const run = options.run || ((command, args) => execFileSync(command, args, { stdio: 'inherit', windowsHide: true }));
    try {
        run('tar', ['-xf', archive, '-C', buildDir]);
        const project = path.join(buildDir, PROJECT_DIR);
        const cmakeFile = path.join(project, 'CMakeLists.txt');
        const cmake = fs.readFileSync(cmakeFile, 'utf8');
        if (!cmake.includes('set(OCR_BENCHMARK ON)')) throw new Error('Unexpected RapidOCR source layout');
        fs.writeFileSync(cmakeFile, cmake.replace('set(OCR_BENCHMARK ON)', 'set(OCR_BENCHMARK OFF)'));
        for (const file of ['DbNet.cpp', 'CrnnNet.cpp', 'AngleNet.cpp']) {
            const filePath = path.join(project, 'src', file);
            fs.writeFileSync(filePath, configureInferenceThreads(fs.readFileSync(filePath, 'utf8')));
        }
        const dbSource = path.join(project, 'src', 'DbNet.cpp');
        fs.writeFileSync(dbSource, configureNativeDetector(fs.readFileSync(dbSource, 'utf8')));
        fs.copyFileSync(bridge, path.join(project, 'include', 'native_detector_bridge.h'));
        const crnnHeader = path.join(project, 'include', 'CrnnNet.h');
        const crnnSource = path.join(project, 'src', 'CrnnNet.cpp');
        const cachedRecognition = configureRecognitionCache(fs.readFileSync(crnnHeader, 'utf8'), fs.readFileSync(crnnSource, 'utf8'));
        fs.writeFileSync(crnnHeader, cachedRecognition.header);
        fs.writeFileSync(crnnSource, cachedRecognition.source);
        fs.copyFileSync(source, path.join(project, 'src', 'main.cpp'));
        const output = path.join(buildDir, 'build');
        const cmakeExe = await portableCmake(cache, options.fetch || fetch);
        run(cmakeExe, workerConfigureArgs(project, output));
        run(cmakeExe, ['--build', output, '--config', 'Release', '--target', 'RapidOcrOnnx', '--parallel', '2']);
        const built = path.join(output, 'Release', 'RapidOcrOnnx.exe');
        if (!fs.existsSync(built) || fs.statSync(built).size <= 1024 * 1024) throw new Error('RapidOCR worker build produced no valid executable');
        smoke(built, models, fixture);
        fs.copyFileSync(built, cachedWorker);
        fs.copyFileSync(built, destination);
        console.log('[rapidocr-worker] Built worker.');
    } finally {
        cleanupWorkerBuild(buildDir);
    }
}

if (require.main === module) prepareWorker().catch(error => { console.error(`[rapidocr-worker] ${error.message}`); process.exitCode = 1; });
module.exports = { prepareWorker, portableCmake, configureInferenceThreads, configureNativeDetector, configureRecognitionCache, verifyArchive, workerConfigureArgs, smokeWorker, cleanupWorkerBuild, PROJECT_URL, PROJECT_SHA256, BUILD_REVISION };
