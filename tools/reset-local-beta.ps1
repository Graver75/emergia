$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$tools = (Resolve-Path (Join-Path $root '.tools')).Path
$database = Join-Path $tools 'colony-v1'
$bundle = Join-Path $tools 'server.mjs'
if (-not (Test-Path -LiteralPath $bundle -PathType Leaf)) {
    throw 'Build the local beta before running this script.'
}
foreach ($key in 'DATABASE_URL', 'PGDATA_BETA', 'HOST', 'PORT', 'PUBLIC_ORIGIN') {
    if ([Environment]::GetEnvironmentVariable($key)) {
        throw "Unset $key. This script resets only the default local beta."
    }
}
$node = (Get-Command node.exe).Source
$listeners = @(Get-NetTCPConnection -LocalPort 4180 -State Listen -ErrorAction SilentlyContinue)
if ($listeners.Count -gt 1) { throw 'Unexpected listeners on port 4180.' }
foreach ($listener in $listeners) {
    $serverProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if ($listener.LocalAddress -ne '127.0.0.1' -or
        $serverProcess.Name -ne 'node.exe' -or
        $serverProcess.CommandLine -notmatch '(?:^|\s|")\.tools[/\\]server\.mjs"?\s*$') {
        throw 'Port 4180 is occupied by a different service.'
    }
}
$backup = Join-Path $tools ('colony-before-full-reset-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
if (Test-Path -LiteralPath $database) {
    $entry = Get-Item -LiteralPath $database
    if (-not $entry.PSIsContainer -or $entry.LinkType -or $entry.FullName -ne $database) {
        throw 'Unexpected local database path.'
    }
}
foreach ($listener in $listeners) {
    Stop-Process -Id $listener.OwningProcess
    Wait-Process -Id $listener.OwningProcess -Timeout 10 -ErrorAction SilentlyContinue
}
if (Test-Path -LiteralPath $database) {
    Move-Item -LiteralPath $database -Destination $backup
    Write-Output "Backup: $backup"
}
Start-Process -FilePath $node -ArgumentList '.tools/server.mjs' -WorkingDirectory $root -WindowStyle Hidden
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:4180/' -TimeoutSec 2
        if ($response.StatusCode -eq 200) {
            Write-Output 'Local beta started with an empty database.'
            return
        }
    } catch {
        Start-Sleep -Milliseconds 500
    }
}
throw "Local beta failed to start. Previous database: $backup"
