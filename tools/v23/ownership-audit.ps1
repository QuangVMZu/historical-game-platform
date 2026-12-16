# Windows PowerShell 5.1. Read-only OS queries. Write only a fresh sanitized evidence file.
[CmdletBinding()]
param([ValidatePattern('^final-ownership[0-9]*$')][string]$RunId='final-ownership')
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$started = [DateTime]::UtcNow
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$phase = Join-Path $root 'artifacts/qa/defense-v2_3/P11'
$folder = Join-Path $phase $RunId
$receipt = Join-Path $folder 'result.json'
if (Test-Path -LiteralPath $receipt) { throw 'Choose another final-ownership RunId. This receipt already exists.' }
$rootRx = [regex]::Escape($root) + '[\\/]'
$flags = [System.Collections.Generic.List[object]]::new()
$prior = [System.Collections.Generic.List[object]]::new()
$leases = [System.Collections.Generic.List[object]]::new()
$observations = [System.Collections.Generic.List[object]]::new()
$failures = [System.Collections.Generic.List[object]]::new()
$sources = [ordered]@{}
$startup = [ordered]@{}
$totals = [ordered]@{priorIdentities=0;absent=0;pidReuseUntouched=0;runtimeCommandsUnavailable=0;historicalStaleLocks=0}
$hints = [System.Collections.Generic.HashSet[int]]::new()
$runtimeRx = '^(?:node|nodejs|java|javaw|esbuild|deno|bun|pnpm|firebase|python|pythonw|vite|npm|pm2|nssm|cmd|pwsh|powershell|wscript|cscript)(?:\.exe)?$'
$projects = [ordered]@{local='demo-ht-local23';test='demo-hanh-trinh';'hybrid-local'='demo-ht-hybrid23'}
$build = $null
$stage = 'initialization'

function Read-OwnershipFile([string]$File) {
    return (Get-Content -LiteralPath $File -Raw -Encoding UTF8 | ConvertFrom-Json)
}
function Add-OwnershipFlag([string]$Source,[string]$Basis,[int]$Number=0) {
    $flags.Add([ordered]@{source=$Source;basis=$Basis;pid=$Number;classification='UNRESOLVED'})
}
function Get-ProjectMarker([string]$Text,[switch]$AutoStart) {
    if ([string]::IsNullOrWhiteSpace($Text)) { return }
    $inRoot = ($Text -match $rootRx) -or ($AutoStart -and $Text.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0)
    if ($Text -match '(?:^|[\\/ \x22\x27])scripts[\\/]v23[\\/](?:worker|runner|supervisor|api|frontend|firebase)\.mjs\b') { return 'service-entrypoint' }
    if ($Text -match '(?:scripts[\\/]v23[\\/]cli\.mjs["'']?\s+(?:api|start|hybrid:local|qa)\b|\bv23:(?:start|api|hybrid:local|qa)\b)') { return 'supervisor-command' }
    if ($Text -match '(?:scripts[\\/](?:classroom-lan\.mjs|local\.mjs["'']?\s+dev)|tools[\\/]v23[\\/](?:signal|lifecycle|outage|class[\\/][a-z0-9_-]+|web[\\/]run)\.mjs|tools[\\/]v23[\\/](?:start|daily)-template\.ps1)') { return 'launcher-or-fixture' }
    if ($Text -match '\bdemo-(?:ht-[a-z0-9-]+(?:2[123]|-rc)|hanh-trinh)\b' -and $Text -match 'firebase|emulator|vite|java|node|[\\/]scripts[\\/]') { return 'project-and-tool' }
    if ($inRoot -and $Text -match '(?:[\\/]\.local[\\/](?:v23[\\/]|defense-[a-z0-9-]+[\\/]|emulators[\\/])|firebase-tools|[\\/]vite[\\/]|playwright[\\/]|[\\/]esbuild[\\/]|pnpm(?:\.cmd)?\s+(?:run\s+)?(?:dev|preview|start|serve)\b|[\\/]apps[\\/]functions[\\/]lib)') { return 'workspace-and-runtime' }
    if ($Text -match '(?:^|\s)(?:[^\s]*[\\/])?vite(?:\.js|\.cmd)?["'']?\s+(?:preview\s+)?apps[\\/]web(?:\s|$)') { return 'relative-web-entrypoint' }
    if ($AutoStart -and $inRoot -and $Text -match '\.(?:exe|mjs|cjs|js|bat|cmd|ps1|vbs|jar|py)\b') { return 'startup-workspace-entrypoint' }
}
function Register-Instance([string]$Scope,[string]$Location,[string]$ProfileName) {
    $dir = Join-Path $Location ".local/v23/runtime/$ProfileName"
    $m = Read-OwnershipFile (Join-Path $dir 'instance.json')
    $lock = Test-Path -LiteralPath (Join-Path $dir 'running.lock')
    $totals.historicalStaleLocks += @(Get-ChildItem -LiteralPath $dir -File -Filter 'running.lock.stale-*').Count
    $valid = ($m.root -eq $Location -and $m.profile -eq $ProfileName -and $m.projectId -eq $projects[$ProfileName] -and $m.buildId -ceq $build -and $m.state -eq 'STOPPED' -and $m.ended -and !$lock)
    $prior.Add([pscustomobject]@{pid=$m.pid;started=$m.started;ended=$m.ended;role='supervisor';exe='node.exe'})
    foreach ($port in $m.ports) { [void]$hints.Add([int]$port) }
    $closed = 0
    foreach ($part in $m.children.psobject.Properties) {
        $entry = $part.Value
        $prior.Add([pscustomobject]@{pid=$entry.pid;started=$entry.started;ended=$entry.ended;role=$part.Name;exe='node.exe'})
        if ($entry.ended -and $null -ne $entry.exit -and $entry.exit -eq 0 -and $entry.parent -eq $m.pid) { $closed++ }
        else { $valid = $false }
    }
    if ($closed -ne $(if ($m.apiOnly) {2} else {3})) { $valid = $false }
    $leases.Add([ordered]@{scope=$Scope;profile=$ProfileName;pid=[int]$m.pid;stopped=[bool]$valid;closedChildren=$closed;lock=[bool]$lock})
    if (!$valid) { Add-OwnershipFlag 'manifest' 'lease-or-exit-state' ([int]$m.pid) }
}
function Register-Startup([string]$Kind,[string]$Text,[bool]$Enabled) {
    $marker = Get-ProjectMarker -Text $Text -AutoStart
    if ($marker) {
        if ($Enabled) {
            $startup[$Kind].activeMatches++
            Add-OwnershipFlag $Kind $marker
        } else { $startup[$Kind].inactiveMatches++ }
    }
}

