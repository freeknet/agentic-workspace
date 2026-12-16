/** Text colour that reads on a #rrggbb fill (WCAG relative luminance). */
export function readableOn(hex: string): string {
	const n = Number.parseInt(hex.slice(1), 16);
	if (!/^#[0-9a-f]{6}$/i.test(hex) || Number.isNaN(n)) return "#fff";
	const lin = (c: number) => {
		const v = c / 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	};
	const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
	// Contrast with white vs with near-black; pick the better.
	return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.0526) ? "#fff" : "#1f1f1f";
}

/** A light wash of a colour over the page background. */
export function softFill(color: string, pct = 16): string {
	return `color-mix(in srgb, ${color} ${pct}%, var(--mui-palette-background-paper))`;
}
