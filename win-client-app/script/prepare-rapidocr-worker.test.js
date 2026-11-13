const { expect, it } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { prepareWorker, verifyArchive, workerConfigureArgs, smokeWorker, cleanupWorkerBuild, PROJECT_SHA256, BUILD_REVISION } = require('./prepare-rapidocr-worker');

it('reports a locked temporary build directory without failing a successful build', () => {
    // ARRANGE
    const warnings = [], calls = [];
    const remove = (dir, options) => { calls.push({ dir, options }); throw new Error('locked'); };
    // ACT
    const cleanup = () => cleanupWorkerBuild('temporary', { remove, warn: message => warnings.push(message) });
    // ASSERT
    expect(cleanup).not.toThrow();
    expect(calls).toHaveLength(1);
    expect(calls[0].options.maxRetries).toBeGreaterThan(0);
    expect(warnings.join(' ')).toContain('locked');
});

it('rejects a worker that cannot process an image', () => {
    // ARRANGE
    const options = { run: () => '@@EFBEGIN\nerror\n@@EFEND\n' };
    // ACT
    const result = () => smokeWorker('worker', 'models', 'image', options);
    // ASSERT
    expect(result).toThrow('smoke test');
});

it('requires the same worker to answer two consecutive requests', () => {
    // ARRANGE
    const single = '@@EFBEGIN\n=====End detect=====\n@@EFEND\n';
    const oneReply = { run: () => single };
    const twoReplies = { run: () => single + single };
    // ACT
    const incomplete = () => smokeWorker('worker', 'models', 'image', oneReply);
    const complete = () => smokeWorker('worker', 'models', 'image', twoReplies);
    // ASSERT
    expect(incomplete).toThrow('smoke test');
    expect(complete).not.toThrow();
});

it('selects the packaged compatible OpenCV runtime for the Windows compiler', () => {
    // ARRANGE
    const source = 'source', output = 'output';
    // ACT
    const args = workerConfigureArgs(source, output);
    // ASSERT
    expect(args).toContain('-DOpenCV_ARCH=x64');
    expect(args).toContain('-DOpenCV_RUNTIME=vc16');
    expect(args).toContain('-DOCR_BUILD_CRT=True');
});

it('rejects an altered upstream archive before executing its contents', async () => {
    // ARRANGE
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-worker-test-'));
    const source = path.join(dir, 'worker.cpp');
    const destination = path.join(dir, 'worker.exe');
    fs.writeFileSync(source, 'test source');
    let invoked = false;
    const options = { allowOtherPlatform: true, tempRoot: dir, source, destination, cache: path.join(dir, 'cache'), fetch: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('altered archive') }), run: () => { invoked = true; } };
    // ACT
    const result = prepareWorker(options);
    // ASSERT
    await expect(result).rejects.toThrow('integrity verification');
    expect(invoked).toBe(false);
    expect(fs.existsSync(destination)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
});

it('reuses a previously built worker only for the same source', async () => {
    // ARRANGE
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-worker-test-'));
    const source = path.join(dir, 'worker.cpp'), destination = path.join(dir, 'worker.exe'), cache = path.join(dir, 'cache');
    fs.mkdirSync(cache);
    fs.writeFileSync(source, 'source A');
    const bridge = path.join(__dirname, '..', 'relay', 'rapidocr', 'native_detector_bridge.h');
    const key = crypto.createHash('sha256').update(Buffer.concat([Buffer.from(PROJECT_SHA256 + BUILD_REVISION), fs.readFileSync(source), fs.readFileSync(bridge)])).digest('hex');
    fs.writeFileSync(path.join(cache, `${key}.exe`), Buffer.alloc(1024 * 1024 + 1, 42));
    // ACT
    let smoked = false;
    await prepareWorker({ allowOtherPlatform: true, tempRoot: dir, source, destination, cache, smoke: () => { smoked = true; }, fetch: async () => { throw new Error('unexpected download'); } });
    // ASSERT
    expect(fs.readFileSync(destination).equals(fs.readFileSync(path.join(cache, `${key}.exe`)))).toBe(true);
    expect(smoked).toBe(true);
    expect(() => verifyArchive(Buffer.from('incorrect'))).toThrow('integrity verification');
    fs.rmSync(dir, { recursive: true, force: true });
});

