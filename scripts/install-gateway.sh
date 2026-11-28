#!/bin/sh
# Installs the Finderella storage gateway on Linux or macOS: downloads it from the
# GitHub release, verifies the checksum, installs it under your home folder (no sudo),
# pairs it with your hub and keeps it running as a service.
#
#   curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.sh \
#     | sh -s -- --hub https://your-hub --code ABCD1234
#
# Needs Node.js 22 or newer (with npm). Run it again to update. Options:
#
#   --hub <url> --code <code>   pair with the hub (code from Admin -> Devices -> Pair a device)
#   --version <x.y.z>           install that release instead of the newest
#   --no-service                install (and pair) only; start it yourself
#   --uninstall                 remove the service and the files (the pairing is kept)
#
# Environment: FINDERELLA_GATEWAY_HOME (install folder), FINDERELLA_BIN_DIR (where the
# command is linked, default ~/.local/bin), FINDERELLA_RELEASE_BASE (a URL or a local
# folder that holds the package and SHA256SUMS, for testing).
set -eu

NAME=finderella-storage-gateway
REPO=${FINDERELLA_REPO:-anjovanov/finderella}
PACKAGE_DIR=lib/node_modules/@finderella/storage-gateway
LAUNCHD_LABEL=com.finderella.storage-gateway

say() { printf '==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die() {
	printf 'install-gateway: %s\n' "$*" >&2
	exit 1
}

usage() {
	cat <<'USAGE'
Installs the Finderella storage gateway (Linux, macOS). Needs Node.js 22 or newer.

  --hub <url> --code <code>   pair with the hub (code from Admin -> Devices -> Pair a device)
  --version <x.y.z>           install that release instead of the newest
  --no-service                install (and pair) only; start it yourself
  --uninstall                 remove the service and the files (the pairing is kept)

Run it again to update.
USAGE
}

# The whole script runs from main(), called on the last line: a download that was
# cut short then fails to parse instead of running half an install.
main() {
	hub=
	code=
	version=
	service=1
	action=install
	while [ $# -gt 0 ]; do
		case "$1" in
		--hub)
			[ $# -ge 2 ] || die "--hub needs a URL"
			hub=$2
			shift 2
			;;
		--code)
			[ $# -ge 2 ] || die "--code needs a pairing code"
			code=$2
			shift 2
			;;
		--version)
			[ $# -ge 2 ] || die "--version needs a version, e.g. 0.2.0"
			version=${2#v}
			shift 2
			;;
		--no-service)
			service=0
			shift
			;;
		--uninstall)
			action=uninstall
			shift
			;;
		-h | --help)
			usage
			exit 0
			;;
		*) die "unknown option: $1 (see --help)" ;;
		esac
	done

	[ -n "${HOME:-}" ] || die "HOME is not set"
	prefix=${FINDERELLA_GATEWAY_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/$NAME}
	bin_dir=${FINDERELLA_BIN_DIR:-$HOME/.local/bin}
	cli=$prefix/$PACKAGE_DIR/dist/cli.js
	os=$(uname -s)

	if [ "$action" = uninstall ]; then
		uninstall
		return
	fi

	if { [ -n "$hub" ] && [ -z "$code" ]; } || { [ -z "$hub" ] && [ -n "$code" ]; }; then
		die "--hub and --code go together"
	fi

	check_node
	download
	install_package
	if [ -n "$hub" ]; then pair; fi
	if [ "$service" = 1 ]; then install_service; else manual_start; fi
}

check_node() {
	command -v node >/dev/null 2>&1 ||
		die "Node.js isn't installed. Install Node.js 22 or newer (https://nodejs.org), then run this again."
	command -v npm >/dev/null 2>&1 ||
		die "npm isn't installed. It comes with Node.js; on Debian/Ubuntu's own packages it is the separate 'npm' package."
	node_bin=$(command -v node)
	major=$(node -p 'process.versions.node.split(".")[0]')
	[ "$major" -ge 22 ] ||
		die "Node.js $(node -p process.versions.node) is too old: the gateway needs 22 or newer."
}

