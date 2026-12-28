const { describe, expect, it } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeReleaseManifest } = require('./release-manifest');

const names = version => [`EntropiaFlowClient_v${version}-x64.zip`, `EntropiaFlowClient_v${version}-arm64.zip`, `resources_v${version}.neu`, `EntropiaFlowClient_v${version}-mac-arm64.zip`];

function fixture(version) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-manifest-'));
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
    fs.writeFileSync(path.join(root, 'neutralino.config.json'), JSON.stringify({ applicationId: 'com.entropia.flow', version }));
    fs.writeFileSync(path.join(root, 'src', 'const.ts'), `const clientVersion = '${version}';\nconst clientBinaryVersion = '1.2.3';\n`);
    for (const name of names(version)) fs.writeFileSync(path.join(root, 'dist', name), name);
    fs.writeFileSync(path.join(root, 'release-manifest.json'), 'previous');
    return root;
}
const published = async url => new Response(url.split('/').at(-1));
const read = root => fs.readFileSync(path.join(root, 'release-manifest.json'), 'utf8');

describe('release manifest command', () => {
    it('writes the manifest when the published files match the local build', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fixture('0.2.0');
        // ============================================================================
        // ACT
        // ============================================================================
        await writeReleaseManifest(root, published);
        // ============================================================================
        // ASSERT
        // ============================================================================
        const base = 'https://github.com/luchoEU/entropia-flow/releases/download/client-0.2.0';
        expect(JSON.parse(read(root))).toEqual({
            applicationId: 'com.entropia.flow',
            version: '0.2.0',
            resourcesURL: `${base}/resources_v0.2.0.neu`,
            binaryVersion: '1.2.3',
            binaryURL: `${base}/EntropiaFlowClient_v0.2.0-x64.zip`,
            binaryURLs: { x64: `${base}/EntropiaFlowClient_v0.2.0-x64.zip`, arm64: `${base}/EntropiaFlowClient_v0.2.0-arm64.zip` },
        });
    });

    for (const [label, version, download, error] of [
        ['a development version', '0.2.0-dev.1', published, 'X.Y.Z'],
        ['a missing release file', '0.2.0', async () => new Response('', { status: 404 }), 'HTTP 404'],
        ['a different release file', '0.2.0', async () => new Response('other'), 'differs'],
    ]) {
        it(`keeps the previous manifest for ${label}`, async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const root = fixture(version);
            // ============================================================================
            // ACT
            // ============================================================================
            const result = writeReleaseManifest(root, download);
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).rejects.toThrow(error);
            expect(read(root)).toBe('previous');
        });
    }
});
