/**
 * Looks at a PostgreSQL database before the hub is pointed at it: can we
 * connect, is the server new enough, may this user create tables, and what is
 * already in there.
 */
import postgres from 'postgres';
import { MIN_POSTGRES_VERSION_NUM } from './core.js';

/**
 * @typedef {'empty' | 'finderella' | 'unjournaled' | 'other'} DatabaseState
 *   empty: nothing in it. finderella: a hub's database with its migration journal.
 *   unjournaled: a hub's tables without the journal (made with `db:push`); migrations
 *   can't run on it. other: someone else's tables.
 */

/**
 * @param {string} url
 * @returns {Promise<{ version: string, versionOk: boolean, canCreate: boolean, state: DatabaseState }>}
 *   Rejects with the driver's error when the connection fails.
 */
export async function inspectDatabase(url) {
	const sql = postgres(url, { max: 1, connect_timeout: 8, idle_timeout: 2, onnotice: () => {} });
	try {
		const [server] = await sql`
			select current_setting('server_version') as version,
			       current_setting('server_version_num')::int as version_num`;
		const [rights] = await sql`
			select has_database_privilege(current_user, current_database(), 'CREATE') as database,
			       coalesce(has_schema_privilege(current_user, 'public', 'CREATE'), false) as schema`;
		const [found] = await sql`
			select to_regclass('drizzle.__drizzle_migrations') is not null as journal,
			       to_regclass('public.site_settings') is not null as hub_tables,
			       (select count(*)::int from information_schema.tables
			         where table_schema = 'public') as tables`;
		/** @type {DatabaseState} */
		const state = found.journal
			? 'finderella'
			: found.hub_tables
				? 'unjournaled'
				: found.tables > 0
					? 'other'
					: 'empty';
		return {
			version: String(server.version).split(' ')[0],
			versionOk: server.version_num >= MIN_POSTGRES_VERSION_NUM,
			canCreate: rights.database && rights.schema,
			state
		};
	} finally {
		await sql.end({ timeout: 2 }).catch(() => {});
	}
}
