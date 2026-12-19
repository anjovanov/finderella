# Installing a storage gateway (media agent)

The Finderella **hub** (the web app) runs on a server — typically a small VPS with
little storage. Your media stays on the machines that already hold it (a desktop,
home server, or NAS), each running a lightweight **storage gateway** — the
`finderella-storage-gateway` CLI, Finderella's media agent — that connects
_out_ to the hub over a single WebSocket. The hub catalogs everything and streams
playback to your browser by pulling bytes through that tunnel — direct streaming
for browser-compatible files, on-device ffmpeg transcoding (HLS) for the rest.

Because the gateway only dials out, it works behind NAT/CGNAT with **no port
forwarding or router configuration**.

## Prerequisites

- Node.js 22 or newer on the media device (`node --version`). Linux, macOS
  and Windows on x64 or arm64 (Intel, AMD, Apple Silicon) are supported.
- ffmpeg is **optional**: a static build ships with the gateway (on Linux,
  macOS and Windows x64, Apple Silicon and Linux arm64). If the device has its
  own ffmpeg, the gateway checks it has what it needs (ffmpeg 5.1+, libx264,
  the filters used for thumbnails and credits detection, zscale for HDR) and
  uses whichever build is more complete. `connect` prints what it picked and
  why. `FFMPEG_PATH` / `FFPROBE_PATH` force a specific build.
