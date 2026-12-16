$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location -LiteralPath $root
$path=Join-Path $root '.local/v23/private/test/current.json'
$instance=Get-Content -Encoding UTF8 -Raw .local/v23/runtime/test/instance.json|ConvertFrom-Json
if($instance.root -ne $root -or $instance.profile -ne 'test' -or $instance.projectId -ne 'demo-hanh-trinh' -or $instance.state -ne 'READY'){throw 'Disposable instance required'}
$original=(Get-FileHash -LiteralPath $path).Hash
$handle=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
try {
  node scripts/v23/cli.mjs stop --profile test
  if(!$LASTEXITCODE){throw 'Expected refusal'}
}finally{$handle.Dispose()}
$live=Get-Content -Encoding UTF8 -Raw .local/v23/runtime/test/instance.json|ConvertFrom-Json
if($live.state -ne 'EXPORT_FAILED' -or $live.pid -ne $instance.pid -or !(Get-Process -Id $live.children.firebase.pid)){throw 'Firebase did not survive'}
if((Get-FileHash -LiteralPath $path).Hash -ne $original){throw 'Prior export pointer changed'}
Write-Output 'PASS: verified failed promotion under exclusive test handle; Firebase retained; last good pointer unchanged. Release handle and retry normal stop.'
exit 0
