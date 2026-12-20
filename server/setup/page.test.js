import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync(new URL('./page.html', import.meta.url), 'utf8');

describe('the setup page', () => {
	it('has the one place the server writes the connection into', () => {
		// index.js replaces this with `window.__connection`; without it the page's script stops at once.
		expect(page.split('<!--connection-->')).toHaveLength(2);
		expect(page.indexOf('<!--connection-->')).toBeLessThan(page.indexOf('window.__connection;'));
	});
});
