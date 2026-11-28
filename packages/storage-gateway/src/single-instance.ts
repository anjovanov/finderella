import { createHash } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { dirname, join } from 'node:path';
import { configDir } from './config.js';

/**
 * One running gateway per pairing on a machine. The hub keeps one connection per
 * device, so two processes with the same token throw each other out about once a
 * second, forever (`4000 superseded`), and each sweeps the other's transcode
 * scratch at start.
 *
 * The claim is a listening local socket (a named pipe on Windows) named after the
 * token. Unlike a PID file it cannot go stale: the OS drops it with the process,
 * and a socket file left behind by a crash refuses connections, which is how the
 * next start tells it from a live gateway.
 *
 * It only ever guards against a second copy; it must never keep a gateway from
 * starting. Anything unexpected (a folder that can't hold sockets, a path longer
 * than a socket path may be, about 100 characters) therefore counts as "claimed",
 * with `unchecked` saying why, so the caller can log that nothing was checked.
 */

export interface RunningGateway {
	/** Null when the other process didn't say (it answered nothing readable). */
	pid: number | null;
	/** Started by a service manager (the installers set `FINDERELLA_SERVICE`). */
	service: boolean;
}

export type InstanceClaim =
	| { held: true; release: () => void; unchecked?: string }
	| { held: false; running: RunningGateway };

const ASK_TIMEOUT_MS = 1_000;
/**
 * A socket path must fit `sockaddr_un.sun_path`: 104 bytes on macOS, 108 on Linux,
 * with the terminator. Checked here because Node 22 doesn't refuse a longer one, it
 * silently binds a cut-off name (in some parent folder, shared by every token).
 */
const MAX_SOCKET_PATH_BYTES = 100;

export function instanceSocketPath(
	token: string,
	platform: NodeJS.Platform = process.platform,
	dir: string = configDir()
): string {
	// Not the hub's token hash (plain sha256): pipe names can be listed by anyone.
	const id = createHash('sha256').update(`finderella-instance:${token}`).digest('hex').slice(0, 16);
	return platform === 'win32'
		? `\\\\.\\pipe\\finderella-storage-gateway-${id}`
		: join(dir, `running-${id}.sock`);
}

function listen(path: string, self: RunningGateway): Promise<Server> {
	return new Promise((resolve, reject) => {
		// Inert on purpose: say who we are, read nothing.
		const server = createServer((socket) => {
			socket.on('error', () => {});
			socket.end(JSON.stringify(self) + '\n');
		});
		server.once('error', reject);
		server.listen(path, () => {
			server.off('error', reject);
			server.on('error', () => {});
			// The claim lasts as long as the process, but must not be what keeps it alive.
			server.unref();
			resolve(server);
		});
	});
}

/** Who holds the socket, or null when nothing answers (a leftover from a crash). */
function ask(path: string): Promise<RunningGateway | null> {
	return new Promise((resolve) => {
		let connected = false;
		let text = '';
		let settled = false;
		const socket = connect(path);
		const finish = (value: RunningGateway | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket.destroy();
			resolve(value);
		};
		const answer = (): RunningGateway => {
			try {
				const parsed = JSON.parse(text) as Partial<RunningGateway>;
				return {
					pid: typeof parsed.pid === 'number' ? parsed.pid : null,
					service: parsed.service === true
				};
			} catch {
				return { pid: null, service: false };
			}
		};
		// Something accepted the connection: it is running, whatever it says.
		const timer = setTimeout(() => finish(connected ? answer() : null), ASK_TIMEOUT_MS);
		socket.setEncoding('utf8');
		socket.once('connect', () => {
			connected = true;
		});
		socket.on('data', (chunk: string) => {
			text += chunk;
		});
		socket.once('end', () => finish(answer()));
		socket.once('error', () => finish(connected ? answer() : null));
	});
}

/**
 * Who runs this pairing's gateway on this machine right now, or null. Only asks:
 * it claims nothing and leaves a leftover socket file where it is.
 */
export async function runningInstance(
	token: string,
	path: string = instanceSocketPath(token)
): Promise<RunningGateway | null> {
	if (process.platform !== 'win32' && Buffer.byteLength(path) > MAX_SOCKET_PATH_BYTES) return null;
	return ask(path);
}

export async function claimInstance(
	token: string,
	opts: { path?: string; service?: boolean } = {}
): Promise<InstanceClaim> {
	const path = opts.path ?? instanceSocketPath(token);
	const self: RunningGateway = { pid: process.pid, service: opts.service === true };
	const unguarded = (err: unknown): InstanceClaim => ({
		held: true,
		release: () => {},
		unchecked: (err as NodeJS.ErrnoException)?.code ?? String(err)
	});
	const windows = process.platform === 'win32';
	if (!windows && Buffer.byteLength(path) > MAX_SOCKET_PATH_BYTES) {
		return unguarded('the socket path is too long');
	}

	// Twice: the second try follows the removal of a leftover socket file.
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			if (!windows) mkdirSync(dirname(path), { recursive: true });
			const server = await listen(path, self);
			let released = false;
			return {
				held: true,
				release: () => {
					if (released) return;
					released = true;
					// Closing the handle also removes the socket file, synchronously,
					// so this is safe to call from an 'exit' listener.
					server.close();
				}
			};
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') return unguarded(err);
		}
		const running = await ask(path);
		if (running) return { held: false, running };
		// A pipe exists only while its process does: it is taken, just not answering.
		if (windows) return { held: false, running: { pid: null, service: false } };
		try {
			rmSync(path, { force: true });
		} catch (err) {
			return unguarded(err);
		}
	}
	// Lost a race for a leftover socket twice: someone else is starting too.
	return unguarded('EADDRINUSE');
}

/** What to tell someone whose `connect` found the gateway already running. */
export function alreadyRunningLines(
	running: RunningGateway,
	platform: NodeJS.Platform = process.platform
): string[] {
	const pid = running.pid === null ? '' : ` (pid ${running.pid})`;
	if (!running.service) {
		return [
			`Not started: this device's gateway is already running${pid}, in another terminal or process.`,
			'Two with the same pairing would keep disconnecting each other. Stop that one first to run it here.'
		];
	}
	const lines = [
		`Not started: this device's gateway is already running${pid}, as the installed service.`,
		'There is nothing more to start: the service keeps it connected and brings it back after a restart.'
	];
	if (platform === 'linux') {
		lines.push('Its log: journalctl --user -u finderella-storage-gateway -f');
	} else if (platform === 'darwin') {
		lines.push('Its log: ~/Library/Logs/finderella-storage-gateway.log');
	} else if (platform === 'win32') {
		lines.push('Its log: gateway.log in %LOCALAPPDATA%\\finderella-storage-gateway');
	}
	return lines;
}
