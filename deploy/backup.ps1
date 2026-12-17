$ErrorActionPreference='Stop'
$root=Join-Path $HOME 'EmergiaBackups'
New-Item -ItemType Directory -Force -Path $root|Out-Null
$path=Join-Path $root ("emergia-"+(Get-Date -Format yyyy-MM-dd)+".dump")
$tmp="$path.partial"
$key=Join-Path $HOME '.ssh/emergia_admin'
$server='emergia-admin@170.168.119.18'
$expected=ssh.exe -i $key -o BatchMode=yes -o ConnectTimeout=10 $server 'sudo -n sha256sum /var/backups/emergia.dump'
if($LASTEXITCODE -ne 0){throw 'Backup unavailable'}
if((Test-Path -LiteralPath $path) -and (Get-FileHash -LiteralPath $path).Hash -eq $expected.Split(' ')[0]){return}
$psi=[Diagnostics.ProcessStartInfo]::new("ssh.exe","-o BatchMode=yes -o ConnectTimeout=10 -i `"$key`" $server sudo -n cat /var/backups/emergia.dump")
$psi.UseShellExecute=$false
$psi.CreateNoWindow=$true
$psi.RedirectStandardOutput=$true
$p=[Diagnostics.Process]::Start($psi)
$file=[IO.File]::Create($tmp)
try{$p.StandardOutput.BaseStream.CopyTo($file)}finally{$file.Dispose()}
$p.WaitForExit()
if($p.ExitCode -ne 0 -or (Get-FileHash -LiteralPath $tmp).Hash -ne $expected.Split(' ')[0]){throw 'Backup verification failed'}
Move-Item -LiteralPath $tmp -Destination $path -Force
Get-Item -LiteralPath $path|Select-Object Name,Length