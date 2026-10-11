# Run ONLY against a disposable AMS worktree. Uses an isolated backend database
# under this worktree's ignored .local/acceptance folder. Never selects original
# E:\AMS\backend\data\ams.db or the installed Desktop data path.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)]
  [ValidateSet('Source', 'Destination')]
  [string]$Side,

  [string]$RunId
)
$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$branch = (git -C $repo branch --show-current).Trim()
if ($LASTEXITCODE -ne 0 -or $branch -ne 'feature/records-phase16-acceptance-gates') {
  throw 'Use the isolated Phase 16 acceptance worktree. Never run this against E:\AMS or main.'
}
if (-not $RunId) {
  if ($Side -eq 'Destination') { throw 'Pass the RunId printed by the Source session.' }
  $RunId = [Guid]::NewGuid().ToString('N').Substring(0, 10)
}
if ($RunId -notmatch '^[a-f0-9]{10}$') { throw 'RunId must be ten hexadecimal characters.' }
$dir = Join-Path $repo ('.local\acceptance\' + $RunId)
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$db = Join-Path $dir ($Side.ToLowerInvariant() + '.db')
if (Test-Path -LiteralPath $db -PathType Container) { throw 'Expected file path is a directory.' }
$env:AMS_DB_PATH = $db
$env:NODE_ENV = 'development'
Write-Host ''
Write-Host ('Acceptance RunId: ' + $RunId) -ForegroundColor Cyan
Write-Host ('Role: ' + $Side)
Write-Host ('Disposable database: ' + $db)
Write-Host 'Close the other AMS backend before switching Source/Destination.' -ForegroundColor Yellow
Write-Host 'Start the separate Vite frontend from this worktree using npm.cmd --prefix frontend run dev.' -ForegroundColor Yellow
Push-Location $repo
try {
  npm.cmd --prefix backend start
  if ($LASTEXITCODE -ne 0) { throw 'Backend exited unexpectedly.' }
} finally {
  Pop-Location
}
