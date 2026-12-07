<#
.SYNOPSIS
  Registers the daily audit checkpoint job (task L-09) as a Windows scheduled task for the current user.

.DESCRIPTION
  Runs `run-audit-checkpoint.ps1` once a day (default 18:30, after the evening backup) and again 10 minutes
  after every sign-in, so a missed run is made up. The job needs no password: it runs as the person who
  registers it, hidden, only while that person is signed in.

.EXAMPLE
  powershell -File scripts\windows\register-audit-checkpoint-task.ps1 -TaskName DCC-Mirror-Audit-Checkpoint -CopyDir '\\wsl.localhost\Ubuntu-24.04\home\daniel\dcc-audit-checkpoints\mirror' -KeyFile 'wsl:~/dcc-audit-checkpoints/seal.key'
#>
param(
  [string] $TaskName = 'DCC-Audit-Checkpoint',
  [string] $EnvName = '.env.mirror',
  [Parameter(Mandatory = $true)] [string] $CopyDir,
  [Parameter(Mandatory = $true)] [string] $KeyFile,
  [string] $At = '18:30'
)
$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'run-audit-checkpoint.ps1'
# `powershell -WindowStyle Hidden` is NOT hidden when Windows Terminal is the default terminal (Windows 11):
# the console is handed to Windows Terminal, which shows a window, and a run hosted there stalled until the
# 10-minute limit killed it (seen 2026-12-07, no checkpoint written). `conhost.exe --headless` gives the
# script a console with no window at all, whatever the default terminal is.
$taskArgs = "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$runner`" -EnvName `"$EnvName`" -CopyDir `"$CopyDir`" -KeyFile `"$KeyFile`""
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $taskArgs
$daily = New-ScheduledTaskTrigger -Daily -At $At
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$logon.Delay = 'PT10M'
# Priority 4 = normal. A task's default (7, below normal) starves on a busy machine: measured 2026-12-07 with
# the antivirus and test browsers saturating this PC, a default-priority run did not reach its first line in
# 80 seconds, while the same run at normal priority started at once.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -Priority 4
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($daily, $logon) -Settings $settings -Description 'DCC audit checkpoint: write, copy to the second place, verify (decision D-06, task L-09).' -Force | Out-Null
Write-Output "Registered task ${TaskName}: daily at $At and 10 minutes after sign-in."
