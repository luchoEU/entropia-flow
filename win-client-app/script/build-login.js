const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const AdmZip = require('adm-zip');

const VERSION = '1.0.3351.48';
const SHA256 = 'ad98e9d951361e62b6edc137273ec1787242c5c28539c1a101f98a1e07d060f9';
const packageURL = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${VERSION}/microsoft.web.webview2.${VERSION}.nupkg`;
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'relay', 'login');

async function main() {
    if (process.platform !== 'win32') throw new Error('The login host must be built on Windows');
    const response = await fetch(packageURL);
    if (!response.ok) throw new Error(`WebView2 SDK download failed: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== SHA256) throw new Error('WebView2 SDK checksum mismatch');

    const archive = new AdmZip(bytes);
    fs.mkdirSync(output, { recursive: true });
    const files = {
        'lib/net462/Microsoft.Web.WebView2.Core.dll': 'Microsoft.Web.WebView2.Core.dll',
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll': 'Microsoft.Web.WebView2.WinForms.dll',
        'runtimes/win-x64/native/WebView2Loader.dll': 'WebView2Loader.dll',
    };
    for (const [source, destination] of Object.entries(files)) {
        const entry = archive.getEntry(source);
        if (!entry) throw new Error(`Missing WebView2 SDK file: ${source}`);
        fs.writeFileSync(path.join(output, destination), entry.getData());
    }
    const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    execFileSync(csc, [
        '/nologo', '/target:exe', '/platform:x64', '/langversion:5', `/out:${path.join(output, 'AccountLogin.exe')}`,
        '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll',
        `/reference:${path.join(output, 'Microsoft.Web.WebView2.Core.dll')}`,
        `/reference:${path.join(output, 'Microsoft.Web.WebView2.WinForms.dll')}`,
        path.join(root, 'login', 'AccountLogin.cs'),
    ], { stdio: 'inherit' });
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
