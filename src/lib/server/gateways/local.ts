import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { eq } from 'drizzle-orm';
import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { HUB_ONLY_ENV, localHubUrl, nextRestartDelay } from '$lib/data/local-gateway';
import { db } from '$lib/server/db';
import { gateway } from '$lib/server/db/schema';
import { log } from '$lib/server/log';
import { recordDeviceEvent } from './events';

/**
 * The hub's own storage gateway: the bundled gateway CLI, run as a child
 * process for media that lives on the hub's machine. One `gateway` row with
 * `managed = true`; no pairing code and no config file — every start mints a
 * new token, stores its hash on the row and hands the token to the child.
 *
 * The child treats the end of its stdin as "the hub is gone" (FINDERELLA_MANAGED),
 * so it and its ffmpegs stop with the hub on every platform, crashes included.
 */

/** After asking the child to stop, how long before it is killed (its own grace is 5 s). */
const STOP_GRACE_MS = 6_000;

interface Supervisor {
	child: ChildProcess | null;
	gatewayId: string | null;
	startedAt: number;
	delayMs: number;
	restartTimer: ReturnType<typeof setTimeout> | null;
	/** Set while stopping on purpose: the exit must not schedule a restart. */
	stopping: boolean;
	exitHookInstalled: boolean;
}

// On globalThis: the dev server re-instantiates this module on edits, and a second
// supervisor would start a second gateway beside the first.
const store = globalThis as { __finderellaLocalGateway?: Supervisor };
const supervisor = (store.__finderellaLocalGateway ??= {
	child: null,
	gatewayId: null,
	startedAt: 0,
	delayMs: 0,
	restartTimer: null,
	stopping: false,
	exitHookInstalled: false
});

/** The gateway CLI shipped with the hub (release tarball, Docker image, or a source checkout after its build). */
function cliPath(): string {
	return join(
		process.env.FINDERELLA_ROOT ?? process.cwd(),
		'packages',
		'storage-gateway',
		'dist',
		'cli.js'
	);
}

export function localGatewayAvailable(): boolean {
	return existsSync(cliPath());
}

async function managedRow() {
	return db.query.gateway.findFirst({
		columns: { id: true, name: true },
		where: eq(gateway.managed, true)
	});
}

export interface LocalGatewayStatus {
	/** The gateway CLI is present on this install. */
	available: boolean;
	/** The hub's own gateway, once it was started from the UI. */
	gatewayId: string | null;
	running: boolean;
}

export async function localGatewayStatus(): Promise<LocalGatewayStatus> {
	const row = await managedRow();
	return {
		available: localGatewayAvailable(),
		gatewayId: row?.id ?? null,
		running: supervisor.child !== null
	};
}

export type StartLocalGatewayResult =
	{ ok: true; gatewayId: string } | { ok: false; reason: 'unavailable' };

/** Create the hub's own gateway (once) and start it. `name` is what the Devices page shows. */
export async function startLocalGateway(input: {
	actorUserId: string;
	name: string;
}): Promise<StartLocalGatewayResult> {
	if (!localGatewayAvailable()) return { ok: false, reason: 'unavailable' };
	let row = await managedRow();
	if (!row) {
		[row] = await db
			.insert(gateway)
			.values({
				name: input.name,
				// Replaced by the first start; nothing ever holds this token.
				tokenHash: hashToken(randomBytes(32).toString('hex')),
				pairedByUserId: input.actorUserId,
				managed: true
			})
			.returning({ id: gateway.id, name: gateway.name });
		await recordDeviceEvent({
			type: 'device.paired',
			actorUserId: input.actorUserId,
			gatewayId: row.id,
			gatewayName: row.name
		});
	}
	await run(row.id);
	return { ok: true, gatewayId: row.id };
}

