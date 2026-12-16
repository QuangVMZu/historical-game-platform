# QA-only, not an operator reset. Only a failed disposable instance may be reclaimed.
[CmdletBinding()]
param([switch]$Apply)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location -LiteralPath $root
$meta=Get-Content -Encoding UTF8 .local/v23/runtime/test/instance.json -Raw|ConvertFrom-Json
$failed=$meta.children.firebase
if($meta.profile -ne 'test' -or $meta.projectId -ne 'demo-hanh-trinh' -or $meta.state -ne 'DRAINING' -or !$failed.exit -or (Get-Process -Id $failed.pid -ErrorAction SilentlyContinue)){throw 'Not crashed test worker'}
$proc=Get-CimInstance Win32_Process
$ports=Get-NetTCPConnection -State Listen
$java=@($proc|Where-Object {$_.ParentProcessId -eq $failed.pid -and $_.Name -eq 'java.exe' -and $_.CreationDate.ToUniversalTime() -gt [datetimeoffset]::Parse($failed.started).UtcDateTime -and $_.CreationDate.ToUniversalTime() -lt [datetimeoffset]::Parse($failed.ended).UtcDateTime -and $_.CommandLine.Contains("$root\.local\emulators\") -and $_.CommandLine -match 'emulator-v.*\.jar'})
foreach($p in $java){$role=if($p.CommandLine.Contains('cloud-firestore')){8088}else{9000};if(!($ports|Where-Object {$_.OwningProcess -eq $p.ProcessId -and $_.LocalAddress -eq '127.0.0.1' -and $_.LocalPort -eq $role})){throw 'Port mismatch'}; Write-Output "Parent $($failed.pid) orphan $($p.ProcessId) $role $($p.CreationDate.ToUniversalTime().ToString('o'))"}
if($java.Count -ne 2){throw 'Different worker set'}
if(!$Apply){return}
$dst=New-Item -ItemType Directory -Path (Join-Path $root ".local/v23/private/test/crash-$([datetimeoffset]::Now.ToUnixTimeMilliseconds())")
$body=@{database='projects/demo-hanh-trinh/databases/(default)';export_directory=$dst.FullName;export_name='firestore_export'}|ConvertTo-Json
$null=Invoke-RestMethod 'http://127.0.0.1:8088/emulator/v1/projects/demo-hanh-trinh:export' -Method Post -ContentType 'application/json' -Body $body -UseBasicParsing
Invoke-WebRequest 'http://127.0.0.1:9000/.json?ns=demo-hanh-trinh-default-rtdb' -Headers @{Authorization='Bearer owner'} -OutFile "$dst/rtdb.json" -UseBasicParsing
if(!(Test-Path "$dst/firestore_export/all_namespaces/all_kinds/output-0") -or !(Get-Item "$dst/rtdb.json").Length){throw 'No backup'}
Write-Output "Salvaged test Firestore and RTDB to $($dst.Name). Auth/Storage unavailable"
foreach($p in $java){
 $h=Get-Process -Id $p.ProcessId
 $null=$h.Handle
 $new=Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ProcessId)"
 if($new.ParentProcessId -ne $p.ParentProcessId -or $new.CreationDate -ne $p.CreationDate -or $new.ExecutablePath -cne $p.ExecutablePath -or $new.CommandLine -cne $p.CommandLine -or $h.HasExited){throw 'Identity changed'}
 $h.Kill()
 if(!$h.WaitForExit(8000)){throw 'Not stopped'}
 Write-Output "Verified fallback for QA orphan $($p.ProcessId)"
}
