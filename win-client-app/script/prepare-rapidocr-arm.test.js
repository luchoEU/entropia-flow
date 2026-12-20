const { expect, it } = require('bun:test');
const { verify, verifyArmExe } = require('./prepare-rapidocr-arm');

it('rejects altered native runtime and non-ARM executables', () => {
    // ARRANGE
    const wrong = Buffer.alloc(128), arm = Buffer.alloc(128);
    arm.write('MZ'); arm.writeUInt32LE(64, 0x3c); arm.write('PE\0\0', 64, 'binary'); arm.writeUInt16LE(0xaa64, 68);
    // ACT
    const runtime = () => verify(Buffer.from('changed'), 'bad');
    const wrongExe = () => verifyArmExe(wrong);
    const goodExe = () => verifyArmExe(arm);
    // ASSERT
    expect(runtime).toThrow('integrity');
    expect(wrongExe).toThrow('Invalid');
    expect(goodExe).not.toThrow();
});

it('uses the pinned official NuGet package and its ARM64 runtime path', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { URL, ARCHIVE_SHA256, RUNTIME_ENTRY, MAX_ARCHIVE_BYTES } = require('./prepare-rapidocr-arm');

    // ============================================================================
    // ACT
    // ============================================================================
    const source = { URL, ARCHIVE_SHA256, RUNTIME_ENTRY, MAX_ARCHIVE_BYTES };

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(source.URL).toBe('https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/1.22.0/microsoft.ml.onnxruntime.1.22.0.nupkg');
    expect(source.ARCHIVE_SHA256).toBe('d571e63a2329baacb713f441e65ad75284de354db6e1ac435fe4bebbb417986a');
    expect(source.RUNTIME_ENTRY).toBe('runtimes/win-arm64/native/onnxruntime.dll');
    expect(source.MAX_ARCHIVE_BYTES).toBeGreaterThan(121000000);
});