it('limits inference threads in each verified OCR network', () => {
    // ARRANGE
    const { configureInferenceThreads } = require('./prepare-rapidocr-worker');
    const source = '//sessionOptions.SetIntraOpNumThreads(numThread);';
    // ACT
    const result = configureInferenceThreads(source);
    // ASSERT
    expect(result).toBe('sessionOptions.SetIntraOpNumThreads(numThread);');
    expect(() => configureInferenceThreads('unexpected source')).toThrow('Unexpected RapidOCR thread configuration');
});

it('adds bounded exact-pixel recognition caching only to the expected source', () => {
    // ARRANGE
    const { configureRecognitionCache } = require('./prepare-rapidocr-worker');
    const header = '#include <opencv2/opencv.hpp>\nclass CrnnNet {\nprivate:\n';
    const source = 'TextLine textLine = getTextLine(partImg[i]);';
    // ACT
    const result = configureRecognitionCache(header, source);
    // ASSERT
    expect(result.header).toContain('recognitionCache');
    expect(result.source).toContain('recognitionCache.splice');
    expect(result.source).toContain('key.size() <= 512 * 1024');
    expect(() => configureRecognitionCache('unexpected', source)).toThrow('Unexpected RapidOCR recognition');
    expect(() => configureRecognitionCache(header, 'unexpected')).toThrow('Unexpected RapidOCR recognition');
});

it('wraps detector inference with an opt-in native path and original fallback', () => {
    // ARRANGE
    const { configureNativeDetector } = require('./prepare-rapidocr-worker');
    const source = '#include "DbNet.h"\n    std::wstring detPath = strToWstr(pathStr);\n' + `    auto outputTensor = session->Run(Ort::RunOptions{nullptr}, inputNames.data(), &inputTensor,
                                     inputNames.size(), outputNames.data(), outputNames.size());
    assert(outputTensor.size() == 1 && outputTensor.front().IsTensor());
    std::vector<int64_t> outputShape = outputTensor[0].GetTensorTypeAndShapeInfo().GetShape();
    int64_t outputCount = std::accumulate(outputShape.begin(), outputShape.end(), 1,
                                          std::multiplies<int64_t>());
    float *floatArray = outputTensor.front().GetTensorMutableData<float>();
    std::vector<float> outputData(floatArray, floatArray + outputCount);`;
    // ACT
    const result = configureNativeDetector(source);
    // ASSERT
    expect(result).toContain('ef_native_detector::run');
    expect(result).toContain('session->Run');
    expect(result).toContain('outputShape = outputTensor[0]');
    expect(result).toContain('outputData.assign(floatArray, floatArray + outputCount)');
    expect(result).not.toContain('std::vector<int64_t> outputShape = outputTensor');
    expect(() => configureNativeDetector('unexpected')).toThrow('Unexpected RapidOCR detector source');
});

it('replaces an incomplete cached CMake instead of trying to use it', async () => {
    // ARRANGE
    const { portableCmake } = require('./prepare-rapidocr-worker');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-cmake-test-'));
    const bin = path.join(dir, 'cmake-3.28.6-windows-x86_64', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'cmake.exe'), 'incomplete');
    let downloaded = false;
    // ACT
    const result = portableCmake(dir, async () => { downloaded = true; return { ok: false, status: 503 }; });
    // ASSERT
    await expect(result).rejects.toThrow('CMake download failed');
    expect(downloaded).toBe(true);
    expect(fs.existsSync(bin)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
});

it('reuses a complete cached CMake without downloading it', async () => {
    // ARRANGE
    const { portableCmake } = require('./prepare-rapidocr-worker');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-cmake-test-'));
    const root = path.join(dir, 'cmake-3.28.6-windows-x86_64');
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'share', 'cmake-3.28', 'Modules'), { recursive: true });
    fs.writeFileSync(path.join(root, 'bin', 'cmake.exe'), 'complete');
    fs.writeFileSync(path.join(root, 'share', 'cmake-3.28', 'Modules', 'CMake.cmake'), 'complete');
    // ACT
    const result = await portableCmake(dir, async () => { throw new Error('unexpected download'); });
    // ASSERT
    expect(result).toBe(path.join(root, 'bin', 'cmake.exe'));
    fs.rmSync(dir, { recursive: true, force: true });
});