- A GPU is optional. When the device has one the chosen ffmpeg can drive,
  transcodes decode and encode on it; otherwise they run on the CPU. See
  [Hardware acceleration](#hardware-acceleration-gpu).

## The short way

**Media on the hub's own machine** needs nothing installed: in the setup wizard choose
**On this server**, or in **Admin → Devices → Pair a device** click **Run it on this
server**. The hub starts the gateway that ships with it, restarts it if it stops, and
starts it again with every hub start. See [Media on the hub's own machine](#media-on-the-hubs-own-machine).

**Media on another device:** in the wizard or in **Admin → Devices → Pair a device**, name
the device and generate a code. The hub then shows one line with its address and the code
filled in. Run it on the device:

```sh
# Linux, macOS
curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.sh | sh -s -- --hub https://your-hub-domain --code ABCD1234
```

```powershell
# Windows (PowerShell)
& ([scriptblock]::Create((New-Object Net.WebClient).DownloadString('https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.ps1'))) -Hub https://your-hub-domain -Code ABCD1234
```

The installer (`scripts/install-gateway.sh` / `.ps1` in the repository, attached to every
release):

1. checks for Node.js 22+ (it does not install Node.js);
2. downloads the gateway from the release and verifies it against the release's `SHA256SUMS`;
3. installs it under your home folder, without `sudo` or administrator rights
   (`~/.local/share/finderella-storage-gateway` with the command linked in `~/.local/bin`;
   on Windows `%LOCALAPPDATA%\finderella-storage-gateway`, added to your `PATH`);
4. pairs it with the hub;
5. keeps it running: a systemd **user** service on Linux, a LaunchAgent on macOS, a
   scheduled task that starts when you log on on Windows.

| Option                           | What it does                                             |
| -------------------------------- | -------------------------------------------------------- |
| `--hub <url> --code <code>`      | Pair with the hub (`-Hub`, `-Code` on Windows).          |
| `--version <x.y.z>` (`-Version`) | Install that release instead of the newest.              |
| `--no-service` (`-NoService`)    | Install and pair only; start it yourself with `connect`. |
| `--uninstall` (`-Uninstall`)     | Remove the service and the files. The pairing is kept.   |

Notes:

- **Linux:** a user service stops when you log out unless lingering is on. The installer
  turns it on, or prints `sudo loginctl enable-linger <you>` when it isn't allowed to.
  Without a systemd user session (containers, some minimal systems) it prints the command
  to start the gateway yourself. Logs: `journalctl --user -u finderella-storage-gateway -f`.
- **macOS:** logs go to `~/Library/Logs/finderella-storage-gateway.log`. Media on an
  external drive, a network volume or in Desktop/Documents/Downloads needs Full Disk
  Access for `node` (see [macOS](#macos-launchd)).
- **Windows:** the task runs while you are logged on. For a machine nobody logs on to, see
  [Windows](#windows).
- Run the same line again (without `--hub`/`--code`) to **update**.

### Docker

On a device where Docker is the convenient way to run things (many NAS systems), pair
once and start the hub's image as a gateway. The pairing dialog shows both lines filled in:

```sh
docker run --rm -v finderella-gateway-config:/home/node/.config/finderella-storage-gateway \
  --entrypoint node ghcr.io/anjovanov/finderella packages/storage-gateway/dist/cli.js \
  pair --hub https://your-hub-domain --code ABCD1234
docker run -d --name finderella-gateway --restart unless-stopped \
  -v finderella-gateway-config:/home/node/.config/finderella-storage-gateway \
  -v finderella-gateway-cache:/home/node/.cache/finderella-storage-gateway \
  -v /path/to/media:/media \
  --entrypoint node ghcr.io/anjovanov/finderella packages/storage-gateway/dist/cli.js connect
```

Library paths are then the container's, e.g. `/media/Movies`. The container runs as UID
1000, which needs read access to the media and write access for downloaded subtitles. The
image's bundled ffmpeg has no GPU encoders, so transcodes run on the CPU.

### Media on the hub's own machine

The hub tarball and the Docker image both include the gateway, and the hub runs it for
you (**On this server** / **Run it on this server**). It appears on the Devices page with
a **Runs on this server** badge. It has no pairing code and no config file: the hub mints
a new token for it at every start and connects it over loopback, so it never goes
through your reverse proxy. Revoking the device stops it.

- **Tarball / source install:** library paths are ordinary paths on that machine. The
  gateway runs as the account that runs the hub, which needs read access to the media
  (and write access for downloaded subtitles). A source checkout needs
  `npm run build --workspace @finderella/storage-gateway` first.
- **Docker:** set `MEDIA_DIR` in `.env` to the folder that holds your media; the compose
  file mounts it at `/media` in the hub's container, so library paths are `/media/...`.
  The compose file's separate `gateway` service (profile `local-gateway`) is the older
  way to do the same and still works; use one or the other.

## Installing by hand

The steps the installer automates, for when you'd rather do them yourself.

## 1. Install the storage gateway

Install the newest release:

```sh
npm install -g https://github.com/anjovanov/finderella/releases/latest/download/finderella-storage-gateway.tgz
```

The hub and gateway share version numbers. To install the gateway that matches your hub
exactly, use that release's versioned file:
`https://github.com/anjovanov/finderella/releases/download/v<version>/finderella-storage-gateway-<version>.tgz`.
A newer hub works with older gateways, so devices don't have to be updated in step with the hub.

Verify:

```sh
finderella-storage-gateway --version
```

## 2. Generate a pairing code (hub)

In the Finderella web UI, open **Admin → Devices** (`/admin/devices`, administrators only),
enter a device name, and click **Generate code**. Codes are single-use and
expire after 10 minutes. The name you enter here is the device's name (the
gateway has no option for it); rename it later on the same page.

## 3. Pair (device, one-time)

```sh
finderella-storage-gateway pair --hub https://your-hub-domain --code ABCD1234
```

This exchanges the code for the device's permanent token, saved to
`~/.config/finderella-storage-gateway/config.json` (owner-readable only; on
Windows `C:\Users\<you>\.config\finderella-storage-gateway\config.json`). You
won't need `--hub` or `--code` again.

Everything the gateway generates lives under
`~/.cache/finderella-storage-gateway/` (`$XDG_CACHE_HOME` when set) and is
safe to delete while it's stopped:

| Folder               | What                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transcode/`         | In-progress HLS transcodes; a session keeps ~2 min behind the playhead and is removed when it stops. Set `FINDERELLA_TRANSCODE_DIR` to put it on another disk. |
| `trickplay/`         | Seek-bar thumbnails (a few MB per film).                                                                                                                       |
| `subs/`              | Subtitles converted to WebVTT; unused ones are removed after 30 days.                                                                                          |
| `probe/`, `markers/` | Scan and skip-intro analysis caches.                                                                                                                           |

Seek-bar thumbnails (sprite sheets rendered in the background after scans, the
first time a title is played, or via Admin → Devices → _Regenerate trickplay
thumbnails_) are kept under
`~/.cache/finderella-storage-gateway/trickplay/` (`$XDG_CACHE_HOME` when set) —
a few MB per feature-length file. Set `FINDERELLA_TRICKPLAY=0` to turn the
feature off on a device that can't spare the CPU.

## 4. Connect (device)

```sh
finderella-storage-gateway connect
```

The devices page on the hub shows the device with a green dot within seconds.

Skip this step if the installer set up a service: it is already running, and `connect` answers "Not started: this device's gateway is already running". A device runs one gateway per pairing.

## 5. Add media libraries (hub)

On the device's card in **Settings → Devices**, add each media folder:

- **Path**: the absolute path _as the device sees it_, e.g. `/mnt/storage/movies`,
  `/Volumes/Media/Movies` on macOS, or `D:\Movies` / `\\nas\media\Movies` on
  Windows. A whole drive (`E:\`) works too. On WSL2, a Windows folder is
  `/mnt/c/...`.
- **Kind**: Movies or Series — a movie library treats every file as a movie.

The first scan starts automatically. Use **Rescan** after adding files.

Recognized extensions: `.mp4 .m4v .mkv .webm .mov .avi .ts .wmv`
(hidden files and dot-folders are skipped, as are `$RECYCLE.BIN`,
`System Volume Information`, `lost+found` and Synology `@eaDir`/`#recycle`).
Symlinked files and folders (and Windows junctions) are followed.

Naming conventions the scanner parses:

```
Movies/
  The Hollow Meridian (2019).mkv
  Some.Movie.2021.1080p.x264.mp4

Shows/
  Harbor of Echoes/
    Season 01/
      S01E01 - The Ledger.mkv
      S01E02 - Thirty Years Late.mkv
```

Posters, synopses and episode titles appear a little after a scan finishes when the hub has a `TMDB_API_KEY` configured (see the hub's `.env.example`).

## 6. Run it permanently

The installer sets this up for you; these are the manual equivalents (the system-wide
systemd unit, running on Windows without anyone logged on).

`connect` is a foreground process. Stopping it (Ctrl+C or the service
manager) also stops any ffmpeg it started.

### Linux (systemd)

```ini
# /etc/systemd/system/finderella-storage-gateway.service
[Unit]
Description=Finderella storage gateway (media agent)
After=network-online.target
Wants=network-online.target

[Service]
User=YOUR_USER
ExecStart=/usr/bin/env finderella-storage-gateway connect
# A device revoked on the hub exits cleanly and stays stopped (see "Revoking a device").
Environment=FINDERELLA_SERVICE=1
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now finderella-storage-gateway
```

Use the account that ran `pair` (it owns the config file) and that can read the
media folders.

Fedora's stock `ffmpeg-free` package has no H.264 encoder; the gateway notices
and uses its bundled build instead. RPM Fusion's `ffmpeg` works as a system
build. On Ubuntu 22.04 the distro ffmpeg (4.4) is too old and is skipped the
same way.

### macOS (launchd)

Save as `~/Library/LaunchAgents/com.finderella.storage-gateway.plist`
(adjust the `node` and gateway paths — `which node`, `npm root -g`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>com.finderella.storage-gateway</string>
	<key>ProgramArguments</key>
	<array>
		<string>/opt/homebrew/bin/node</string>
		<string>/opt/homebrew/lib/node_modules/@finderella/storage-gateway/dist/cli.js</string>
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
	<key>StandardOutPath</key><string>/tmp/finderella-storage-gateway.log</string>
	<key>StandardErrorPath</key><string>/tmp/finderella-storage-gateway.log</string>
</dict>
</plist>
```

```sh
launchctl load -w ~/Library/LaunchAgents/com.finderella.storage-gateway.plist
```

- macOS privacy protection blocks background processes from external drives,
  network volumes and `~/Desktop`/`~/Documents`/`~/Downloads`: scans then log
  `Operation not permitted`. Grant **Full Disk Access** to the `node` binary
  (System Settings → Privacy & Security → Full Disk Access → `+`, press
  ⌘⇧G and paste the path from `which node`).
- A sleeping Mac is offline. Turn on "Prevent automatic sleeping when the
  display is off" (Energy settings) on a Mac that serves media.
- Homebrew's `ffmpeg` (`brew install ffmpeg`) is a complete build.

### Windows

Install Node.js LTS, then pair and connect from PowerShell as the account
that will run the gateway. To keep it running, either:

- **Task Scheduler**: a task "At log on" (or "At startup" with "Run whether
  user is logged on or not") running `finderella-storage-gateway.cmd connect`
  (in `%APPDATA%\npm\`). Untick "Stop the task if it runs longer than".
- **NSSM** (`nssm install FinderellaGateway`): application `node.exe`,
  arguments `"%APPDATA%\npm\node_modules\@finderella\storage-gateway\dist\cli.js" connect`,
  and set **Log on** to your own account (the default LocalSystem account has
  no config file and can't see your network shares).

Mapped network drives (`Z:`) don't exist for services and scheduled tasks
that run without you logged on. Use the UNC path (`\\nas\media\Movies`) as
the library path instead.

## Revoking a device

**Admin → Devices → ⋮ → Revoke device** removes the device, its libraries and its files
from the hub's catalog, and tells its gateway that the pairing is over:

- A gateway that is **online** is told at once. One that is **offline** is told the next
  time it tries to connect (the hub remembers revoked devices for a year).
- The gateway then stops whatever it was serving, deletes its pairing
  (`~/.config/finderella-storage-gateway/config.json`) and exits. It logs
  `this device was revoked on the hub`.
- Installed with the installer, its service stays stopped: nothing restarts it, also after
  a reboot. Run the installer with `--uninstall` to remove the files and the service, and
  delete `~/.cache/finderella-storage-gateway` for the caches. Nothing else on the device
  is touched; your media never is.
- To use the device again, pair it with a new code (the same installer line does it).

What it can't do:

- **Docker:** the container exits, and `--restart unless-stopped` starts it again; without
  a pairing it stops right away, about once a minute. Remove it with
  `docker rm -f finderella-gateway`.
- **A service you wrote yourself** restarts the gateway unless it has
  `Environment=FINDERELLA_SERVICE=1` and `Restart=on-failure` (see the unit below).
- **A gateway older than this feature** ignores the revoke: it is cut off, but keeps
  running and retrying until you stop it.
- The gateway the hub runs itself ("Runs on this server") has no pairing file; revoking
  it simply stops it.

## The hub moved to a new address

A device remembers the hub's address from the day it was paired. When the hub gets a new
domain, the device keeps trying the old one and shows as offline. Tell it the new address
on the device:

```sh
finderella-storage-gateway change-hub-url https://new-hub-domain
```

- **No new pairing code.** The device keeps its pairing, its name and its libraries; only
  the saved address changes. Don't pair it again for this: that would add a second,
  empty device on the hub.
- The command first checks that a Finderella hub answers at the new address and changes
  nothing if none does (a typo would otherwise leave the device offline). `--no-check`
  saves the address anyway, for a hub that isn't up yet.
- A gateway that is running picks the new address up by itself the next time it tries to
  connect, within about half a minute when the old address no longer works. Nothing has
  to be restarted. If the old address still works, it stays on it until its next
  reconnect; restart it to switch at once.
- Docker: `docker exec finderella-gateway node packages/storage-gateway/dist/cli.js change-hub-url https://new-hub-domain`.
- A gateway started with `--hub` or `FINDERELLA_HUB` uses that address: change it there.
- The hub's own gateway ("Runs on this server") connects on the machine itself and needs
  nothing.

On the hub, the new address goes into `ORIGIN` in `.env` (then restart it).

## Updating

Installed with the one-line installer: run it again, without `--hub`/`--code`. It
installs the newest release and restarts the service.

```sh
curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.sh | sh
```

Installed by hand:

```sh
npm install -g https://github.com/anjovanov/finderella/releases/latest/download/finderella-storage-gateway.tgz
sudo systemctl restart finderella-storage-gateway
```

The hub's own gateway ("Runs on this server") updates with the hub.

The release notes say when a release has no gateway changes; updating is optional then.

## Hardware acceleration (GPU)

At startup the gateway looks for a GPU encoder and **proves it works** with
two short test encodes, using the same settings real transcodes use. A
compiled-in encoder alone proves nothing: static builds list NVENC on machines
without an NVIDIA card, and drivers differ in which settings they accept. The
first accelerator that passes is used. If none pass, transcodes run on the CPU
exactly as before. `connect` prints the result:

```
GPU encoding: VAAPI (AMD, /dev/dri/renderD128), decoding: vaapi
```

When choosing between a system ffmpeg and the bundled one, a build with a
working GPU encoder wins over one without. Completeness (libx264, filters, HDR
tone-mapping) still comes first. If the GPU can't start a transcode (for
example NVENC's concurrent-session limit, or a busy GPU), that transcode runs
on the CPU instead, and the log says `GPU transcode failed … using the CPU`. A
GPU that fails partway through a film stops playback like any other transcode
error; pressing play again starts a new transcode, on the CPU if need be.

The GPU decodes the video and encodes the H.264 output. Scaling and HDR
tone-mapping stay on the CPU. A codec the GPU can't decode (e.g. AV1 on an
older card) is decoded in software automatically. The admin **Devices** page
shows each device's encoder.

| Hardware                  | Encoder               | What you need                                                                                                                                                                                |
| ------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NVIDIA (Linux, Windows)   | NVENC                 | The proprietary NVIDIA driver. On Linux, a system ffmpeg built with NVENC (Arch/CachyOS `ffmpeg`, RPM Fusion `ffmpeg`, Ubuntu/Debian `ffmpeg`). The bundled Linux build has no GPU encoders. |
| AMD (Linux)               | VAAPI                 | Mesa's VA-API driver (`libva-mesa-driver` / `mesa-va-drivers`) and a system ffmpeg with VAAPI.                                                                                               |
| Intel (Linux)             | VAAPI                 | `intel-media-driver` (`intel-media-va-driver-non-free` on Debian/Ubuntu) and a system ffmpeg with VAAPI.                                                                                     |
| AMD / Intel (Windows)     | AMF / Quick Sync      | A current GPU driver. The bundled Windows build includes both encoders.                                                                                                                      |
| Apple Silicon / Intel Mac | VideoToolbox          | Nothing extra: VideoToolbox is part of macOS. If the startup log says the bundled build lacks `h264_videotoolbox`, `brew install ffmpeg`.                                                    |
| Raspberry Pi 4            | V4L2 (`h264_v4l2m2m`) | Works with the bundled build, up to 1080p (4K plans transcode on the CPU). Raspberry Pi OS's `ffmpeg` (`sudo apt install ffmpeg`) also decodes HEVC on the GPU.                              |
| Raspberry Pi 5            | none                  | The Pi 5 has **no hardware H.264 encoder**, so encoding stays on the CPU. With Raspberry Pi OS's `ffmpeg`, HEVC sources are still decoded in hardware.                                       |

**Linux permissions.** VAAPI opens `/dev/dri/renderD*`, which usually belongs
to the `render` (sometimes `video`) group. The account running the gateway must
be in it: `sudo usermod -aG render,video YOUR_USER`, then log in again, or add
`SupplementaryGroups=render video` under `[Service]` in the systemd unit.
Docker needs `--device /dev/dri` (or the NVIDIA container runtime).

**Laptops and desktops with two GPUs.** The dedicated GPU is preferred: NVENC
before any VAAPI device, and a discrete AMD card before an APU or Intel iGPU.
To prefer the integrated one (cooler, keeps the dGPU asleep), set
`FINDERELLA_HWACCEL=vaapi,nvenc` or pin a device.

Admins can turn GPU transcoding off for every device under **Site settings →
Hardware acceleration** (on by default). It takes effect at the next transcode.
The variables below act on a single device.

| Variable                                        | Effect                                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `FINDERELLA_HWACCEL=0`                          | Never use the GPU (CPU transcoding only).                                                       |
| `FINDERELLA_HWACCEL=vaapi,nvenc`                | Only these backends, in this order (`nvenc`, `vaapi`, `qsv`, `amf`, `videotoolbox`, `v4l2m2m`). |
| `FINDERELLA_HWACCEL_DEVICE=/dev/dri/renderD129` | Use this VAAPI render node (Linux).                                                             |
| `FINDERELLA_HWACCEL_DEVICE=1`                   | Use this NVIDIA GPU (index as in `nvidia-smi`).                                                 |

## Troubleshooting

| Symptom                                                | Cause / fix                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401` on connect (it keeps retrying)                   | The hub doesn't know this device's token: a stale pairing, or the hub is using another database. Generate a new code and re-`pair`. A device that was revoked stops by itself instead (see _Revoking a device_).                                                                                    |
| Pairs fine but never connects (hub behind nginx/Caddy) | The reverse proxy must forward WebSocket upgrades on `/gateway/ws` (nginx: `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`). Pairing is plain HTTPS, so it can succeed while WS is broken.                                                                         |
| Offline since the hub got a new domain                 | The device still dials the old address (`socket error: getaddrinfo ENOTFOUND …` or `ECONNREFUSED` in its log). Run `finderella-storage-gateway change-hub-url https://new-hub-domain` on it (see _The hub moved to a new address_). No new pairing code is needed.                                  |
| Can't pair or connect to a hub on a home network       | `ECONNREFUSED` or a timeout from a device on another machine: the hub computer's firewall doesn't allow incoming connections on the hub's port (TCP 9463 unless `PORT` says otherwise). Allow it there; the hub's own "This server" gateway is not affected.                                        |
| Offline since the hub's computer got a new IP address  | On a home network the device dials the hub by IP address, and the router handed out another one (`ECONNREFUSED` or `EHOSTUNREACH` in its log). Run `finderella-storage-gateway change-hub-url http://<new IP>:9463` on it, and reserve the address in the router so it stays.                       |
| `disconnected (4000 superseded)` again and again       | The same pairing is running somewhere else and the two keep replacing each other: the `config.json` was copied to another machine, or another account on this one runs it. Stop one, and pair every machine with its own code. (On one machine and account, a second `connect` is refused instead.) |
| "Add library" disabled                                 | The device is offline (or the page is stale — refresh).                                                                                                                                                                                                                                             |
| Titles missing codec/duration; transcoding refused     | The library was scanned without ffprobe — check `connect` startup output, then Rescan.                                                                                                                                                                                                              |
| Player shows "Can't play this right now" mid-stream    | The transcode failed. The gateway's `connect` output has ffmpeg's stderr (`ffmpeg failed (…)`), and the hub log has a `gateway request failed` line with the same reason.                                                                                                                           |
| 4K transcodes stutter or seeks take long               | A 4K HEVC→H.264 software transcode runs near real-time on a desktop-class CPU (veryfast preset); set up [GPU transcoding](#hardware-acceleration-gpu), pick a lower quality in the player, or host 4K files on a machine with more cores.                                                           |
| `no working GPU encoder` although the device has a GPU | The lines above it (`GPU: …`) say why each candidate failed. Usual causes: the bundled Linux build has no GPU encoders (install a system ffmpeg), a missing VA-API driver, or the gateway's account isn't in the `render` group.                                                                    |
| `ffmpeg NOT found` at startup                          | Transcoding unavailable from this device; direct-play still works. Install ffmpeg or rely on the bundled static build (absent only on unusual platforms).                                                                                                                                           |
| `WARNING: it lacks …` at startup                       | The only ffmpeg found is missing something (e.g. libx264). Install a full build (RPM Fusion, Homebrew, gyan.dev on Windows) or point `FFMPEG_PATH` at one.                                                                                                                                          |
| macOS: `Operation not permitted` in scan logs          | Grant Full Disk Access to the `node` binary (see _macOS_ above).                                                                                                                                                                                                                                    |
| Windows: library on `Z:` not found as a service        | Mapped drives are per-login; use the `\\server\share\…` path.                                                                                                                                                                                                                                       |

## Security notes

- The gateway holds a single bearer token, revocable any time from
  **Admin → Devices** (Revoke disconnects the device immediately, and its gateway
  deletes the token and stops).
- All traffic rides one outbound TLS WebSocket to your hub. The gateway never
  listens on any port.
- File access is restricted to the library roots you configure; range and
  transcode requests outside them are rejected gateway-side.
