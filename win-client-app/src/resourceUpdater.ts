/** Downloads to a unique file and atomically replaces the resource bundle, retaining a backup. */
export async function installResourceUpdate(resourceUrl: string, pollMs = 500): Promise<void> {
    const parsed = new URL(resourceUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Invalid update URL');
    const temp = (await Neutralino.os.getEnv('TEMP')).replace(/[\\/]+$/, '');
    if (!temp || /["\r\n]/.test(temp)) throw new Error('Temporary directory is unavailable');
    const appDir = NL_PATH.replace(/\//g, '\\').replace(/\\+$/, '');
    const id = crypto.randomUUID();
    const scriptPath = `${temp}\\entropia-resource-${id}.ps1`;
    const resultPath = `${temp}\\entropia-resource-${id}.result`;
    const target = `${appDir}\\resources.neu`;
    const staged = `${appDir}\\resources.neu.download-${id}`;
    const backup = `${appDir}\\resources.neu.previous-${id}`;
    const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
    const script = [
        `$ErrorActionPreference = 'Stop'`,
        `$url = ${quote(resourceUrl)}`, `$target = ${quote(target)}`, `$staged = ${quote(staged)}`,
        `$backup = ${quote(backup)}`, `$result = ${quote(resultPath)}`,
        `$stage = 'download'; $httpStatus = 0`,
        `try {`,
        `  for ($attempt = 1; $attempt -le 5; $attempt++) {`,
        `    try {`,
        `      $request = [System.Net.HttpWebRequest]::Create($url)`,
        `      $request.Timeout = 120000; $request.ReadWriteTimeout = 120000`,
        `      $response = $request.GetResponse(); $httpStatus = 0; break`,
        `    } catch [System.Net.WebException] {`,
        `      $httpStatus = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }`,
        `      if ($_.Exception.Response) { $_.Exception.Response.Dispose() }`,
        `      if ($httpStatus -notin @(502, 503, 504) -or $attempt -eq 5) { throw }`,
        `      Start-Sleep -Seconds 1`,
        `    }`,
        `  }`,
        `  try {`,
        `    $inputStream = $response.GetResponseStream()`,
        `    $outputStream = [System.IO.File]::Open($staged, [System.IO.FileMode]::CreateNew)`,
        `    try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose(); $inputStream.Dispose() }`,
        `    $size = (Get-Item -LiteralPath $staged).Length`,
        `    if ($size -le 0 -or ($response.ContentLength -ge 0 -and $size -ne $response.ContentLength)) { throw 'Incomplete update download' }`,
        `  } finally { $response.Dispose() }`,
        `  $stage = 'replace'; $httpStatus = 0`,
        `  [System.IO.File]::Replace($staged, $target, $backup, $true)`,
        `  [System.IO.File]::WriteAllText($result, 'DONE')`,
        `} catch {`,
        `  Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue`,
        `  [System.IO.File]::WriteAllText($result, ('ERROR:{0}:{1}' -f $stage, $httpStatus))`,
        `}`,
    ].join('\n');
    let processId: number | undefined;
    try {
        await Neutralino.filesystem.writeFile(scriptPath, script);
        const process = await Neutralino.os.spawnProcess(`powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "${scriptPath}"`);
        processId = process.id;
        const deadline = Date.now() + 5 * 60 * 1000;
        while (Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, pollMs));
            let result = '';
            try { result = (await Neutralino.filesystem.readFile(resultPath)).trim(); } catch { /* Still running. */ }
            if (result === 'DONE') return;
            if (result.startsWith('ERROR:')) {
                const detail = /^ERROR:(download|replace):(\d{1,3})$/.exec(result);
                if (!detail) throw new Error('Update download or replacement failed.');
                const status = Number(detail[2]);
                throw new Error(`Update ${detail[1]} failed${status >= 100 && status <= 599 ? ` (HTTP ${status})` : ''}.`);
            }
        }
        await Neutralino.os.updateSpawnedProcess(processId, 'exit').catch(() => {});
        throw new Error('Update download timed out');
    } finally {
        await Promise.all([scriptPath, resultPath].map(path => Neutralino.filesystem.remove(path).catch(() => {})));
    }
}
