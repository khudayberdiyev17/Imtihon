$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$clientRoot = Join-Path $projectRoot 'client'
$clientExe = Join-Path $clientRoot 'node_modules/electron/dist/electron.exe'
if (-not (Test-Path -LiteralPath $clientExe)) {
    Push-Location $clientRoot
    try {
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'Client dependencies could not be installed' }
    } finally { Pop-Location }
}
$env:EXAM_CONFIG_PATH = Join-Path $clientRoot 'config.local.json'
[Environment]::SetEnvironmentVariable('ELECTRON_RUN_AS_NODE', $null, 'Process')
Start-Process -FilePath $clientExe -ArgumentList '.' -WorkingDirectory $clientRoot -WindowStyle Hidden
