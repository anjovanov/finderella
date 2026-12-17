import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	ACCENT_PRESETS,
	APP_NAME_MAX,
	BODY_FONTS,
	DEFAULT_BRANDING,
	FONTS,
	accentPreset,
	brandStyleSheet,
	brandStyleVars,
	fontOption,
	normalizeBranding,
	pageTitle
} from './branding';

describe('normalizeBranding', () => {
	it('defaults everything for empty input', () => {
		expect(normalizeBranding(null)).toEqual(DEFAULT_BRANDING);
		expect(normalizeBranding({})).toEqual(DEFAULT_BRANDING);
	});

	it('trims and caps the name, and a blank one falls back', () => {
		expect(normalizeBranding({ appName: '  Cinema  ' }).appName).toBe('Cinema');
		expect(normalizeBranding({ appName: 'x'.repeat(50) }).appName).toHaveLength(APP_NAME_MAX);
		expect(normalizeBranding({ appName: '   ' }).appName).toBe('Finderella');
	});

	it('turns a blank tagline into null', () => {
		expect(normalizeBranding({ tagline: '  ' }).tagline).toBeNull();
		expect(normalizeBranding({ tagline: ' Movie night ' }).tagline).toBe('Movie night');
	});

	it('replaces unknown ids, and display fonts are headings only', () => {
		const b = normalizeBranding({
			accent: 'chartreuse',
			bodyFont: 'cinzel',
			headingFont: 'cinzel'
		});
		expect(b.accent).toBe('blue');
		expect(b.bodyFont).toBe('inter');
		expect(b.headingFont).toBe('cinzel');
	});
});

describe('brandStyleSheet', () => {
	it('covers the stock theme too, so a reset outranks the stylesheet the page loaded with', () => {
		const css = brandStyleSheet(DEFAULT_BRANDING);
		expect(css).toContain(`:root:root{--primary:${accentPreset('blue').light.primary};`);
		expect(css).toContain("--brand-font-heading:'Cinzel Variable', serif");
	});

	it('never contains the name or the tagline', () => {
		expect(brandStyleSheet({ ...DEFAULT_BRANDING, appName: 'Cinema', tagline: 'Hi' })).toBe(
			brandStyleSheet(DEFAULT_BRANDING)
		);
	});

	it('sets the light and dark tokens of the preset and the fonts', () => {
		const css = brandStyleSheet({
			...DEFAULT_BRANDING,
			accent: 'violet',
			bodyFont: 'figtree',
			headingFont: 'playfair-display'
		});
		const violet = ACCENT_PRESETS.find((p) => p.value === 'violet')!;
		expect(css).toContain(`:root:root{--primary:${violet.light.primary};`);
		expect(css).toContain(`:root.dark,:root .dark{--primary:${violet.dark.primary};`);
		expect(css).toContain("--brand-font-heading:'Playfair Display Variable', serif");
		expect(css).toContain("--brand-font-body:'Figtree Variable', sans-serif");
	});
});

describe('tables', () => {
	it('keeps the default branding identical to the stock layout.css tokens', () => {
		const css = readFileSync('src/routes/layout.css', 'utf8');
		const block = (selector: string) => css.split(`\n${selector} {\n`)[1].split('\n}')[0];
		const light = block(':root');
		const dark = block('.dark');
		for (const [name, value] of Object.entries(brandStyleVars(DEFAULT_BRANDING, 'light'))) {
			expect(light).toContain(`\t${name}: ${value};`);
		}
		for (const [name, value] of Object.entries(brandStyleVars(DEFAULT_BRANDING, 'dark'))) {
			// Fonts don't change with the theme, so only :root sets them.
			if (name.startsWith('--brand-font')) expect(dark).not.toContain(name);
			else expect(dark).toContain(`\t${name}: ${value};`);
		}
	});

	it('falls back to the defaults for an unknown id', () => {
		expect(accentPreset('chartreuse').value).toBe(DEFAULT_BRANDING.accent);
		expect(fontOption('comic-sans').value).toBe(DEFAULT_BRANDING.bodyFont);
	});

	it('has unique ids and complete entries', () => {
		expect(new Set(ACCENT_PRESETS.map((p) => p.value)).size).toBe(ACCENT_PRESETS.length);
		expect(new Set(FONTS.map((f) => f.value)).size).toBe(FONTS.length);
		for (const p of ACCENT_PRESETS) {
			for (const c of [p.light.primary, p.light.primaryForeground, p.dark.primary]) {
				expect(c).toMatch(/^oklch\([\d.]+ [\d.]+ [\d.]+\)$/);
			}
		}
		expect(BODY_FONTS.every((f) => f.category === 'sans')).toBe(true);
	});
});

describe('pageTitle', () => {
	it('suffixes the app name', () => {
		expect(pageTitle('Movies', 'Cinema')).toBe('Movies · Cinema');
		expect(pageTitle(null, 'Cinema')).toBe('Cinema');
	});
});
