# Changelog

## 2026-12-21

**The hub installs with one command** (no schema change, no protocol change).

- `curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-hub.sh | sh` on Linux and macOS, and a PowerShell line for Windows (`install-hub.ps1`), do what the tarball's instructions say: download the newest release, check it against the release's checksums, install its packages, open the setup page and keep the server running. Node.js 22+ and PostgreSQL are still needed first; the script installs neither. Docker, the tarball and a source checkout work as before.
- The setup page's address and its code are printed in the terminal that runs the script, as with `npm start`. When setup is finished the script turns the server into a service and prints where it is opened: a systemd user service (kept running after logout where the system allows it), a launchd agent on macOS, a scheduled task on Windows. As root on Linux it installs into `/opt/finderella` and sets up a system service, which runs as root, as `npm start` does there. Without systemd on Linux the server runs in the terminal instead.
- Running the line again updates: the new release is installed beside the running one, the server stops, the database is brought up to date, the new release takes over. If the database update fails, the installed version stays and is started again. A release that is already installed is left alone, and the running server isn't restarted.
- An install made by the script keeps its configuration outside the release: `.env` beside the `app` folder (`~/.local/share/finderella`, `/opt/finderella`, `%LOCALAPPDATA%\finderella`). `--uninstall` removes the service and the program, and keeps that file and the database.
- Options: `--version x.y.z`, `--no-service` (install only; prints the command that starts the server), `--uninstall`. The script can't install releases from before it existed: those have no `server/ready.js`.
- Releases now also carry `finderella-hub.tar.gz` (the hub tarball under a fixed name) and the two scripts.
- `server/index.js` ends after setup instead of starting the hub when `FINDERELLA_SETUP_ONLY=1` is set; `server/ready.js` waits for the server to answer and prints its addresses. Both are for the scripts.
- Not covered: tried by hand on Linux only, as a normal user with systemd, against the development database (install, setup, the hand-over to the service, update, a failed database update, uninstall, reinstall). The root install, macOS and Windows have only the new CI workflow (`hub-install.yml`) as their test, and it had not run when this was written; the script wasn't linted with `shellcheck` locally either. On Windows the script was parsed with Windows PowerShell 5.1 and not run.

## 2026-12-20

**Setup on a server on the internet runs at its domain, over HTTPS** (no schema change).