# fetch <file name> <destination>
fetch() {
	case "$base" in
	http://* | https://*)
		if command -v curl >/dev/null 2>&1; then
			curl -fsSL --retry 2 -o "$2" "$base/$1"
		elif command -v wget >/dev/null 2>&1; then
			wget -q -O "$2" "$base/$1"
		else
			die "neither curl nor wget is installed"
		fi
		;;
	*) cp "$base/$1" "$2" ;;
	esac
}

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{print $1}'
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1" | awk '{print $1}'
	else
		die "neither sha256sum nor shasum is installed, so the download can't be verified"
	fi
}

download() {
	if [ -n "$version" ]; then
		tarball=$NAME-$version.tgz
		base=${FINDERELLA_RELEASE_BASE:-https://github.com/$REPO/releases/download/v$version}
	else
		tarball=$NAME.tgz
		base=${FINDERELLA_RELEASE_BASE:-https://github.com/$REPO/releases/latest/download}
	fi
	tmp=$(mktemp -d "${TMPDIR:-/tmp}/$NAME.XXXXXX")
	trap 'rm -rf "$tmp"' EXIT
	say "Downloading the storage gateway"
	fetch "$tarball" "$tmp/$tarball" || die "couldn't download $base/$tarball"
	fetch SHA256SUMS "$tmp/SHA256SUMS" || die "couldn't download $base/SHA256SUMS"
	expected=$(awk -v f="$tarball" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
	[ -n "$expected" ] || die "SHA256SUMS has no entry for $tarball"
	actual=$(sha256_of "$tmp/$tarball")
	[ "$expected" = "$actual" ] ||
		die "checksum mismatch for $tarball (expected $expected, got $actual); nothing was installed"
}

install_package() {
	say "Installing into $prefix"
	mkdir -p "$prefix"
	# stdin from /dev/null throughout: under 'curl | sh' it is this script.
	npm install --global --prefix "$prefix" --no-fund --no-audit --no-update-notifier \
		--loglevel=error "$tmp/$tarball" </dev/null >/dev/null ||
		die "npm couldn't install the package"
	[ -f "$cli" ] || die "the install finished but $cli is missing"
	mkdir -p "$bin_dir"
	ln -sf "$prefix/bin/$NAME" "$bin_dir/$NAME"
	note "version $(node "$cli" --version </dev/null)"
	case ":$PATH:" in
	*":$bin_dir:"*) ;;
	*) note "$bin_dir isn't on your PATH; the command is $bin_dir/$NAME" ;;
	esac
}

pair() {
	say "Pairing with $hub"
	# FINDERELLA_INSTALLER: this script says how the gateway is started, not `pair`.
	FINDERELLA_INSTALLER=1 node "$cli" pair --hub "$hub" --code "$code" </dev/null ||
		die "pairing failed. The gateway is installed; get a new code and run: $bin_dir/$NAME pair --hub $hub --code <code>"
}

config_file() {
	printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/$NAME/config.json"
}

manual_start() {
	say "Installed. Start it with:"
	note "$bin_dir/$NAME connect"
}

install_service() {
	if [ ! -f "$(config_file)" ]; then
		say "Installed, but not paired yet, so no service was set up."
		note "Get a code in Admin -> Devices -> Pair a device, then run this script again with --hub and --code."
		return
	fi
	case "$os" in
	Linux)
		if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
			install_systemd
		else
			say "No systemd user session here, so no service was set up. Start it with:"
			note "$bin_dir/$NAME connect"
		fi
		;;
	Darwin) install_launchd ;;
	*)
		say "No service support for $os. Start it with:"
		note "$bin_dir/$NAME connect"
		;;
	esac
}

systemd_unit() {
	printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$NAME.service"
}