/** Boot: start the hub's own gateway if one was set up. Called from `init`. */
export async function startManagedGateway(): Promise<void> {
	const row = await managedRow();
	if (!row) return;
	if (!localGatewayAvailable()) {
		log.warn({ path: cliPath() }, 'local gateway is set up but its CLI is missing; not starting');
		return;
	}
	await run(row.id);
}

/** Stop the hub's own gateway and wait for it (and its ffmpegs) to be gone. */
export async function stopLocalGateway(): Promise<void> {
	supervisor.stopping = true;
	if (supervisor.restartTimer) clearTimeout(supervisor.restartTimer);
	supervisor.restartTimer = null;
	const child = supervisor.child;
	if (!child) return;
	await new Promise<void>((resolve) => {
		const kill = setTimeout(() => child.kill(), STOP_GRACE_MS);
		child.once('exit', () => {
			clearTimeout(kill);
			resolve();
		});
		// The polite request: the child shuts down when its stdin ends.
		child.stdin?.end();
	});
}

function hashToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

async function run(gatewayId: string): Promise<void> {
	if (supervisor.child) return;
	supervisor.stopping = false;
	if (supervisor.restartTimer) clearTimeout(supervisor.restartTimer);
	supervisor.restartTimer = null;

	const token = randomBytes(32).toString('hex');
	const updated = await db
		.update(gateway)
		.set({ tokenHash: hashToken(token) })
		.where(eq(gateway.id, gatewayId))
		.returning({ id: gateway.id });
	// Revoked in the meantime: nothing to run.
	if (updated.length === 0) return;

	const childEnv: NodeJS.ProcessEnv = { ...process.env };
	for (const name of HUB_ONLY_ENV) delete childEnv[name];
	childEnv.FINDERELLA_HUB = localHubUrl({
		override: env.FINDERELLA_LOCAL_HUB_URL,
		dev,
		origin: env.ORIGIN,
		host: process.env.HOST,
		port: process.env.PORT
	});
	childEnv.FINDERELLA_TOKEN = token;
	childEnv.FINDERELLA_MANAGED = '1';

	const child = spawn(process.execPath, [cliPath(), 'connect'], {
		env: childEnv,
		stdio: ['pipe', 'pipe', 'pipe'],
		windowsHide: true
	});
	supervisor.child = child;
	supervisor.gatewayId = gatewayId;
	supervisor.startedAt = Date.now();
	log.info({ gatewayId, pid: child.pid, hub: childEnv.FINDERELLA_HUB }, 'local gateway started');

	for (const stream of [child.stdout, child.stderr]) {
		if (!stream) continue;
		createInterface({ input: stream }).on('line', (line) => {
			log.info({ source: 'local-gateway' }, line.replace(/^\[gateway\] /, ''));
		});
	}
	// A closed pipe while the child is dying must not take the hub down.
	child.stdin?.on('error', () => {});
	child.on('error', (err) => log.error({ err }, 'local gateway could not be started'));
	child.on('exit', (code, signal) => {
		if (supervisor.child !== child) return;
		supervisor.child = null;
		if (supervisor.stopping) {
			log.info({ gatewayId }, 'local gateway stopped');
			return;
		}
		supervisor.delayMs = nextRestartDelay(supervisor.delayMs, Date.now() - supervisor.startedAt);
		log.warn(
			{ gatewayId, code, signal, restartInMs: supervisor.delayMs },
			'local gateway exited; restarting'
		);
		const timer = setTimeout(() => {
			supervisor.restartTimer = null;
			void run(gatewayId).catch((err) => log.error({ err }, 'local gateway restart failed'));
		}, supervisor.delayMs);
		timer.unref?.();
		supervisor.restartTimer = timer;
	});

	// Last resort when the hub exits without going through stopLocalGateway (the
	// dev server's own shutdown): the child also notices its stdin ending.
	if (!supervisor.exitHookInstalled) {
		supervisor.exitHookInstalled = true;
		process.once('exit', () => store.__finderellaLocalGateway?.child?.kill());
	}
}
