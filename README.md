> ⚠️ **THIS APP IS CURRENTLY IN ACTIVE DEVELOPMENT AND AT A VERY EARLY STAGE — FUNCTIONALITIES MIGHT BE MISSING OR INCOMPLETE.**

# Finderella

A self-hosted media streaming app — like Plex or Jellyfin, except the server and
your media **don't have to live on the same machine**.

Run the Finderella **hub** (this web app) on a small VPS with next to no
storage. Keep your movies and shows wherever they already are — a desktop, home
server, or NAS — and run a lightweight **storage gateway**
(`finderella-storage-gateway`, the media agent) on each of those devices.
Gateways dial out to the hub over a single WebSocket (no port forwarding, works
behind NAT), report their libraries, and serve playback through the tunnel:
browser-compatible files stream directly; everything else is transcoded to HLS
by ffmpeg **on the device that owns the file**, so the VPS never needs the CPU
or the disk.

```
Browser ──HTTPS──►  Hub (SvelteKit + Postgres, on your VPS)
                      ▲  one outbound WebSocket per device
        Storage gateways — finderella-storage-gateway (Node CLI):
        scanning · file serving · ffmpeg HLS
```

## Features

- Movies + series catalog: titles parsed from filenames, then posters,
  synopses, genres, cast and ratings fetched from TMDB (optional
  `TMDB_API_KEY`; deterministic generated artwork otherwise), search, genre
  browsing
- Netflix-style player: custom controls, subtitles, episode browser, autoplay
  next with countdown, resume, continue-watching row
- Google Cast and AirPlay: send a title to a TV, with the browser as the remote
  ([docs/casting.md](docs/casting.md))
- Direct play (byte-range proxy) and on-gateway HLS transcoding with instant
  seeking (hub-synthesized VOD playlists); a source-aware quality menu
  (Original/2160p/1080p/720p/480p/360p) caps bitrate for gateways on slow
  uplinks; 4K and HDR sources are transcoded (tone-mapped) to browser-safe
  H.264
- Multi-device: pool media from any number of gateways; per-device pairing tokens,
  revocable from the UI
- Auth via Better Auth (email/password); every stream is session-authorized

## Hub setup (VPS)

Each [release](../../releases) ships the hub as a Docker image and as a tarball, and the
storage gateway on its own. Pick one of these (the install script and the tarball end up
with the same server; the script does the tarball's steps for you):

**Docker (recommended).** Download `docker-compose.yml` from the latest release into an
empty folder, add a `.env` next to it (the variables are listed at the top of the
file: `ORIGIN`, `BETTER_AUTH_SECRET`, `POSTGRES_PASSWORD`), then:

```sh
docker compose up -d   # hub on :9463 + PostgreSQL; migrations run on start
```

**Install script** (Linux and macOS; Node.js 22+, PostgreSQL). One line downloads the
newest release, checks it against the release's checksums, installs its packages and
starts the setup page described below:

```sh
curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-hub.sh | sh
```

The setup page's address and its code are printed in that terminal. When setup is finished,
the script makes the server a service that starts by itself, and says where to open it.

- **Where it goes.** As your own user: `~/.local/share/finderella`, without sudo, as a
  systemd user service (Linux) or a launchd agent (macOS). As root on Linux, which is how
  most rented servers are used: `/opt/finderella`, as a system service. The configuration
  is the `.env` file in that folder; the release itself is in `app` beside it.
- **Updating** is the same line again: it installs the newest release beside the running
  one, stops the server, brings the database up to date and starts the new one. A release
  that is already installed is left alone, and so is the running server.
- **Options** go after `sh -s --`, as in `… | sh -s -- --no-service`: `--version x.y.z`
  installs that release (not one from before the script existed: those have the tarball),
  `--no-service` only installs and prints the command that starts the server, `--uninstall`
  removes the service and the program and keeps the configuration and the database.
- **Logs:** `journalctl --user -u finderella` (as root: `journalctl -u finderella`), on
  macOS `~/Library/Logs/finderella.log`.
- Without systemd (some containers, WSL without it) there is nothing to run a service, so
  the script starts the server in the terminal instead.

On **Windows**, in PowerShell (the server then runs as a scheduled task that starts when
you log on, installed under `%LOCALAPPDATA%\finderella`; `-Version`, `-NoService` and
`-Uninstall` are the same options):

```powershell
& ([scriptblock]::Create((New-Object Net.WebClient).DownloadString('https://github.com/anjovanov/finderella/releases/latest/download/install-hub.ps1')))
```

**Release tarball** (Node.js 22+, PostgreSQL), the same by hand:

```sh
tar xzf finderella-hub-<version>.tar.gz && cd finderella-hub-<version>
npm ci --omit=dev
npm start                  # serves the app + storage-gateway WebSocket on :9463
```

The first start has no configuration, so it serves a setup page instead: open the address
it prints, enter the code from the terminal, and it checks PostgreSQL, writes `.env`,
creates the tables and starts the hub. (To configure by hand instead: `cp .env.example
.env`, fill it in, `npm run db:migrate:deploy`, `npm start`.)

On a rented server (VPS), setup runs at your domain, over HTTPS, so that the setup code
and the database password never cross the internet unencrypted. The terminal says what
that takes: a DNS `A` record for the domain that points at the server, a reverse proxy
that forwards the domain to the server's port, and a certificate on that proxy (see
below). Then open `https://your-domain/` and enter the code. The server's public address
(`http://<ip>:9463`) stays open, but only explains those steps and checks your domain:
nothing is typed there. The server finds its public address on its own network card,
where most providers put it. AWS, Google Cloud, Azure and Oracle keep it off the machine:
there the terminal lists local addresses, and the page at the instance's public IP says
the same as above. If that page doesn't open, allow the port in the provider's firewall.

