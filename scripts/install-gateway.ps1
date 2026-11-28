<#
.SYNOPSIS
Installs the Finderella storage gateway on Windows.

.DESCRIPTION
Downloads the gateway from the GitHub release, verifies the checksum, installs it under
your user profile (no administrator rights), pairs it with your hub and keeps it running
with a scheduled task that starts when you log on.

Needs Node.js 22 or newer (with npm). Run it again to update. From PowerShell:

  & ([scriptblock]::Create((New-Object Net.WebClient).DownloadString('https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.ps1'))) -Hub https://your-hub -Code ABCD1234

.PARAMETER Hub
The hub's address. Goes together with -Code.

.PARAMETER Code
The pairing code from Admin -> Devices -> Pair a device.

.PARAMETER Version
Install that release (for example 0.2.0) instead of the newest.

.PARAMETER NoService
Install (and pair) only; start the gateway yourself.

.PARAMETER Uninstall
Remove the scheduled task and the files. The pairing is kept.

.NOTES
Environment: FINDERELLA_GATEWAY_HOME (install folder), FINDERELLA_RELEASE_BASE (a URL
or a local folder that holds the package and SHA256SUMS, for testing).
Keep this file ASCII-only: it is also run from a downloaded string.
#>
[CmdletBinding()]
param(
	[string]$Hub,
	[string]$Code,
	[string]$Version,
	[switch]$NoService,
	[switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Name = 'finderella-storage-gateway'
$TaskName = 'Finderella Storage Gateway'
$Repo = if ($env:FINDERELLA_REPO) { $env:FINDERELLA_REPO } else { 'anjovanov/finderella' }
$Prefix = if ($env:FINDERELLA_GATEWAY_HOME) { $env:FINDERELLA_GATEWAY_HOME } else { Join-Path $env:LOCALAPPDATA $Name }
$PackageDir = Join-Path $Prefix 'node_modules\@finderella\storage-gateway'
$Cli = Join-Path $PackageDir 'dist\cli.js'
$ConfigFile = Join-Path $env:USERPROFILE ".config\$Name\config.json"

function Say([string]$Message) { Write-Host "==> $Message" }
function Note([string]$Message) { Write-Host "    $Message" }
# Never `exit` from the body: run from the one-liner's scriptblock, it would close the
# user's terminal. Failures are thrown and reported at the bottom of the file.
function Fail([string]$Message) { throw $Message }

# Stops the scheduled task and every process started from this install, and waits for
# them to be gone: the task's hidden PowerShell keeps gateway.log open and node keeps its
# own files open, and Windows refuses to replace or delete a file that is still open.
function Stop-Gateway {
	$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
	if ($task) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
	$running = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
		Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($Cli) })
	foreach ($process in $running) {
		Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
	}
	foreach ($process in $running) {
		Wait-Process -Id $process.ProcessId -Timeout 15 -ErrorAction SilentlyContinue
	}
}

# Deleting right after the processes ended can still hit a handle Windows hasn't released
# yet (or a virus scanner looking at the files): try for a few seconds before giving up.
function Remove-InstallFolder {
	for ($attempt = 1; $attempt -le 10; $attempt++) {
		try {
			Remove-Item -Recurse -Force $Prefix -ErrorAction Stop
			return
		} catch {
			if ($attempt -eq 10) { throw }
			Start-Sleep -Milliseconds 700
		}
	}
}

