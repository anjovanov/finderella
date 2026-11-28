import { createHash } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { revokedGatewayToken } from '$lib/server/db/schema';

/** A tombstone older than this has done its job: that device has long stopped asking. */
const KEEP_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Remember a revoked device's token (by hash), so its gateway can be told
 * "revoked" when it next connects. Called right before the `gateway` row is deleted.
 */
export async function rememberRevokedToken(tokenHash: string): Promise<void> {
	await db.insert(revokedGatewayToken).values({ tokenHash }).onConflictDoNothing();
	await db
		.delete(revokedGatewayToken)
		.where(lt(revokedGatewayToken.revokedAt, new Date(Date.now() - KEEP_MS)));
}

/** Whether this bearer token belonged to a device that was revoked. */
export async function isRevokedToken(token: string): Promise<boolean> {
	const tokenHash = createHash('sha256').update(token).digest('hex');
	const row = await db.query.revokedGatewayToken.findFirst({
		columns: { tokenHash: true },
		where: eq(revokedGatewayToken.tokenHash, tokenHash)
	});
	return row !== undefined;
}
