<#
 Nightly copy of the publishing engine's state, run ON THE ENGINE HOST (premortem PM-03, docs/engine/ENGINE-HOST-LOSS-DRILL.md).
 The host (the office laptop until the new servers arrive, D-37) holds the only copy of the networks' logins. This script puts a dated
 copy somewhere that is NOT the host's own disk, so a lost laptop does not mean pressing "allow" again for every account.

 What it copies, into <Destination>\engine-<yyyy-MM-dd>\ :
   postiz.sql.gz     the engine's database (the connected channels and their tokens)
   temporal.sql.gz   the engine's workflow database (scheduled posts waiting for their time)
   postiz.env        the engine's settings (names and values: SECRET, keep the destination private)
   MANIFEST.json     what was written, sizes and SHA-256, the engine image tag
 It keeps the newest -Keep sets (default 14) and removes older ones. A set is built as ".partial" and renamed only when every file is written
 and checked, so a failed run leaves the previous good set untouched. It never prints a value from postiz.env.

 Usage (Windows PowerShell on the host):
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\backup-engine-host.ps1 -Destination \\server\share\engine-backup
   ... -DryRun    checks everything and writes nothing
   ... -Local     the engine's Docker runs on THIS Windows (Docker Desktop, a development PC) instead of inside WSL
#>
param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [string]$Distro = 'Ubuntu-24.04',
  [string]$EnvFile = '/opt/dcc-engine/postiz.env',
  [string]$PostizContainer = 'dcc-engine-postiz-postgres-1',
  [string]$TemporalContainer = 'dcc-engine-temporal-postgresql-1',
  [int]$Keep = 14,
  [switch]$DryRun,
  [switch]$Local
)

$ErrorActionPreference = 'Stop'

function Fail([string]$text) { Write-Host "FAIL  $text"; exit 1 }
function Ok([string]$text) { Write-Host "PASS  $text" }

# Run a command where the engine's Docker lives: inside the WSL distribution, or directly on this machine.
function Invoke-Engine([string]$Command) {
  if ($Local) { return (& cmd.exe /c $Command) }
  return (& wsl.exe -d $Distro -- bash -c $Command)
}

# One argument wrapped in the quote that survives the shell in use: " on this Windows (cmd), ' inside the WSL bash -c "..." string.
function Q([string]$s) { if ($Local) { return '"' + $s + '"' } else { return "'" + $s + "'" } }

# Write a command's raw bytes to a file. cmd.exe redirection is byte-safe; a PowerShell pipeline would corrupt a binary dump.
function Save-Output([string]$Command, [string]$File) {
  if ($Local) { & cmd.exe /c "$Command > `"$File`"" }
  else { & cmd.exe /c "wsl.exe -d $Distro -- bash -c `"$Command`" > `"$File`"" }
  if ($LASTEXITCODE -ne 0) { Fail "the command that writes $([IO.Path]::GetFileName($File)) failed (exit $LASTEXITCODE)" }
}

# 1. Is the destination somewhere other than this machine's own system drive? (A copy on the host's own disk dies with the host.)
$full = [IO.Path]::GetFullPath($Destination)
$sysDrive = $env:SystemDrive
if (-not ($full.StartsWith('\\')) -and $full.StartsWith($sysDrive, [StringComparison]::OrdinalIgnoreCase)) {
  Write-Host "WARN  The destination $full is on this machine's own system drive ($sysDrive). A copy here is lost with the machine. Use a network share, another machine or an external disk."
}

# 2. The engine's containers must be running and answer.
foreach ($c in @($PostizContainer, $TemporalContainer)) {
  $state = (Invoke-Engine ("docker inspect -f " + (Q '{{.State.Running}}') + " $c")) | Select-Object -First 1
  if ("$state".Trim().Trim('"').Trim("'") -ne 'true') { Fail "container $c is not running (is the engine up?)" }
}
Ok 'the engine databases are running'

$date = Get-Date -Format 'yyyy-MM-dd'
$final = Join-Path $full "engine-$date"
$partial = "$final.partial"
if ($DryRun) {
  Ok "dry run: would write $final (destination reachable: $(Test-Path -LiteralPath $full -IsValid))"
  exit 0
}

if (-not (Test-Path -LiteralPath $full)) { New-Item -ItemType Directory -Path $full -Force | Out-Null }
if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Recurse -Force }
New-Item -ItemType Directory -Path $partial -Force | Out-Null

# 3. The dumps and the settings.
Save-Output ("docker exec $PostizContainer sh -c " + (Q 'pg_dump -U postiz postiz | gzip')) (Join-Path $partial 'postiz.sql.gz')
Save-Output ("docker exec $TemporalContainer sh -c " + (Q 'pg_dump -U temporal temporal | gzip')) (Join-Path $partial 'temporal.sql.gz')
if (-not $Local) { Save-Output "cat $EnvFile" (Join-Path $partial 'postiz.env') }
else {
  $localEnv = Join-Path (Split-Path $PSScriptRoot -Parent | Split-Path -Parent) 'operational-engine\postiz.env'
  if (Test-Path -LiteralPath $localEnv) { Copy-Item -LiteralPath $localEnv -Destination (Join-Path $partial 'postiz.env') }
}

# 4. Check what was written: not empty, and the dumps are valid gzip that end with PostgreSQL's own completion line.
$files = @()
foreach ($name in @('postiz.sql.gz', 'temporal.sql.gz', 'postiz.env')) {
  $p = Join-Path $partial $name
  if (-not (Test-Path -LiteralPath $p)) { if ($name -eq 'postiz.env' -and $Local) { continue }; Fail "$name was not written" }
  $len = (Get-Item -LiteralPath $p).Length
  if ($len -lt 200) { Fail "$name is too small ($len bytes): the dump failed" }
  if ($name -like '*.gz') {
    $fs = [IO.File]::OpenRead($p)
    try {
      $gz = New-Object IO.Compression.GZipStream($fs, [IO.Compression.CompressionMode]::Decompress)
      $sr = New-Object IO.StreamReader($gz)
      $text = $sr.ReadToEnd()
    } catch { Fail "$name is not a valid gzip file" } finally { $fs.Dispose() }
    if ($text -notmatch 'PostgreSQL database dump complete') { Fail "$name does not end with PostgreSQL's completion line: the dump is cut short" }
  }
  $hash = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash
  $files += [pscustomobject]@{ name = $name; bytes = $len; sha256 = $hash }
}
Ok ("{0} files written and checked" -f $files.Count)

$image = (Invoke-Engine ("docker ps --format " + (Q '{{.Image}}') + " --filter name=dcc-engine-postiz-1")) | Select-Object -First 1
$manifest = [pscustomobject]@{ createdAt = (Get-Date).ToString('o'); host = $env:COMPUTERNAME; engineImage = "$image".Trim(); files = $files }
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $partial 'MANIFEST.json') -Encoding UTF8

# 5. Publish the set (replace today's earlier set), then trim to the newest -Keep.
if (Test-Path -LiteralPath $final) { Remove-Item -LiteralPath $final -Recurse -Force }
Rename-Item -LiteralPath $partial -NewName (Split-Path $final -Leaf)
Get-ChildItem -LiteralPath $full -Directory -Filter 'engine-*' | Where-Object { $_.Name -match '^engine-\d{4}-\d{2}-\d{2}$' } |
  Sort-Object Name -Descending | Select-Object -Skip $Keep | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
Ok "the set $final is complete"
exit 0
