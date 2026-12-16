[CmdletBinding()]
param([string]$Receipt,[string]$Approved,[switch]$Apply)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location -LiteralPath $root
$rootRx=[regex]::Escape($root)+'[\\/]'
$instances=@{}
$hints=@(5173,4173,4400,4500,5001,8088,9000,9099,9150,9199,6173,6174,7174,7373,7374,7573,7574,7773,7774,7973,7974,7975,8373,8374,8573,8574,8773,8774,8765,8766,8873,8874,8973,8974)
foreach($off in @(11100,11200,11300,11400,11600,11700,11800,12000,12100,12200)){foreach($i in @(0,1,2,3,4,88,98,99)){$hints+=($off+$i)}}
foreach($lab in Get-ChildItem -LiteralPath '.local' -Directory){
  if($lab.Name -notmatch '^defense-[a-z0-9-]+$' -or !(Test-Path ($lab.FullName+'/.qa-lab')) -or !(Test-Path ($lab.FullName+'/firebase.json'))){continue}
  $project=(Get-Content -LiteralPath ($lab.FullName+'/.qa-lab') -Raw).Trim()
  if($project -notmatch '^demo-[a-z0-9-]+$'){continue}
  $config=(Get-Content -LiteralPath ($lab.FullName+'/firebase.json') -Raw|ConvertFrom-Json).emulators
  $instances[$lab.Name]=[ordered]@{project=$project;hub=$config.hub.port;state='ALREADY_STOPPED';ports=@($config.psobject.Properties.Value|ForEach-Object {$_.port}|Where-Object {$_})}
  $hints+=$instances[$lab.Name].ports
}
$all=@(Get-CimInstance Win32_Process)
$tcp=@(Get-NetTCPConnection -State Listen)
$procs=@{}
foreach($p in $all){$procs[[int]$p.ProcessId]=$p}
$known=@{}
$rows=@()
function Add-GameCandidate($Proc,$Lab,$Role,$Verified,$Reason){
  $num=[int]$Proc.ProcessId
  if($known.ContainsKey($num)){return}
  $ports=@($tcp|Where-Object OwningProcess -eq $num|ForEach-Object {"$($_.LocalAddress):$($_.LocalPort)"})
  $item=[pscustomobject]@{pid=$num;parent=[int]$Proc.ParentProcessId;started=$Proc.CreationDate.ToUniversalTime().ToString('o');executable=$Proc.Name;lab=$Lab;role=$Role;verified=$Verified;basis=$Reason;ports=$ports}
  $known[$num]=$item
  if($instances.ContainsKey($Lab)){$instances[$Lab].state='DISCOVERED'}
}
foreach($p in $all){
  if($p.ProcessId -eq $PID -or $p.Name -notmatch '^(node|java|javaw|esbuild|pnpm|firebase|python|deno|bun)\.exe$'){continue}
  $c=$p.CommandLine
  if(!$c){continue}
  $lab='root'
  if($c -match ($rootRx+'\.local[\\/](defense-[a-z0-9-]+)[\\/]')){$lab=$Matches[1]}
  $belongs=$c -match $rootRx
  if($belongs -and $instances.ContainsKey($lab)){
    $conf=$instances[$lab]
    $project=$conf.project
    if($c -match 'firebase-tools[\\/]lib[\\/]bin[\\/]firebase\.js' -and $c -match 'emulators:start' -and $c -match ("--project\s+"+[regex]::Escape($project)+"(\s|$)")){
      $ok=@($tcp|Where-Object {$_.OwningProcess -eq $p.ProcessId -and $_.LocalPort -eq $conf.hub -and $_.LocalAddress -eq '127.0.0.1'}).Count -eq 1
      Add-GameCandidate $p $lab 'firebase' $ok 'project path, CLI main, project argument, configured hub listener'
    }elseif($c -match 'vite[\\/]bin[\\/]vite\.js' -and $c -match 'apps[\\/]web'){
      $role=if($c -match '\s+preview\s+'){'preview'}else{'dev'}
      $port=@($tcp|Where-Object OwningProcess -eq $p.ProcessId)
      $ok=$port.Count -gt 0 -and @($port|Where-Object {$_.LocalAddress -notin @('127.0.0.1','::1')}).Count -eq 0
      Add-GameCandidate $p $lab $role $ok 'lab .qa-lab, Vite binary path, apps/web, local listener'
    }
  }
  if(($belongs -or $c -match 'scripts[\\/](v23[\\/]|classroom-lan\.mjs|local\.mjs\s+dev)|demo-ht-.*23\b') -and $c -match '(scripts[\\/]v23[\\/](supervisor|api|frontend|runner|cli|firebase)\.mjs|\.local[\\/]v23[\\/]|demo-ht-(local|hybrid)23)' -and $c -notmatch 'cli\.mjs (inventory|stop|status|doctor|staff|check|qa)'){
     Add-GameCandidate $p 'v23' 'runtime' $false 'inspect supervisor lease or project-scoped service metadata'
  }
}
foreach($row in @($known.Values)){
  if(!$row.verified -or $row.role -ne 'firebase'){continue}
  $parent=$procs[$row.parent]
  if($parent -and $parent.Name -eq 'node.exe' -and $parent.CommandLine -match 'scripts[\\/]local\.mjs"? dev' -and $parent.CreationDate -le $procs[$row.pid].CreationDate){
    Add-GameCandidate $parent $row.lab 'legacy-launcher' $true 'scripts/local.mjs dev parent of corroborated CLI'
  }
}
foreach($p in $all){
  if($known.ContainsKey([int]$p.ProcessId) -or $p.Name -notmatch '^(node|java|javaw|esbuild|firebase|python|bun|deno)\.exe$'){continue}
  $c=$p.CommandLine
  if(!$c){continue}
  $owner=$known[[int]$p.ParentProcessId]
  if($owner -and $owner.verified -and $p.CreationDate -ge $procs[$owner.pid].CreationDate -and $c -match ($rootRx+'\.local[\\/]'+$owner.lab+'[\\/]') -and $c -match 'emulator|rules-runtime|esbuild'){
     Add-GameCandidate $p $owner.lab 'worker' $true 'project-specific executable or jar, known parent, creation time'
  }elseif(($c -match $rootRx -and $c -match 'firebase-tools|emulator|vite|esbuild|scripts[\\/]v23|playwright|[\\/]tools[\\/]v23[\\/]') -or $c -match 'scripts[\\/](classroom-lan\.mjs|local\.mjs\s+dev)' -or $c -match 'demo-ht-(play|api|class|rehearse)\d+'){
     Add-GameCandidate $p 'unassigned' 'candidate' $false 'manual verification needed, never signal'
  }
}
# A v23 lease is evidence only. It never authorizes the legacy force path.
$services=@()
$runtime=Join-Path $root '.local/v23/runtime'
$buildIndex=Join-Path $runtime 'build.json'
if(Test-Path -LiteralPath $buildIndex){
  $build=(Get-Content -LiteralPath $buildIndex -Raw -Encoding UTF8|ConvertFrom-Json).buildId
  foreach($name in @('local','hybrid-local','test')){
    $lease=Join-Path $runtime "$name/instance.json"
    if(!(Test-Path -LiteralPath $lease)){continue}
    $m=Get-Content -LiteralPath $lease -Raw -Encoding UTF8|ConvertFrom-Json
    $live=$procs[[int]$m.pid]
    $leaseOk=$m.root -eq $root -and $m.profile -eq $name -and $m.buildId -ceq $build -and $m.projectId -match '^demo-[a-z0-9-]+$'
    $verified=$leaseOk -and $live -and $live.Name -eq 'node.exe' -and $live.ExecutablePath -eq $m.executable -and $live.CommandLine -match 'scripts[\\/]v23[\\/]cli\.mjs"?\s+(start|hybrid:local|api)' -and [math]::Abs(($live.CreationDate.ToUniversalTime()-[datetimeoffset]::Parse($m.started).UtcDateTime).TotalSeconds) -lt 5
    $confirmed=0
    foreach($part in @('firebase','web','api')){
      $entry=$m.children.$part
      if(!$entry -or $entry.ended){continue}
      $sub=$procs[[int]$entry.pid]
      if(!$leaseOk -or !$sub -or $sub.Name -ne 'node.exe' -or $sub.ParentProcessId -ne $m.pid -or $sub.ExecutablePath -ne $m.executable -or !$sub.CommandLine.Contains($build) -or !$sub.CommandLine.Contains($name) -or !$sub.CommandLine.Contains($part) -or $sub.CommandLine -notmatch ($rootRx+'scripts[\\/]v23[\\/]worker\.mjs') -or [math]::Abs(($sub.CreationDate.ToUniversalTime()-[datetimeoffset]::Parse($entry.started).UtcDateTime).TotalSeconds) -gt 3){continue}
      $confirmed++
      $known.Remove([int]$entry.pid)
      Add-GameCandidate $sub "v23-$name" $part $true 'lease, project root, build fingerprint, process birth, parent record'
      if($part -eq 'firebase'){
        foreach($java in @($all|Where-Object {$_.Name -eq 'java.exe' -and $_.ParentProcessId -eq $entry.pid -and $_.CreationDate -ge $sub.CreationDate -and $_.CommandLine -match ($rootRx+'\.local[\\/]emulators[\\/](cloud-firestore-emulator|firebase-database-emulator|cloud-storage-rules-runtime)-v[\d.]+\.jar')})){
          $known.Remove([int]$java.ProcessId)
          Add-GameCandidate $java "v23-$name" 'emulator-child' $true 'verified Firebase parent and jar in canonical emulator cache'
        }
      }
    }
    if($confirmed -and $verified){
      $known.Remove([int]$m.pid)
      Add-GameCandidate $live "v23-$name" 'supervisor' $true 'lease identity, Windows creation time and verified children. Use v23:stop only'
    }
    $state=if($confirmed){'RUNNING'}elseif($m.state -eq 'STOPPED' -and !(Test-Path -LiteralPath "$runtime/$name/running.lock")){'STOPPED'}else{'CHECK_LEASE'}
    $services+=@([pscustomobject]@{profile=$name;state=$state;verifiedChildren=$confirmed;lock=(Test-Path -LiteralPath "$runtime/$name/running.lock");projectId=$m.projectId;buildId=$m.buildId})
  }
}
$other=@($tcp|Where-Object {$_.LocalPort -in $hints -and !$known.ContainsKey([int]$_.OwningProcess)} | ForEach-Object {[pscustomobject]@{port=$_.LocalPort;pid=$_.OwningProcess;ip=$_.LocalAddress;classification='FOREIGN_UNTOUCHED'}})
$preserve=@($tcp|Where-Object {!$known.ContainsKey([int]$_.OwningProcess)}|ForEach-Object {"$($_.OwningProcess):$($_.LocalPort)"}|Sort-Object -Unique)
$rows=@($known.Values|Sort-Object lab,pid)
$result=[ordered]@{utc=[datetime]::UtcNow.ToString('o');root=$root;hostInspected=$true;processCount=$all.Count;listenerCount=$tcp.Count;labs=$instances;services=$services;hosts=$rows;foreign=$other;untouchedListeners=$preserve;actions=@()}
if($Apply){
  if(!$Approved){throw 'Need explicit dry run and protected export'}
  $plan=Get-Content -Raw -LiteralPath $Approved -Encoding UTF8|ConvertFrom-Json
  if($plan.root -ne $root){throw 'Target mismatch'}
  foreach($set in $plan.exports){
    if($set.lab -notin @('defense-play21','defense-play22','defense-api22') -or $set.backup -notmatch '^backup-\d+$' -or !$set.valid){throw 'Invalid private export'}
    $lab=$set.lab
    $path=Join-Path $root ".local/$lab/.local/$($set.backup)"
    $targets=@($rows|Where-Object {$_.lab -eq $lab -and $_.verified})
    if(!$targets.Count){continue}
    $age=([datetimeoffset]::UtcNow-[datetimeoffset]::Parse($plan.end)).TotalSeconds
    if($age -lt 0 -or $age -gt 600){throw 'Review fresh dry run and make a fresh export before applying'} 
    $fb=@($targets|Where-Object role -eq 'firebase')
    if($fb.Count -ne 1 -or $fb[0].pid -ne $set.hubOwner){throw "No matching supervisor for $lab"}
    $private=$path+'-private'
    $manifest=Get-Content -LiteralPath "$private/manifest23.json" -Encoding UTF8 -Raw|ConvertFrom-Json
    if($manifest.lab -ne $lab -or $manifest.backup -ne $set.backup -or $manifest.files.Count -lt 4){throw 'Missing backup'}
    foreach($file in $manifest.files){
      if($file.name -match '(^[\\/]|:|\.\.)' -or (Get-FileHash -LiteralPath "$path/$($file.name)" -Algorithm SHA256).Hash -ne $file.sha){throw 'Backup changed'}
    }
    if((Get-FileHash -LiteralPath "$private/accounts.json").Hash -ne (Get-FileHash -LiteralPath "$path/../accounts.json").Hash){throw 'Account mismatch'}
    if(@(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue | Where-Object {$_.LocalPort -in $set.drainPorts}).Count){throw "Active connection on $lab"}
    foreach($row in $targets){
      $pinned=@($set.hosts|Where-Object {$_.pid -eq $row.pid -and $_.started -ceq $row.started -and $_.parent -eq $row.parent -and $_.role -eq $row.role -and $_.verified})
      if($pinned.Count -ne 1){throw "Changed identity in $lab. Review another dry-run."}
    }
    # These legacy Windows launches have no per-process IPC or safe shared-console close.
    # The preflight produced a verified application export. Limit fallback to individual known handles.
    foreach($role in @('preview','legacy-launcher','dev','firebase','worker')){
      foreach($row in @($targets|Where-Object role -eq $role)){
        $handle=Get-Process -Id $row.pid -ErrorAction SilentlyContinue
        if(!$handle){continue}
        try{
          $null=$handle.Handle
          $again=Get-CimInstance Win32_Process -Filter "ProcessId=$($row.pid)"
          if(!$again -or $handle.HasExited){continue}
          if($again.CreationDate.ToUniversalTime().ToString('o') -cne $row.started -or $again.ParentProcessId -ne $row.parent -or $again.ExecutablePath -cne $procs[$row.pid].ExecutablePath -or $again.CommandLine -cne $procs[$row.pid].CommandLine -or $again.Name -ne $row.executable){throw 'Identity changed'}
          $handle.Kill()
          if(!$handle.WaitForExit(10000)){throw 'Still active'}
          $result.actions+=@([pscustomobject]@{lab=$lab;role=$role;pid=$row.pid;action='WINDOWS_VERIFIED_FALLBACK_AFTER_EXPORT'})
        }catch{if(!$handle.HasExited){throw}}finally{$handle.Dispose()}
      }
    }
  }
}
if($Receipt){$result|ConvertTo-Json -Depth 10|Set-Content -Encoding UTF8 -LiteralPath $Receipt}
else{$result|ConvertTo-Json -Depth 10}