The server listens on port **9463**; `PORT` in `.env` changes it.

The setup page also asks how people will reach the server:

- **Home network.** Nothing to type. Everyone on the same network opens
  `http://finderella.local:9463` (a name the server announces itself) or this computer's
  IP address, such as `http://192.168.1.50:9463`. Both sign in. The server answers at
  home-network addresses only. In `.env` this is `FINDERELLA_ACCESS=home`.
  - **On the server's own computer**, use the IP address or `http://localhost:9463`. The
    name may not open there: some systems can't look up a name they announce themselves.
  - **On any other device on the network**, either address works. If a device can't
    connect, the server computer's firewall may be in the way: allow incoming connections
    on TCP port 9463 (with ufw: `sudo ufw allow 9463/tcp`; Windows asks the first time
    the server starts, and some systems have no firewall switched on). The name also
    needs mDNS, UDP port 5353, which ufw lets through by default.
  - Some devices can't open names ending in `.local` (some TVs, older Android phones);
    they use the IP address, so give the computer a fixed one in your router.
- **Internet, your own domain.** One address, such as `https://stream.example.com`
  (`ORIGIN` in `.env`), behind a reverse proxy as described below. Sign-in only works at
  that address. Have the domain's DNS record, the proxy and its certificate in place
  first: the setup page checks all three before it finishes.

**From source:**

```sh
git clone <this repo> && cd finderella
npm ci                 # with the development packages: the build needs them
DATABASE_URL=postgres://build@localhost/build BETTER_AUTH_SECRET=build-time-placeholder-never-used-at-runtime npm run build
npm run build --workspace @finderella/storage-gateway   # for media on this machine ("On this server")
npm start
```

The two values on the build line are placeholders the build needs to be present; nothing
connects with them and nothing is kept. `npm start` then opens the same setup page as the
tarball. A source checkout that hasn't been built refuses to start and says so.

For a server reached over the internet, put a TLS reverse proxy in front (nginx/Caddy)
and make sure WebSocket upgrades are forwarded on `/gateway/ws` and `/ws/together` (nginx:
`proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`). nginx
also has to pass the site's address on (`proxy_set_header Host $host;`), or setup refuses
what it is sent; the setup page shows a complete example for nginx and for Caddy. A
home-network server needs none: devices connect to it directly.

Open the site. A new hub shows a short setup wizard: it checks the address and WebSocket
forwarding, creates the administrator account and connects your media.

## Adding your media

The setup wizard and **Admin → Devices → Pair a device** cover both cases:

- **Media on the hub's own machine:** choose **On this server** (wizard) or **Run it on
  this server** (pairing dialog). The hub runs the bundled storage gateway itself; nothing
  to install. On Docker, set `MEDIA_DIR` in `.env` first.
- **Media on another device:** name the device, and the hub shows one line to run there
  (Linux/macOS, Windows or Docker) with its address and a pairing code filled in. It
  installs the storage gateway (`finderella-storage-gateway`, the media agent), pairs it
  and keeps it running. Node.js 22+ is needed on that device.

```sh
curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.sh \
  | sh -s -- --hub https://your-hub-domain --code <code>
```

Then add library folders; scans run automatically. See
**[docs/gateway-install.md](docs/gateway-install.md)** for Windows, Docker, installing by
hand and troubleshooting.

## Development

```sh
npm install
cp .env.example .env    # point DATABASE_URL at a local Postgres; TMDB_API_KEY optional
npm run db:migrate
npm run dev
```

Run a local storage gateway against the dev server with `GATEWAY_DEV_TOKEN` set
in `.env`:

```sh
npm run gateway:dev -- connect
```

Useful scripts: `npm test` (protocol/parser/mp4 unit tests), `npm run check`
(svelte-check), `npm run lint` / `npm run format`, `npm run db:studio`.

Workspace layout: the repo root is the SvelteKit hub; `packages/protocol` holds
the shared zod message schemas and binary framing; `packages/storage-gateway` is the
storage-gateway CLI (`finderella-storage-gateway`, the media agent). See
`docs/architecture.md` for architecture details, `CLAUDE.md` for conventions and
`docs/gotchas.md` for hard-won gotchas.

## Releasing

Bump both versions, then push a `vX.Y.Z` tag. CI tests everything and publishes one
GitHub release with the hub image, hub tarball and storage gateway. See
[docs/releasing.md](docs/releasing.md).

## License

[MIT](LICENSE). Releases also contain or download third-party software under its own
licenses, notably the GPL-licensed ffmpeg builds the storage gateway uses (the Docker
image includes them). See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
