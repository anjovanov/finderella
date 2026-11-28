import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { error, json, type RequestHandler } from '@sveltejs/kit';
import { z } from 'zod';
import { db } from '$lib/server/db';
import { gateway, gatewayPairingCode } from '$lib/server/db/schema';
import { recordDeviceEvent } from '$lib/server/gateways/events';
import { log } from '$lib/server/log';

// Older gateways also send a `name`; zod drops it. The device is named on the hub.
const PairRequest = z.object({
	code: z.string().min(4).max(32)
});

/**
 * Gateway pairing (public route — the gateway has no session). The user names
 * the device and generates a short-lived claim code in /admin/devices; the
 * gateway presents it once and receives its long-lived bearer token. Only the
 * sha256 of the token is stored.
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'invalid JSON body');
	}
	const parsed = PairRequest.safeParse(body);
	if (!parsed.success) error(400, 'expected { code }');

	const code = parsed.data.code.trim().toUpperCase();
	const row = await db.query.gatewayPairingCode.findFirst({
		where: and(
			eq(gatewayPairingCode.code, code),
			isNull(gatewayPairingCode.claimedByGatewayId),
			gt(gatewayPairingCode.expiresAt, new Date())
		)
	});
	if (!row) error(403, 'invalid, expired, or already-used pairing code');

	const token = randomBytes(32).toString('hex');
	const tokenHash = createHash('sha256').update(token).digest('hex');
	const [created] = await db
		.insert(gateway)
		.values({
			name: row.gatewayName,
			tokenHash,
			pairedByUserId: row.createdByUserId
		})
		.returning({ id: gateway.id, name: gateway.name });
	await db
		.update(gatewayPairingCode)
		.set({ claimedByGatewayId: created.id })
		.where(eq(gatewayPairingCode.id, row.id));

	// Credited to the admin who generated the code.
	await recordDeviceEvent({
		type: 'device.paired',
		actorUserId: row.createdByUserId,
		gatewayId: created.id,
		gatewayName: created.name
	});
	log.info({ gatewayId: created.id, name: created.name }, 'gateway paired');
	return json({ gatewayId: created.id, name: created.name, token });
};
