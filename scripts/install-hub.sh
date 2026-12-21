#!/bin/sh
# Installs the Finderella hub (the server) on Linux or macOS: downloads it from the GitHub
# release, verifies the checksum, installs its packages, runs the first-time setup in this
# terminal and then keeps the server running as a service.
#
#   curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-hub.sh | sh
#
# Needs Node.js 22 or newer (with npm) and a PostgreSQL database, which the setup page asks
# for and tests. Run it again to update. Options go after `sh -s --`:
#
#   --version <x.y.z>   install that release instead of the newest
#   --no-service        install only; start it yourself
#   --uninstall         remove the service and the program (configuration and database are kept)
#
# As your own user it installs under your home folder, without sudo, and runs as a systemd
# user service (Linux) or a launchd agent (macOS). As root on Linux it installs into
# /opt/finderella and runs as a system service.
#
# Environment: FINDERELLA_HOME (install folder), FINDERELLA_BIN_DIR (where the command is
# linked), FINDERELLA_RELEASE_BASE (a URL or a local folder that holds the tarball and
# SHA256SUMS, for testing).
set -eu

NAME=finderella
REPO=${FINDERELLA_REPO:-anjovanov/finderella}
LAUNCHD_LABEL=com.finderella.hub

say() { printf '==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
die() {
	printf 'install-hub: %s\n' "$*" >&2
	exit 1
}

usage() {
	cat <<'USAGE'
Installs the Finderella hub, the server (Linux, macOS). Needs Node.js 22 or newer and a
PostgreSQL database.

  --version <x.y.z>   install that release instead of the newest
  --no-service        install only; start it yourself
  --uninstall         remove the service and the program (configuration and database are kept)

Run it again to update.
USAGE
}

# The whole script runs from main(), called on the last line: a download that was
# cut short then fails to parse instead of running half an install.
main() {
	version=
	service=1
	action=install
	while [ $# -gt 0 ]; do
		case "$1" in
		--version)
			[ $# -ge 2 ] || die "--version needs a version, e.g. 1.2.3"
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
	os=$(uname -s)
	if [ "$(id -u)" = 0 ]; then
		[ "$os" = Linux ] || die "run this as your own user, without sudo (as root it only installs on Linux)"
		scope=system
		prefix=${FINDERELLA_HOME:-/opt/$NAME}
		bin_dir=${FINDERELLA_BIN_DIR:-/usr/local/bin}
	else
		scope=user
		prefix=${FINDERELLA_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/$NAME}
		bin_dir=${FINDERELLA_BIN_DIR:-$HOME/.local/bin}
	fi
	# The release, replaced on every update. Everything that has to outlive an update
	# (the configuration) is beside it, never in it.
	app=$prefix/app
	staging=$prefix/.staging
	env_file=$prefix/.env
	launcher=$prefix/bin/$NAME
	updated=0
	replaced=0
	was_running=0
	find_service_manager

	if [ "$action" = uninstall ]; then
		uninstall
		return
	fi

	if [ -e "$app" ] && [ ! -f "$app/server/index.js" ]; then
		die "$app exists and isn't a Finderella install; choose another folder with FINDERELLA_HOME"
	fi
	check_tools
	find_release
	if [ -f "$app/.release" ] && [ "$(cat "$app/.release")" = "$expected" ]; then
		say "Finderella $(app_version "$app") is already installed."
	else
		download
		stage
		apply
	fi
	write_launcher

	if [ "$service" = 0 ]; then
		if [ "$was_running" = 1 ]; then
			# The service this script set up earlier was stopped for the update.
			start_service
			say "Installed. Its service runs again."
		else
			manual_start
		fi
		return
	fi
	if [ "$manager" = none ]; then run_here; fi
	configure
	install_service
	report
}

check_tools() {
	command -v node >/dev/null 2>&1 ||
		die "Node.js isn't installed. Install Node.js 22 or newer (https://nodejs.org), then run this again."
	command -v npm >/dev/null 2>&1 ||
		die "npm isn't installed. It comes with Node.js; on Debian/Ubuntu's own packages it is the separate 'npm' package."
	node_bin=$(command -v node)
	major=$(node -p 'process.versions.node.split(".")[0]')
	[ "$major" -ge 22 ] ||
		die "Node.js $(node -p process.versions.node) is too old: Finderella needs 22 or newer."
	command -v tar >/dev/null 2>&1 || die "tar isn't installed"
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

# <folder of a hub> -> its version
app_version() {
	"$node_bin" -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version' \
		"$1/package.json" </dev/null
}

# Which release, and its checksum. The checksum is fetched first: it is also how an
# install that is already this release is recognised, without downloading it again.
find_release() {
	if [ -n "$version" ]; then
		tarball=$NAME-hub-$version.tar.gz
		base=${FINDERELLA_RELEASE_BASE:-https://github.com/$REPO/releases/download/v$version}
	else
		tarball=$NAME-hub.tar.gz
		base=${FINDERELLA_RELEASE_BASE:-https://github.com/$REPO/releases/latest/download}
	fi
	tmp=$(mktemp -d "${TMPDIR:-/tmp}/$NAME-hub.XXXXXX")
	trap 'rm -rf "$tmp"' EXIT
	trap 'exit 130' INT
	trap 'exit 143' TERM HUP
	fetch SHA256SUMS "$tmp/SHA256SUMS" || die "couldn't download $base/SHA256SUMS"
	expected=$(awk -v f="$tarball" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
	[ -n "$expected" ] || die "SHA256SUMS has no entry for $tarball"
}

download() {
	say "Downloading Finderella"
	fetch "$tarball" "$tmp/$tarball" || die "couldn't download $base/$tarball"
	actual=$(sha256_of "$tmp/$tarball")
	[ "$expected" = "$actual" ] ||
		die "checksum mismatch for $tarball (expected $expected, got $actual); nothing was installed"
}

# Unpacks the release and installs its packages beside the running install, which is
# only touched once all of that has worked.
stage() {
	say "Installing into $prefix"
	mkdir -p "$prefix"
	rm -rf "$staging"
	mkdir -p "$staging/unpack"
	# -o: as root, the files belong to root and not to whoever packed them.
	tar -xzof "$tmp/$tarball" -C "$staging/unpack" || die "couldn't unpack $tarball"
	# The tarball holds one folder, finderella-hub-<version>.
	set -- "$staging/unpack"/*
	if [ $# -ne 1 ] || [ ! -f "$1/server/index.js" ] || [ ! -f "$1/build/handler.js" ]; then
		die "$tarball doesn't hold a Finderella hub"
	fi
	# Setup in this terminal and the hand-over to a service need a server that knows them.
	[ -f "$1/server/ready.js" ] ||
		die "release $(app_version "$1") is older than this script can install; use its tarball, or a newer release"
	mv "$1" "$staging/new"
	note "version $(app_version "$staging/new")"
	note "installing its packages (this can take a minute)"
	# stdin from /dev/null throughout: under 'curl | sh' it is this script.
	(cd "$staging/new" && npm ci --omit=dev --no-fund --no-audit --no-update-notifier \
		--loglevel=error </dev/null >/dev/null) ||
		die "npm couldn't install the packages; nothing was changed"
	printf '%s\n' "$expected" >"$staging/new/.release"
}

# Puts the staged release in place. The service stops first, and the database is brought
# up to date by the new release before the installed one is given up. A database can be
# there without an install: uninstalling keeps the configuration.
apply() {
	stop_service
	migrate
	if [ -d "$app" ]; then
		mv "$app" "$staging/old"
		replaced=1
	fi
	mv "$staging/new" "$app"
	rm -rf "$staging"
	updated=1
}

# The configuration the service will have: only what $env_file holds, whatever this
# shell has exported. Called inside a subshell, before node.
service_env() {
	unset DATABASE_URL ORIGIN BETTER_AUTH_SECRET FINDERELLA_ACCESS FINDERELLA_LOCAL_NAME \
		FINDERELLA_ROOT PORT HOST
	FINDERELLA_ENV_FILE=$env_file
	export FINDERELLA_ENV_FILE
}

# Setup writes the file in one go, so a database line means a finished setup.
configured() {
	[ -f "$env_file" ] && grep -q '^DATABASE_URL=' "$env_file"
}

migrate() {
	# Before setup there is no database yet: setup makes its tables itself.
	if ! configured; then return 0; fi
	say "Updating the database"
	if (
		service_env
		"$node_bin" --env-file="$env_file" "$staging/new/server/migrate.js" </dev/null
	); then return 0; fi
	rm -rf "$staging"
	if [ "$was_running" = 1 ]; then start_service; fi
	die "the database couldn't be updated, so the installed version was kept"
}

sh_quote() {
	printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

# The command that starts the server in a terminal, for an install without a service.
write_launcher() {
	mkdir -p "$prefix/bin" "$bin_dir"
	{
		printf '#!/bin/sh\n'
		printf '# Starts the Finderella hub in this terminal. Written by install-hub.sh; a service\n'
		printf '# starts the server itself and does not use this file.\n'
		printf 'FINDERELLA_ENV_FILE=%s\n' "$(sh_quote "$env_file")"
		printf 'export FINDERELLA_ENV_FILE\n'
		# shellcheck disable=SC2016
		printf 'exec %s %s "$@"\n' "$(sh_quote "$node_bin")" "$(sh_quote "$app/server/index.js")"
	} >"$launcher"
	chmod +x "$launcher"
	ln -sf "$launcher" "$bin_dir/$NAME"
}

manual_start() {
	say "Installed. Start it with:"
	note "$bin_dir/$NAME"
	if configured; then
		if [ "$replaced" = 1 ]; then
			note "A server that is still running has the previous version: stop it and start it again."
		fi
	else
		note "The first start shows a setup page: its address and its code are printed there."
	fi
}

# No service manager: the server runs in this terminal, as `npm start` would.
run_here() {
	say "No service could be set up here (no systemd), so Finderella runs in this terminal."
	note "Ctrl+C stops it. Start it again with: $bin_dir/$NAME"
	rm -rf "$tmp"
	trap - EXIT
	exec "$launcher" </dev/null
}

# First-time setup, in this terminal: the server prints the address of its setup page
# and the code it asks for, and ends when the configuration is written. On an install
# that is set up already it returns at once.
configure() {
	if ! configured; then
		# A service that found no configuration serves the setup page on the same port.
		stop_service
		say "Setting up. Open the address below in a browser; this continues when setup is finished."
	fi
	(
		service_env
		FINDERELLA_SETUP_ONLY=1 "$node_bin" "$app/server/index.js" </dev/null
	) || die "setup didn't finish. Finderella is installed: run this script again to continue."
}

# --- Service ---

find_service_manager() {
	manager=none
	case "$os" in
	Linux)
		command -v systemctl >/dev/null 2>&1 || return 0
		if [ "$scope" = system ]; then
			if [ -d /run/systemd/system ]; then manager=systemd; fi
		elif systemctl --user show-environment >/dev/null 2>&1; then
			manager=systemd
		fi
		;;
	Darwin) manager=launchd ;;
	esac
}

# systemctl for the kind of service this install has.
ctl() {
	if [ "$scope" = system ]; then systemctl "$@"; else systemctl --user "$@"; fi
}

systemd_unit() {
	if [ "$scope" = system ]; then
		printf '%s\n' "/etc/systemd/system/$NAME.service"
	else
		printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$NAME.service"
	fi
}

launchd_plist() {
	printf '%s\n' "$HOME/Library/LaunchAgents/$LAUNCHD_LABEL.plist"
}

# Whether this script's service is up, or on its way up (a start that keeps failing).
service_running() {
	case "$manager" in
	systemd)
		case "$(ctl is-active "$NAME.service" 2>/dev/null || true)" in
		active | activating | reloading) return 0 ;;
		esac
		;;
	launchd)
		if launchctl print "gui/$(id -u)/$LAUNCHD_LABEL" >/dev/null 2>&1; then return 0; fi
		;;
	esac
	return 1
}

stop_service() {
	if service_running; then was_running=1; else return 0; fi
	say "Stopping the service"
	case "$manager" in
	systemd) ctl stop "$NAME.service" ;;
	launchd)
		launchctl bootout "gui/$(id -u)/$LAUNCHD_LABEL" >/dev/null 2>&1 || true
		# bootout returns before the server has ended.
		waited=0
		while service_running && [ "$waited" -lt 30 ]; do
			sleep 1
			waited=$((waited + 1))
		done
		;;
	esac
}

# Starts the service this script set up on an earlier run.
start_service() {
	case "$manager" in
	systemd) ctl start "$NAME.service" ;;
	launchd) launchctl bootstrap "gui/$(id -u)" "$(launchd_plist)" ;;
	esac
}

install_service() {
	case "$manager" in
	systemd) install_systemd ;;
	launchd) install_launchd ;;
	esac
}

install_systemd() {
	unit=$(systemd_unit)
	{
		printf '[Unit]\nDescription=Finderella\n'
		if [ "$scope" = system ]; then
			# Ordering only: a database on another machine, or none of that name, is fine.
			printf 'After=network-online.target postgresql.service\nWants=network-online.target\n'
		fi
		printf '\n[Service]\n'
		# Named, so that systemd sets HOME: the server keeps caches of this machine's media there.
		if [ "$scope" = system ]; then printf 'User=root\n'; fi
		printf 'ExecStart="%s" "%s"\n' "$node_bin" "$app/server/index.js"
		printf 'Environment="FINDERELLA_ENV_FILE=%s"\n' "$env_file"
		# The service must find those caches where this shell does.
		if [ -n "${XDG_CONFIG_HOME:-}" ]; then
			printf 'Environment="XDG_CONFIG_HOME=%s"\n' "$XDG_CONFIG_HOME"
		fi
		if [ -n "${XDG_CACHE_HOME:-}" ]; then
			printf 'Environment="XDG_CACHE_HOME=%s"\n' "$XDG_CACHE_HOME"
		fi
		printf 'Restart=on-failure\nRestartSec=5\n\n[Install]\n'
		if [ "$scope" = system ]; then
			printf 'WantedBy=multi-user.target\n'
		else
			printf 'WantedBy=default.target\n'
		fi
	} >"$tmp/unit"
	# Nothing new: a server that is running is left alone (a restart cuts off whoever is watching).
	if [ "$updated" = 0 ] && service_running && cmp -s "$tmp/unit" "$unit"; then
		say "Running as a service ($NAME)."
	else
		mkdir -p "$(dirname "$unit")"
		cp "$tmp/unit" "$unit"
		ctl daemon-reload
		ctl enable "$NAME.service" >/dev/null 2>&1
		ctl restart "$NAME.service"
		say "Started as a service ($NAME)."
	fi
}

xml_escape() {
	printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

install_launchd() {
	plist=$(launchd_plist)
	logfile=$HOME/Library/Logs/$NAME.log
	cat >"$tmp/plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>$LAUNCHD_LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>$(xml_escape "$node_bin")</string>
		<string>$(xml_escape "$app/server/index.js")</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>FINDERELLA_ENV_FILE</key><string>$(xml_escape "$env_file")</string>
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
	if [ "$updated" = 0 ] && service_running && cmp -s "$tmp/plist" "$plist"; then
		say "Running as a service ($LAUNCHD_LABEL)."
	else
		stop_service
		mkdir -p "$(dirname "$plist")" "$(dirname "$logfile")"
		cp "$tmp/plist" "$plist"
		launchctl bootstrap "gui/$(id -u)" "$plist" ||
			die "launchd refused the service. Finderella is installed; start it with: $bin_dir/$NAME"
		say "Started as a service ($LAUNCHD_LABEL)."
	fi
}

# Says where the server is opened once it answers, or that it doesn't.
report() {
	case "$manager" in
	systemd)
		if [ "$scope" = system ]; then
			logs="journalctl -u $NAME"
		else
			logs="journalctl --user -u $NAME"
		fi
		;;
	*) logs="tail -n 50 $HOME/Library/Logs/$NAME.log" ;;
	esac
	if ! (
		service_env
		"$node_bin" "$app/server/ready.js" 60 </dev/null
	); then
		note "The service was started, but the server isn't up. Its log says why:"
		note "  $logs"
		exit 1
	fi
	note "Logs   $logs"
	case "$manager" in
	systemd)
		if [ "$scope" = system ]; then
			note "It starts at boot."
			return 0
		fi
		# Without lingering, a user service stops when you log out and starts at login.
		user=$(id -un)
		if [ "$(loginctl show-user "$user" -p Linger --value 2>/dev/null || true)" = yes ] ||
			loginctl enable-linger "$user" >/dev/null 2>&1; then
			note "It also runs while you are logged out, and starts at boot."
		else
			note "To keep it running while you are logged out and start it at boot, run:"
			note "  sudo loginctl enable-linger $user"
		fi
		;;
	launchd)
		note "It starts when you log in."
		note "Media on an external drive, a network volume or in Desktop/Documents/Downloads needs"
		note "Full Disk Access for $node_bin (System Settings -> Privacy & Security)."
		;;
	esac
}

uninstall() {
	# Only ever delete a folder that holds the hub, and decide that before anything
	# (the service included) is touched.
	if [ -e "$app" ] && [ ! -f "$app/server/index.js" ]; then
		die "$app doesn't look like a Finderella install; nothing was removed"
	fi
	if [ "$os" = Darwin ]; then
		launchctl bootout "gui/$(id -u)/$LAUNCHD_LABEL" >/dev/null 2>&1 || true
		rm -f "$(launchd_plist)"
	elif command -v systemctl >/dev/null 2>&1 && [ -f "$(systemd_unit)" ]; then
		ctl disable --now "$NAME.service" >/dev/null 2>&1 || true
		rm -f "$(systemd_unit)"
		ctl daemon-reload >/dev/null 2>&1 || true
	fi
	rm -rf "$app" "$staging"
	if [ -f "$launcher" ]; then
		rm -f "$launcher"
		rmdir "$prefix/bin" 2>/dev/null || true
	fi
	if [ -L "$bin_dir/$NAME" ]; then rm -f "$bin_dir/$NAME"; fi
	say "Removed Finderella."
	if [ -f "$env_file" ]; then
		note "Its configuration ($env_file) and its database were kept: installing again"
		note "continues with them. Delete the file and drop the database to remove them for good."
	else
		rmdir "$prefix" 2>/dev/null || true
	fi
}

main "$@"
