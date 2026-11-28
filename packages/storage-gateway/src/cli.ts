#!/usr/bin/env node
import { lstat, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute } from 'node:path';
import { Command } from 'commander';
import { DEFAULT_LIMITS, MAX_SUBTITLE_PUT_BYTES, SUBTITLE_EXTENSIONS } from '@finderella/protocol';
import { GatewayConnection } from './connection.js';
import { configPath, forgetPairing, loadConfig, saveConfig } from './config.js';
import { FileTransfer, type Transfer } from './file-reader.js';
import { normalizeHubUrl, probeHub } from './hub-url.js';
import { MarkersQueue } from './markers/queue.js';
import { normalizeSpec } from './markers/spec.js';
import { isInside, resolveInRoot } from './paths.js';
import { detectTools, ffmpegPath, hwAccel } from './probe.js';
import { runScan } from './scanner.js';
import { alreadyRunningLines, claimInstance, runningInstance } from './single-instance.js';
import { StreamTransfer } from './stream-transfer.js';
import {
	closeSubtitleExtractions,
	ensureSubtitleVtt,
	sweepSubtitleCache,
	tailSubtitle
} from './subtitles/extract.js';
import { TrickplayQueue } from './trickplay/queue.js';
import { LibraryWatcher } from './watch.js';
import { GATEWAY_VERSION } from './version.js';

const SUBTITLE_EXTENSION_SET = new Set<string>(SUBTITLE_EXTENSIONS);
/** How long a `trickplay.get` waits for the sheet ffmpeg is writing next. */
const TRICKPLAY_SHEET_WAIT_MS = 20_000;
/** Shutdown waits this long for ffmpeg children to die and scratch folders to go. */
const SHUTDOWN_GRACE_MS = 5_000;
/** A service that found the gateway already running looks again this often. */
const INSTANCE_RETRY_MS = 5_000;

/**
 * Write a downloaded subtitle beside its video. Only subtitle extensions,
 * only into an existing folder inside the library root, never over an
 * existing file unless asked; written to a temp name and renamed.
 */
async function putSubtitle(
	root: string,
	absPath: string,
	contentBase64: string,
	overwrite: boolean
): Promise<{ size: number; mtimeMs: number }> {
	if (!SUBTITLE_EXTENSION_SET.has(extname(absPath).toLowerCase())) {
		throw new Error('not a subtitle file name');
	}
	const bytes = Buffer.from(contentBase64, 'base64');
	if (bytes.byteLength === 0 || bytes.byteLength > MAX_SUBTITLE_PUT_BYTES) {
		throw new Error('subtitle payload is empty or too large');
	}
	// The folder must really live inside the library: a symlinked folder could
	// otherwise redirect the write anywhere. Anything already at the target
	// path — a dangling symlink included — counts as existing.
	const [realDir, realRoot] = await Promise.all([
		realpath(dirname(absPath)).catch(() => null),
		realpath(root).catch(() => null)
	]);
	if (!realDir || !realRoot) throw new Error('target folder does not exist');
	if (!isInside(realRoot, realDir)) {
		throw new Error('target folder is outside the library');
	}
	const dir = await stat(realDir).catch(() => null);
	if (!dir?.isDirectory()) throw new Error('target folder does not exist');
	if (!overwrite && (await lstat(absPath).catch(() => null))) throw new Error('exists');
	const tmp = `${absPath}.${process.pid}.part`;
	await writeFile(tmp, bytes);
	try {
		await rename(tmp, absPath);
	} catch (err) {
		await unlink(tmp).catch(() => {});
		throw err;
	}
	const info = await stat(absPath);
	return { size: info.size, mtimeMs: Math.round(info.mtimeMs) };
}
import { sweepTranscodeScratch, TranscodeSession } from './transcode/session.js';

const log = (message: string) => console.log(`[gateway] ${message}`);

const program = new Command();

program
	.name('finderella-storage-gateway')
	.description('Finderella storage gateway (media agent) — serves local media to a Finderella hub')
	.version(GATEWAY_VERSION);

