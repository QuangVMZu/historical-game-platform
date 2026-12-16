& {
    $ErrorActionPreference = 'Stop'
    Set-Location -LiteralPath 'H:\Game\historical-game-platform' -ErrorAction Stop
    pnpm.cmd v23:stop
    if ($LASTEXITCODE -ne 0) { throw "Failed at v23:stop (exit $LASTEXITCODE)" }
    pnpm.cmd v23:status
    if ($LASTEXITCODE -ne 0) { throw "Failed at v23:status (exit $LASTEXITCODE)" }
}