try {
    $stage = 'prior-evidence'
    $build = (Read-OwnershipFile (Join-Path $root '.local/v23/runtime/build.json')).buildId
    if ($build -cnotmatch '^[a-f0-9]{64}$') { throw 'Missing build receipt' }
    $first = Read-OwnershipFile (Join-Path $phase '../P00/dry2/inventory.json')
    $active = Read-OwnershipFile (Join-Path $phase 'final-active2/inventory.json')
    $oldEnd = (Read-OwnershipFile (Join-Path $phase '../P00/verify2/inventory.json')).utc
    $clean = Read-OwnershipFile (Join-Path $phase 'prepare-clean/clean.json')
    if ($clean.fixture -notmatch '^rehearsal-\d{13}$' -or $clean.buildId -cne $build) { throw 'Invalid clean fixture' }
    $cleanRoot = Join-Path $root ('.local/v23/private/'+$clean.fixture)
    if ((Get-Item -LiteralPath $cleanRoot).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Invalid fixture root' }
    foreach ($n in @(5173,4173,4400,4500,5001,8088,9000,9099,9150,9199,6173,6174,7174,7373,7374,7573,7574,7773,7774,7973,7974,7975,8373,8374,8573,8574,8773,8774,8765,8766,8873,8874,8973,8974)) { [void]$hints.Add($n) }
    foreach ($base in @(11100,11200,11300,11400,11600,11700,11800,12000,12100,12200)) {
        foreach ($off in @(0,1,2,3,4,88,98,99)) { [void]$hints.Add($base+$off) }
    }
    foreach ($lab in $first.labs.psobject.Properties) {
        foreach ($n in $lab.Value.ports) { [void]$hints.Add([int]$n) }
    }
    foreach ($profileName in $projects.Keys) { Register-Instance 'canonical' $root $profileName }
    Register-Instance 'clean-copy' $cleanRoot 'local'
    # Earlier foreground runs were superseded in instance.json. Read the
    # successful stop receipts as additional identity and parent-time windows.
    foreach ($label in @('clean-stop','operator-stop','operator-stop2','resume-stop')) {
        $lines = [IO.File]::ReadAllLines((Join-Path $phase "$label/command.log"))
        $row = @($lines | Where-Object { $_.StartsWith('{"profile":') })
        if ($row.Count -ne 1) { throw 'Missing earlier stop receipt' }
        $saved = $row[0] | ConvertFrom-Json
        $target = if ($label -eq 'clean-stop') { $cleanRoot } else { $root }
        if ($saved.root -ne $target -or $saved.state -ne 'STOPPED' -or $saved.buildId -cne $build) { throw 'Wrong earlier instance' }
        $prior.Add([pscustomobject]@{pid=$saved.pid;started=$saved.started;ended=$saved.ended;role='prior-supervisor';exe='node.exe'})
        foreach ($role in $saved.children.psobject.Properties) {
            $child = $role.Value
            $prior.Add([pscustomobject]@{pid=$child.pid;started=$child.started;ended=$child.ended;role=$role.Name;exe='node.exe'})
        }
    }
    $exercise = Read-OwnershipFile (Join-Path $phase 'lifecycle1/lifecycle.json')
    if ($exercise.status -ne 'PASS' -or $exercise.buildId -cne $build) { throw 'Missing lifecycle fixture' }
    foreach ($point in $exercise.checks) {
        if ($point.name -match '^verified disposable child (\d+)$') {
            $prior.Add([pscustomobject]@{pid=[int]$Matches[1];started=$exercise.at;ended=$exercise.end;role='disposable';exe='node.exe'})
        }
    }
    $splitEnd = (Read-OwnershipFile (Join-Path $phase 'interrupted/inventory.json')).utc
    foreach ($r in @($first.hosts)+@($active.hosts)) {
        if (!$r.verified) { continue }
        $until = if ($r.lab -eq 'v23-hybrid-local') { $splitEnd } else { $oldEnd }
        $prior.Add([pscustomobject]@{pid=$r.pid;started=$r.started;ended=$until;role=$r.role;exe=$r.executable})
        foreach ($binding in $r.ports) {
            if ($binding -match ':(\d+)$') { [void]$hints.Add([int]$Matches[1]) }
        }
    }
    $sources.prior = 'READ'
    $stage = 'processes'
    $all = @(Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate,CommandLine,ExecutablePath)
    $tcp = @(Get-NetTCPConnection -State Listen)
    $byId = @{}
    $suspect = @{}
    $parentWindows = @{}
    foreach ($proc in $all) { $byId[[int]$proc.ProcessId] = $proc }
    foreach ($r in $prior) {
        $totals.priorIdentities++
        $num = [int]$r.pid
        $born = [datetimeoffset]::Parse($r.started).UtcDateTime
        $until = if ($r.ended) { [datetimeoffset]::Parse($r.ended).UtcDateTime } else { $started }
        if (!$parentWindows.ContainsKey($num)) { $parentWindows[$num] = @() }
        $parentWindows[$num] += [pscustomobject]@{from=$born.AddSeconds(-5);until=$until.AddSeconds(5)}
        $live = $byId[$num]
        if (!$live) { $totals.absent++; continue }
        if (!$live.CreationDate) {
            $suspect[$num] = 'unknown-pid-birth'
        } elseif ($r.role -eq 'disposable' -and $live.Name -eq $r.exe -and $live.CreationDate.ToUniversalTime() -ge $born -and $live.CreationDate.ToUniversalTime() -le $until) {
            $suspect[$num] = 'disposable-pid-in-fixture-window'
        } elseif ($live.Name -eq $r.exe -and [math]::Abs(($live.CreationDate.ToUniversalTime()-$born).TotalSeconds) -lt 5) {
            $suspect[$num] = 'matching-prior-identity'
        } else { $totals.pidReuseUntouched++ }
    }
    foreach ($proc in $all) {
        $num = [int]$proc.ProcessId
        if ($num -eq $PID) { continue }
        $parent = [int]$proc.ParentProcessId
        if ($parentWindows.ContainsKey($parent) -and $proc.CreationDate) {
            $born = $proc.CreationDate.ToUniversalTime()
            $parentNow = $byId[$parent]
            if (!$parentNow -or ($parentNow.CreationDate -and $parentNow.CreationDate.ToUniversalTime() -gt $born)) {
                foreach ($span in $parentWindows[$parent]) {
                    if ($born -ge $span.from -and $born -le $span.until) { $suspect[$num] = 'orphan-of-prior-worker' }
                }
            }
        }
        if ($proc.Name -notmatch $runtimeRx) { continue }
        $cmd = $proc.CommandLine
        if (!$cmd) {
            $totals.runtimeCommandsUnavailable++
            if ($proc.ExecutablePath -match $rootRx) { $suspect[$num] = 'workspace-binary-no-command' }
            continue
        }
        $marker = Get-ProjectMarker -Text $cmd
        if ($marker) { $suspect[$num] = $marker }
    }
    # Only follow a live lineage when creation times rule out a recycled parent PID.
    do {
        $before = $suspect.Count
        foreach ($proc in $all) {
            $num = [int]$proc.ProcessId
            $parent = [int]$proc.ParentProcessId
            if ($num -eq $PID -or $suspect.ContainsKey($num) -or !$suspect.ContainsKey($parent)) { continue }
            $ancestor = $byId[$parent]
            if ($proc.CreationDate -and $ancestor.CreationDate -and $proc.CreationDate -ge $ancestor.CreationDate) {
                $suspect[$num] = 'descendant'
            }
        }
    } while ($before -ne $suspect.Count)
    foreach ($num in $suspect.Keys) { Add-OwnershipFlag 'process' $suspect[$num] $num }
    foreach ($listener in $tcp) {
        $num = [int]$listener.OwningProcess
        $port = [int]$listener.LocalPort
        if (!$hints.Contains($port) -and !$suspect.ContainsKey($num)) { continue }
        $owner = $byId[$num]
        $foreign = $owner -and $owner.CreationDate -and $owner.ExecutablePath -and $owner.ExecutablePath -notmatch $rootRx -and !$suspect.ContainsKey($num) -and $owner.Name -notmatch $runtimeRx
        $state = if ($foreign) { 'FOREIGN_UNTOUCHED' } else { 'UNRESOLVED' }
        $observations.Add([ordered]@{port=$port;pid=$num;ipv6=($listener.LocalAddress -match ':');classification=$state})
        if (!$foreign) { Add-OwnershipFlag 'listener' 'candidate-port-or-owner' $num }
    }
    $sources.processes = 'READ'
    $totals.processCount = $all.Count
    $totals.listenerCount = $tcp.Count
    $totals.ipv6Listeners = @($tcp | Where-Object { $_.LocalAddress -match ':' }).Count
    $totals.portHints = $hints.Count
    $stage = 'auto-start'
    foreach ($kind in @('services','tasks','startupCommands')) {
        $startup[$kind] = [ordered]@{inspected=0;activeMatches=0;inactiveMatches=0}
        try {
            if ($kind -eq 'services') {
                foreach ($s in @(Get-CimInstance -ClassName Win32_Service -Property PathName,StartMode,State)) {
                    $startup[$kind].inspected++
                    Register-Startup $kind $s.PathName ($s.StartMode -eq 'Auto' -or $s.State -ne 'Stopped')
                }
            } elseif ($kind -eq 'tasks') {
                foreach ($task in @(Get-ScheduledTask)) {
                    $startup[$kind].inspected++
                    foreach ($action in $task.Actions) {
                        $text = $action.Execute + ' ' + $action.WorkingDirectory + ' ' + $action.Arguments
                        Register-Startup $kind $text ($task.State -ne 'Disabled' -and $task.Settings.Enabled -ne $false)
                    }
                }
            } else {
                foreach ($entry in @(Get-CimInstance -ClassName Win32_StartupCommand -Property Command)) {
                    $startup[$kind].inspected++
                    Register-Startup $kind $entry.Command $true
                }
            }
            $sources[$kind] = 'READ'
        } catch {
            $sources[$kind] = 'HOST_NOT_INSPECTED'
            $failures.Add([ordered]@{source=$kind;type=$_.Exception.GetType().Name;line=$_.InvocationInfo.ScriptLineNumber})
        }
    }
} catch {
    $sources[$stage] = 'HOST_NOT_INSPECTED'
    $failures.Add([ordered]@{source=$stage;type=$_.Exception.GetType().Name;line=$_.InvocationInfo.ScriptLineNumber})
}
$complete = ($sources.Count -eq 5 -and $sources.Values -notcontains 'HOST_NOT_INSPECTED')
$verdict = if (!$complete) { 'HOST_NOT_INSPECTED' } elseif ($flags.Count) { 'UNRESOLVED' } else { 'STOPPED' }
$status = if (!$complete) { 'BLOCKED' } elseif ($flags.Count) { 'FAIL' } else { 'PASS' }
$output = [ordered]@{
    id=$RunId;phase='P11';buildId=$build;started=$started.ToString('o');ended=[DateTime]::UtcNow.ToString('o')
    hostInspected=$complete;status=$status;final=$verdict;writesToServices=0
    scope='Visible local Windows metadata only. No command text, names of tasks, private paths or service arguments are retained.'
    sources=$sources;counts=$totals;leases=$leases.ToArray();startup=$startup;candidateListeners=$observations.ToArray();flags=$flags.ToArray()
    failures=$failures.ToArray()
}
[void][IO.Directory]::CreateDirectory($folder)
$utf8 = [Text.UTF8Encoding]::new($false)
$bytes = $utf8.GetBytes(($output | ConvertTo-Json -Depth 8))
$file = [IO.File]::Open($receipt,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
try { $file.Write($bytes,0,$bytes.Length) } finally { $file.Dispose() }
Write-Output ("{0} {1} Flags={2} Stage={3}" -f $RunId,$verdict,$flags.Count,$stage)
if ($status -ne 'PASS') { exit 1 }