program
	.command('pair')
	.description('Pair this device with a Finderella hub using a claim code from /admin/devices')
	.requiredOption('--hub <url>', 'hub base URL (e.g. https://stream.example.com)')
	.requiredOption('--code <code>', 'pairing code shown in the Finderella UI')
	.action(async (opts: { hub: string; code: string }) => {
		// The device's name is the one entered on the hub when the code was generated.
		const res = await fetch(new URL('/api/gateway/pair', opts.hub), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ code: opts.code })
		});
		if (!res.ok) {
			const detail = await res.text().catch(() => '');
			console.error(`pairing failed (${res.status}): ${detail}`);
			process.exitCode = 1;
			return;
		}
		const data = (await res.json()) as { gatewayId: string; name: string; token: string };
		saveConfig({ hubUrl: opts.hub, token: data.token, gatewayId: data.gatewayId, name: data.name });
		log(`paired as "${data.name}" (${data.gatewayId})`);
		log(`token saved to ${configPath()}`);
		// The installers start it themselves (as a service) and say so; a second `connect`
		// with the same pairing would only fight that service for the connection.
		if (process.env.FINDERELLA_INSTALLER !== '1') {
			log(`start serving with: finderella-storage-gateway connect`);
		}
	});

program
	.command('change-hub-url')
	.description("Use the hub's new address after it moved (the pairing stays as it is)")
	.argument('<url>', "the hub's new base URL (e.g. https://stream.example.com)")
	.option('--no-check', 'save the address without testing that a hub answers there')
	.action(async (input: string, opts: { check: boolean }) => {
		const saved = loadConfig();
		if (!saved?.token) {
			console.error(
				'This device is not paired, so there is no hub address to change. Pair it: finderella-storage-gateway pair --hub <url> --code <code>'
			);
			process.exitCode = 1;
			return;
		}
		const hubUrl = normalizeHubUrl(input);
		if (!hubUrl) {
			console.error(
				`Not a hub address: ${input}. Give the full address, such as https://stream.example.com`
			);
			process.exitCode = 1;
			return;
		}
		if (normalizeHubUrl(saved.hubUrl) === hubUrl) {
			log(`already using ${hubUrl}; nothing changed`);
			return;
		}
		if (opts.check) {
			const probe = await probeHub(hubUrl);
			if (!probe.ok) {
				console.error(`No Finderella hub answered at ${hubUrl}: ${probe.reason}.`);
				console.error('Nothing was changed. Check the address, or save it anyway with --no-check.');
				process.exitCode = 1;
				return;
			}
		}
		saveConfig({ ...saved, hubUrl });
		log(`hub address changed from ${saved.hubUrl} to ${hubUrl}`);
		const running = await runningInstance(saved.token);
		if (running) {
			const pid = running.pid === null ? '' : ` (pid ${running.pid})`;
			log(
				`the running gateway${pid} uses it the next time it reconnects; restart it to switch right away`
			);
		} else {
			log('the gateway uses it the next time it starts');
		}
	});