install_systemd() {
	unit=$(systemd_unit)
	mkdir -p "$(dirname "$unit")"
	{
		printf '[Unit]\nDescription=Finderella storage gateway\n\n[Service]\n'
		printf 'ExecStart="%s" "%s" connect\n' "$node_bin" "$cli"
		# The service must find the pairing and the caches where this shell does.
		if [ -n "${XDG_CONFIG_HOME:-}" ]; then
			printf 'Environment="XDG_CONFIG_HOME=%s"\n' "$XDG_CONFIG_HOME"
		fi
		if [ -n "${XDG_CACHE_HOME:-}" ]; then
			printf 'Environment="XDG_CACHE_HOME=%s"\n' "$XDG_CACHE_HOME"
		fi
		# FINDERELLA_SERVICE: "nothing to do" (revoked on the hub, or not paired) is a
		# clean exit, and on-failure then leaves the service stopped instead of looping.
		printf 'Environment=FINDERELLA_SERVICE=1\n'
		printf 'Restart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n'
	} >"$unit"
	systemctl --user daemon-reload
	systemctl --user enable "$NAME.service" >/dev/null 2>&1
	systemctl --user restart "$NAME.service"
	say "Running as a service ($NAME)."
	note "Logs: journalctl --user -u $NAME -f"
	# Without lingering, a user service stops when you log out and starts at login.
	user=$(id -un)
	if [ "$(loginctl show-user "$user" -p Linger --value 2>/dev/null || true)" != yes ]; then
		if loginctl enable-linger "$user" >/dev/null 2>&1; then
			note "It also runs while you are logged out, and starts at boot."
		else
			note "To keep it running while you are logged out and start it at boot, run:"
			note "  sudo loginctl enable-linger $user"
		fi
	fi
}

xml_escape() {
	printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

launchd_plist() {
	printf '%s\n' "$HOME/Library/LaunchAgents/$LAUNCHD_LABEL.plist"
}

install_launchd() {
	plist=$(launchd_plist)
	logfile=$HOME/Library/Logs/$NAME.log
	mkdir -p "$(dirname "$plist")" "$(dirname "$logfile")"
	cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$LAUNCHD_LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>$(xml_escape "$node_bin")</string>
		<string>$(xml_escape "$cli")</string>
		<string>connect</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>FINDERELLA_SERVICE</key><string>1</string>
	</dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key><false/>
	</dict>
	<key>StandardOutPath</key><string>$(xml_escape "$logfile")</string>
	<key>StandardErrorPath</key><string>$(xml_escape "$logfile")</string>
</dict>
</plist>
PLIST
	domain=gui/$(id -u)
	launchctl bootout "$domain/$LAUNCHD_LABEL" >/dev/null 2>&1 || true
	launchctl bootstrap "$domain" "$plist" ||
		die "launchd refused the service. The gateway is installed; start it with: $bin_dir/$NAME connect"
	say "Running as a service ($LAUNCHD_LABEL); it starts when you log in."
	note "Logs: $logfile"
	note "Media on an external drive, a network volume or in Desktop/Documents/Downloads needs"
	note "Full Disk Access for $node_bin (System Settings -> Privacy & Security)."
}

uninstall() {
	# Only ever delete a folder that holds the gateway, and decide that before
	# anything (the service included) is touched.
	if [ -e "$prefix" ] && [ ! -d "$prefix/$PACKAGE_DIR" ]; then
		die "$prefix doesn't look like a gateway install; nothing was removed"
	fi
	if [ "$os" = Darwin ]; then
		launchctl bootout "gui/$(id -u)/$LAUNCHD_LABEL" >/dev/null 2>&1 || true
		rm -f "$(launchd_plist)"
	elif command -v systemctl >/dev/null 2>&1; then
		systemctl --user disable --now "$NAME.service" >/dev/null 2>&1 || true
		rm -f "$(systemd_unit)"
		systemctl --user daemon-reload >/dev/null 2>&1 || true
	fi
	if [ -d "$prefix/$PACKAGE_DIR" ]; then rm -rf "$prefix"; fi
	if [ -L "$bin_dir/$NAME" ]; then rm -f "$bin_dir/$NAME"; fi
	say "Removed the storage gateway."
	note "Its pairing ($(config_file)) and caches (${XDG_CACHE_HOME:-$HOME/.cache}/$NAME) were kept;"
	note "delete those folders too, and revoke the device on the hub, to remove it for good."
}

main "$@"
