# Stalled QA supervisor after verified loss and cleanup of all its children.
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$m=Get-Content -Raw .local/v23/runtime/test/instance.json | ConvertFrom-Json
$lock=Get-Content -Raw .local/v23/runtime/test/running.lock|ConvertFrom-Json
if($m.state -ne 'DRAINING' -or $m.pid -ne $lock.pid -or $m.started -ne $lock.started -or $m.projectId -ne 'demo-hanh-trinh' -or $m.root -ne (Get-Location).Path -or !$m.children.firebase.exit){throw 'Unknown state'}
if(@(Get-NetTCPConnection -State Listen|Where-Object {$_.LocalPort -in $m.ports}).Count){throw 'Listener remains'}
$h=Get-Process -Id $m.pid
$null=$h.Handle
$p=Get-CimInstance Win32_Process -Filter "ProcessId=$($m.pid)"
if($p.Name -ne 'node.exe' -or $p.ExecutablePath -ne $m.executable -or $p.CommandLine -notmatch 'scripts[\\/]v23[\\/]cli\.mjs.*start.*--profile.*test' -or [math]::Abs(($p.CreationDate.ToUniversalTime()-[datetimeoffset]::Parse($m.started).UtcDateTime).TotalSeconds) -gt 3 -or $h.HasExited){throw 'Supervisor identity changed'}
if(@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($m.pid)").Count){throw 'Workers remain'}
$h.Kill()
if(!$h.WaitForExit(5000)){throw 'Unable to close'}
Write-Output "Fallback for confirmed stalled test supervisor PID $($m.pid), no children or ports."
