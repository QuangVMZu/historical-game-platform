param([Parameter(Mandatory)][ValidateSet('api22','play22')][string]$Lab)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath ".local/defense-$Lab").Path
$project=(Get-Content -LiteralPath "$root/.qa-lab" -Raw)
if ($project -ne "demo-ht-$Lab"){throw 'Unexpected demo target'}
$cfg=(Get-Content -LiteralPath "$root/firebase.json" -Raw|ConvertFrom-Json).emulators
$port=$cfg.functions.port
$hub=$cfg.hub.port
if (($Lab -eq 'api22' -and $port -ne 11802) -or ($Lab -eq 'play22' -and $port -ne 11702)){throw 'Unexpected port'}
$live=Invoke-RestMethod -Uri "http://127.0.0.1:$hub/emulators"
if ($live.functions.port -ne $port -or $live.functions.host -ne '127.0.0.1'){throw 'Wrong host'}
$owner=(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $port -State Listen).OwningProcess
$parent=Get-CimInstance Win32_Process -Filter "ProcessId=$owner"
if (!$parent.CommandLine.Contains($root) -or !$parent.CommandLine.Contains('emulators:start') -or !$parent.CommandLine.Contains($project)){throw 'Not our emulator'}
$children=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$owner" | Where-Object {
 $_.Name -eq 'node.exe' -and $_.CommandLine.Contains("$root\node_modules\firebase-tools\lib\emulator\functionsEmulatorRuntime")
})
if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $port -State Established -ErrorAction SilentlyContinue){throw 'API busy'}
foreach($child in $children){
 $again=Get-CimInstance Win32_Process -Filter "ProcessId=$($child.ProcessId)"
 if ($again -and $again.ParentProcessId -eq $owner -and $again.CommandLine -ceq $child.CommandLine -and $again.CreationDate -eq $child.CreationDate){
  Write-Output "Refreshing idle $Lab function worker $($child.ProcessId)"
  Stop-Process -Id $child.ProcessId -ErrorAction Stop
 }
}
Start-Sleep -Seconds 2
$health=Invoke-RestMethod -Uri "http://127.0.0.1:$port/$project/us-central1/api/api/v1/health"
if(!$health.data.ready){throw 'Health check failed'}
Write-Output "Ready $project $($health.requestId)"
