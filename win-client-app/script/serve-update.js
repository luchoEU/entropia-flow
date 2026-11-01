const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9147;
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.json': 'application/json', '.zip': 'application/zip', '.neu': 'application/octet-stream' };

function handleRequest(root, req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Connection', 'close');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (req.url.split('?')[0] === '/__build_guard') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('entropia-build-publication-guard-v1');
        return;
    }
    if (fs.existsSync(path.join(root, '.build-publishing'))) {
        res.writeHead(503); res.end('Build publication in progress'); return;
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (req.url.split('?')[0].split('/').some(part => part.startsWith('.'))) { res.writeHead(403); res.end(); return; }
    const filePath = path.join(root, req.url.split('?')[0]);
    if (!filePath.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
    fs.stat(filePath, (err, stat) => {
        if (fs.existsSync(path.join(root, '.build-publishing'))) {
            res.writeHead(503); res.end('Build publication in progress'); return;
        }
        if (err || !stat.isFile()) { res.writeHead(404); res.end('Not found'); return; }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size });
        fs.createReadStream(filePath).pipe(res);
        console.log(`${new Date().toISOString()} ${req.method} ${req.url} (${stat.size} bytes)`);
    });
}
if (require.main === module) http.createServer((req, res) => handleRequest(ROOT, req, res)).listen(PORT, '0.0.0.0', () => console.log(`Serving ${ROOT} on http://0.0.0.0:${PORT}`));
module.exports = { handleRequest };
