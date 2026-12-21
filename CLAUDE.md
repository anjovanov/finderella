# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## MCP servers & skills (use them)

MCP servers (configured in the git-ignored `.mcp.json`) and project skills (`.claude/skills/`) are available. Reach for them whenever the task touches their area. Don't rely on memory for library APIs these projects change often.

- **Svelte / SvelteKit** — **Svelte MCP** (`list-sections` → `get-documentation` for the official docs, `svelte-autofixer` on every new or edited `.svelte` / `.svelte.ts` file until it reports no issues, `playground-link` only when asked) + skills **`svelte-code-writer`** and **`svelte-core-bestpractices`**, loaded before writing or reviewing Svelte code. **Write idiomatic Svelte 5**: runes, `$derived` over effects that sync state, attachments, snippets, context, proper event handling. Don't use hacky workarounds such as `setTimeout`/`tick` to dodge reactivity, `$effect` chains that copy state, manual DOM poking or `untrack` used to silence a loop you don't understand. Check the docs/skills for the idiomatic pattern first. When a workaround is genuinely unavoidable (e.g. the `@videojs/html` gotchas), keep it minimal, comment why, and record it in `docs/gotchas.md`.
- **UI components** — skill **`shadcn-svelte`** (adding/composing/styling `src/lib/components/ui/**`, maia style, hugeicons) and **`frontend-design`** for new or reworked UI.
- **Auth** — **Better Auth MCP** (`search_docs` → `get_doc`, resolved against the installed `better-auth` version) + skill **`better-auth-best-practices`** for anything in `auth.ts`, plugins, sessions or the admin plugin.
- **Validation** — skill **`zod`** when defining or changing schemas (protocol messages, form/API inputs, TMDB/provider responses).
- **Other libraries** (Drizzle, hls.js, Mediabunny, MiniSearch, LayerChart, Tailwind v4, bits-ui, ffmpeg flags…) — **Context7 MCP** (`resolve-library-id` → `query-docs`) for current API docs before guessing.

## Project

**Finderella** — a Plex/Jellyfin-style media streaming web app (movies + series). The SvelteKit app ("hub") runs on a storage-poor VPS; media lives on the user's other devices, each running a Node storage gateway (`packages/storage-gateway`, bin `finderella-storage-gateway`) that dials out to the hub over one WebSocket and serves file ranges, ffmpeg HLS transcodes, subtitles, thumbnails and audio analysis through that tunnel. Dark cinematic theme (blue accent) by default, per-profile light theme.

**Where the detail lives** (this file is the short version; keep it that way):

- **`docs/architecture.md`** — full per-feature reference. Read the feature's section before changing it.
- **`docs/gotchas.md`** — hard-won pitfalls per area. **Read the area's section before changing code in it** (index under "Area gotchas" below).
- `docs/changelog.md` — dated history. `docs/casting.md`, `docs/gateway-install.md`, `docs/releasing.md` — guides.

### Feature map

Where each feature lives. Behaviour and design notes are in `docs/architecture.md`.

