& {
    $ErrorActionPreference = 'Stop'
    Set-Location -LiteralPath 'H:\Game\historical-game-platform' -ErrorAction Stop
    pnpm.cmd install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw "Failed at install (exit $LASTEXITCODE)" }
    pnpm.cmd v23:doctor
    if ($LASTEXITCODE -ne 0) { throw "Failed at v23:doctor (exit $LASTEXITCODE)" }
    pnpm.cmd v23:prepare
    if ($LASTEXITCODE -ne 0) { throw "Failed at v23:prepare (exit $LASTEXITCODE)" }
    pnpm.cmd v23:start
    if ($LASTEXITCODE -ne 0) { throw "Failed at v23:start (exit $LASTEXITCODE)" }
}
