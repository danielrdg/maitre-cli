// Colours as untrusted text: only #rgb and #rrggbb pass. No imports.
export function parseColor(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return undefined;
  const h = m[1]!.toLowerCase();
  return '#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h);
}

const channels = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (c: number[]): string => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

// WCAG relative luminance.
export function luminance(color: string): number {
  const [r, g, b] = channels(color).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

// t = 0 is a, t = 1 is b.
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [channels(a), channels(b)];
  return toHex(x.map((v, i) => v + (y[i]! - v) * t));
}

export function rgba(color: string, alpha: number): string {
  return `rgba(${channels(color).join(', ')}, ${Math.round(Math.max(0, Math.min(1, alpha)) * 1000) / 1000})`;
}

// The colour moved towards black or white, whichever reads better, until it holds `min` against every background.
export function readable(color: string, against: string[], min: number): string {
  const worst = (c: string) => Math.min(...against.map((b) => contrast(c, b)));
  if (worst(color) >= min) return color;
  const toward = ['#000000', '#ffffff'].sort((a, b) => worst(b) - worst(a))[0]!;
  for (let t = 0.05; t < 1; t += 0.05) {
    const c = mix(color, toward, t);
    if (worst(c) >= min) return c;
  }
  return toward;
}
