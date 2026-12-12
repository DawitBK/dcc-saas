<#
 Read-only probe: can THIS Windows machine host the publishing engine (Postiz) in WSL2 + Docker?
 It changes nothing: no install, no setting, no file written. It prints names, numbers and PASS / WARN / FAIL.
 Run it in Windows PowerShell on the machine that will host the engine (the live server, D-03):
   powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\probe-engine-host.ps1 -DataDrive B
 Why these checks: the engine is nine containers (Postiz, its PostgreSQL, Redis, Temporal with its own PostgreSQL and Elasticsearch).
 It measured 2.35 GiB at rest with no channels and needs at least 8 GB for the machine's share (docs/engine/POSTIZ-SSO-AND-HOST-SIZING.md).
 It also checks disk encryption (BitLocker) and that the computer does not sleep or shut when the lid closes on mains power (premortem PM-18).
#>
param(
  [string]$DataDrive = 'B',
  [int[]]$Ports = @(4007, 5000)
)

$ErrorActionPreference = 'Continue'
$script:fail = 0
$script:warn = 0
function Say($level, $text) {
  if ($level -eq 'FAIL') { $script:fail++ }
  if ($level -eq 'WARN') { $script:warn++ }
  '{0,-5} {1}' -f $level, $text
}

$os = Get-CimInstance Win32_OperatingSystem
Say 'INFO' ("Windows: {0}, build {1}" -f $os.Caption, $os.BuildNumber)
$isServer = $os.Caption -match 'Server'
# WSL2 needs Windows 10 2004 (19041) or later, Windows Server 2022 (20348) or later.
if ([int]$os.BuildNumber -ge 19041) { Say 'PASS' 'Windows build supports WSL2' } else { Say 'FAIL' 'Windows build is too old for WSL2 (needs 19041 or later; Windows Server 2022 or later)' }
if ($isServer) { Say 'INFO' 'A Server edition: Docker Desktop is not supported on it, so Docker Engine inside the Ubuntu distro is the way (free).' }

$cs = Get-CimInstance Win32_ComputerSystem
$totalGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
$freeGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
Say 'INFO' ("Memory: {0} GB installed, {1} GB free right now" -f $totalGB, $freeGB)
if ($totalGB -ge 24 -and $freeGB -ge 10) { Say 'PASS' 'Memory: enough to give the engine 8 GB and keep the other systems running' }
elseif ($totalGB -ge 16 -and $freeGB -ge 8) { Say 'WARN' 'Memory: workable but tight; give the engine 6 to 8 GB and watch the other systems' }
else { Say 'FAIL' 'Memory: not enough free memory for the engine next to the platform (needs about 8 GB for it)' }

$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
Say 'INFO' ("Logical processors: {0}" -f $cpu)
if ($cpu -lt 4) { Say 'WARN' 'Fewer than 4 logical processors: the engine will be slow' }

$vm = $cs.HypervisorPresent
if ($vm) { Say 'PASS' 'A hypervisor is present (virtualisation is on)' } else { Say 'WARN' 'No hypervisor reported: virtualisation may be off in the firmware, or this is a virtual machine without nested virtualisation' }

$drive = Get-PSDrive -Name $DataDrive -ErrorAction SilentlyContinue
if ($drive) {
  $freeDisk = [math]::Round($drive.Free / 1GB, 1)
  Say 'INFO' ("Drive {0}: {1} GB free" -f $DataDrive, $freeDisk)
  if ($freeDisk -ge 60) { Say 'PASS' 'Disk: at least 60 GB free (images about 7 GB, data and backups grow)' } else { Say 'WARN' 'Disk: under 60 GB free' }
} else { Say 'WARN' ("Drive {0}: not found" -f $DataDrive) }

$wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
if ($wsl) {
  Say 'PASS' 'wsl.exe exists'
  $list = (& wsl.exe --list --verbose 2>$null) -join "`n"
  $clean = $list -replace "`0", ''
  if ($clean.Trim().Length -gt 0) { Say 'INFO' 'WSL distributions (as the machine lists them):'; $clean -split "`n" | ForEach-Object { if ($_.Trim()) { '        ' + $_.Trim() } } }
  else { Say 'WARN' 'WSL is present but no distribution is installed yet (the install step will add Ubuntu)' }
} else { Say 'WARN' 'wsl.exe not found: the WSL feature is not installed yet (the install step adds it; a restart is needed)' }