- Before, a rented server's terminal said to open `http://<public-ip>:9463/`, and the setup code and the database password typed there crossed the internet unencrypted. Now the setup page is never shown over an unencrypted connection from the internet, and setup requests over one are refused.
- On a rented server the terminal prints what setup needs instead: an `A` record for your domain that points at the server's address, a reverse proxy that forwards the domain to the server's port, a certificate on that proxy. Then `https://<your domain>/`, and the code.
- `http://<public-ip>:9463/` stays open, but as an instructions page: the same three steps with the server's own address and port, a Caddy and an nginx example, and a **Check domain** box. Nothing secret is asked there. When your browser gets to the server through the domain, **Continue at your domain** takes you to the setup page over HTTPS.
- **Check domain** works without the setup code, so it is limited: the server connects only to its own public address, on port 443, and a name that only resolves inside a private network counts as not found. Twelve checks a minute. On clouds that keep the public address off the machine (AWS, Google Cloud, Azure, Oracle) and behind Cloudflare, it reports the DNS record and whether your browser got through, without the certificate and proxy lines.
- At the domain, setup has the same steps as before. The address step arrives with the domain filled in and checked, and **Home network** is not offered there: a home-network server wouldn't answer at a domain.
- A connection counts as unencrypted from the internet when it comes straight from a public address, when a reverse proxy reports that it took the request over plain HTTP, or when the browser is on `http://` at an address that isn't a home-network one. Home networks, `localhost` on the server itself and an SSH tunnel are not affected.
- **nginx has to pass the original `Host` header** (`proxy_set_header Host $host;`) for setup to work through it. Without that line, setup says so after the code is entered. Caddy passes it by default.
- After **Finish setup** the page now waits while the reverse proxy answers 502 during the restart. Before, it would have moved on at once and shown the proxy's error page.
- Only a server that isn't set up yet is affected.
- Not covered: tried in an isolated network that imitates a server with a public address, with stand-in proxies and headless Chrome, not on a real rented server with a real domain. A proxy that hands requests on over plain HTTP in a way neither the server nor the browser can see (Cloudflare's "Flexible" mode) is not noticed.

**Setup: what a domain needs, and a check that it leads to the server** (no schema change).

- Choosing **Internet, my own domain** on the setup page now lists what has to be in place first: an `A` record for the domain that points at the server's public IP address (shown when the server holds it itself, as a rented server does), a reverse proxy that forwards the domain to the server's port with WebSocket upgrades, and a TLS certificate on that proxy. A short Caddy example is filled in with the typed domain and the port.
- A **Check address** button beside **Finish setup** looks at the three: the DNS record (and whether it points at this server), the certificate, and whether a request through the domain arrives at this server. Each line says what to fix, and **Finish setup** stays off until the check passes.
- The address counts as working when the server or the browser in front of you reaches the server through it. Two views, because behind some home routers a server can't open its own public address, and because a server's connection to itself passes no firewall: when only the server got through, the page says that ports 80 and 443 may still have to be opened.
- After **Finish setup** the wizard opens at the domain when your browser could open it. Before, it opened at the address the setup page was on, and its first step then asked you to switch.
- **The address must now be `https://` and a domain name.** `http://` addresses and bare IP addresses are refused on this page, and a server opened by its IP address no longer has `http://<ip>:9463` filled in. A name typed without `https://` gets it. To run at another kind of address, write `ORIGIN` into `.env` before the first start: the page then skips the question.
- WebSocket forwarding is not part of this check: the wizard's first step tests it right after, on the real paths.
- Not covered: tried against a local TLS proxy only, not with a real domain on a rented server.

**Setup: a server's public address in the terminal, clearer home-network notes** (no schema change).

- On a rented server (VPS), the first start prints the server's public address as the one to open, with `localhost` below it. Before, it printed `localhost` and the server's private addresses, none of which open from your own computer.
- The address is read from the server's own network cards, and no outside service is asked. On clouds that keep the public address off the machine (AWS, Google Cloud, Azure, Oracle) the terminal prints what it did before: type the instance's public IP and the port yourself.
- On the setup page, the note beside the computer's IP address reads "works on every device on your network" instead of "works everywhere", which could be read as "from the internet".
- The firewall note is no longer worded as a requirement. Other devices often connect right away (Windows asks once and remembers, and some systems have no firewall switched on), so both setup pages now say that you may need to allow the port if they can't.

## 2026-12-19

**Home network or your own domain** (no schema change; new runtime dependency `multicast-dns`).

- The setup page of a new server asks **how people will reach it**: on the **home network**, or over the **internet at a domain of your own**. Before, it asked for one site address and nothing else worked.
- **Home network** needs nothing typed. The server is opened at `http://finderella.local:9463` (a name it announces on the network itself; the name can be changed) or at the computer's IP address, such as `http://192.168.1.50:9463`. Signing in and saving work at both, at `localhost`, and at any other address of the computer on the home network, so a new IP address from the router no longer locks anyone out.
- A home-network server answers at home-network addresses only. Asked for by any other address, it shows a short page that says how to switch to a domain.
- The first step of the setup wizard lists those addresses with copy buttons, and says whether the browser in front of you can open the `.local` name. Some devices can't (some TVs, older Android phones, Linux without Avahi): they use the IP address. The last step shows the addresses once more.
- Both setup pages say which address works where: on the server's own computer the IP address or `localhost` (the name may not open there), on other devices either address, and only once the computer's firewall allows incoming connections on the server's port.
- **Internet, my own domain** is the address field as before (`ORIGIN`), and works as before.
- On a home network, the install command for a storage gateway on another machine carries the computer's IP address when the page was opened by name or at `localhost`, because the other machine may not be able to open either.
- An existing server keeps its one address. To switch it to the home network, set `FINDERELLA_ACCESS=home` in `.env` (and optionally `FINDERELLA_LOCAL_NAME`) and restart. With Docker, the `.local` name additionally needs `network_mode: host`.
- Not covered: the name is only announced by the production server (`npm start`), not by `npm run dev`.

**New default port: 9463** (no schema change).

- The server listens on port 9463 instead of 3000, which many other programs use by default. The Docker image and `docker-compose.yml` use 9463 too, and `PORT` still overrides it.
- **Upgrading moves a server that never set `PORT`.** Point the reverse proxy and any firewall rule at 9463, and run `finderella-storage-gateway change-hub-url` on devices that were paired at an address with `:3000` in it. To stay on the old port instead, set `PORT=3000` (with Docker, also publish `3000:3000` in the compose file).

## 2026-12-17

**Tidier home page rows** (no schema change).

- The title and year are no longer repeated below each thumbnail, because they are already on it. A series' number of seasons moved onto the thumbnail too, next to the year.
- In **Continue watching**, a series keeps the line with its season, episode and episode title below the thumbnail.
- The player's **More Like This** sheet uses the same cards, so it changed as well. Movies, Series, search and the other poster pages keep their captions.

**New default look: blue, Inter and Cinzel** (migration `0039_branding_defaults`: column defaults only).

- A new server starts with the blue accent, Inter for body text and Cinzel for headings, instead of teal and Figtree. The setup page shown before the database exists is blue too.
- Servers that already exist keep the accent and fonts they have. **Admin → Branding → Reset to defaults** switches to the new look (it also resets the name and the tagline), and teal and Figtree can still be picked there.
- Fix: **Reset to defaults** left the old colours and fonts on screen until the page was reloaded.

## 2026-12-16

**Play on a TV: Google Cast and AirPlay** (no schema change).

- **Google Cast** in Chrome, Edge and other Chromium browsers. The player's Cast button now works for every title, not only for files the browser played untouched. The TV shows the title and artwork, and the browser turns into a remote with seeking, volume, quality, audio, subtitles, skip intro and next episode.
- The TV keeps playing while you browse. A bar at the bottom of the page shows what's on and leads back to the remote. A page reload picks the running TV up again, and **Stop casting** returns the video to the browser, paused at the same place.
- **AirPlay** in Safari: a new button in the player. MP4 files go out directly; for others the player first prepares a version AirPlay can use, which takes a second press.
- The hub must be reachable over HTTPS from the TV. MKV, HEVC and 4K titles are converted to 1080p on the device that stores them. Requirements and limits are in [casting.md](casting.md), including how to mirror the screen with Miracast, which browsers can't start.
- Google's Cast script is loaded from `gstatic.com` only once somebody presses Cast.
- The admin activity monitor shows which TV a stream is cast to.
- Watch parties play in the browser: the Cast and AirPlay buttons are hidden in one, and joining a party stops a cast that is still running.
- Built against simulated TVs; not yet tried on real Cast or AirPlay devices.

**Duplicate titles are merged, and a Library health page** (migration `0038_merge_titles`: `title_alias`, `title_separation`).

- **The same movie or show under two names is one title again.** Copies whose filenames give the same title and year were always one title, on any number of devices. Copies named differently (`Alien.mkv` and `Alien (1979).mkv`, `Fast & Furious` and `Fast and Furious`) became two titles with separate watch progress. Now, when TMDB gives both the same ID and their years and runtimes agree, they merge by themselves: files, watch progress, watchlists and history end up on the title that was added first. Existing duplicates merge the first time the updated server starts.
- **Doubtful pairs wait for an administrator.** If the filenames name different years, the runtimes are far apart (The Office UK and US) or a runtime is unknown, both titles stay until you decide on **Admin → Library health**: **Merge** or **Keep separate**. A merge can be undone with **Split**.
- Old links keep working: they lead to the title that was kept. A title somebody is watching is merged after they finish.
- **Admin → Library health** reports what could be better in the library, across all devices. It never changes or deletes media:
  - **Duplicates**: pairs to review, movies and episodes stored more than once (device, path, size, quality, which copy plays first, space used by the others) and the merged titles. Files that are identical are marked, because two devices may be sharing one drive.
  - **Not identified**: titles TMDB has no match for. Duplicates are found through TMDB, so two copies of one of these can't be noticed automatically. It also shows titles whose file is gone.
  - **Low resolution** (no copy in 720p or better), **Always transcoded** (no browser plays the format) and **Missing subtitles** (in the languages set on Admin → Subtitles).
- Two different shows with the same name (Battlestar Galactica 1978 and 2003) still end up as one, because series are told apart by name only. Their copies are marked when the runtimes differ a lot.

**Continue watching shows the episode's image** (no schema change).

- On the home page, a series tile in **Continue watching** shows the image of the episode it plays, the same one as on the series page, instead of the series' backdrop. An episode without an image keeps the backdrop.

**The Featured section is a slideshow** (no schema change).

- The top of the home page rotates through up to 6 titles, 8 seconds each, instead of always showing the highest-rated one. They are taken in turn from New releases, Trending now and the viewer's Top picks, without repeats.
- Arrows, a dot per title and a pause button sit bottom right (under the buttons on phones). The rotation also holds while the mouse is over the text, the buttons or the controls, and while the section has keyboard focus.
- With the system's "reduce motion" setting it doesn't rotate by itself; the arrows and dots still work.
- The "Featured movie" / "Featured series" label above the title is gone.
- A movie the viewer has started says **Resume at 15m 25s** instead of **Play**, as on its own page. Series already said **Resume S2E4**.
- On phones, **More info** no longer runs off the right edge: the Play / Resume button takes the space that is left, and with a long label **More info** moves to the next line.
- A library without TMDB artwork shows its highest-rated title alone, as before.

## 2026-12-06

**Video.js 10.8.0** (no schema change).

- The player moved from the `10.0.0-beta.31` pre-release of `@videojs/html` to the stable `10.8.0`. It stays exact-pinned, because the player's CSS depends on attributes the library sets.
- `WatchPlayer` now imports `@videojs/html/video/player` next to `@videojs/html/video/ui`. Since beta.32 the UI entry no longer registers `<video-player>`; without the new import no control works.
- The control bar is pinned open while a menu or sheet is open with the library's own `<media-controls visibility="always">`, which replaces the CSS that overrode its auto-hide.
- `@videojs/hlsjs-video`, which the Video.js install docs list for HLS, is not installed: it backs the `<hlsjs-video>` element, and the player keeps feeding one native `<video>` with its own hls.js for direct play, remux and HLS alike. hls.js went from 1.7.1 to 1.7.4.
- Video.js no longer installs dash.js, Shaka Player, the Vimeo player or Mux's embed alongside itself, so those left `node_modules` and the lockfile.

## 2026-11-29

**Dependency audit** (no schema change, no change to the running app).

- `npm audit` went from 16 entries (2 critical, 1 high, 7 moderate, 6 low) to 7 (1 high, 6 low). The cleared ones were all development tooling: Vitest 3 → 5 (its `tinypool` and `@vitest/mocker`), the old esbuild that `drizzle-kit` installs but never loads (now forced to a current one with an `overrides` entry in `package.json`), and the `@tailwindcss/typography` plugin, which was removed because nothing used its `prose` classes.
- The 7 that remain all come from SvelteKit 2 and are only fixed in SvelteKit 3; the 2.x line got no backports. None of them applies to this app: they need remote functions, prerendered pages or catch-all routes, and Finderella has none of those. They stay in the report until the hub moves to SvelteKit 3.

## 2026-11-28

**Device pairing** (no schema change).

- **A paired device gets the name you typed on the hub.** The name entered in **Admin → Devices → Pair a device** was replaced by the gateway's `--name` whenever the pair command passed one, as the install guide suggested. The hub's name is now the only one, and the gateway's `pair` command no longer has a `--name` option (a gateway that still sends a name pairs fine; the name is ignored). Rename a device on the Devices page.

**A device can follow the hub to a new address** (no schema change, gateway only).

- **`finderella-storage-gateway change-hub-url <url>`** changes the hub address a paired device uses. Before, a hub that moved to another domain left every device dialling the old one, and the only fixes were editing its `config.json` by hand or pairing it again (which adds a second device and loses the libraries). The pairing, the name and the libraries stay; no new code is needed.
- It checks first that a Finderella hub answers at the new address and changes nothing if none does. `--no-check` skips that.
- A running gateway picks the new address up at its next connection attempt, so a device that is stuck retrying the old address comes back within about half a minute without a restart.

**One gateway per pairing on a device** (no schema change).

- **Starting a device's gateway a second time is refused.** Running `finderella-storage-gateway connect` while the same pairing was already running (typically the service the installer set up) started a second copy. The hub keeps one connection per device, so the two threw each other out about once a second for as long as both ran, and the device flickered on the Devices page. Now the second one stops at once and says that the gateway is already running, as a service or elsewhere, and where its log is.
- A service that finds the gateway already running by hand waits and takes over when that one stops.
- The installer no longer ends its pairing step with "start serving with: `finderella-storage-gateway connect`": its service has already started it.
- This covers one device. The same pairing copied to a second machine still makes the two take turns (`disconnected (4000 superseded)`): pair each machine with its own code.

**Revoking a device stops its gateway** (migration `0037_revoked_gateway_token`).

- **Revoke device** used to cut the device off while its gateway kept running and retrying forever. Now the gateway is told that it was revoked: it stops what it was serving, deletes its pairing file and exits. A device that is offline at that moment is told the next time it tries to connect (the hub remembers revoked devices for a year).
- **It stays stopped.** Gateways installed with the installer run as a service that restarts them only after a failure, so a revoked one is not started again, also after a reboot. A service you wrote yourself needs `Environment=FINDERELLA_SERVICE=1` and `Restart=on-failure` for the same (see the install guide). In Docker the container keeps being restarted about once a minute until you remove it.
- Nothing else on the device is deleted: the installed files, the caches and your media stay. The installer's `--uninstall` removes the files and the service.
- A hub that merely doesn't recognise a device (HTTP 401, for example while it points at another database) does not make the gateway forget its pairing; it keeps retrying and says why once.
- Devices need the new gateway for this. An older one is still cut off, but keeps running until you stop it.

**Guided setup** (migration `0036_setup_wizard`: `gateway.managed`, `site_settings.setup_completed_at`).

- **A hub installed without Docker sets itself up in the browser.** Unpack the release, run `npm ci --omit=dev` and `npm start`, and open the address it prints. A setup page asks for the code shown in the terminal, checks Node.js and PostgreSQL (with a plain explanation when the database can't be reached, doesn't exist or can't be written to, and the commands that create one), takes the site address, writes `.env`, creates the tables and starts the server. No more `cp .env.example .env` and `db:migrate:deploy` by hand. Docker installs skip this: the compose file already supplies everything.
- **A new server opens on a setup wizard** at `/setup`. It checks that the address and live connections (WebSockets through your reverse proxy) work, creates the administrator account, takes the server name, language and TMDB key (all optional), then asks where your media is: on this server, on another device, or both. It brings those devices online, adds the first folders and starts their scans. **Skip setup** leaves it at any point. Servers that already have an account never see it.
- **The server can run the gateway for media on its own machine.** Choose **On this server** in the wizard, or **Run it on this server** in **Admin → Devices → Pair a device**: no code, no command. The server starts the bundled gateway, restarts it if it stops, and starts it again whenever the server starts. On Docker, set `MEDIA_DIR` in `.env`; the folder appears as `/media` inside the hub's container.
- **One line installs the gateway on another device.** The pairing dialog and the wizard show a command for Linux/macOS, Windows (PowerShell) and Docker with your server's address and the code filled in. The Linux/macOS and Windows scripts download the gateway from the release, verify its checksum, install it under your home folder without administrator rights, pair it and keep it running (a systemd user service, a macOS LaunchAgent, or a Windows scheduled task). Node.js 22 or newer has to be installed first. Run the same line again to update; `--uninstall` / `-Uninstall` removes it.
- `npm start` no longer needs a `.env` file to exist and reads it itself; `node --env-file=.env server/index.js` keeps working.

## 2026-11-01

**Better Auth 1.7.14** (migration `0035_account_drop_issuer`: drops `account.issuer` and its unique index).

- **Fixed "Drizzle schema mismatch" at startup after updating dependencies.** Better Auth 1.7.0–1.7.2 required an `account.issuer` column; 1.7.3 dropped it and now refuses to start while the column is still required. The migration removes the column and the `account_issuer_accountId_uidx` index (`IF EXISTS`, so databases already fixed by hand are fine). Without it, every sign-up on a v0.1.0 install would fail after the update. `better-auth` now requires `^1.7.14`.
- **The Docker setup runs PostgreSQL 18.** `docker-compose.yml` uses `postgres:18`, and its `db` volume now mounts at `/var/lib/postgresql` (the 18 image keeps its data in `/var/lib/postgresql/18/docker`). A volume that already holds PostgreSQL 17 data won't start on 18: dump and restore it, or start with a new volume.
- **Development applies the schema with migrations.** `npm run db:migrate` replaces `npm run db:push` in the setup steps. On PostgreSQL 18, drizzle-kit's `push` reads multi-column unique constraints in the wrong column order and offers to drop and re-create the same four constraints on every run.

## 2026-10-21

**GitHub releases** (no schema change).

- **One release per version, both products in it.** Pushing a `vX.Y.Z` tag tests everything (checks, lint, unit tests, the gateway's OS matrix) and publishes a GitHub release with the hub's Docker image (`ghcr.io/anjovanov/finderella`, amd64 + arm64), a `docker-compose.yml` (hub + PostgreSQL, optional local gateway), a hub tarball for installs without Docker, and the storage gateway on its own. See `docs/releasing.md`.
- **The hub's downloads include the storage gateway**, for media on the hub's own machine: run it from the tarball's folder, or as the compose file's `local-gateway` service.
- **Always-current gateway link:** `releases/latest/download/finderella-storage-gateway.tgz`.
- **Migrations without dev tools:** `npm run db:migrate:deploy` applies them on installs made with `npm ci --omit=dev`; the Docker image runs it at every start.
- The gateway reports its real version (from its `package.json`) instead of a fixed `0.0.1`. The hub and gateway need Node.js 22 or newer.

**Spanish, and a language setting** (migration `0034_ui_language`: `profile_settings.language`, `site_settings.default_language`).

- **The app speaks English and Spanish.** Menus, buttons, settings, the player, admin pages and messages are translated; numbers, dates, times, durations and language names follow the chosen language too ("12.345 archivos", "hace 3 horas", "1h 2min", "Inglés").
- **Each profile picks its language** in Settings → Preferences → **Language**; the change applies at once, on every device that profile uses.
- **Admins set the default language** in Site settings → **Language** (English unless changed). Guests, the sign-in pages and profiles that haven't picked a language use it.
- **Watch parties mix languages:** each viewer reads "Ana paused" / "Ana ha pausado" in their own language.
- Not translated: titles, descriptions and episode names from TMDB, genre values in links, subtitle-provider error texts and admin job notes.
- Fixed a blank page after installing the translation library: no catalog was loaded, so every text rendered empty.

## 2026-10-20

**No limit on simultaneous viewers** (no schema change; `HubLimits.maxTranscodeSessions` and `maxConcurrentTransfers` removed).

- A device used to refuse a third transcode at the same time, and more than four file or segment transfers at once ("Can't play this right now · device busy"). That covers direct play, remux and transcoded segments alike. Now every viewer is served. A device asked for more transcodes than its CPU or GPU can keep up with slows down every one of them, so how many viewers a device can serve smoothly depends on its hardware.

## 2026-10-19

**Storage gateway: GPU transcoding** (migration `0033_hardware_acceleration`; additive `hwEncoder`/`hwDecoder` capability fields and `session.start.hwaccel`, `PROTOCOL_VERSION` stays 1).

- **Transcodes use the GPU when there is one.** Supported: NVIDIA (NVENC), AMD and Intel on Linux (VAAPI), AMD (AMF) and Intel (Quick Sync) on Windows, Apple Silicon and Intel Macs (VideoToolbox), and the Raspberry Pi 4's H.264 encoder. The GPU decodes the source and encodes the H.264 output; scaling and HDR tone-mapping stay on the CPU. A 4K HEVC transcode on an AMD laptop iGPU used 60 % less CPU time.
- **Nothing to configure.** At startup the gateway runs two short test encodes per GPU it finds and uses the first that produces exactly what the player expects. If none does, it transcodes on the CPU as before. On machines with two GPUs the dedicated one is preferred; `FINDERELLA_HWACCEL` / `FINDERELLA_HWACCEL_DEVICE` change that or turn the GPU off. The startup log says what was picked and why the rest weren't.
- **A system ffmpeg with GPU support beats the bundled one.** On Linux the bundled ffmpeg has no GPU encoders (the Pi 4's excepted), so GPU transcoding there needs the distro's ffmpeg and the GPU's VA-API or NVIDIA driver. See `docs/gateway-install.md` → _Hardware acceleration_.
- **A GPU that can't start a transcode never blocks playback.** If a transcode fails to start on the GPU (NVENC's session limit, a busy GPU), it runs on the CPU instead. A GPU failing partway through a film shows the usual playback error, and pressing play again starts a new transcode.
- **Raspberry Pi 5:** it has no H.264 encoder, so encoding stays on the CPU, but with Raspberry Pi OS's ffmpeg, HEVC sources are decoded in hardware.
- Admin **Devices** shows each device's encoder (GPU name or "CPU transcoding").
- **Admin switch:** Site settings → **Hardware acceleration** (on by default). Off = every device transcodes on the CPU, as before. It applies to the next transcode, with no device restart needed.

## 2026-10-17

**Storage gateway: works the same on Linux, macOS and Windows** (no schema change; `PROBE_CACHE_VERSION` 2 re-probes every file once with the new ffprobe).

- **Libraries at a drive root work.** A library at `E:\` (or `/`) used to refuse every play, subtitle and thumbnail request with "path escapes library root". UNC shares (`\\nas\media`) work too.
- **Scans of a whole drive finish properly.** `$RECYCLE.BIN`, `System Volume Information`, `lost+found` and Synology `@eaDir`/`#recycle` folders are skipped. Before, deleted videos in the recycle bin showed up in the catalog. Unreadable system folders also marked every scan incomplete, so removed files never left the library.
- **Symlinked folders and files (and Windows junctions) are scanned.** Before, they were silently ignored. Link loops are detected.
- **Transcodes no longer fill memory on Fedora, Arch/CachyOS and Debian 13**, where `/tmp` lives in RAM. In-progress transcodes now go to `~/.cache/finderella-storage-gateway/transcode/` (or `FINDERELLA_TRANSCODE_DIR`), and parts more than about 2 minutes behind the playhead are deleted as you watch. Before, a session kept the whole film until playback stopped. Converted subtitles moved to the same cache and are cleaned up after 30 days unused.
- **The right ffmpeg is picked.** The gateway used to prefer any system ffmpeg. Now it checks each candidate and takes the bundled build when the system one can't do the job: Fedora's `ffmpeg-free` has no H.264 encoder (every transcode failed), and Ubuntu 22.04's ffmpeg 4.4 broke credits detection. An ffmpeg without HDR filters now plays HDR without tone-mapping instead of failing. The startup log says which build was chosen and why.
- **Newer bundled ffprobe.** The bundled ffprobe was from 2018. It's now a 2023 build, and Linux arm64 has one too. Bundled binaries are optional, so the gateway still installs on platforms without them (it then needs a system ffmpeg).
- **Transcoding works on Windows.** ffmpeg wrote each session's first HLS file into the gateway's working folder instead of the session's own folder, so no transcode could start.
- **Seek-bar thumbnails work on Apple Silicon Macs without Homebrew.** The bundled ffprobe there (4.4) rejected the thumbnail probe.
- **Stopping the gateway stops its ffmpeg processes.** Before, a transcode kept running after the gateway exited under Task Scheduler, NSSM, pm2 or nohup. Leftover transcode folders from crashes are removed at startup. On Windows, the gateway now waits for a stopped ffmpeg to exit before deleting its files or starting the next one after a seek.
- The hub refuses relative library paths and names a new library after its last folder on Windows paths too.
- The gateway now requires Node.js 22 or newer (Node 20 reached end of life in April 2026).
- The install guide covers macOS (launchd, Full Disk Access) and Windows (Task Scheduler/NSSM, network drives). A new CI workflow runs the gateway's tests and a real-ffmpeg smoke test on Ubuntu, Fedora, Arch, Windows and macOS 15 (Intel), 26 and 27 (Apple Silicon), on Node 22 and 24.

## 2026-10-14

**Just added, New releases and the "Just Added" label** (schema: `movie.release_date`, `episode.air_date`, migration `0032_release_dates`; `METADATA_VERSION` 6 re-fetches every matched title and its seasons once).

- The home row that listed what was most recently added to the library is now called **Just added**. Before, it was titled "New releases".
- A new **New releases** row shows titles actually released in the last 12 months, newest first. Movies count by their release date, series by the air date of the newest episode in your library, so a returning show appears once its new season has been scanned. Titles without TMDB data aren't included.
- Posters and backdrops of titles added in the last 14 days carry a small **Just Added** label in the bottom-right corner, everywhere except Continue watching.

**Better TMDB matching for titles with `&` or apostrophes** (no schema change).

- A file named "Minions.Monsters" or "Minions Monsters" now matches TMDB's "Minions & Monsters", and "Dont.Look.Up" matches "Don't Look Up". Before, these titles stayed without metadata. "Refresh all metadata" had the same problem even for correctly named files, because it searches from the URL slug, which drops `&` and apostrophes.
- Titles that previously found no match are searched again once, automatically (`MATCHER_VERSION` 1).

**Recommendations** (schema: `keywords`, `tmdb_genre_ids`, `tmdb_recommendations`, `popularity`, `vote_count`, `original_language` on `movie` and `series`, migration `0031_recommendation_signals`; `METADATA_VERSION` 4 re-fetches every matched title once).

- **Top picks for you**: a personal home row for each profile, learned from what it finished, is watching, saved to its list or gave up on. Recent viewing counts more. The row mixes movies and series, never shows one franchise more than twice, and rotates a little each day. Guests and new profiles see **Popular picks** instead, ranked by rating and popularity.
- **Because you watched ‹title›**: up to two home rows built from titles similar to something the profile recently finished or got into.
- **Trending now** follows TMDB popularity, nudged by what people on this server watched in the last two weeks. Before, it was the highest-rated titles. Local plays get a small, gradually growing boost, so one person's viewing can't push a title to the top and reveal it to everyone else. Titles without TMDB data get no boost at all.
- **Better "More like this"**:
  - It uses TMDB's own recommendations, keywords, genres, people, studios and language.
  - Series get a real ranking instead of every title from their first genre.
  - Both detail pages mix movies and series, with the same kind preferred.
  - The player's sheet stays movies-only.
- New TMDB data is fetched automatically: keywords, TMDB recommendations, popularity, vote counts and original language.

## 2026-10-13

**More Like This in the movie player** (no schema change).

- Movies now have a **More Like This** button in the player's control bar, where series show **More Episodes**. It opens a row of similar movies from the library. Picking one starts it right away, in the same player and still in fullscreen, from where you left off.
- Similar movies are ranked by:
  - shared genres
  - being in the same collection (sequels first)
  - the same director
  - shared cast
  - shared studios

  Higher-rated titles win ties.

- The movie page's **More like this** row uses the same ranking. It now lists movies only, best matches first, instead of every title from the first genre.
- When a movie plays to the end, the More Like This row opens by itself.
- The button is hidden during a watch party, because a movie party stays on its title.

## 2026-10-08

**Automatic library scanning** (schema: `media_file.scan_hash`, `media_file.trickplay_at`, `site_settings.watch_libraries`, `scan_interval_hours`, `trickplay_auto`, migration `0030_library_scanning`; gateway protocol additions, no version bump).

- **New files show up by themselves.** Devices watch their library folders and rescan about 30 seconds after files stop changing. Libraries are also rescanned when their device reconnects and on a schedule (Admin → Site settings → **Library scanning**: Off / every hour / 6 h / 12 h / day, default daily), which covers network shares that don't report changes.
- **Rescans are much faster.** The device remembers each file's ffprobe results and only re-reads files whose size or modification time changed; the hub skips files whose report didn't change, and skips the follow-up work (metadata, prune, background jobs) when a scan found nothing new. Devices → ⋮ **Full rescan** re-reads every file.
- **Trickplay thumbnails are generated in the background** after scans: new files first, then a gradual backfill of files that don't have them yet, one file at a time per device. Switch: Admin → Site settings → Trickplay → **Generate in the background** (on by default). The Devices page's per-library actions are now **Regenerate trickplay thumbnails** and **Re-detect intros & credits** (normally automatic; they re-check every file of the library, e.g. after a device lost its cache or for wrong markers). Regenerating queues behind a running job instead of refusing.
- Intro & credits detection already ran after every scan; it now also runs after automatic scans.
- Safer scans: a disconnect mid-scan no longer marks unsent files as missing (the device abandons the scan), an unreadable folder no longer marks its files missing or aborts the whole walk, and scans of one device run one at a time. The library row shows **Scanning…** / **Queued**.
- The activity log only lists automatic scans that found something, and says what triggered them.
- Gateway: needs Node 20+; `FINDERELLA_WATCH=0` turns folder watching off on a device.

## 2026-10-05

**Account settings: one Save** (no schema change).

- Settings → Account is one card with the display name, email address and password. The fields are read-only until you press **Edit**; **Cancel** throws the edits away.
- A single **Save** applies everything that changed (only those fields are sent) and confirms what was updated.
- Changing the email address now also needs your current password, like changing the password. The password is checked before anything is saved, so a wrong one changes nothing.

## 2026-10-04

**Settings save as you change them** (no schema change).

- Settings → Preferences, Subtitles and Playback no longer have Save buttons: picking an option, flipping a switch or moving the subtitle position slider saves it straight away. A small "Saving… / Saved" note in each card's header confirms it, or shows why a change didn't save, and puts the control back on the saved value.
- Fix: refreshing one of these pages, or Admin → Branding, in Firefox could show unsaved picks from before the refresh instead of the saved settings.
- Without JavaScript the pages still work, with a Save button per card.

**Branding** (schema: `site_settings.app_name`, `tagline`, `accent`, `body_font`, `heading_font`, migration `0029_branding`).

- New admin page **Admin → Branding** (`/admin/branding`) to rebrand the server:
  - **Name**: replaces "Finderella" in the navbar, admin sidebar, page titles, screensaver, sign-in/sign-up/profile pages and settings copy.
  - **Tagline** (optional): shown under the name on the sign-in and create-account pages.
  - **Accent colour**: eight curated presets (teal, blue, indigo, violet, rose, orange, amber, green), each tuned separately for the light and the dark theme.
  - **Body and heading fonts**: a curated list of self-hosted fonts (11 sans-serif, plus Playfair Display, Fraunces and Cinzel for headings).
- A live preview shows the unsaved choices in both themes. Saving restyles the app straight away; **Reset to defaults** brings back Finderella, teal and Figtree.
- The defaults look exactly as before, except the admin sidebar's active-item accent in the dark theme, which was a leftover violet and is now the accent colour.

**TMDB key in the admin dashboard** (schema: table `metadata_settings`, migration `0028_metadata_settings`).

- The TMDB API key can now be entered in Admin → Site settings → **Metadata**, like the subtitle provider keys. Either a v3 API key or a v4 API Read Access Token works.
- A key is checked with TMDB before it's saved, so a typo is reported instead of quietly stopping metadata. Saving a working key fetches metadata for titles that were still waiting.
- **Test connection** checks the key in use. The card says whether that key was saved here or comes from `TMDB_API_KEY` in `.env`; a saved key wins, and removing it falls back to `.env`. Only the last four characters of a saved key are ever shown.

**Profile statistics** (schema: index `play_history_profile_started_idx`, migration `0027_play_history_profile_idx`).

- New profile settings section **Statistics** (`/settings/statistics`) with a viewer's own watch statistics, a lighter version of Admin → Statistics. Everything is for the profile you're watching as.
  - **Watch time** for the last 24 hours, 7 days, 30 days and all time, each with its number of plays, and how many movies and episodes the profile has finished (titles marked as watched count).
  - **Activity** for the last 7 / 30 / 90 days or year: most watched movies and shows, and plays or watch time per day, by day of week and by hour of day.
  - Days and hours follow your browser's time zone. A profile that hasn't watched anything sees a short empty state instead.
- Fix: the settings pages no longer scroll sideways on phones (the section menu's row of pills widened the whole page instead of scrolling on its own).
- The "By hour of day" charts (here and in Admin → Statistics → Graphs) hide hour labels that would overlap on narrow screens.

**Security fix: admin page data** (no schema change).

- Signed-in non-admins could read the data of most admin pages through their `__data.json` URL, e.g. `/admin/statistics/users/__data.json` (every account's email and viewing totals) and `/admin/devices/__data.json` (pending gateway pairing codes). The browser showed the 403 page, but the data still came along because page loads run next to the admin layout's check. The hook now refuses non-admin data requests under `/admin` too; a non-admin following a link there still sees the app's 403 page.

## 2026-10-03

**Account limits** (schema: `site_settings.max_sessions_per_account`, `site_settings.max_profiles_per_account`, migration `0026_account_limits`).

- New **Account limits** card in Admin → Site settings, with two limits that apply to every account, administrators included:
  - **Signed-in devices per account** (default: unlimited). When an account signs in on one device too many, the device it used longest ago is signed out automatically, so nobody is locked out. Lowering the limit doesn't sign anyone out right away; the account is brought down to it at its next sign-in. **Settings → Devices** tells users the limit.
  - **Profiles per account** (default: 5, the old fixed cap). Admins can raise it, lower it or turn it off. An account over a lowered limit keeps all its profiles but can't add more.
- Each limit is a switch (off = unlimited) and a number from 1 to 99.

**Signed-in devices** (schema: `session.last_active_at`, migration `0025_session_last_active`).

- New account settings section **Devices** (`/settings/devices`) lists every browser and device your account is signed in on, as "Chrome on Windows", "Safari on iOS" and so on, with when each was last used ("Last used 3 hours ago"). The one you're using is marked **This device**.
- Each device shows its OS logo with the browser's logo in the corner (e.g. Linux + Firefox), in the text colour. Devices without a matching logo show a phone/computer/TV icon and a generic browser icon.
- **Sign out** next to a device ends that session; it has to sign in again. **Sign out all other devices** does it for every device except this one, after a confirmation.
- "Last used" is accurate to about 5 minutes: a new server-only session field, `lastActiveAt`, is stamped by the auth hook at most every 5 minutes per session. Only browser, OS and that time are shown, never IP addresses.
- Fix: signing in or registering through the `/login` and `/register` pages now records the browser's user agent and IP on the session; they were saved empty, so those devices showed as "Unknown device". Sessions that are already signed in get their user agent filled in on their next request.

## 2026-10-02

**Series page: mark episodes watched, episode ratings** (schema: `episode.rating`, migration `0024_episode_rating`; `METADATA_VERSION` 3).

- The series page no longer has a **Mark as watched** button for the whole series. Each episode card has a ⋮ menu (top left, shown on hover and always on touch screens) with **Mark as watched** for that episode, which reads "Watched" once it is. Marking an episode counts as having just finished it, so Play/Resume and Continue watching move on to the next episode. `POST /api/progress/watched` now takes `{ kind: 'movie', slug }` or `{ kind: 'series', slug, episodeSlug }`. Movies keep their button.
- Episode cards show their TMDB rating top right, like poster cards. It comes from the season details (`vote_average`; no rating while nobody has voted). The `METADATA_VERSION` bump re-fetches already matched series, seasons included, on the next pass.

**Continue watching plays series episodes** (no schema change).

- On the home page, a series tile in **Continue watching** shows its episode ("S2E4 · Episode title") with that episode's progress bar, and clicking it opens the player for that episode instead of the series page. Movie tiles still open the movie's page, and the series page's Play/Resume is unchanged.
- The tile's star rating is that episode's TMDB rating, not the series'. An episode without a rating shows no badge.
- Finishing an episode keeps the series in the row, now pointing at the next episode with no progress bar. A series leaves the row once its last episode is finished or you remove it with ⋮.
- The tile's episode is the one the series page's Resume button would play (`continueTarget` in `src/lib/data/episodes.ts`, tested); `continueWatching` now takes the profile's progress overlay.

**Admin users and user statistics** (no schema change).

- `/admin/users`: the ⋮ menu has **Change password…**, a dialog that sets a new password through Better Auth's `setUserPassword` and by default also signs the user out everywhere (`revokeUserSessions`). It isn't offered for your own account, which goes through `/settings/account`. The same menu has **Watch statistics**, which opens `/admin/statistics/users/<id>` and is available on every row, your own included. The User column shows how many profiles each account has.
- `/admin/statistics/users/<id>`: **Recent history** is paginated at 15 plays per page (`?page=`, `USER_HISTORY_PAGE_SIZE`; `history()` now takes an optional `perPage`).

## 2026-10-01

**Watch together** (no schema change). Watch a movie or series with people who aren't in the same room. Start a party with **Watch together** on a title's page or in the player's top bar, then share the link it shows. Anyone with an account on the server can join with it.

- **Shared playback:** anyone in the party can play, pause or seek, and it happens for everyone. When someone jumps or presses play, the group waits a moment until everyone's video has loaded that spot ("Waiting for Ana…"), then starts together. Someone whose connection stalls holds the group briefly, but never for more than about 10 seconds. Small drift is corrected by speeding up or slowing down playback by 5 %, so nobody sees a jump.
- **Series:** the next episode (autoplay, **Next episode**, the credits countdown or the episodes panel) moves the whole party.
- **People:** avatars of who's watching sit in the top bar. The ⋮ menu lists them; the host (whoever started the party) can remove someone or end the party for everyone, and anyone can leave and keep watching on their own. Reloading the page rejoins silently.
- **Chat and reactions:** a chat panel (also showing who paused, skipped or joined) and emoji reactions that float over the video. Both work in fullscreen.
- **Each viewer keeps their own stream:** quality, audio track and subtitles are personal, and so are progress and history. A party of three watching a transcoded title therefore uses three transcodes on the device.
- In a party, "skip intros automatically" becomes the Skip button (pressing it skips for everyone), and "Still watching?" is off.

A party ends when its last viewer leaves: right away for Back, **Leave party** or navigating elsewhere, and 15 seconds after closing the tab (a reload within that time rejoins it). Its link then shows "This watch party has ended".

Parties live in the hub's memory: restarting the server ends them, and everyone keeps watching on their own.

## 2026-09-30

**Browser remux** (migration `0023`: the `playback_mode` enum gains `remux`; `site_settings.remux_enabled`). MKVs (and other files the browser can decode but not open) no longer have to be transcoded on the device. The viewer's browser reads the original file, re-wraps it into fragmented MP4 itself ([Mediabunny](https://mediabunny.dev)) and plays it through Media Source Extensions.

- **What it gets you:** original quality, HDR kept, near-instant start and seeking, and no work for the device (devices without ffmpeg can now play MKVs).
- **Audio:** played as-is when the browser supports it. AC-3 and E-AC-3 are decoded in the browser (WebAssembly) and converted to stereo Opus or AAC, at the same loudness as a transcode (the stream's own downmix levels are honoured, as ffmpeg does). Viewers whose audio setting resolves to 5.1 (Auto on a surround system, or Surround) keep 5.1: the browser converts to 5.1 Opus when it can, and when it can't, the file is transcoded on the device as before (which outputs 5.1) rather than remuxed in stereo. Copied audio passes through untouched, as in direct play. Any audio track can be chosen without transcoding; direct play is limited to the first one.
- **When:** only at Original quality, and only when the browser reports it can decode the video (H.264, HEVC, VP9, AV1) and play or convert the audio. The browser checks the exact codec again when it opens the file. If it can't play it after all (10-bit HEVC without hardware support, a decode error), the page restarts at the same position as a transcode. DTS and TrueHD still transcode, and so do quality rungs below Original.
- **Admin:** a **Browser remux** switch under Site settings (on by default) turns it off hub-wide. The activity monitor, Now playing and History label these streams **Remux**. The "Direct play vs transcode" graph counts them as not transcoded.

## 2026-09-29

**Skip intro & Skip credits** (migration `0022`: new table `media_marker`; `media_file.chapters`, `markers_version`, `markers_analyzed_at`, `markers_error`; `site_settings.markers_enabled`; `profile_settings.skip_intro` / `skip_credits`). The player shows **Skip intro** while an intro plays and, when the credits start, **Next episode** (series, with a 10-second countdown that moves on when autoplay is on, and **Watch credits** to stay) or **Skip credits** (movies, or credits followed by a scene). `s` presses the button.

- **How intros and credits are found:**
  - Chapters named Intro/Opening/OP or Credits/Ending/ED/Outro are used as they are, straight from the scan.
  - Series: the device holding the files fingerprints the first ~10 minutes and the last ~6 minutes of every episode's audio. The hub compares each episode with up to four others of the season; a stretch at least two of them share is the intro (or the closing theme). Cold opens are fine, and a recap only one other episode shares is ignored.
  - Rolling credits on black are found from the last minutes' keyframes (movies, and series whose endings differ). These are less certain, so they only ever get a button.
- **When:** after every scan, when a device connects, and from **Detect intros & credits** in a library's menu on the Devices page (with a progress card and activity-log entries). The device's results are cached, so re-checking a season when a new episode arrives is quick. About 2–3 seconds per episode on a desktop.
- **Settings:** each profile chooses, for intros and for credits: show a skip button (default), skip automatically, or off (Settings → Playback). Automatic skips only act on chapters and audio matches, offer "Watch intro" to undo, and never end a movie. Admins can turn the feature off under Site settings. A device can opt out with `FINDERELLA_MARKERS=0`.

Devices need the updated storage gateway to analyse files; until they're updated, their files wait (chapters still work).

**Devices page** (no schema change). The unused pairing codes now sit right under the devices, followed by the intro & credits and thumbnail job cards, then the activity log. The activity log shows 15 entries per page (was 20).

**Site settings** (no schema change). The page now uses the same width as the other admin pages, with the cards in two columns under Access. **Remove titles without files** asks in a dialog (it used the browser's confirm box), and results and errors show as alerts at the top of the page.

**Admin navigation and Subtitles page** (no schema change). The sidebar item **Devices** is now **Devices & Libraries** (so is the breadcrumb). The Subtitles page's **Recent activity** table pages through the whole download log, 15 rows per page (it showed only the latest 50 before).

## 2026-09-28

**Profiles** (migrations `0020` + `0021`: new tables `profile` and `profile_settings`, which replaces `user_settings`; `watch_progress` and `watchlist` are keyed by `profile_id` instead of `user_id`; `play_history.profile_id` / `profile_name`, `playback_session.profile_id` and Better Auth's `session.active_profile_id`). An account can have up to **5 profiles**, each with a name, colour and icon.

- **Per profile:** watch progress, Continue watching, the watchlist, "Mark as watched", and every setting under Preferences, Subtitles and Playback (including the theme).
- **Per account:** name, email, password and role. **Settings → Profile** was renamed **Settings → Account** (`/settings/account`). `/settings/profile` no longer exists and returns 404.
- **Who's watching?** After signing in, an account with 2 or more profiles picks one at `/profiles`. An account with one profile goes straight in. The choice is remembered for that sign-in on that device.
- **Switching:** from the avatar menu (the other profiles, then **Manage profiles**) or the mobile menu, or on `/profiles`. The current page reloads as the new profile.
- **Managing profiles** happens on `/profiles` too: **Edit** switches the picker into edit mode (**Done** leaves it), with a pencil on each profile. Choose a profile to edit its name, colour (12 to choose from) or icon (20, or the name's initial), or delete it from the same dialog. **Add profile** is always there while the account has fewer than 5. The avatar menu's **Manage profiles** opens `/profiles?manage`. The main profile can't be deleted. Deleting a profile also deletes its progress, watchlist and settings. Its plays stay in the statistics under the profile's name.
- **Admin statistics:** Activity, Now playing, Recently watched and History show the profile after the user's name when it differs from the account name. Two profiles of one account watching the same title count as two plays.

Existing accounts get a main profile named after the account. It keeps all existing progress, watchlist, settings and history.

Better Auth's multiSession plugin wasn't used. It keeps several separate accounts signed in within one browser, each with its own password, while profiles live under one sign-in. The active profile is a Better Auth **session additional field** (`activeProfileId`). The server writes it and clients can't set it.

**Categories rework: genres, collections, networks & studios** (migration `0019`: new tables `collection` and `studio`; `movie.studios`, `movie.collection_id`, `movie.metadata_version`, `series.studios`, `series.metadata_version`). `/categories` no longer shows a carousel row per genre. It now has three tile grids, and each tile opens `/categories/<genres|collections|networks>/<slug>`: the library grid with a Movies/Series filter, genre filter and sort.

- **Genres:** backdrop tiles. Each tile uses the top-rated artwork in the genre that another tile isn't already using.
- **Collections:** TMDB `belongs_to_collection` (Harry Potter, Avatar…). A collection shows once **2 or more** of its movies are in the library, and its page sorts in release order.
- **Networks & Studios:** TMDB `networks` for series and `production_companies` for movies. Streaming brands merge across both lists, so HBO, HBO Max, Max and HBO Films are all **HBO**; the list lives in `studioBrand` in `metadata/map.ts`. A tile needs **2 or more** titles. Logos are drawn in a single colour so dark TMDB logos stay visible in both themes.

No extra TMDB requests: these fields come with the details calls enrichment already makes. Existing titles backfill automatically. Matched titles below the new `METADATA_VERSION` (2) are re-fetched by their stored `tmdb_id` on the next enrichment pass, without a re-search, and series skip their seasons. Pruning also removes collection and studio rows no title references.

## 2026-09-25

**Devices activity log** (migration `0018`: new table `device_event`). The Devices page has an **Activity log** at the bottom. It lists, newest first, 20 per page:

- a device paired, renamed or revoked
- a library added or removed
- a scan started (on a rescan or a new library) and finished (files found, errors, how long it took)
- a thumbnail run started and finished (generated, already had them, failed, stopped early, how long it took)

Each entry shows the device, the library, details, and the admin who did it ("Automatic" for things the device or server did). Entries keep the device, library and admin names after those are removed.

Also fixed: revoking a device used to make its pairing code usable again until it expired. Revoking now deletes the code.

**Users and Subtitles admin pages** (no schema change). Both pages now use the full width. Every admin page does except Site settings.

- **Users:**
  - **Create account** is a button above the table on the right. It opens a dialog, like Pair a device.
  - Each row shows an avatar, name, email, role, status and join date.
  - Actions are in a ⋮ menu: Make admin / Make user, Ban…, Unban, Delete account…
  - Ban (with an optional reason) and Delete use dialogs instead of browser prompts.
  - Errors and "Created an account for …" appear at the top of the page.
- **Subtitles:**
  - Each provider is its own panel with a status badge and what it covers.
  - The "Remove …" boxes are real checkboxes.
  - Test results list per provider with icons.
  - Download settings and Bulk download sit side by side. Bulk download has a progress bar, a stats grid and an alert for paused providers.
  - Recent activity is a proper table with status badges.

**Admin overview dashboard** (`/admin`, no schema change). The Overview page is now full width and shows:

- six count tiles that link to their pages: watching now, devices online, movies, series, media files and users
- **Now playing**, refreshed every 10 seconds
- **Recently watched**
- a **Devices** summary with status and file counts
- **Last 7 days**: plays, watch time, viewers and the share transcoded
- **Recently added**, as a poster grid with one entry per movie or series ("5 new episodes")

The Devices page also uses the full width now.

## 2026-09-24

**Devices page redesign** (`/admin/devices`, no schema change). The page now uses the same shadcn components as the other admin pages:

- A summary line under the heading (devices, online, libraries, files). **Pair a device** moved to a button in the header, or the empty-state call to action.
- Pairing happens in a dialog. The code is shown as eight separate key-style tiles. There's a copy button, an expiry bar, and copyable `pair` / `connect` commands. The dialog notices when a device uses the code.
- Each device is a card:
  - a live status light, "last seen" in relative time, and the pairing date
  - the gateway version as a small badge between the status and the pairing date
  - a ⋮ menu with Rename, Add library and Revoke
- Each library is a row with a Movies/Series icon, its path, file count and last scan. **Rescan** stays visible; **Generate thumbnails** (with the reason it's unavailable) and **Remove library** are in a ⋮ menu.
- Rename and Add library are dialogs. Add library has a proper Movies/Series select. Revoke and Remove use confirmation dialogs instead of browser prompts. Errors show inside the dialog, and page-level errors appear at the top.
- The thumbnail job card has a progress bar and a stats grid.

**Admin statistics** (migration `0017`: new tables `play_history` and `user_activity`; `playback_session.history_id` and `stop_reason`). A new **Statistics** page in the admin dashboard, similar to Tautulli. It has five sections:

- **Activity** shows everything playing right now, refreshed every 5 seconds. For each stream it shows:
  - who is watching, and on what browser, operating system and kind of device
  - where they are in the title, and whether it is playing, paused or buffering
  - direct play or transcode (with the quality and output resolution)
  - the source file's resolution, codec and bitrate
  - the audio track and subtitles in use
  - which device is serving it, and live bandwidth

  **Stop stream** ends a stream; the viewer's player shows "Playback was stopped by an administrator." Below the streams are totals for the chosen period (plays, watch time, viewers, share transcoded) and lists of the most watched movies and shows, the most active users and the most used platforms.

- **History** lists every play. You can filter it by user (or guests), by movies or episodes, and by period. Each row shows platform, direct play or transcode, start and stop times, time paused, time actually watched, how far into the title it got, and data sent.
- **Graphs** switch between 7 days, 30 days, 90 days and 1 year, and between counting plays and watch time. They show plays per day (movies and episodes), direct play vs transcode per day, day of the week, hour of the day, top platforms and top users. Days and hours follow your browser's time zone.
- **Users** lists every account with Last seen, Last played, Last platform, total plays and total watch time; the table is sortable. Each user has a page with watch time for the last 24 hours, 7 days, 30 days and all time, the platforms they use, and their recent history.
- **Libraries** shows, per library: the device and whether it's online, titles, seasons and episodes, files, total size, total runtime, last scan, plays and last played. It also breaks files down by resolution, video codec, container and audio codec (for all libraries or one), and lists recently added files.

How plays are counted:

- A "play" is one viewing. Changing quality or audio track, or reloading the page, within 10 minutes continues the same play instead of starting a new one.
- Plays with less than 30 seconds of watch time are not recorded.
- Watch time only counts time spent playing, not time paused.
- IP addresses are not recorded.
- History starts with this version; earlier viewing isn't imported.
- Pausing no longer ends a playback session after about a minute, because the player now checks in every 10 seconds while the page is open. A paused transcode still can't resume after about 2 minutes, because the device stops the transcoder on its own (unchanged).

**Player tweaks**:

- The Quality menu shows **direct play** / **transcoded** on the quality that is actually playing. Before, the tag always sat on the Original row, even while 720p (for example) was playing. The Original row still shows the file's own resolution.
- Changing quality, switching the audio track or moving to the next episode no longer exits fullscreen. Leaving the player (Back, "Back to browse") still does.
- No page scrollbar flashes up while the player shows "Preparing playback…" (after a quality or audio change, or between episodes).
- Larger back button, title and **Next episode** button in the player's top bar.
- Movies show their release year next to the title in the player's top bar.

**Maximum audio channels** (migration `0016`: `user_settings.audio_channels`) — **Settings → Playback → Audio** gains a _Maximum audio channels_ choice: **Auto** (the default), **Mono**, **Stereo** (how every title played until now) or **5.1 surround**. Existing accounts and guests start on Auto. On headphones, laptops and phones it plays exactly like Stereo; only devices that report a 5.1 or larger output get surround.

- **5.1 surround**: titles converted for streaming keep their surround soundtrack (AAC 5.1 at twice the stereo bitrate; 7.1 comes out as 5.1). Before, every converted title was mixed down to stereo. Titles that play directly were never mixed down, and still aren't.
- **Mono**: everything plays through every speaker, for one earbud or hearing on one side. Converted titles are encoded mono. Titles that play directly are mixed down in the browser, so they never have to be converted just for this. Volume and mute work as usual.
- **Auto** asks the browser how many speakers the output device has: 5.1 or more means surround, anything else stereo. It never picks mono. It asks again after audio devices are plugged in or removed. The settings page says what Auto means on the device you're using.
- Surround (explicit or Auto) is requested only when the browser says it can decode 5.1 audio; otherwise titles play in stereo, and the settings page says so.

Surround and mono conversion need the **updated storage gateway** on each device. Older gateways ignore the setting and keep converting to stereo, although mono still applies to titles that play directly.

## 2026-09-23

**More playback settings** (migration `0015`: `user_settings.autoplay_next`, `still_watching_enabled`, `still_watching_episodes`, `still_watching_minutes`) — **Settings → Playback** now has three cards:

- **Audio**: the "File's default" choice is now called **Original language** (it plays the track the file marks as its default, which is usually the original).
- **Series**: **Play next episode automatically** (on by default). It's the same setting as the player's Autoplay switch, now stored on the account so it follows you between devices (guests keep it per browser).
- **Still watching?** (off by default): pauses playback and asks before carrying on — for series after 2–6 episodes in a row that played automatically, for movies after 1–4 hours of playback — whenever there has been no click, tap or key press in the player. Playback only resumes when you press **Continue watching**; **Back to browse** leaves the player.

**Light theme and screensaver** (migration `0014`: `user_settings.theme`, `screensaver_enabled`, `screensaver_kind`, `screensaver_seconds`) — a new **Settings → Preferences** section:

- **Appearance**: Dark (the default) or Light. The light theme uses the same teal accent on a near-white page; the choice applies at once, is stored on the account (so it follows you to other devices) and is rendered by the server, so pages never flash the wrong theme. The video player, trailers and the screensaver stay dark in both themes.
- **Screensaver** (off by default): after 30 seconds to 30 minutes without mouse, keyboard or touch input, show either a slideshow of your library's movie and series artwork (slow pan, title and year) or the Finderella logo, which moves around the screen. It never covers the player or a playing trailer, and any input brings you back without clicking whatever was underneath. A **Preview** button shows it on demand.

## 2026-09-22

**File details on detail pages** — hovering (or tapping, on phones) the resolution badge on a movie page, or the ⓘ next to an episode's runtime on a series page, shows the file's format: video codec and frame size ("H.265 (HEVC) · 1920×1080"), the default audio track with its language, codec and channel layout ("English · Dolby Digital Plus (E-AC-3) 5.1 · +2 more" when the file has others — the player's Audio menu lists them all), and the container, size and bitrate ("MKV · 14.2 GB · 18.3 Mb/s"). Files scanned before audio-track discovery show just the first track's codec until their library is rescanned by an updated gateway.

**Audio tracks** (migration `0013`: `media_audio`, `user_settings.audio_language`) — titles with several audio tracks (dubs, original language, commentary, audio description) now list them in the player: the subtitles button becomes **Audio & subtitles** and opens a two-column menu (Audio | Subtitles; stacked on phones), with labels like "English (5.1)", "Japanese (Stereo)" and "English – Commentary". Picking a track restarts playback at the same position with that track; files that could play directly switch to transcoding when a track other than the first is chosen (browsers can't switch audio tracks of a directly played file). The choice is remembered as a language — on the account for signed-in viewers (and editable under the new **Settings → Playback** "Preferred audio language": File's default or any language), in the browser for guests — so the next episode starts in the same language, falling back to the file's default track. Tracks are discovered when a library is scanned: **update the storage gateway on each device and rescan** before they appear; older gateways keep working with the first audio track as before.

**Settings split into sections** — `/settings` now has a menu (a column on the left, a row of pills on phones) and one page per section: **Profile** (`/settings/profile`: display name, email address, password) and **Subtitles** (`/settings/subtitles`: preferred language and how subtitles look). Opening `/settings` lands on Profile, so the navbar's Settings links are unchanged. Each section is its own route with its own form actions, which leaves room for more (playback defaults) without growing one long page.

## 2026-09-13

**Seek-bar thumbnails (trickplay)** — hovering the player's progress bar now shows a still of the scene under the pointer, above the time pill, for movies and episodes. The device holding the file renders 10×10 JPEG sprite sheets (one 400 px tile every 15 s, keyframe-only decode at low CPU priority, HDR tone-mapped) the first time a title is played and keeps them under its cache dir (`~/.cache/finderella-storage-gateway/trickplay/`, keyed by path + size + mtime), so previews appear progressively during that first viewing and instantly afterwards. The hub synthesizes the WebVTT thumbnail track from the sheet layout the device reports (like the HLS playlist) and proxies sheets under `/api/stream/<session>/trickplay/`, with browser caching. Admin → Devices gains a per-library **Generate thumbnails** job (progress card, Stop) that renders every file up front; on-demand jobs run in their own lane so a first play never waits behind it. Admin → Site settings gains a **Trickplay** switch (migration `0012`, `site_settings.trickplay_enabled`) that turns the feature off hub-wide; a single device can still opt out with `FINDERELLA_TRICKPLAY=0`. Needs the updated gateway (`trickplay` capability); old gateways simply show no previews. Also fixes the hover time pill sitting half its width left of the pointer.

**Instant, typo-tolerant search** — the navbar search now shows results as you type: a dropdown with poster, year and a Movie/Series badge per row, keyboard navigation, and a "See all results" row (or Enter) that opens the new `/search` page with the full ranked grid. Matching is powered by an in-memory MiniSearch index over titles, years, cast/crew, taglines and synopses, so partial words (`inc`), misspellings (`incepton`) and accents (`amelie` → Amélie) all find their title, and a movie and a series sharing a name are both listed. The index rebuilds itself after scans, prunes and metadata refreshes. The library pages no longer filter by the URL's `?q=`; their genre and sort filters are unchanged.

**Hardened subtitle downloads** — every provider download is fetched only over HTTPS from that provider's own hosts (redirects re-checked hop by hop), capped at 2 MB, checked to actually be a subtitle file (HTML error pages and binaries are rejected), stripped of WebVTT style blocks and control characters, and unzipped without ever inflating oversized archive entries. The gateway refuses to write over symlinks or into symlinked folders, and each account is limited to 20 player downloads per 10 minutes so shared provider quotas can't be drained.

**Better subtitle matching** (migration `0011`) — OpenSubtitles searches now send the file's moviehash (computed once from the file's first and last 64 KB and stored), so subtitles uploaded against the exact same encode rank first and show as "exact file match" in the player; otherwise results that share the file's release group and source (WEB-DL, BluRay, …) rank next and show "same release". Bulk and automatic downloads use the same order.

**Two more subtitle providers** (migration `0010`) — **Gestdown (Addic7ed & SuperSubtitles)** (TV shows only, no account; an opt-in switch on Admin → Subtitles) and **Titlovi.com** (Serbian in both scripts, Croatian, Bosnian, Slovenian, Macedonian and English; a free titlovi.com account). Both feed the same player search, bulk and auto downloads. Downloads from every provider are now converted to UTF-8 before they're saved, so accented and Cyrillic text renders correctly whatever code page the provider used.

**Subtitle downloads from OpenSubtitles.com and Subdl** (migration `0009`) — for titles that ship without subtitles. Administrators configure the providers on the new **Admin → Subtitles** page (OpenSubtitles API key plus an optional account login for a larger daily quota; Subdl API key; a Test connection button), choose the languages to fetch, and can run a **bulk download** over the whole library (movies, series or both, with live progress, a Stop button and a log; titles searched without a result are skipped for a week) or switch on **auto-download for new titles** after each scan. In the player, the Subtitles menu gains **Find subtitles…** for signed-in viewers: pick a language, browse ranked results (provider, SDH/forced, trusted, AI/machine-translated badges, download counts, uploader) and download one — it's saved next to the video on the device as `<video name>.<lang>.srt`, appears in the menu immediately and is kept by rescans. The gateway gained a `subtitle.put` message for this (update it; older gateways are refused with a readable message).

**Subtitle settings on `/settings`** (migration `0008`: `user_settings`) — a Subtitles card with the preferred language (Off or any of ~50 languages), text size, text color, a text-background switch (the dark box behind the text; off keeps a shadow for legibility), a vertical-position slider (0–12 lines above the bottom edge) and font (sans-serif / serif / monospace / casual), with a live preview that is a 16:9 scale model of the player (text is the same fraction of the height, position moves in cue lines). Text sizes are fractions of the player height (3–6.8 %), so Small is readable and Extra large is large. Picking a track whose language the file doesn't name ("Track 1") shows it for that session without changing the preferred language. The player styles cues accordingly and turns the preferred language on when the title has it (falling back to the file's default track); choosing a language from the player's menu updates the account preference, so it follows you to other devices. Guests keep the per-browser memory.

**Subtitles** — the player's Subtitles button (right cluster; `c` toggles) lists every track the scan found for the file plus Off; English subtitles are on by default whenever a title has them; the chosen language (or off) is remembered per browser and re-applied on the next episode, after a quality change, and on other titles (falling back to the container's default track when there's no English and nothing remembered). Cues sit a couple of lines above the bottom edge, clear of the control bar, in every browser. Tracks come from two places, both found at scan time and stored in the new `media_subtitle` table (migration `0007`): **sidecar files** (`.srt`, `.vtt`, `.ass`, `.ssa`) next to the video or in a `Subs`/`Subtitles` folder — matched by name (`Movie.en.srt`, `Show.S01E01.eng.forced.srt`), by `Subs/<video name>/` folder, or wholesale when the video is alone in its folder, with the language and forced/SDH flags read from the file name (`2_English`, `SDH.eng.HI`, `Canadian.fre`) — and **text tracks embedded in MKV/MP4** (SubRip, ASS/SSA, WebVTT, mov_text). Bitmap subtitles (Blu-ray PGS, DVD VobSub) are skipped: they'd need OCR. Browsers only render WebVTT, so the gateway converts on demand (SRT in-process with a Windows-1252 fallback for non-UTF-8 files, ASS and embedded tracks through ffmpeg) and caches the result; an embedded track is streamed while ffmpeg is still reading the container, and re-served instantly afterwards. Existing gateways keep working but need the new build to report and serve subtitles. Per-account subtitle defaults on `/settings` are a later step.

**Movie page resume label reads as elapsed time** — the Play button now says **Resume at 15m 25s** (hours/minutes/seconds units) instead of the clock-style `15:25`, which looked like a time of day to start playing at. The "1h 2m watched · 2h 15m left" / "Watched" line under the poster is gone; only the progress line remains. (`formatDurationUnits` replaces `formatClock`/`formatDurationShort` in `src/lib/data/time.ts`.)

**Smoother artwork loading** — posters, backdrops, episode stills and cast headshots no longer paint progressively (the blurry/white first pass of TMDB's progressive JPEGs over the old gradient). Every artwork box is now a flat gray placeholder with the title and year centered in it until the image has fully arrived, then the image fades in over 100 ms (`LoadedImage`, `src/lib/components/media/loaded-image.svelte`). Titles without any artwork keep the gray box permanently; the per-title hue-gradient art is retired (the hues stay in the database).

## 2026-09-12

**Watchlist, Continue-watching dismissal, Mark as watched** (migration `0006`: `watchlist` table, `watch_progress.dismissed_at`) — for signed-in viewers:

- **Watchlist**: every poster/backdrop card has a ⋮ button in its top-left corner (visible on hover/focus, always on touch screens) with **Add to Watchlist** / **Add Show to Watchlist** (and the matching Remove). Detail pages get a **Watchlist** / **In watchlist** toggle next to Play. The new **`/watchlist`** page is a library grid (genre filter, search, sorts) that defaults to **Recently added**, and the navbar has a **Watchlist** link left of the avatar (also in the mobile sheet). Membership rides on the same per-viewer overlay as watch progress (`applyProgress` stamps `inWatchlist`), so no loader had to change. Guests never see the menu or the buttons; `/watchlist` needs an account even in guest mode.
- **Remove from Continue watching**: the ⋮ menu on the home row's cards hides a title from that row without touching its progress (bars and resume positions stay); playing it again brings it back. For a series, every episode row is dismissed at once.
- **Mark as watched**: a button on movie and series pages that writes a finished position for the movie (file duration, else runtime) or for every episode of the show. It is one-way — the button turns into a disabled **Watched** once everything is at 100 %. For a series the last episode is stamped as the most recent one, so the hero's Play button reads "Play" instead of "Resume S1E1".

**Movie pages show where you left off** — a progress line and "1h 2m watched · 2h 15m left" under the poster (or "Watched"), and the Play button reads **Resume at 1:02:03**.

**Movie pages show the source resolution** — a `1080p` / `4K` / `720p` … pill among the meta pills, derived from the tallest active file's probed width (the same `resolutionLabel` the player's quality menu uses). Series pages don't show one.

**Bigger Play/Resume button** on detail pages: the primary action now sits on its own line at `h-14` with a larger label and icon, with Watchlist / Mark as watched / Watch trailer as a row of secondary buttons underneath.

## 2026-09-10

**Public access (guest mode)** — a second switch under Admin → Site settings, **Require an account to access** (on by default), next to **Allow visitors to register**; the two are independent. When it is off, visitors browse and watch without signing in: the navbar shows a single **Sign in** button, `/settings`, `/logout` and `/admin` still require an account, guest playback sessions are stored with a `NULL` owner (migration `0005`), no watch history or resume positions are kept, and signing out lands on the home page instead of `/login`. Unauthenticated `/api/*` calls now get a readable `401` body instead of a redirect into the login page's HTML. The settings row is cached in-process for 5 s (cleared on update) because the auth hook reads it on every anonymous request.

**Accounts & admin dashboard** — the hub now has two kinds of users:

- **Roles** via the Better Auth `admin()` plugin (`user.role`, `banned`, …; migration `0004`). The first account created on an empty hub is the administrator; everyone after that is a normal user who can only sign in and watch. Existing installs get their oldest account promoted at boot (`ensureAdminExists`) so nobody is locked out.
- **`/admin/*`** replaces `/settings/devices`: a shadcn-svelte sidebar layout (no horizontal navbar) with **Overview** (device/library/title/user counts), **Devices** (the old page, minus catalog/metadata housekeeping), **Users** (list, create, promote/demote, ban/unban, delete — you can't change your own role or remove the last admin; deleting a user hands their paired devices to you first, since `gateway.paired_by_user_id` has no cascade) and **Site settings** (an "Open registration" switch backed by the new `site_settings` table, plus the catalog prune and TMDB refresh that used to live on the devices page). Non-admins get a 403 page; non-GET requests under `/admin` are refused in `hooks.server.ts`.
- **`/login` and `/register`** are separate pages built on the shadcn-svelte `login-01` / `signup-01` blocks. The navbar no longer renders when logged out. Closed registration is enforced inside Better Auth (`hooks.before` on `/sign-up/email`), so the raw `/api/auth/sign-up/email` endpoint is covered too; it stays open while the hub has no users.
- **Navbar user menu**: avatar dropdown, pinned to the far right, with **Settings**, **Admin dashboard** (admins only) and **Sign out** (`POST /logout`); the gear icon is gone.
- **`/settings`** for every signed-in user: display name, email address (updated directly — the hub sends no verification mail) and password (current password required; other sessions are revoked). Sign-up now asks only for email + password (the display name starts as the mailbox part), and password fields everywhere have a show/hide toggle (`src/lib/components/password-input.svelte`; the eye/eye-off swap is an `{#if}` because `HugeiconsIcon` ignores `icon` prop changes after mount). The admin sidebar has no sign-out (use the navbar menu) and its collapse button sits flush against the sidebar. Form labels sit closer to their inputs (`Field` gap 3 → 2). The empty-library hint on Home points admins to Admin → Devices and tells everyone else to ask an administrator.

## 2026-09-04

**Catalog / metadata** — fixes found with the `test/finderella-storage` sample library (three of four shows were wrong):

- Parser: single-episode release folders (`American Horror Story S12E02 Rockabye REPACK 1080p …/`) no longer become the show title — the folder name is cut at the episode marker like it already was at season-pack markers. A year in the filename prefix (`Invincible.2021.S04E01`) is used when the show folder has none.
- TMDB matching never accepts a year-only hit any more: `Silo` (mtime year 2026) had matched _Love of Silom_ and `Invincible` had matched _BAKI-DOU: The Invincible Samurai_. A candidate needs a title match; the year is a bonus. Original titles that normalize to nothing (Thai, Japanese, …) are ignored — an empty string was a "prefix" of every query, which is how those two slipped through. When the year-filtered search yields nothing acceptable, the search is retried without the year (the ingest year is only the file's mtime when the filename carries none, and TMDB's year filter hid the real show).
- Parser, folder fallbacks: a movie file without a year takes title + year from the nearest folder that has one (`Inception (2010)/movie.mkv`); an episode file without an `SxxEyy` marker takes it from the nearest folder (`Breaking Bad S01E05 - Gray Matter/video.mkv` → S1E5 "Gray Matter"). Previously the first was a movie called "movie" and the second was skipped.
- Parser, year rule: a bracketed year wins, otherwise the last plausible year (1888..next year) before the release junk. `Blade Runner 2049 (2017)` is no longer "Blade Runner" from 2049, and `2001 A Space Odyssey (1968)` gets its year.
- Ingest skips release-folder sample clips (`Sample/…`, `*-sample.mkv`) when they probe under 10 minutes; a full-length title actually named "Sample" is kept.
- **Refresh all metadata** now re-matches from scratch instead of re-fetching the stored `tmdb_id`, so a wrong match can be corrected from the UI. It searches by the slug-derived scan title (`scanTitleFromSlug`) because the stored title may already be the wrong show's.

**UI**: the series page opens on the season the Play/Resume button targets (the resume point, else the lowest season on disk) instead of always "Season 1" — a show with only S3 on disk used to render its pills with nothing selected.

## 2026-08-28

**Catalog**

- Removed the mock/seed corpus (`src/lib/data/{movies,series,playback}.ts`, `scripts/seed.ts`, `npm run seed`, demo `.vtt` subtitles) and the `demo` playback mode. Titles now only come from gateway scans; `/api/playback/start` returns a readable 404/503 when a title has no file or its device is offline.
- Added `catalog/prune.ts`: titles with no `media_file` row are removed after every scan and via **Settings → Catalog → Remove titles without files**. Scan batches are serialized per library so a prune can't overtake an insert.
- Filename parser: trims season-pack markers from show folders (`S01 S02 … Complete`, `Season 1-3`) and dangling brackets left by junk stripping.
- Episode cards show `S1E1` instead of `E1`.

**Metadata (TMDB)**

- New `src/lib/server/metadata/` provider (`TMDB_API_KEY` in `.env`, v4 token or v3 key). Fills title/tagline/synopsis/year/genres/rating/maturity/director-or-creator/cast (with headshots + characters)/poster/backdrop/budget, season posters + years, episode titles/synopses/runtimes/stills. Runs after each scan, at boot, and via **Settings → Metadata → Refresh all metadata**. Unmatched titles are stamped so scans don't retry them. Artwork is hotlinked from `image.tmdb.org`.
- Schema: `tmdb_id`, `metadata_updated_at` (movie/series/episode), `cast_people` jsonb (replaces `cast_members`), `budget`, `season.poster_url`, `episode.still_url` (migrations `0001`, `0002`).
- UI: cast row with photos on detail pages; episode thumbnails use the episode still → season poster → series art; movie budget in the detail hero.

**Playback**

- MKV/HEVC transcodes now play. Two fixes in the gateway: `-pix_fmt yuv420p` (10-bit sources produced H.264 High 10, which browsers can't decode) and `-hls_playlist_type event` (`vod` only wrote ffmpeg's playlist on exit, so every segment wait timed out).
- Player uses hls.js whenever MSE is available (Edge claims native HLS and then fails); fatal playback errors surface as "Can't play this right now" with a reason instead of an endless spinner. ffmpeg failures reach the hub log.
- Quality menu (gear icon): **Original** (direct play when the file is browser-compatible, else a source-resolution transcode) or 2160p/1080p/720p/480p/360p, which force an HLS transcode capped by width and bitrate for gateways on slow uplinks. Rungs above the source resolution are hidden; the choice is remembered (`finderella:quality`); switching restarts at the current position.
- 4K: transcoder ceiling raised to 3840 wide with H.264 level 5.2 above 1080p (level/CODECS decided by `transcodePlan` in `src/lib/playback-quality.ts`); HDR (PQ/HLG) sources are tone-mapped to BT.709. Master playlist omits the audio codec for silent files.

**Cosmetics**: cast headshots 112px; tile hover zoom 1.015 (episode play badge 1.05).

**Progress**: a thin progress line under movie/series/episode cards (series = latest watched episode; full bar when finished), fed by `withProgress` in the browsing loaders.

**Deps**: `better-auth` + the `auth` CLI bumped `^1.6.23` → `^1.7.2` (the lockfile had already resolved 1.7.1 under the caret). Regenerated `auth.schema.ts` is unchanged; the 1.7 upgrade guide's breaking changes only touch OAuth/OIDC/SSO/SCIM/custom adapters, none of which this app uses.

**Trailers**: TMDB videos (`append_to_response=videos`) now feed a `trailer_key` column on movie/series (migration `0003`); `pickTrailer` in `metadata/map.ts` prefers YouTube trailers over teasers, official over fan uploads, English over other languages, and ignores featurettes/clips. Detail heroes show a **Watch trailer** button only when a key exists; it opens the YouTube embed (`youtube-nocookie.com`, autoplay) in a shadcn `Dialog` (`trailer-dialog.svelte`, new `ui/dialog`). Existing titles pick up trailers on **Settings → Metadata → Refresh all metadata**.

**Resume**: the series **Play** button now targets the viewer's next-in-line episode instead of S1E1 — the most recently watched episode if unfinished, otherwise the one after it — and reads `Resume S2E4`; unwatched shows (and shows whose last episode is finished) keep **Play** → S1E1. Applies to the detail hero and the home banner. `applyProgress` stamps `lastWatchedEpisodeId` on series; the pure pick lives in `src/lib/data/episodes.ts` (`playTarget`, also `flattenEpisodes` shared with the watch loader). `watchHref` no longer throws on a series without episodes (button disabled).