program
	.command('connect')
	.description('Connect to the Finderella hub and stay online')
	.option('--hub <url>', 'hub base URL (defaults to saved config)')
	.option('--token <token>', 'gateway token (defaults to saved config / env)')
	.action(async (opts: { hub?: string; token?: string }) => {
		const saved = loadConfig();
		const hubUrl = opts.hub ?? process.env.FINDERELLA_HUB ?? saved?.hubUrl;
		const token =
			opts.token ?? process.env.FINDERELLA_TOKEN ?? process.env.GATEWAY_DEV_TOKEN ?? saved?.token;
		if (!hubUrl || !token) {
			// Under a service manager (the installers set this), "nothing to do" must
			// be a clean exit, or the service would be restarted in a loop: a device
			// that was revoked has no pairing left the next time the machine boots.
			if (process.env.FINDERELLA_SERVICE === '1') {
				log('not paired with a hub; nothing to do. Pair it, then start the service again.');
				return;
			}
			console.error(
				`Missing hub URL or token. Pair first (finderella-storage-gateway pair --hub <url> --code <code>), pass --hub/--token, or set FINDERELLA_HUB/FINDERELLA_TOKEN. Config: ${configPath()}`
			);
			process.exitCode = 1;
			return;
		}

		// One gateway per pairing on this machine (see single-instance.ts). Not for the
		// hub's own gateway: the hub runs exactly one, with a new token every start.
		if (process.env.FINDERELLA_MANAGED !== '1') {
			const service = process.env.FINDERELLA_SERVICE === '1';
			let claim = await claimInstance(token, { service });
			if (!claim.held && !service) {
				for (const line of alreadyRunningLines(claim.running)) console.error(line);
				process.exitCode = 1;
				return;
			}
			if (!claim.held) {
				// Someone runs it by hand for now. Exiting would leave the device offline
				// once they stop (a clean exit) or restart us in a loop (a failure): wait.
				const pid = claim.running.pid === null ? '' : ` (pid ${claim.running.pid})`;
				log(`this device's gateway is already running${pid}; waiting for it to stop`);
				while (!claim.held) {
					await new Promise((resolve) => setTimeout(resolve, INSTANCE_RETRY_MS));
					claim = await claimInstance(token, { service });
				}
				log('it stopped; starting');
			}
			if (claim.unchecked) {
				log(
					`could not check whether this device's gateway is already running (${claim.unchecked}); starting anyway`
				);
			}
			process.once('exit', claim.release);
		}

		const tools = await detectTools();
		for (const note of tools.notes) log(note);
		if (!tools.capabilities.ffmpeg) {
			log('ffmpeg NOT found — transcoding will be unavailable from this device');
		}
		if (!tools.ffprobe) log('ffprobe NOT found — scans will lack codec/duration metadata');

		const transfers = new Map<number, Transfer>();
		const sessions = new Map<string, TranscodeSession>();
		const trickplay = new TrickplayQueue({ ffmpegBin: ffmpegPath, log });
		const markers = new MarkersQueue({ ffmpegBin: ffmpegPath, log });
		/** Running scans by library id: the hub may ask again before one finishes. */
		const scans = new Map<string, AbortController>();
		const watcher = new LibraryWatcher({
			log,
			onChange: (libraryId) => connection.send({ type: 'library.changed', libraryId })
		});
		const startTransfer = (
			conn: GatewayConnection,
			requestId: number,
			absPath: string,
			offset: number,
			length: number
		) => {
			const limits = conn.limits ?? DEFAULT_LIMITS;
			const transfer = new FileTransfer(conn, { requestId, absPath, offset, length }, limits);
			transfers.set(requestId, transfer);
			void transfer.run().finally(() => transfers.delete(requestId));
		};

		// The saved address may change while this runs (`change-hub-url`, after the hub moved):
		// ask again before every attempt, so a gateway stuck retrying the old address
		// moves by itself. Not when the address came from --hub or the environment.
		const followSaved = opts.hub === undefined && process.env.FINDERELLA_HUB === undefined;
		let currentHubUrl = hubUrl;
		const resolveHubUrl = (): string => {
			if (!followSaved) return currentHubUrl;
			const now = loadConfig();
			// Only this pairing's address, and only one a connection can be made to.
			if (now?.token !== token || !normalizeHubUrl(now.hubUrl)) return currentHubUrl;
			if (now.hubUrl !== currentHubUrl) {
				log(`the saved hub address changed to ${now.hubUrl}`);
				currentHubUrl = now.hubUrl;
			}
			return currentHubUrl;
		};

		const connection = new GatewayConnection({
			hubUrl: resolveHubUrl,
			token,
			capabilities: tools.capabilities,
			log,
			onMessage: (message, conn) => {
				switch (message.type) {
					case 'scan.start': {
						if (!isAbsolute(message.rootPath)) {
							log(`refusing to scan ${message.rootPath}: library paths must be absolute`);
							// incomplete: the hub must not mark this library's files missing.
							conn.send({
								type: 'scan.done',
								libraryId: message.libraryId,
								stats: { files: 0, errors: 1 },
								incomplete: true
							});
							break;
						}
						if (scans.has(message.libraryId)) {
							log(`scan of ${message.rootPath} already running; ignoring the new request`);
							break;
						}
						const controller = new AbortController();
						scans.set(message.libraryId, controller);
						void runScan(conn, message, {
							ffprobe: tools.ffprobe,
							log,
							signal: controller.signal
						})
							.catch((err: Error) => log(`scan of ${message.rootPath} failed: ${err.message}`))
							.finally(() => {
								if (scans.get(message.libraryId) === controller) scans.delete(message.libraryId);
							});
						break;
					}
					case 'libraries.watch':
						watcher.setLibraries(message.libraries.filter((lib) => isAbsolute(lib.rootPath)));
						break;
					case 'file.read': {
						// Never read outside the library root, whatever the hub asks for.
						const abs = resolveInRoot(message.rootPath, message.relPath);
						if (!abs) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						startTransfer(conn, message.id, abs, message.offset, message.length);
						break;
					}
					case 'subtitle.get': {
						const root = message.rootPath;
						const absVideoPath = resolveInRoot(root, message.relPath);
						const absSidecarPath = message.subtitlePath
							? resolveInRoot(root, message.subtitlePath)
							: undefined;
						if (!absVideoPath || absSidecarPath === null) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						void ensureSubtitleVtt(
							{
								absVideoPath,
								source: message.source,
								streamIndex: message.streamIndex,
								absSidecarPath
							},
							{ ffmpegBin: ffmpegPath(), log }
						)
							.then((handle) => {
								if (handle.complete) {
									startTransfer(conn, message.id, handle.path, 0, Infinity);
									return;
								}
								// Still converting: stream the file as it grows.
								const limits = conn.limits ?? DEFAULT_LIMITS;
								const transfer = new StreamTransfer(conn, message.id, tailSubtitle(handle), limits);
								transfers.set(message.id, transfer);
								void transfer.run().finally(() => transfers.delete(message.id));
							})
							.catch((err: Error) => {
								conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
							});
						break;
					}
					case 'subtitle.put': {
						const root = message.rootPath;
						const abs = resolveInRoot(root, message.relPath);
						if (!abs) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						void putSubtitle(root, abs, message.contentBase64, message.overwrite)
							.then((data) => {
								log(`wrote subtitle ${message.relPath} (${data.size} bytes)`);
								conn.send({ type: 'resp', re: message.id, ok: true, data });
							})
							.catch((err: Error) => {
								conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
							});
						break;
					}
					case 'trickplay.ensure': {
						const root = message.rootPath;
						const abs = resolveInRoot(root, message.relPath);
						if (!abs) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						void trickplay
							.ensure(abs, message.priority)
							.then((data) => conn.send({ type: 'resp', re: message.id, ok: true, data }))
							.catch((err: Error) => {
								conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
							});
						break;
					}
					case 'markers.analyze': {
						const root = message.rootPath;
						const abs = resolveInRoot(root, message.relPath);
						if (!abs) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						void markers
							.ensure(abs, normalizeSpec(message))
							.then((data) => conn.send({ type: 'resp', re: message.id, ok: true, data }))
							.catch((err: Error) => {
								conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
							});
						break;
					}
					case 'trickplay.get': {
						const root = message.rootPath;
						const abs = resolveInRoot(root, message.relPath);
						if (!abs) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						const limits = conn.limits ?? DEFAULT_LIMITS;
						const controller = new AbortController();
						let earlyCredit = 0;
						// Placeholder while we wait for the sheet, so a hub `cancel` stops the
						// wait and credits that arrive early aren't lost.
						transfers.set(message.id, {
							addCredit: (bytes) => {
								earlyCredit += bytes;
							},
							abort: () => controller.abort()
						});
						void trickplay
							.waitForSheet(abs, message.sheet, {
								timeoutMs: TRICKPLAY_SHEET_WAIT_MS,
								signal: controller.signal
							})
							.then((path) => {
								if (controller.signal.aborted) return;
								const transfer = new FileTransfer(
									conn,
									{ requestId: message.id, absPath: path, offset: 0, length: Infinity },
									limits
								);
								if (earlyCredit > 0) transfer.addCredit(earlyCredit);
								transfers.set(message.id, transfer);
								return transfer.run();
							})
							.catch((err: Error) => {
								if (!controller.signal.aborted) {
									conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
								}
							})
							.finally(() => transfers.delete(message.id));
						break;
					}
					case 'session.start': {
						const ffmpeg = ffmpegPath();
						if (!ffmpeg) {
							conn.send({ type: 'resp', re: message.id, ok: false, error: 'ffmpeg unavailable' });
							break;
						}
						// No cap on concurrent transcodes: every viewer gets one.
						const abs = resolveInRoot(message.rootPath, message.relPath);
						if (!abs) {
							conn.send({
								type: 'resp',
								re: message.id,
								ok: false,
								error: 'path escapes library root'
							});
							break;
						}
						const session = new TranscodeSession({
							sessionId: message.sessionId,
							absPath: abs,
							segmentSeconds: message.segmentSeconds,
							durationMs: message.durationMs,
							quality: message.quality,
							audioStreamIndex: message.audioStreamIndex,
							audioChannels: message.audioChannels,
							ffmpegBin: ffmpeg,
							// The hub's admin switch; absent (older hubs) = allowed.
							hwaccel: message.hwaccel === false ? null : hwAccel(),
							log,
							onReap: () => sessions.delete(message.sessionId)
						});
						sessions.set(message.sessionId, session);
						void session
							.start(Math.floor(message.startSeconds / message.segmentSeconds))
							.then(() => conn.send({ type: 'resp', re: message.id, ok: true }))
							.catch((err: Error) => {
								sessions.delete(message.sessionId);
								conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
							});
						break;
					}
					case 'session.stop': {
						const session = sessions.get(message.sessionId);
						sessions.delete(message.sessionId);
						void session?.stop();
						break;
					}
					case 'hls.get': {
						const session = sessions.get(message.sessionId);
						if (!session) {
							conn.send({ type: 'resp', re: message.id, ok: false, error: 'no such session' });
							break;
						}
						void session
							.ensureAsset(message.name)
							.then((absPath) => startTransfer(conn, message.id, absPath, 0, Infinity))
							.catch((err: Error) => {
								log(`hls.get ${message.name} failed (${message.sessionId}): ${err.message}`);
								conn.send({ type: 'resp', re: message.id, ok: false, error: err.message });
							});
						break;
					}
					case 'credit':
						transfers.get(message.re)?.addCredit(message.bytes);
						break;
					case 'cancel':
						transfers.get(message.re)?.abort();
						break;
				}
			},
			onDisconnect: () => void stopAll(),
			// Revoked on the hub (Admin → Devices): this pairing is over. Forget it and
			// stop for good, with a clean exit so a service manager leaves it stopped.
			onRevoked: () => {
				log('this device was revoked on the hub');
				if (forgetPairing(token)) log(`removed its pairing (${configPath()})`);
				log('to use it again, pair it with a new code from the hub');
				shutdown('revoked');
			}
		});

		/** Abort everything tied to the hub connection; resolves once every transcode's ffmpeg is gone. */
		function stopAll(): Promise<unknown> {
			// Batches sent while offline are lost: the hub rescans after the next hello.
			for (const controller of scans.values()) controller.abort();
			scans.clear();
			// The hub re-sends the list after every hello.
			watcher.closeAll();
			for (const transfer of transfers.values()) transfer.abort();
			transfers.clear();
			const stopping = [...sessions.values()].map((session) => session.stop());
			sessions.clear();
			return Promise.all(stopping);
		}

		void Promise.all([sweepTranscodeScratch(), sweepSubtitleCache()]).then(([dirs, files]) => {
			if (dirs + files > 0) {
				log(`removed ${dirs} stale transcode folder(s) and ${files} old subtitle file(s)`);
			}
		});
		connection.start();

		// Children don't die with us everywhere (Windows, pm2, nohup): kill every
		// ffmpeg before exiting, so none keeps transcoding into the scratch folder.
		let shuttingDown = false;
		const shutdown = (signal: NodeJS.Signals | 'revoked') => {
			if (shuttingDown) {
				log(`${signal} again; exiting now`);
				process.exit(1);
			}
			shuttingDown = true;
			log(`shutting down (${signal})`);
			connection.stop();
			const grace = new Promise((resolveGrace) => setTimeout(resolveGrace, SHUTDOWN_GRACE_MS));
			void Promise.race([
				Promise.all([stopAll(), trickplay.close(), markers.close(), closeSubtitleExtractions()]),
				grace
			]).then(() => process.exit(0));
		};
		// Windows: SIGHUP = console window closed (Windows kills us ~10 s later),
		// SIGBREAK = Ctrl+Break; SIGTERM never arrives there but is harmless.
		const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];
		if (process.platform === 'win32') signals.push('SIGBREAK');
		for (const signal of signals) process.on(signal, () => shutdown(signal));

		// Run by the hub as its own gateway: the hub holds our stdin open, so its end
		// means the hub asked us to stop or is gone (a crash too, and on Windows,
		// where no signal would reach us).
		if (process.env.FINDERELLA_MANAGED === '1') {
			process.stdin.once('end', () => shutdown('SIGTERM'));
			process.stdin.resume();
		}
	});

program.parse();
