const http = require('node:http');
const https = require('node:https');

function checkUpdateServer(resourceURL, transportOverride) {
    const url = new URL('/__build_guard', resourceURL);
    const transport = transportOverride || (url.protocol === 'https:' ? https : http);
    return new Promise((resolve, reject) => {
        const request = transport.get(url, { timeout: 3000 }, response => {
            let body = '';
            response.on('data', chunk => { body += chunk; if (body.length > 100) request.destroy(); });
            response.on('end', () => {
                if (response.statusCode === 200 && body === 'entropia-build-publication-guard-v1') resolve();
                else reject(new Error('Stop the old update server or restart it with publication-guard support'));
            });
        });
        request.on('timeout', () => request.destroy(new Error('Update server status timed out')));
        request.on('error', error => {
            if (error.code === 'ECONNREFUSED') resolve();
            else reject(new Error(`Cannot verify update server status: ${error.message}`));
        });
    });
}
module.exports = { checkUpdateServer };