function Remove-FromUserPath {
	$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
	if (-not $userPath) { return }
	$kept = $userPath.Split(';') | Where-Object { $_ -and ($_.TrimEnd('\') -ne $Prefix.TrimEnd('\')) }
	[Environment]::SetEnvironmentVariable('Path', ($kept -join ';'), 'User')
}

function Add-ToUserPath {
	$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
	$entries = @()
	if ($userPath) { $entries = $userPath.Split(';') | Where-Object { $_ } }
	if ($entries | Where-Object { $_.TrimEnd('\') -eq $Prefix.TrimEnd('\') }) { return }
	[Environment]::SetEnvironmentVariable('Path', (($entries + $Prefix) -join ';'), 'User')
	$env:Path = "$env:Path;$Prefix"
	Note "Added $Prefix to your PATH (new terminals pick it up)."
}

function Install-Gateway {
	if ($Uninstall) {
		# Only ever delete a folder that holds the gateway, and decide that before
		# anything (the scheduled task included) is touched.
		if ((Test-Path $Prefix) -and -not (Test-Path $PackageDir)) {
			Fail "$Prefix doesn't look like a gateway install; nothing was removed"
		}
		Stop-Gateway
		if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
			Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
		}
		if (Test-Path $PackageDir) { Remove-InstallFolder }
		Remove-FromUserPath
		Say 'Removed the storage gateway.'
		Note "Its pairing ($ConfigFile) was kept; delete it too, and revoke the device on the hub, to remove it for good."
		return
	}

	if ([bool]$Hub -ne [bool]$Code) { Fail '-Hub and -Code go together' }

	# --- Node.js ---
	$node = Get-Command node -ErrorAction SilentlyContinue
	if (-not $node) { Fail "Node.js isn't installed. Install Node.js 22 or newer (https://nodejs.org), then run this again." }
	$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
	if (-not $npm) { Fail "npm isn't installed. It comes with Node.js." }
	$NodeExe = $node.Source
	$nodeVersion = (& $NodeExe -p 'process.versions.node').Trim()
	if ([int]$nodeVersion.Split('.')[0] -lt 22) { Fail "Node.js $nodeVersion is too old: the gateway needs 22 or newer." }

	# --- Download and verify ---
	if ($Version) {
		$Version = $Version.TrimStart('v')
		$tarball = "$Name-$Version.tgz"
		$base = "https://github.com/$Repo/releases/download/v$Version"
	} else {
		$tarball = "$Name.tgz"
		$base = "https://github.com/$Repo/releases/latest/download"
	}
	if ($env:FINDERELLA_RELEASE_BASE) { $base = $env:FINDERELLA_RELEASE_BASE }

	$tmp = Join-Path ([IO.Path]::GetTempPath()) ("$Name-" + [Guid]::NewGuid().ToString('N'))
	New-Item -ItemType Directory -Path $tmp | Out-Null

	function Get-ReleaseFile([string]$File) {
		$target = Join-Path $tmp $File
		if ($base -match '^https?://') {
			[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
			Invoke-WebRequest -Uri "$base/$File" -OutFile $target -UseBasicParsing
		} else {
			Copy-Item (Join-Path $base $File) $target
		}
		return $target
	}

	try {
		Say 'Downloading the storage gateway'
		try {
			$tarballPath = Get-ReleaseFile $tarball
			$sumsPath = Get-ReleaseFile 'SHA256SUMS'
		} catch {
			Fail "couldn't download $tarball from $base ($($_.Exception.Message))"
		}
		$expected = $null
		foreach ($line in Get-Content $sumsPath) {
			$parts = $line -split '\s+', 2
			if ($parts.Count -eq 2 -and $parts[1].TrimStart('*') -eq $tarball) { $expected = $parts[0] }
		}
		if (-not $expected) { Fail "SHA256SUMS has no entry for $tarball" }
		$actual = (Get-FileHash -Algorithm SHA256 $tarballPath).Hash
		if ($actual -ne $expected) {
			Fail "checksum mismatch for $tarball (expected $expected, got $actual); nothing was installed"
		}

		# --- Install ---
		Say "Installing into $Prefix"
		# An update: the running gateway holds its files open.
		Stop-Gateway
		New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
		& $npm.Source install --global --prefix $Prefix --no-fund --no-audit --no-update-notifier --loglevel=error $tarballPath | Out-Null
		if ($LASTEXITCODE -ne 0) { Fail "npm couldn't install the package" }
		if (-not (Test-Path $Cli)) { Fail "the install finished but $Cli is missing" }
		Note "version $((& $NodeExe $Cli --version).Trim())"
		Add-ToUserPath
	} finally {
		Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
	}

	# --- Pair ---
	if ($Hub) {
		Say "Pairing with $Hub"
		# FINDERELLA_INSTALLER: this script says how the gateway is started, not `pair`.
		# Removed again right away: the one-liner runs in the caller's own session.
		$env:FINDERELLA_INSTALLER = '1'
		try { & $NodeExe $Cli pair --hub $Hub --code $Code }
		finally { Remove-Item Env:FINDERELLA_INSTALLER -ErrorAction SilentlyContinue }
		if ($LASTEXITCODE -ne 0) {
			Fail "pairing failed. The gateway is installed; get a new code and run: $Name pair --hub $Hub --code <code>"
		}
	}

	# --- Keep it running ---
	if ($NoService) {
		Say 'Installed. Start it with:'
		Note "$Name connect"
		return
	}
	if (-not (Test-Path $ConfigFile)) {
		Say 'Installed, but not paired yet, so no scheduled task was set up.'
		Note 'Get a code in Admin -> Devices -> Pair a device, then run this script again with -Hub and -Code.'
		return
	}

	try {
		$logFile = Join-Path $Prefix 'gateway.log'
		# Through a hidden PowerShell so no console window stays open; quotes doubled for its parser.
		# FINDERELLA_SERVICE makes "nothing to do" (revoked on the hub, or not paired) a clean
		# exit; the gateway's exit code is passed on, so only a failure makes the task restart.
		# Single-quoted on purpose: $env and $LASTEXITCODE belong to the task's shell, not this one.
		$command = '$env:FINDERELLA_SERVICE = ''1''; & ''{0}'' ''{1}'' connect *> ''{2}''; exit $LASTEXITCODE' -f $NodeExe.Replace("'", "''"), $Cli.Replace("'", "''"), $logFile.Replace("'", "''")
		$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
			-Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$command`""
		$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
		$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
		$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
		$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
			-StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) `
			-RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
		Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
			-Principal $principal -Settings $settings -Force | Out-Null
		Start-ScheduledTask -TaskName $TaskName
		Say "Running as the scheduled task '$TaskName'; it starts when you log on."
		Note "Logs: $logFile"
		Note 'Mapped network drives (Z:) may not exist for it: use UNC paths (\\nas\media\Movies) for libraries.'
	} catch {
		Say "Installed and paired, but the scheduled task couldn't be created ($($_.Exception.Message))."
		Note "Start it with: $Name connect"
	}
}

try {
	Install-Gateway
} catch {
	Write-Host "install-gateway: $($_.Exception.Message)" -ForegroundColor Red
	# Run as a file (CI, a saved copy): report the failure to the caller.
	if ($PSCommandPath) { exit 1 }
}
