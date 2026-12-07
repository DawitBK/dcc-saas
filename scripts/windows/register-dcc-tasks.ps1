<#
.SYNOPSIS
  Registers the four scheduled tasks that keep DCC running on a Windows server: the API, the web app, the backup and (already existing) the audit checkpoint.

.DESCRIPTION
  - DCC-Backend and DCC-Web start AT BOOT (not at sign-in: the Group's other systems waited for a person to sign in after a power cut, and that cost
    2.5 hours of downtime on 2026-11-12). Each task runs its supervisor in the foreground and never ends: the supervisor restarts the process when it
    exits and restarts a hung one. A process started by a task and left running on its own dies with the task on Windows, so the task itself
    is the long-running thing. If the supervisor itself stops, the task restarts it (3 times, a minute apart).
  - DCC-Backup runs every 4 hours (`backup-all.mjs`: database dump + manifest + the media folder, a week of dumps kept).
  - Run it once, as an administrator, on the server. It does not start anything: `Start-ScheduledTask -TaskName DCC-Backend` does.
  - `-Unregister` removes the three tasks it made.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\windows\register-dcc-tasks.ps1 -EnvFile B:\EXAMPLECORP-CONFIG\dcc\.env.production -BackupDir B:\EXAMPLECORP-BACKUP\dcc
#>
param(
  [Parameter(Mandatory = $true)] [string] $EnvFile,
  [Parameter(Mandatory = $true)] [string] $BackupDir,
  [string] $NodePath = '',
  [string] $RunAs = 'SYSTEM',
  [int] $BackupEveryHours = 4,
  [switch] $Unregister
)
$ErrorActionPreference = 'Stop'
$names = @('DCC-Backend', 'DCC-Web', 'DCC-Backup')

if ($Unregister) {
  foreach ($n in $names) {
    if (Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) {
      Stop-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $n -Confirm:$false
      Write-Output "Removed task $n."
    }
  }
  return
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "No such environment file: $EnvFile" }
if (-not $NodePath) { $NodePath = (Get-Command node -ErrorAction Stop).Source }
$start = Join-Path $root 'scripts\deploy\start.mjs'
$backup = Join-Path $root 'scripts\deploy\backup-all.mjs'
foreach ($f in @($start, $backup)) { if (-not (Test-Path -LiteralPath $f)) { throw "Missing $f" } }

$principal = New-ScheduledTaskPrincipal -UserId $RunAs -LogonType ServiceAccount -RunLevel Highest
$longRunning = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$boot = New-ScheduledTaskTrigger -AtStartup
$boot.Delay = 'PT1M'

foreach ($p in @(@('DCC-Backend', 'backend'), @('DCC-Web', 'web'))) {
  $action = New-ScheduledTaskAction -Execute $NodePath -Argument "`"$start`" $($p[1]) --env `"$EnvFile`"" -WorkingDirectory $root
  Register-ScheduledTask -TaskName $p[0] -Action $action -Trigger $boot -Settings $longRunning -Principal $principal `
    -Description "DCC $($p[1]) under the supervisor: starts at boot, restarts on exit or hang." -Force | Out-Null
  Write-Output "Registered $($p[0]) (at boot, run as $RunAs)."
}

$backupAction = New-ScheduledTaskAction -Execute $NodePath -Argument "`"$backup`" --env `"$EnvFile`" --dir `"$BackupDir`"" -WorkingDirectory $root
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(10) -RepetitionInterval (New-TimeSpan -Hours $BackupEveryHours) -RepetitionDuration (New-TimeSpan -Days 3650)
$backupSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'DCC-Backup' -Action $backupAction -Trigger $every -Settings $backupSettings -Principal $principal `
  -Description 'DCC backup: database dump with manifest and the media folder; the newest 42 dumps are kept.' -Force | Out-Null
Write-Output "Registered DCC-Backup (every $BackupEveryHours hours, a missed run is made up when the machine is next on)."
Write-Output 'Nothing was started. Start now: Start-ScheduledTask -TaskName DCC-Backend; Start-ScheduledTask -TaskName DCC-Web'