- **Catalog / data layer** — server loads call `src/lib/server/catalog.ts`, which returns the `src/lib/data/types.ts` shapes (public ids are slugs). Titles come only from gateway scans (`catalog/{parse,ingest}.ts`); `catalog/prune.ts` removes titles without a `media_file`. Client-safe helpers in `src/lib/data/` (`hrefs.ts`, `episodes.ts`, `progress.ts`, `time.ts`, `featured.ts`, `recency.ts`, …). Artwork is hotlinked from TMDB (`LoadedImage` over `PosterArt`).
- **Library scanning** — hub `src/lib/server/gateways/` (`scan.ts` `requestScan`, pure `scan-coordinator.ts`, `scan-schedule.ts`, `watch.ts`); gateway `probe-cache.ts`; hub `catalog/scan-hash.ts` skips re-ingesting unchanged files.
- **Duplicate titles & Library health** — `src/lib/server/catalog/` (pure `merge-rules.ts`, `merge.ts`; old slugs in `title_alias`, pairs kept apart in `title_separation`). `/admin/health` (`src/lib/server/health/queries.ts`, `src/lib/data/library-health.ts`, `src/lib/components/health/`) only reports and never deletes media.
- **Search** — MiniSearch in process memory (`src/lib/server/search/`: `engine.ts` pure ranker, `index.ts` singleton). `GET /api/search`, navbar `SearchBox`, `/search?q=`.
- **Categories** — `/categories/[type=category]/[slug]` (genres / collections / networks), `src/lib/data/categories.ts` (pure) + `src/lib/server/categories.ts`.
- **Metadata** — TMDB enrichment in `src/lib/server/metadata/` (`tmdb.ts`, pure `map.ts`, `index.ts` single-flight `enrichPending`; matching = `findTmdbId` → `pickBestMatch`). Key: the admin setting (`metadata_settings`) wins over `TMDB_API_KEY`.
- **Gateways & protocol** — `packages/protocol` (zod messages, language table, 6-byte binary framing); hub side `src/lib/server/gateways/` (`ws.ts` auth/dispatch, `registry.ts` correlation + credit-backpressured `openByteStream`). Pairing via `/admin/devices`.
- **Storage gateway** — `packages/storage-gateway`, Linux/macOS/Windows, x64/arm64. `probe.ts` `detectTools` picks system vs bundled ffmpeg (pure `tools.ts`); GPU encoders are self-tested (`transcode/hwaccel.ts` pure + `hwaccel-detect.ts`); containment in `paths.ts`, junk folders in `ignored.ts`; CI `gateway-platforms.yml`.
- **Setup** — pre-boot page `server/setup/` (plain JS; `server/index.js` serves it while `DATABASE_URL`/`ORIGIN`/`BETTER_AUTH_SECRET` are missing); home network vs. one fixed address in pure `server/access.js` (+ `server/mdns.js` for the `.local` name, `src/lib/server/access.ts` for the app); wizard `/setup` (`src/routes/setup/`, `src/lib/components/setup/`, pure `src/lib/data/setup.ts`) until `site_settings.setup_completed_at` is set; hub-run gateway `src/lib/server/gateways/local.ts`; gateway installers `scripts/install-gateway.{sh,ps1}` (commands built by `src/lib/data/gateway-install.ts`); hub installers `scripts/install-hub.{sh,ps1}` (with `server/ready.js` and `FINDERELLA_SETUP_ONLY` in `server/index.js`; CI `hub-install.yml`).
- **Playback** — `POST /api/playback/start` picks **direct → remux → HLS** (`src/lib/server/streaming/`; quality ladder + `transcodePlan()` in `src/lib/playback-quality.ts`). Remux = the browser re-wraps MKV etc. into fMP4 for MSE (`src/lib/remux/`, `src/lib/data/remux.ts`). Stream URLs (`/api/stream/<session uuid>/…`) authorize by the unguessable session id.
- **Player** — `WatchPlayer` (`src/lib/components/media/`), Video.js v10 elements + a custom control bar; watch pages are `ssr = false` and own session restarts (quality/audio/remux fallback/next episode).
- **Casting** — Google Cast + AirPlay (`docs/casting.md`): `CastController` (`src/lib/cast/`, root-layout context), `CastRemote` / `CastMiniBar` (`src/lib/components/cast/`), pure `src/lib/data/cast.ts` + `playback-target.ts`, stream CORS in `streaming/cors.ts`. Never tried on real TVs.
- **Recommendations** — `src/lib/server/recommendations/` (`engine.ts` pure, `index.ts` model singleton): the home rows and `moreLikeThis` (detail pages, the player's `similar-panel.svelte`).
- **Subtitles** — `media_subtitle` (found at scan time); the gateway converts to WebVTT on request. Per-profile style/language in `src/lib/data/subtitle-settings.ts`; provider downloads in `src/lib/server/subtitles/`, admin at `/admin/subtitles`.
- **Audio** — every stream in `media_audio`; `pickAudioTrack`/`transcodeAudio` in `src/lib/server/streaming/audio.ts`; mono = Web Audio downmix (`src/lib/audio-downmix.ts`).
- **Trickplay** — gateway sprite sheets (`packages/storage-gateway/src/trickplay/`), hub thumbnails VTT + background job (`src/lib/server/trickplay/`).
- **Skip intro / credits** — gateway `packages/storage-gateway/src/markers/`, hub `src/lib/server/markers/`, player helpers `src/lib/data/markers.ts`.
- **Progress & watchlist** — `src/lib/server/progress.ts` (positions, continue watching, mark watched, `applyProgress` overlay), `src/lib/server/watchlist.ts`, `/watchlist`, ⋮ `card-menu.svelte`.
- **Profiles** — picker/manager at `/profiles`; active profile = Better Auth session field `activeProfileId`; cap = `profileLimit()`. All viewer data hangs off `profile_id` (see Conventions).
- **Auth / roles / admin** — Better Auth `admin()` plugin (`src/lib/auth-roles.ts`); first account = admin; admin dashboard `/admin/*`.
- **Signed-in devices & account limits** — `/settings/devices` (`src/lib/server/account-sessions.ts`, `session-limit.ts`; pure `src/lib/data/account-sessions.ts`, `account-limits.ts`).
- **Settings** — `/settings/account`, `/settings/devices` (account-level) and per-profile `/settings/{preferences,subtitles,playback,statistics}`; a new section = sibling route + an entry in the layout's `sections` list.
- **Branding** — `/admin/branding`; columns on `site_settings` (`getBranding()`), pure `src/lib/data/branding.ts`.
- **UI language** — wuchale compile-time i18n (`wuchale.config.js`, `src/locales/{en,es}.po`), per profile else `site_settings.default_language`; `hooks.server.ts` `handleLocale`, root `+layout.ts` `loadLocale`, helpers `src/lib/data/locale.ts`, `$lib/plural`.
- **Themes & screensaver** — per profile; theme class written by `hooks.server.ts` `transformPageChunk`; `ScreensaverController` (`src/lib/screensaver.svelte.ts`) via context.
- **Statistics** — `/admin/statistics` and per-profile `/settings/statistics` share `src/lib/server/stats/`; `play_history` = one row per viewing, fed by player heartbeats.
- **Releases** — one GitHub release per `vX.Y.Z` tag for hub + gateway at one version (`.github/workflows/release.yml`, `docs/releasing.md`, `scripts/package-hub.sh`); release installs migrate with `server/migrate.js`.
- **Watch together** — in-memory rooms (`src/lib/server/together/`, `/ws/together`), client `src/lib/together/`, shared timeline but a playback session per viewer.

## Conventions

- Build hrefs via `resolve()` (`mediaHref`/`watchHref`/`categoryHref` in `src/lib/data/hrefs.ts`) — ESLint enforces `svelte/no-navigation-without-resolve`; `src/lib/components/ui/**` is exempt in `eslint.config.js`. `mediaHref` accepts `Pick<MediaItem,'kind'|'id'>` (so `SearchResult`s link). A `mediaHref()` link in stats components needs an `eslint-disable` comment like `PosterCard` (block form for a multi-line `<a>`).
- Icons: **hugeicons only** (one exception: monochrome brand logos hugeicons lacks come from `simple-icons`, as in `session-device-icon.svelte`); shadcn-svelte style **maia**. `page-gutter` for horizontal page padding (also sets snap `scroll-padding`) — no hand-rolled `px-*` gutters.
- Colours: theme tokens (`bg-foreground/15`, `bg-muted`) for UI chrome, never `bg-white/…`/`bg-black/…` (literal black/white only over artwork). Surfaces that must stay dark (player, watch status panels, trailer dialog, screensaver) carry a `dark` class.
- **Viewer data is keyed by profile, never `locals.user.id`**: reads `viewerProfileId(locals)` (null = guest), writes `requireProfile(locals)` (401 guest, 409 "Choose a profile first."); a new per-viewer table gets a `profile_id` FK (cascade). Account-level data (name/email/password/role/bans, `user_activity`, `subtitle_download.user_id`) stays on `user`.
- Pure logic goes in tested, client-safe modules (`src/lib/data/*`, `*/pure` helpers on the server); keep server-only imports out of them.
- Admin dialogs with form actions use `DialogForm` (`src/lib/dialog-form.svelte.ts`). A GET `+server.ts` under `/admin/**` is **not** gated by the hook or the layout — it must check `isAdmin` itself (e.g. `admin/subtitles/status`).
- Shared reactive state in classes provided via `createContext`, never module-level `$state` (the server would share it between requests).
- **Gateway protocol changes are additive**: new message/field + a `GatewayCapabilities` flag + `firstByteTimeoutMs` on the hub (old gateways log unknown messages and never answer). `PROTOCOL_VERSION` stays 1 — a bump disconnects every gateway. Gateway requests for extras (trickplay, markers) are best effort: failure = feature absent, playback unaffected.
- **Bump the version constant when its inputs change**: `METADATA_VERSION` (`metadata/index.ts`, enrichment stores a new TMDB field, e.g. v4's keywords / `tmdb_recommendations`, v6's release / episode air dates), `TRICKPLAY_GEOMETRY_VERSION` (interval/width/grid), `FINGERPRINT_VERSION` (any `fingerprint.ts` constant), `MARKERS_VERSION` (`markers/types.ts`, hub detection), `PROBE_CACHE_VERSION` (gateway `probe-cache.ts`, any change to `probeFile`'s output), `INGEST_VERSION` (`catalog/scan-hash.ts`, any change to `parse.ts` or how ingest maps a scan report — otherwise unchanged files never re-ingest), `MATCHER_VERSION` (`metadata/index.ts`, any change to `pickBestMatch`/`titleMatchKey`/`findTmdbId` — otherwise titles that missed never re-search; keep it below `METADATA_VERSION`).
- Shipping a feature: dated entry in `docs/changelog.md`, a section in `docs/architecture.md`, a line in the feature map above (where it lives, not how it works), and its gotchas in `docs/gotchas.md` for what the code can't tell you. A gotcha gets a short line in this file only when it can be broken from outside its own area.

## Gotchas that apply everywhere (do not regress)

Short forms of the rules that can be broken from outside their own area. The full wording, the reasons and every area-specific gotcha are in `docs/gotchas.md`.

### Translations (wuchale): any string literal can be affected

- wuchale rewrites literals into catalog lookups **at compile time** by heuristic: every text node in markup, and in scripts any literal that starts with a capital letter. Code values that look like words (`'Escape'`, `'AbortError'`, `'Windows'`, TMDB genre names, command lines shown to users) need a `/* @wc-ignore */` prefix; then check that `npx wuchale --clean` dropped them from the `.po` files. In a `switch`, put one `/* @wc-ignore */` on the `switch` statement: a comment on a later `case` does nothing.
- Count-dependent text uses `plural(n, ['One file', '# files'])` from `$lib/plural`, never `n === 1 ? 'x' : 'xs'`; `es.po` entries need all three `msgstr[i]`.
- Messages evaluated once at import freeze their first language: put label tables behind functions.
- Server modules are opt-in: the file's path in `wuchale.config.js` plus `/* @wc-include */` on each user-facing literal (never headers, log lines or protocol values). Code outside a request (jobs, WebSocket handlers, `init`, watch-party rooms) has no viewer language, and text stored in the DB must be untranslated data: send or store codes, and word them at display time.
- **Run `npm run test`, and any `npm run build` you mean to ship, with the dev server stopped.** Only the primary wuchale process compiles catalogs; next to a running dev server the message ids can disagree and tests return wrong strings. After `npx wuchale --clean`, run `npx vitest --clearCache`. Restart the dev server after changing `wuchale.config.js`.
- Never edit `src/locales/data.js`, `plural.js` or `.wuchale/` (regenerated), and keep both adapters on `loader: 'custom'`.
- Do not automatically translate strings after every minor change or new feature that we implement. Translations will be ran in bulk when I specifically instruct you to.

### Database / Drizzle

- Schema changes go through `db:generate` → `db:migrate`, never `db:push` (on PostgreSQL 18 it re-creates identical constraints on every run). Migrations stay plain SQL files in `drizzle/` with the journal, because release installs apply them with `server/migrate.js`. Never make `npm start` migrate.
- drizzle-kit can't ask its rename question in a non-TTY shell: split a change that drops and adds a table/column in one diff into two generations.
- No DB-level defaults on array columns: use `.$default(() => [])`.
- `watch_progress` and `watchlist` have partial unique indexes: `onConflictDoUpdate` needs the matching `targetWhere`. A **multi-row** upsert must `set` from `` sql`excluded.*` ``. `desc()` on a nullable column puts NULLs first.
- In a drizzle subquery, don't alias a `sql` field `id` (or any column name of a table the outer query joins).
- **Look titles up by slug through `catalog/lookup.ts`** (`findMovie` / `findSeries` / `findEpisode`), never `eq(movie.slug, …)`: merged titles live on in `title_alias`.
- **A new table or column that references a movie, series, season or episode must be handled in `catalog/merge.ts`** (the merge and the split functions): what isn't moved is cascade-deleted with the dropped title.
- After any bulk catalog write call **`invalidateCatalogCaches()`** (`catalog/caches.ts`), never just one invalidator.

### Auth & security

- Every admin `auth.api.*` call passes `headers: event.request.headers` (`createUser` without them silently skips the permission check); so do server-side `signInEmail`/`signUpEmail` calls.
- `/admin`: the hook refuses non-GET **and `event.isDataRequest`** requests from non-admins, and `src/routes/admin/+layout.server.ts` throws the 403. Never drop the data-request check (it leaked user emails and pairing codes), and don't `error()` for `/admin` HTML page requests in the hook.
- `activeProfileId` is set only through `setActiveProfile` (`src/lib/server/active-profile.ts`), after an ownership check.
- A home-network hub (`FINDERELLA_ACCESS=home`) has **no `ORIGIN`**: never build a URL from `env.ORIGIN`; use the request's `event.url.origin`, or `hubAccess()` / `accessSummary()` (`src/lib/server/access.ts`). There `server/index.js` must refuse any `Host` that `isHomeHost` rejects before the handler sees the request.
- Never send session tokens to the client, and don't use `auth.api.listSessions`. The devices feature reads the `session` table with raw Drizzle, which is correct only without `session.cookieCache`, `secondaryStorage` or session `databaseHooks`: enabling any of them means reworking it first.
- `sveltekitCookies` must be the last Better Auth plugin. After changing auth plugins or bumping `better-auth`: `npm run auth:schema`, then `npm run db:generate` (never a bare `npx auth generate`).
- Subtitle provider bytes only enter through `safe-fetch.ts` (`fetchSubtitleBytes`): never `fetch` a provider link directly.

### Gateway (`packages/storage-gateway`)

- Scratch never goes in `os.tmpdir()` (a RAM-backed tmpfs on several distros): transcodes use `transcodeDir()`, caches `cacheDir()`.
- Path containment = `isInside`/`resolveInRoot` (`paths.ts`), never `startsWith(root + sep)`.
- A new ffmpeg encoder/filter/option in an argv builder goes into `tools.ts` and the smoke test. A GPU encoder is usable only after `detectHwAccel`'s self-test passes.
- Kill gateway ffmpegs with `killAndWait` (`process.ts`) before deleting or rewriting their output.
- The gateway's exit codes and its revoke, pairing and single-instance rules are load-bearing for the installers' service units: read `docs/gotchas.md` → Setup before touching `connect`, pairing or shutdown.

### UI

- `HugeiconsIcon` draws its `icon` once on mount: swap icons with `{#if}`.
- Never hardcode the app name in user-visible copy: use `branding().appName` (`src/lib/branding.ts`) and `<PageTitle title="…" />` for `<title>`. Accent colours come from tokens (`text-primary`, `var(--primary)`).
- Forms whose fields are seeded from server data need `autocomplete="off"` on the `<form>` (Firefox restores fields on reload, and Svelte keeps the restored value while hydrating).
- Per-profile settings pages save on change with `SettingsSaver.save({ field: value })` (`src/lib/settings-saver.svelte.ts`): no Save buttons, no `requestSubmit()`.
- **Deliberately not installed or used:** `@videojs/hlsjs-video`, `@videojs/google-cast` and `<media-cast-button>`, although the Video.js docs list them. One native `<video>` serves direct play, remux and HLS; hls.js and Cast are wired by hand. `@videojs/html` is exact-pinned: bump it deliberately and re-run the player smoke test.
- Google's Cast SDK loads only from a click on Cast (or in a tab that was already casting), never at page load: no third-party request unasked.

### Releases & dependencies

- `scripts/package-hub.sh` is the **one** list of files a release install gets: a new runtime file or folder the server reads (outside `build/`) goes in there.
- A new bundled binary or non-permissive runtime dependency gets an entry in `THIRD-PARTY-NOTICES.md`.
- `db/index.ts` and `auth.ts` stay on `$env/dynamic`: `vite build` imports them, and nothing may be baked in.
- `server/index.js` must not import `../build/handler.js` statically; `server/setup/**`, `server/migrate.js` and `server/ready.js` import only runtime `dependencies`, never anything from `src/` or `build/`.
- The hub install scripts (`scripts/install-hub.*`) lean on the tarball's layout, `server/migrate.js`, `server/ready.js` and `FINDERELLA_SETUP_ONLY` in `server/index.js`: read `docs/gotchas.md` → Setup before changing how the server starts, finishes setup or reads its configuration.
- The version is written only in the two `package.json`s, kept equal and bumped with `npm version` (see Commands), never by hand.

### Dev server

- A connected gateway runs the hub's pre-edit handlers until it reconnects (`gateways/ws.ts` is loaded at WebSocket upgrade time). Editing `@finderella/protocol` makes connected gateways look offline until they reconnect.
- Saving an edit under `hooks.server.ts`'s import graph re-runs `init`, which runs `enrichPending`: when a `METADATA_VERSION` bump comes with a new column, apply the migration **before** saving the enrichment edit.
- `GATEWAY_DEV_TOKEN` self-registers a "Dev Gateway" (dev only; needs one user first). Real gateways pair via `/admin/devices`.

## Area gotchas: read `docs/gotchas.md` first

Before changing code in one of these areas, read its section in `docs/gotchas.md` (same headings). Those entries are as binding as the ones above; they are kept out of this file only because each matters in one place.

- **UI & player** — `WatchPlayer` (source effect, fullscreen, control bar, "Still watching?"), `PosterCard` / `CardMenu`, navbar dropdown, carousels, tooltips, screensaver, theme, branding CSS and fonts.
- **HLS / ffmpeg / gateway** — `hlsArgs`, the 4 s segment grid and tfdt patching, the 8-bit H.264 pin, HDR tone-mapping, GPU encoders and the CPU fallback, Windows paths, idle reaping.
- **Auth, roles, profiles** — deleting users and gateways, last-admin rules, closed registration, sessions and the device limit.
- **Library scanning** — scan state and finalizing, `scan_hash`, `fs.watch` limits, the scheduler.
- **Catalog, metadata, search** — TMDB matching and enrichment, `studioBrand`, the filename parser, MiniSearch term handling, `SearchBox`.
- **Subtitles** — provider quirks (OpenSubtitles, Subdl, Gestdown, Titlovi), ZIP and content validation, `::cue` styling, `<track>` handling, extraction.
- **Audio** — track switching, channel caps, the mono downmix graph.
- **Trickplay** — the thumbnails `<track>`, the sheet route, geometry.
- **Markers (skip intro/credits)** — dark-frame measurement, fingerprint thresholds, auto-skip.
- **Browser remux** — `RemuxPlayer` rules, fragment length, 5.1, downmix levels, the known 4K quota limit.
- **Watch together** — the WebSocket ticket, echo suppression, party state.
- **Casting** — SDK listeners and state, HLS fmp4 on the receiver, CORS, the simulated-TV test.
- **Statistics** — `reapOrphans`, `play_history` writes, `layerchart`.
- **Translations (wuchale)** — full wording of the rules above, plus the loaders and the fallback catalog.
- **Releases** — versions, packaging, the build's environment, licensing.
- **Setup** — pre-boot setup, wizard, hub-run gateway, revoke and exit codes, single instance, `change-hub-url`, the install scripts.
- **Dev server** — module reloads, the shared postgres.js client.

## Commands

- `npm run dev` — dev server (`-- --open` to open a browser; serves `/gateway/ws` and `/ws/together` via a Vite plugin)
- `npm run build` / `npm run preview` / `npm run start` (production via `server/index.js`; reads `.env` itself, and without a configuration serves the pre-boot setup page)
- `npm run gateway:dev -- connect [--hub URL] [--token T]` — storage gateway from source (env `FINDERELLA_HUB`, `FINDERELLA_TOKEN` or dev `GATEWAY_DEV_TOKEN`)
- `npm run test` (vitest) · `npm run check` (svelte-check; `check:watch`) · `npm run lint` / `npm run format`
- `npm run db:generate` then `npm run db:migrate` (schema changes, dev and prod; migrations in `drizzle/`) · `npm run db:migrate:deploy` (`db:migrate` without drizzle-kit, for release installs) · `npm run db:push` (avoid on PostgreSQL 18, see Database gotchas) · `npm run db:studio`
- Release: `npm version X.Y.Z --no-git-tag-version` (root and `--workspace @finderella/storage-gateway`), commit `Release vX.Y.Z`, push tag `vX.Y.Z` (`docs/releasing.md`)
- `npm run auth:schema` — regenerate `src/lib/server/db/auth.schema.ts` (generated; never hand-edit) after changing Better Auth plugins/options

Verify with `npm run test`, `npm run check`, `npm run format && npm run lint`, and dev-server smoke tests.

**Don't run the whole test suite after every minor change.** For a small edit, run only the tests it touches (`npx vitest run <file or name pattern>`). Run the full `npm run test` only after meaningful or larger changes, such as a finished feature, a refactor across modules, or a change to shared code.

`.env` (see `.env.example`): `DATABASE_URL`, `ORIGIN` (or `FINDERELLA_ACCESS=home` with optional `FINDERELLA_LOCAL_NAME`), `BETTER_AUTH_SECRET`, optional `PORT` (`npm start`, default 9463), `GATEWAY_DEV_TOKEN`, `TMDB_API_KEY`. `drizzle.config.ts` and the db client throw if `DATABASE_URL` is unset.

## Architecture

- SvelteKit 2 + Svelte 5 (TS), Tailwind v4 via the Vite plugin, Drizzle on postgres.js, Better Auth, **adapter-node**. **Runes mode is forced** and SvelteKit config lives in `vite.config.ts` (no `svelte.config.js`). Theme tokens (oklch, `:root` light / `.dark` dark) and utilities live in `src/routes/layout.css` — don't move it.
- `server/index.js` owns the `/gateway/ws` and `/ws/together` upgrades, bridged from the SvelteKit bundle via the `init` hook (`globalThis.__finderellaGatewayUpgrade` / `__finderellaTogetherUpgrade`).
- npm workspaces: root = web app, `packages/protocol` (source TS, bundled via `ssr.noExternal`), `packages/storage-gateway`. Runtime deps go in `dependencies` (`npm ci --omit=dev` on the VPS).
- **Single-process by design**: `GatewayRegistry`, `SessionManager`, the search index and watch-party rooms are in memory.
- Drizzle Kit reads only `src/lib/server/db/schema.ts` (barrel of the `*.sql.ts` files + generated `auth.schema.ts`).
- **Auth flow** (`src/hooks.server.ts`): `/api/stream/*` short-circuits before auth (keep it **first**: segment fetches must not hit Better Auth's session lookup); the first-run wizard's `setupGate` runs right after the session is resolved (no account → `/setup`, public; unfinished → admins are sent there); always public: `/login`, `/register`, `/api/auth/*`, `/api/gateway/pair`; `ACCOUNT_PREFIXES` (`/settings`, `/logout`, `/admin`, `/watchlist`, `/profiles`, `/together`, `/api/together`) need a session; a signed-in account without an active profile is 303'd to `/profiles` unless the path is in `PROFILE_EXEMPT_PREFIXES`; everything else follows `site_settings.require_login` (on → `/login` redirect for pages, readable `401` for `/api/*`; off → guest mode, where viewer helpers take a null profile). Gateways authenticate with bearer tokens on the WS upgrade, never cookies.
