# Run on the Windows VM; restart the server after updating this script.
$ErrorActionPreference = 'Stop'
& node (Join-Path $PSScriptRoot 'build-server.js')
exit $LASTEXITCODE
