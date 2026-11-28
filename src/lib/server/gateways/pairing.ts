import { randomInt } from 'node:crypto';
import { and, gt, isNull } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { gatewayPairingCode } from '$lib/server/db/schema';

const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
// No confusable characters (0/O, 1/I/L).
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateCode(): string {
	return Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

export interface IssuedPairingCode {
	code: string;
	gatewayName: string;
	expiresAt: string;
}

/**
 * A single-use claim code for one device (Admin → Devices and the setup wizard).
 * `gatewayName` becomes the device's name when the gateway claims the code
 * (POST /api/gateway/pair).
 */
export async function createPairingCode(
	userId: string,
	gatewayName: string
): Promise<IssuedPairingCode> {
	const code = generateCode();
	const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);
	await db
		.insert(gatewayPairingCode)
		.values({ code, gatewayName, createdByUserId: userId, expiresAt });
	return { code, gatewayName, expiresAt: expiresAt.toISOString() };
}

/** Codes nobody claimed yet and that can still be used. */
export async function pendingPairingCodes(): Promise<IssuedPairingCode[]> {
	const rows = await db.query.gatewayPairingCode.findMany({
		where: and(
			isNull(gatewayPairingCode.claimedByGatewayId),
			gt(gatewayPairingCode.expiresAt, new Date())
		)
	});
	return rows.map((c) => ({
		code: c.code,
		gatewayName: c.gatewayName,
		expiresAt: c.expiresAt.toISOString()
	}));
}
