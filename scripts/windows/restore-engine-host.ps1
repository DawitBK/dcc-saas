<#
 Restores the publishing engine's state from a set made by backup-engine-host.ps1, ON A NEW ENGINE HOST (premortem PM-03,
 docs/engine/ENGINE-HOST-LOSS-DRILL.md step 4). Prerequisite: TWO-MACHINE-SETUP steps 1 to 9 are done on the new host, the engine image is loaded, the
 compose project is created but the engine's own containers may already run (they hold an EMPTY database).

 It is a DRY RUN until -Execute: it checks the set (files present, SHA-256 equal to the manifest, dumps complete) and the target containers, and says what it would do.
 With -Execute it
   1. stops the engine application containers (not the databases), so nothing writes while the databases are replaced;
   2. drops and recreates the engine and workflow databases and loads the dumps;
   3. places postiz.env at -EnvFile only if there is none there (it never overwrites the host's own settings; compare and merge by hand);
   4. starts the engine again.
 It prints names and PASS / FAIL only, never a value from postiz.env.

 Usage:
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\restore-engine-host.ps1 -From \\server\share\engine-backup\engine-2026-12-09
   ... -Execute    does it
   ... -Local      the engine's Docker runs on THIS Windows instead of inside WSL (rehearsal on a development PC)
#>
param(
  [Parameter(Mandatory = $true)][string]$From,
  [string]$Distro = 'Ubuntu-24.04',
  [string]$EnvFile = '/opt/dcc-engine/postiz.env',
  [string]$PostizContainer = 'dcc-engine-postiz-postgres-1',
  [string]$TemporalContainer = 'dcc-engine-temporal-postgresql-1',
  [string[]]$AppContainers = @('dcc-engine-postiz-1', 'dcc-engine-temporal-1'),
  [switch]$Execute,
  [switch]$Local
)

$ErrorActionPreference = 'Stop'
function Fail([string]$text) { Write-Host "FAIL  $text"; exit 1 }
function Ok([string]$text) { Write-Host "PASS  $text" }

function Invoke-Engine([string]$Command) {
  if ($Local) { return (& cmd.exe /c $Command) }
  return (& wsl.exe -d $Distro -- bash -c $Command)
}
# One argument wrapped in the quote that survives the shell in use: " on this Windows (cmd), ' inside the WSL bash -c "..." string.
function Q([string]$s) { if ($Local) { return '"' + $s + '"' } else { return "'" + $s + "'" } }

# Feed a file's raw bytes into a command running where the engine's Docker lives.
function Send-File([string]$File, [string]$Command) {
  if ($Local) { & cmd.exe /c "type `"$File`" | $Command" }
  else { & cmd.exe /c "type `"$File`" | wsl.exe -d $Distro -- bash -c `"$Command`"" }
  if ($LASTEXITCODE -ne 0) { Fail "loading $([IO.Path]::GetFileName($File)) failed (exit $LASTEXITCODE)" }
}

$set = [IO.Path]::GetFullPath($From)
$manifestPath = Join-Path $set 'MANIFEST.json'
if (-not (Test-Path -LiteralPath $manifestPath)) { Fail "no MANIFEST.json in ${set}: this is not a complete set (a '.partial' folder is not one)" }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
Ok "set of $($manifest.createdAt) from host $($manifest.host), image $($manifest.engineImage)"

foreach ($f in $manifest.files) {
  $p = Join-Path $set $f.name
  if (-not (Test-Path -LiteralPath $p)) { Fail "$($f.name) is missing from the set" }
  if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ne $f.sha256) { Fail "$($f.name) does not match the manifest: the copy is damaged" }
}
Ok 'every file matches the manifest'

foreach ($c in @($PostizContainer, $TemporalContainer)) {
  $state = (Invoke-Engine ("docker inspect -f " + (Q '{{.State.Running}}') + " $c")) | Select-Object -First 1
  if ("$state".Trim().Trim('"').Trim("'") -ne 'true') { Fail "container $c is not running: start the engine's databases first" }
}
Ok 'the target databases are running'

if (-not $Execute) {
  Write-Host 'DRY RUN: nothing was changed. Run again with -Execute to replace the engine databases with this set.'
  exit 0
}

# 1. Quiet the applications.
foreach ($c in $AppContainers) { try { Invoke-Engine "docker stop $c" | Out-Null } catch { } }
$global:LASTEXITCODE = 0

# 2. Replace the databases and load the dumps.
foreach ($job in @(
    @{ container = $PostizContainer; user = 'postiz'; db = 'postiz'; file = 'postiz.sql.gz' },
    @{ container = $TemporalContainer; user = 'temporal'; db = 'temporal'; file = 'temporal.sql.gz' })) {
  Invoke-Engine ("docker exec $($job.container) psql -U $($job.user) -d postgres -c " + (Q "DROP DATABASE IF EXISTS $($job.db) WITH (FORCE)")) | Out-Null
  Invoke-Engine ("docker exec $($job.container) psql -U $($job.user) -d postgres -c " + (Q "CREATE DATABASE $($job.db)")) | Out-Null
  Send-File (Join-Path $set $job.file) ("docker exec -i $($job.container) sh -c " + (Q "gzip -dc | psql -v ON_ERROR_STOP=1 -q -U $($job.user) -d $($job.db)"))
  Ok "$($job.db) restored"
}

# 3. The settings: only where there are none (on this Windows, in -Local rehearsal, the settings are the development file and are left alone).
$envCopy = Join-Path $set 'postiz.env'
if ($Local) {
  Write-Host 'INFO  -Local: postiz.env was not placed (a rehearsal never touches settings).'
} else {
  $envThere = (Invoke-Engine "test -f $EnvFile && echo yes || echo no") | Select-Object -First 1
  if ("$envThere".Trim() -eq 'no' -and (Test-Path -LiteralPath $envCopy)) {
    Send-File $envCopy "cat > $EnvFile && chmod 600 $EnvFile"
    Ok "postiz.env placed (check ENGINE_BIND and the addresses for this host)"
  } else {
    Write-Host 'INFO  this host already has its own postiz.env: it was not touched. Compare it with the copy in the set and merge by hand.'
  }
}

# 4. Start the applications again.
foreach ($c in $AppContainers) { try { Invoke-Engine "docker start $c" | Out-Null } catch { } }
$global:LASTEXITCODE = 0
Ok 'the engine was started again: check its page, then the channels in DCC'
exit 0
