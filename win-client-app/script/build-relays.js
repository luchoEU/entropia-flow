const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const relay = path.resolve(__dirname, '..', 'relay');

function buildRelays(run = execFileSync) {
    for (const arch of ['amd64', 'arm64']) {
        run('rsrc', ['-arch', arch, '-ico', 'app.ico'], { cwd: relay, stdio: 'inherit' });
        run('go', ['build', '-buildvcs=false', '-ldflags=-s -w', '-o', `EntropiaFlowClient-relay-${arch}.exe`, '.'], {
            cwd: relay, stdio: 'inherit', env: { ...process.env, GOOS: 'windows', GOARCH: arch, CGO_ENABLED: '0' },
        });
    }
    // Keep the conventional path for local development and existing tooling.
    fs.copyFileSync(path.join(relay, 'EntropiaFlowClient-relay-amd64.exe'), path.join(relay, 'EntropiaFlowClient-relay.exe'));
}

if (require.main === module) {
    try { buildRelays(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { buildRelays };
