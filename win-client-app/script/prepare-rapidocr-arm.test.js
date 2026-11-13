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
