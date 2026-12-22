# Optional session-only TCP link. The bot, token and Telegram TLS client stay on the VPS.
$ErrorActionPreference = 'Stop'
$key = Join-Path $HOME '.ssh/emergia_admin'
$destination = 'emergia-admin@170.168.119.18'
$link = '127.0.0.1:14189:api.telegram.org:443'
$existing = Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($link) -and $_.CommandLine.Contains($destination) }
if ($existing) {
    Write-Output "Telegram link already running (PID $($existing.ProcessId))"
    return
}
$options = @('-N', '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
             '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30',
             '-o', 'ServerAliveCountMax=3', '-i', ('"' + $key + '"'), '-R', $link, $destination)
$client = Start-Process -FilePath 'ssh.exe' -WindowStyle Hidden -ArgumentList $options -PassThru
if ($client.WaitForExit(2500)) { throw "SSH exited with code $($client.ExitCode)" }
Write-Output "Telegram link started (PID $($client.Id))"
