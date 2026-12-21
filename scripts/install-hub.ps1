<#
.SYNOPSIS
Installs the Finderella hub (the server) on Windows.

.DESCRIPTION
Downloads the hub from the GitHub release, verifies the checksum, installs its packages
under your user profile (no administrator rights), runs the first-time setup in this
window and then keeps the server running with a scheduled task that starts when you log on.

Needs Node.js 22 or newer (with npm) and a PostgreSQL database, which the setup page asks
for and tests. Run it again to update. From PowerShell:

  & ([scriptblock]::Create((New-Object Net.WebClient).DownloadString('https://github.com/anjovanov/finderella/releases/latest/download/install-hub.ps1')))

.PARAMETER Version
Install that release (for example 1.2.3) instead of the newest.

.PARAMETER NoService
Install only; start the server yourself.

.PARAMETER Uninstall
Remove the scheduled task and the program. The configuration and the database are kept.

.NOTES
Environment: FINDERELLA_HOME (install folder), FINDERELLA_RELEASE_BASE (a URL or a local
folder that holds the tarball and SHA256SUMS, for testing).
Keep this file ASCII-only: it is also run from a downloaded string.
#>
[CmdletBinding()]
param(
	[string]$Version,
	[switch]$NoService,
	[switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Name = 'finderella'
$TaskName = 'Finderella Hub'
$Repo = if ($env:FINDERELLA_REPO) { $env:FINDERELLA_REPO } else { 'anjovanov/finderella' }
$Prefix = if ($env:FINDERELLA_HOME) { $env:FINDERELLA_HOME } else { Join-Path $env:LOCALAPPDATA $Name }
# The release, replaced on every update. What has to outlive an update (the configuration)
# is beside it, never in it.
$App = Join-Path $Prefix 'app'
$Staging = Join-Path $Prefix '.staging'
$EnvFile = Join-Path $Prefix '.env'
$IndexJs = Join-Path $App 'server\index.js'
$Launcher = Join-Path $Prefix "$Name.cmd"
$LogFile = Join-Path $Prefix "$Name.log"

function Say([string]$Message) { Write-Host "==> $Message" }
function Note([string]$Message) { Write-Host "    $Message" }
# Never `exit` from the body: run from the one-liner's scriptblock, it would close the
# user's terminal. Failures are thrown and reported at the bottom of the file.
function Fail([string]$Message) { throw $Message }

function Test-HubTaskRunning {
	$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
	return [bool]($task -and $task.State -eq 'Running')
}

# Stops the scheduled task and every process started from this install (the server, the
# storage gateway it runs for media on this machine, the task's hidden PowerShell), and
# waits for them to be gone: Windows refuses to move or delete a file that is still open.
function Stop-Hub {
	$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
	if ($task) { Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }
	$marker = $App + '\'
	$running = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
		Where-Object {
			$_.ProcessId -ne $PID -and $_.CommandLine -and
			$_.CommandLine.IndexOf($marker, [StringComparison]::OrdinalIgnoreCase) -ge 0
		})
	foreach ($process in $running) {
		Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
	}
	foreach ($process in $running) {
		Wait-Process -Id $process.ProcessId -Timeout 15 -ErrorAction SilentlyContinue
	}
}

# Right after the processes ended, a file can still be held (a handle Windows hasn't
# released yet, a virus scanner looking at it): try for a few seconds before giving up.
function Invoke-Patiently([scriptblock]$Action) {
	for ($attempt = 1; $attempt -le 10; $attempt++) {
		try {
			& $Action
			return
		} catch {
			if ($attempt -eq 10) { throw }
			Start-Sleep -Milliseconds 700
		}
	}
}

function Remove-Folder([string]$Path) {
	if (Test-Path $Path) { Invoke-Patiently { Remove-Item -Recurse -Force $Path -ErrorAction Stop } }
}

function Move-Folder([string]$From, [string]$To) {
	Invoke-Patiently { Move-Item -Path $From -Destination $To -ErrorAction Stop }
}

function Get-AppVersion([string]$Folder) {
	return (Get-Content (Join-Path $Folder 'package.json') -Raw | ConvertFrom-Json).version
}

# Setup writes the file in one go, so a database line means a finished setup.
function Test-Configured {
	if (-not (Test-Path $EnvFile)) { return $false }
	return [bool](Select-String -Path $EnvFile -Pattern '^DATABASE_URL=' -Quiet)
}

# Runs node with the configuration the scheduled task will have: only what the
# configuration file holds, whatever this session has set. The caller reads $LASTEXITCODE.
function Invoke-HubNode([string[]]$Arguments, [switch]$SetupOnly) {
	$names = @('DATABASE_URL', 'ORIGIN', 'BETTER_AUTH_SECRET', 'FINDERELLA_ACCESS', 'FINDERELLA_LOCAL_NAME',
		'FINDERELLA_ROOT', 'PORT', 'HOST', 'FINDERELLA_ENV_FILE', 'FINDERELLA_SETUP_ONLY')
	$saved = @{}
	foreach ($variable in $names) {
		$saved[$variable] = [Environment]::GetEnvironmentVariable($variable, 'Process')
		[Environment]::SetEnvironmentVariable($variable, $null, 'Process')
	}
	try {
		$env:FINDERELLA_ENV_FILE = $EnvFile
		if ($SetupOnly) { $env:FINDERELLA_SETUP_ONLY = '1' }
		& $NodeExe @Arguments
	} finally {
		# Put back right away: the one-liner runs in the caller's own session.
		foreach ($variable in $names) {
			[Environment]::SetEnvironmentVariable($variable, $saved[$variable], 'Process')
		}
	}
}

function Install-Hub {
	if ($Uninstall) {
		# Only ever delete a folder that holds the hub, and decide that before anything
		# (the scheduled task included) is touched.
		if ((Test-Path $App) -and -not (Test-Path $IndexJs)) {
			Fail "$App doesn't look like a Finderella install; nothing was removed"
		}
		Stop-Hub
		if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
			Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
		}
		Remove-Folder $App
		Remove-Folder $Staging
		foreach ($file in @($Launcher, $LogFile)) {
			Remove-Item -Force $file -ErrorAction SilentlyContinue
		}
		Say 'Removed Finderella.'
		if (Test-Path $EnvFile) {
			Note "Its configuration ($EnvFile) and its database were kept: installing again"
			Note 'continues with them. Delete the file and drop the database to remove them for good.'
		} elseif ((Test-Path $Prefix) -and -not (Get-ChildItem -Force $Prefix)) {
			Remove-Item -Force $Prefix
		}
		return
	}

	if ((Test-Path $App) -and -not (Test-Path $IndexJs)) {
		Fail "$App exists and isn't a Finderella install; choose another folder with FINDERELLA_HOME"
	}

	# --- Node.js and tar ---
	$node = Get-Command node -ErrorAction SilentlyContinue
	if (-not $node) { Fail "Node.js isn't installed. Install Node.js 22 or newer (https://nodejs.org), then run this again." }
	$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
	if (-not $npm) { Fail "npm isn't installed. It comes with Node.js." }
	$NodeExe = $node.Source
	$nodeVersion = (& $NodeExe -p 'process.versions.node').Trim()
	if ([int]$nodeVersion.Split('.')[0] -lt 22) { Fail "Node.js $nodeVersion is too old: Finderella needs 22 or newer." }
	# Windows' own tar: one from Git or MSYS that comes first on the PATH reads C:\ as a host name.
	$TarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
	if (-not (Test-Path $TarExe)) {
		$found = Get-Command tar.exe -ErrorAction SilentlyContinue
		if (-not $found) { Fail "tar isn't available. It comes with Windows 10 (version 1803) and newer." }
		$TarExe = $found.Source
	}

	# --- Which release ---
	if ($Version) {
		$Version = $Version.TrimStart('v')
		$tarball = "$Name-hub-$Version.tar.gz"
		$base = "https://github.com/$Repo/releases/download/v$Version"
	} else {
		$tarball = "$Name-hub.tar.gz"
		$base = "https://github.com/$Repo/releases/latest/download"
	}
	if ($env:FINDERELLA_RELEASE_BASE) { $base = $env:FINDERELLA_RELEASE_BASE }

	$tmp = Join-Path ([IO.Path]::GetTempPath()) ("$Name-hub-" + [Guid]::NewGuid().ToString('N'))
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

	$updated = $false
	$replaced = $false
	$wasRunning = $false
	try {
		# The checksum first: it is also how an install that is already this release is
		# recognised, without downloading it again.
		try {
			$sumsPath = Get-ReleaseFile 'SHA256SUMS'
		} catch {
			Fail "couldn't download SHA256SUMS from $base ($($_.Exception.Message))"
		}
		$expected = $null
		foreach ($line in Get-Content $sumsPath) {
			$parts = $line -split '\s+', 2
			if ($parts.Count -eq 2 -and $parts[1].TrimStart('*') -eq $tarball) { $expected = $parts[0] }
		}
		if (-not $expected) { Fail "SHA256SUMS has no entry for $tarball" }

		$releaseFile = Join-Path $App '.release'
		if ((Test-Path $releaseFile) -and ((Get-Content $releaseFile -TotalCount 1).Trim() -eq $expected)) {
			Say "Finderella $(Get-AppVersion $App) is already installed."
		} else {
			Say 'Downloading Finderella'
			try {
				$tarballPath = Get-ReleaseFile $tarball
			} catch {
				Fail "couldn't download $tarball from $base ($($_.Exception.Message))"
			}
			$actual = (Get-FileHash -Algorithm SHA256 $tarballPath).Hash
			if ($actual -ne $expected) {
				Fail "checksum mismatch for $tarball (expected $expected, got $actual); nothing was installed"
			}

			# --- Unpack and install the packages, beside the running install ---
			Say "Installing into $Prefix"
			New-Item -ItemType Directory -Force -Path $Prefix | Out-Null
			Remove-Folder $Staging
			$unpack = Join-Path $Staging 'unpack'
			New-Item -ItemType Directory -Force -Path $unpack | Out-Null
			& $TarExe -xzf $tarballPath -C $unpack
			if ($LASTEXITCODE -ne 0) { Fail "couldn't unpack $tarball" }
			# The tarball holds one folder, finderella-hub-<version>.
			$folders = @(Get-ChildItem -Force $unpack)
			if ($folders.Count -ne 1 -or
				-not (Test-Path (Join-Path $folders[0].FullName 'server\index.js')) -or
				-not (Test-Path (Join-Path $folders[0].FullName 'build\handler.js'))) {
				Fail "$tarball doesn't hold a Finderella hub"
			}
			# Setup in this window and the hand-over to a task need a server that knows them.
			if (-not (Test-Path (Join-Path $folders[0].FullName 'server\ready.js'))) {
				Fail "release $(Get-AppVersion $folders[0].FullName) is older than this script can install; use its tarball, or a newer release"
			}
			$new = Join-Path $Staging 'new'
			Move-Folder $folders[0].FullName $new
			Note "version $(Get-AppVersion $new)"
			Note 'installing its packages (this can take a minute)'
			Push-Location $new
			try {
				& $npm.Source ci --omit=dev --no-fund --no-audit --no-update-notifier --loglevel=error | Out-Null
			} finally {
				Pop-Location
			}
			if ($LASTEXITCODE -ne 0) { Fail "npm couldn't install the packages; nothing was changed" }
			Set-Content -Path (Join-Path $new '.release') -Value $expected -Encoding ASCII

			# --- Put it in place ---
			# The server stops first, and the database is brought up to date by the new release
			# before the installed one is given up. A database can be there without an install:
			# uninstalling keeps the configuration.
			$wasRunning = Test-HubTaskRunning
			if ($wasRunning) { Say 'Stopping the server' }
			Stop-Hub
			if (Test-Configured) {
				Say 'Updating the database'
				Invoke-HubNode @("--env-file=$EnvFile", (Join-Path $new 'server\migrate.js'))
				if ($LASTEXITCODE -ne 0) {
					Remove-Folder $Staging
					if ($wasRunning) { Start-ScheduledTask -TaskName $TaskName }
					Fail "the database couldn't be updated, so the installed version was kept"
				}
			}
			if (Test-Path $App) {
				Move-Folder $App (Join-Path $Staging 'old')
				$replaced = $true
			}
			Move-Folder $new $App
			Remove-Folder $Staging
			$updated = $true
		}
	} finally {
		Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
	}

	# The command that starts the server in a window, for an install without a task.
	# Written in the console's code page, which is how cmd reads it.
	$batch = @(
		'@echo off',
		'rem Starts the Finderella hub in this window. Written by install-hub.ps1; the scheduled',
		'rem task starts the server itself and does not use this file.',
		('set "FINDERELLA_ENV_FILE={0}"' -f $EnvFile.Replace('%', '%%')),
		('"{0}" "{1}" %*' -f $NodeExe.Replace('%', '%%'), $IndexJs.Replace('%', '%%'))
	)
	Set-Content -Path $Launcher -Value $batch -Encoding Oem

	if ($NoService) {
		if ($wasRunning) {
			# The task this script set up earlier was stopped for the update.
			Start-ScheduledTask -TaskName $TaskName
			Say 'Installed. Its scheduled task runs again.'
			return
		}
		Say 'Installed. Start it with:'
		Note $Launcher
		if (-not (Test-Configured)) {
			Note 'The first start shows a setup page: its address and its code are printed there.'
		} elseif ($replaced) {
			Note 'A server that is still running has the previous version: stop it and start it again.'
		}
		return
	}

	# --- First-time setup, in this window ---
	# The server prints the address of its setup page and the code it asks for, and ends when
	# the configuration is written. On an install that is set up already it returns at once.
	if (-not (Test-Configured)) {
		# A task that found no configuration serves the setup page on the same port.
		Stop-Hub
		Say 'Setting up. Open the address below in a browser; this continues when setup is finished.'
		Note 'If Windows asks whether Node.js may be reached on your networks, allow it:'
		Note 'that is how other devices get to the server.'
	}
	Invoke-HubNode -SetupOnly @($IndexJs)
	if ($LASTEXITCODE -ne 0) {
		Fail "setup didn't finish. Finderella is installed: run this script again to continue."
	}

	# --- Keep it running ---
	# Nothing new: a server that is running is left alone (a restart cuts off whoever is watching).
	if (-not $updated -and (Test-HubTaskRunning)) {
		Say "Running as the scheduled task '$TaskName'."
	} else {
		try {
			Stop-Hub
			# Through a hidden PowerShell so no console window stays open; quotes doubled for its parser.
			# The server's exit code is passed on, so only a failure makes the task restart.
			# Single-quoted on purpose: $env and $LASTEXITCODE belong to the task's shell, not this one.
			$command = '$env:FINDERELLA_ENV_FILE = ''{0}''; & ''{1}'' ''{2}'' *> ''{3}''; exit $LASTEXITCODE' -f $EnvFile.Replace("'", "''"), $NodeExe.Replace("'", "''"), $IndexJs.Replace("'", "''"), $LogFile.Replace("'", "''")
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
			Say "Started as the scheduled task '$TaskName'; it starts when you log on."
		} catch {
			Say "Installed, but the scheduled task couldn't be created ($($_.Exception.Message))."
			Note "Start it with: $Launcher"
			return
		}
	}

	# Says where the server is opened once it answers, or that it doesn't.
	Invoke-HubNode @((Join-Path $App 'server\ready.js'), '60')
	if ($LASTEXITCODE -ne 0) {
		Note "The task was started, but the server isn't up. Its log says why:"
		Note "  $LogFile"
		Fail 'the server did not start'
	}
	Note "Logs   $LogFile"
	Note 'Mapped network drives (Z:) may not exist for it: use UNC paths (\\nas\media\Movies) for libraries.'
}

try {
	Install-Hub
} catch {
	Write-Host "install-hub: $($_.Exception.Message)" -ForegroundColor Red
	# Run as a file (CI, a saved copy): report the failure to the caller.
	if ($PSCommandPath) { exit 1 }
}