$docker = Get-Command docker.exe -ErrorAction SilentlyContinue
if ($docker) { Say 'INFO' 'docker.exe exists on Windows (Docker Desktop?). Docker Desktop needs a paid licence for a company of this size: prefer Docker Engine in Ubuntu.' } else { Say 'INFO' 'No docker.exe on Windows (expected: Docker Engine goes inside the Ubuntu distro)' }

foreach ($p in $Ports) {
  $hit = Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue
  if ($hit) { Say 'WARN' ("Port {0} is already in use by another process" -f $p) } else { Say 'PASS' ("Port {0} is free" -f $p) }
}

# Windows reserves ranges of ports; the engine's loopback port must not fall inside one (docs/devops/WINDOWS-PORTS.md).
$excluded = (& netsh.exe int ipv4 show excludedportrange protocol=tcp 2>$null) -join "`n"
foreach ($p in $Ports) {
  foreach ($line in ($excluded -split "`n")) {
    if ($line -match '^\s*(\d+)\s+(\d+)') { if ($p -ge [int]$Matches[1] -and $p -le [int]$Matches[2]) { Say 'FAIL' ("Port {0} is inside a Windows reserved range ({1}-{2})" -f $p, $Matches[1], $Matches[2]) } }
  }
}

# PM-18: the engine holds the access tokens of every connected network. A laptop that is lost, stolen or repaired must not hand them over, and a
# machine that goes to sleep or shuts when the lid closes stops publishing. Both are read-only checks; reading BitLocker needs an administrator.
$sysDrive = $env:SystemDrive
$locked = $null
try { $locked = Get-BitLockerVolume -MountPoint $sysDrive -ErrorAction Stop } catch { }
if ($locked) {
  if ($locked.ProtectionStatus -eq 'On') { Say 'PASS' ("Disk encryption: BitLocker is on for {0}" -f $sysDrive) }
  else { Say 'FAIL' ("Disk encryption: BitLocker is OFF for {0}. The engine keeps every network's access token on this disk: switch it on (Settings > Privacy and security > Device encryption) and keep the recovery key off this computer." -f $sysDrive) }
} else {
  Say 'WARN' 'Disk encryption: could not be read. Run this script as an administrator, or check Settings > Privacy and security > Device encryption by hand.'
}
function ReadPowerValue($sub, $setting) {
  $out = (& powercfg.exe /query SCHEME_CURRENT $sub $setting 2>$null) -join "`n"
  if ($out -match 'Current AC Power Setting Index:\s*0x([0-9a-fA-F]+)') { return [Convert]::ToInt64($Matches[1], 16) }
  return $null
}
# Sleep after N seconds on mains power (0 = never).
$sleepAc = ReadPowerValue 'SUB_SLEEP' 'STANDBYIDLE'
if ($null -eq $sleepAc) { Say 'INFO' 'Power: the sleep setting could not be read' }
elseif ($sleepAc -eq 0) { Say 'PASS' 'Power: the computer never sleeps on mains power' }
else { Say 'FAIL' ("Power: the computer sleeps after {0} minutes on mains power. A sleeping engine publishes nothing: set Sleep to Never." -f [math]::Round($sleepAc / 60)) }
# What closing the lid does on mains power (0 = nothing, 1 = sleep, 2 = hibernate, 3 = shut down). Only a laptop has a lid.
$hasBattery = [bool](Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue)
if ($hasBattery) {
  $lid = ReadPowerValue 'SUB_BUTTONS' 'LIDACTION'
  if ($null -eq $lid) { Say 'INFO' 'Power: the lid setting could not be read' }
  elseif ($lid -eq 0) { Say 'PASS' 'Power: closing the lid does nothing on mains power' }
  else { Say 'FAIL' 'Power: closing the lid puts the computer to sleep or shuts it down on mains power. Set "When I close the lid" to Do nothing.' }
}

$envFile = 'B:\EXAMPLECORP-CONFIG\dcc\.env.production'
if (Test-Path $envFile) { Say 'PASS' 'The DCC production settings file exists' } else { Say 'INFO' 'The DCC production settings file is not at B:\EXAMPLECORP-CONFIG\dcc (fine if this is not the live server)' }

''
if ($script:fail -gt 0) { "RESULT: {0} FAIL, {1} WARN: this machine is not ready to host the engine as it is." -f $script:fail, $script:warn; exit 1 }
elseif ($script:warn -gt 0) { "RESULT: no FAIL, {0} WARN: read the WARN lines before deciding." -f $script:warn; exit 0 }
else { 'RESULT: all PASS.'; exit 0 }
