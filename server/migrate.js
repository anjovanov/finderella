/**
 * Applies the SQL migrations in drizzle/ to DATABASE_URL, then exits.
 *
 * Release installs (the hub tarball, the Docker image) run `npm ci --omit=dev`,
 * which leaves out drizzle-kit, so `npm run db:migrate` isn't available there.
 * drizzle-orm's migrator reads the same files and keeps the same
 * drizzle.__drizzle_migrations journal, so the two are interchangeable.
 *
 *   node --env-file-if-exists=.env server/migrate.js   (npm run db:migrate:deploy)
 *
 * The pre-boot setup (server/setup) imports `runMigrations` to create the
 * tables of a database it was just given.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/** @param {string} url */
export async function runMigrations(url) {
	const client = postgres(url, { max: 1, onnotice: () => {} });
	try {
		await migrate(drizzle(client), {
			migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url))
		});
	} finally {
		await client.end();
	}
}

// Run directly (not imported): the command-line tool.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error('DATABASE_URL is not set');
		process.exit(1);
	}
	await runMigrations(url);
	console.log('finderella: database migrations are up to date');
}
