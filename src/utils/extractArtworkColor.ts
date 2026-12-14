const SAMPLE_SIZE = 16;
const HUE_BUCKETS = 12;
const MAX_CACHE_ENTRIES = 128;
const DEFAULT_AMBIENT_RGB = '44, 38, 28';

export interface ArtworkPalette {
  ambientRgb: string;
  glow2Rgb: string;
  glow3Rgb: string;
  accentRgb: string;
  accentHex: string;
}

const DEFAULT_PALETTE: ArtworkPalette = {
  ambientRgb: '196, 138, 68',
  glow2Rgb: '92, 118, 212',
  glow3Rgb: '146, 72, 148',
  accentRgb: '228, 190, 120',
  accentHex: '#E4BE78',
};

const ambientCache = new Map<string, string>();
const paletteCache = new Map<string, ArtworkPalette>();

function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const light = (max + min) / 2;

  if (delta === 0) {
    return [0, 0, light];
  }

  const sat = delta / (1 - Math.abs(2 * light - 1));
  let hue = 0;
  if (max === rn) {
    hue = ((gn - bn) / delta) % 6;
  } else if (max === gn) {
    hue = (bn - rn) / delta + 2;
  } else {
    hue = (rn - gn) / delta + 4;
  }

  return [((hue * 60) + 360) % 360, sat, light];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 1);
  const light = clamp(l, 0, 1);

  if (sat === 0) {
    const gray = Math.round(light * 255);
    return [gray, gray, gray];
  }

  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;

  let rPrime = 0;
  let gPrime = 0;
  let bPrime = 0;

  if (hue < 60) {
    rPrime = c;
    gPrime = x;
  } else if (hue < 120) {
    rPrime = x;
    gPrime = c;
  } else if (hue < 180) {
    gPrime = c;
    bPrime = x;
  } else if (hue < 240) {
    gPrime = x;
    bPrime = c;
  } else if (hue < 300) {
    rPrime = x;
    bPrime = c;
  } else {
    rPrime = c;
    bPrime = x;
  }

  return [
    Math.round((rPrime + m) * 255),
    Math.round((gPrime + m) * 255),
    Math.round((bPrime + m) * 255),
  ];
}

function formatRgb(r: number, g: number, b: number): string {
  return `${clamp(Math.round(r), 0, 255)}, ${clamp(Math.round(g), 0, 255)}, ${clamp(Math.round(b), 0, 255)}`;
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function toMutedMatteRgb(r: number, g: number, b: number): string {
  const [hue, sat, light] = rgbToHsl(r, g, b);
  // Keep matte, warm, and subdued so it tints the artwork backdrop without neon glow.
  const mutedSat = sat < 0.08 ? 0.12 : clamp(sat * 0.48, 0.16, 0.42);
  const mutedLight = clamp(light * 0.36, 0.14, 0.24);
  const [outR, outG, outB] = hslToRgb(hue, mutedSat, mutedLight);
  return formatRgb(outR, outG, outB);
}

function toGlowRgb(
  r: number,
  g: number,
  b: number,
  satMin = 0.46,
  satMax = 0.78,
  lightMin = 0.42,
  lightMax = 0.58,
): string {
  const [hue, sat, light] = rgbToHsl(r, g, b);
  const outHue = sat < 0.08 ? 34 : hue;
  const outSat = clamp(sat < 0.12 ? satMin : sat, satMin, satMax);
  const outLight = clamp(light, lightMin, lightMax);
  const [outR, outG, outB] = hslToRgb(outHue, outSat, outLight);
  return formatRgb(outR, outG, outB);
}

function toAccentColor(r: number, g: number, b: number): { accentRgb: string; accentHex: string } {
  const [hue, sat, light] = rgbToHsl(r, g, b);
  const targetHue = sat < 0.08 ? 38 : hue;
  const targetSat = clamp(sat < 0.08 ? 0.62 : sat, 0.58, 0.82);
  const targetLight = clamp(light, 0.66, 0.74);
  const [outR, outG, outB] = hslToRgb(targetHue, targetSat, targetLight);
  return {
    accentRgb: formatRgb(outR, outG, outB),
    accentHex: rgbToHex(outR, outG, outB),
  };
}

function fallbackAmbientRgb(seed: string): string {
  const hash = hashString(seed);
  // Bias fallback hues toward warm amber/umber/ochre when artwork cannot be sampled.
  const hue = 24 + (hash % 36);
  const sat = 0.24 + ((hash >>> 8) % 14) / 100;
  const light = 0.16 + ((hash >>> 16) % 6) / 100;
  const [r, g, b] = hslToRgb(hue, sat, light);
  return formatRgb(r, g, b);
}

function fallbackPalette(seed: string): ArtworkPalette {
  const hash = hashString(seed);
  // Deterministic warm/rich palettes (amber, rosewood, copper, ochre, coral-gold).
  const hue = (16 + (hash % 44) + (((hash >>> 6) % 3) * 115)) % 360;
  const sat = 0.58 + ((hash >>> 10) % 18) / 100;
  const light = 0.48 + ((hash >>> 16) % 10) / 100;

  const [ar, ag, ab] = hslToRgb(hue, sat, light);
  const [g2r, g2g, g2b] = hslToRgb((hue + 195) % 360, 0.56, 0.56);
  const [g3r, g3g, g3b] = hslToRgb((hue + 270) % 360, 0.42, 0.46);
  const { accentRgb, accentHex } = toAccentColor(ar, ag, ab);

  return {
    ambientRgb: formatRgb(ar, ag, ab),
    glow2Rgb: formatRgb(g2r, g2g, g2b),
    glow3Rgb: formatRgb(g3r, g3g, g3b),
    accentRgb,
    accentHex,
  };
}

interface ColorBucket {
  weight: number;
  rSum: number;
  gSum: number;
  bSum: number;
}

interface SampledBuckets {
  sortedBuckets: ColorBucket[];
  neutralAvg: [number, number, number] | null;
}

function extractPixelBuckets(img: HTMLImageElement): SampledBuckets | null {
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return null;
  }

  let data: Uint8ClampedArray;
  try {
    ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    data = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  } catch {
    return null;
  }

  const buckets: ColorBucket[] = Array.from({ length: HUE_BUCKETS }, () => ({
    weight: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
  }));

  let neutralWeight = 0;
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha < 128) {
      continue;
    }
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (luminance < 0.08 || luminance > 0.92) {
      continue;
    }

    const [hue, sat] = rgbToHsl(r, g, b);
    if (sat < 0.12) {
      neutralWeight += 1;
      neutralR += r;
      neutralG += g;
      neutralB += b;
      continue;
    }

    const bucketIndex = Math.floor(hue / (360 / HUE_BUCKETS)) % HUE_BUCKETS;
    const weight = 0.25 + sat * sat * 1.8;
    const bucket = buckets[bucketIndex];
    bucket.weight += weight;
    bucket.rSum += r * weight;
    bucket.gSum += g * weight;
    bucket.bSum += b * weight;
  }

  const sortedBuckets = buckets
    .filter((b) => b.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  const neutralAvg: [number, number, number] | null =
    neutralWeight > 0
      ? [neutralR / neutralWeight, neutralG / neutralWeight, neutralB / neutralWeight]
      : null;

  return { sortedBuckets, neutralAvg };
}

function sampleDominantRgb(img: HTMLImageElement, seed: string): string {
  const sampled = extractPixelBuckets(img);
  if (!sampled) {
    return fallbackAmbientRgb(seed);
  }

  const best = sampled.sortedBuckets[0];
  if (best) {
    return toMutedMatteRgb(
      best.rSum / best.weight,
      best.gSum / best.weight,
      best.bSum / best.weight,
    );
  }

  if (sampled.neutralAvg) {
    return toMutedMatteRgb(...sampled.neutralAvg);
  }

  return fallbackAmbientRgb(seed);
}

function sampleArtworkPalette(img: HTMLImageElement, seed: string): ArtworkPalette {
  const sampled = extractPixelBuckets(img);
  if (!sampled) {
    return fallbackPalette(seed);
  }

  const { sortedBuckets, neutralAvg } = sampled;
  const primary = sortedBuckets[0];

  if (!primary) {
    if (neutralAvg) {
      const [nr, ng, nb] = neutralAvg;
      const { accentRgb, accentHex } = toAccentColor(nr, ng, nb);
      return {
        ambientRgb: toGlowRgb(nr, ng, nb, 0.22, 0.34, 0.38, 0.50),
        glow2Rgb: DEFAULT_PALETTE.glow2Rgb,
        glow3Rgb: DEFAULT_PALETTE.glow3Rgb,
        accentRgb,
        accentHex,
      };
    }
    return fallbackPalette(seed);
  }

  const r0 = primary.rSum / primary.weight;
  const g0 = primary.gSum / primary.weight;
  const b0 = primary.bSum / primary.weight;
  const [hue0] = rgbToHsl(r0, g0, b0);

  const ambientRgb = toGlowRgb(r0, g0, b0, 0.48, 0.78, 0.44, 0.58);
  const { accentRgb, accentHex } = toAccentColor(r0, g0, b0);

  const secondary = sortedBuckets[1];
  let glow2Rgb: string;
  if (secondary && secondary.weight >= primary.weight * 0.1) {
    glow2Rgb = toGlowRgb(
      secondary.rSum / secondary.weight,
      secondary.gSum / secondary.weight,
      secondary.bSum / secondary.weight,
      0.44,
      0.74,
      0.44,
      0.6,
    );
  } else {
    const [g2r, g2g, g2b] = hslToRgb((hue0 + 195) % 360, 0.56, 0.56);
    glow2Rgb = formatRgb(g2r, g2g, g2b);
  }

  const tertiary = sortedBuckets[2];
  let glow3Rgb: string;
  if (tertiary && tertiary.weight >= primary.weight * 0.08) {
    glow3Rgb = toGlowRgb(
      tertiary.rSum / tertiary.weight,
      tertiary.gSum / tertiary.weight,
      tertiary.bSum / tertiary.weight,
      0.38,
      0.7,
      0.4,
      0.54,
    );
  } else {
    const [g3r, g3g, g3b] = hslToRgb((hue0 + 270) % 360, 0.42, 0.46);
    glow3Rgb = formatRgb(g3r, g3g, g3b);
  }

  return {
    ambientRgb,
    glow2Rgb,
    glow3Rgb,
    accentRgb,
    accentHex,
  };
}

function storeCached<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
}

/**
 * Extracts a warm muted dominant RGB triplet (`"r, g, b"`) from album artwork
 * for the `--art-ambient-rgb` matte backdrop behind the active Now Playing artwork.
 */
export async function extractArtworkColor(
  artworkUrl?: string,
  fallbackSeed?: string,
): Promise<string> {
  const seed = fallbackSeed || artworkUrl || 'vesper';
  if (!artworkUrl) {
    return DEFAULT_AMBIENT_RGB;
  }

  const cacheKey = `${artworkUrl}::${seed}`;
  const cached = ambientCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const fallback = fallbackAmbientRgb(seed);
    storeCached(ambientCache, cacheKey, fallback);
    return fallback;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (rgb: string) => {
      storeCached(ambientCache, cacheKey, rgb);
      resolve(rgb);
    };

    img.onload = () => finish(sampleDominantRgb(img, seed));
    img.onerror = () => finish(fallbackAmbientRgb(seed));
    img.src = artworkUrl;
  });
}

/**
 * Extracts a multi-glow ambient + luminous high-contrast chameleon accent palette
 * from album artwork, falling back to deterministic warm palettes or champagne-gold.
 */
export async function extractArtworkPalette(
  artworkUrl?: string,
  fallbackSeed?: string,
): Promise<ArtworkPalette> {
  if (!artworkUrl) {
    return DEFAULT_PALETTE;
  }

  const seed = fallbackSeed || artworkUrl || 'vesper';
  const cacheKey = `${artworkUrl}::${seed}`;
  const cached = paletteCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const fallback = fallbackPalette(seed);
    storeCached(paletteCache, cacheKey, fallback);
    return fallback;
  }

  return new Promise<ArtworkPalette>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (palette: ArtworkPalette) => {
      storeCached(paletteCache, cacheKey, palette);
      resolve(palette);
    };

    img.onload = () => finish(sampleArtworkPalette(img, seed));
    img.onerror = () => finish(fallbackPalette(seed));
    img.src = artworkUrl;
  });
}

/** Applies the extracted RGB triplet to `:root`'s `--art-ambient-rgb` custom property. */
export function applyArtworkAmbientCssVar(rgb: string): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.style.setProperty('--art-ambient-rgb', rgb);
}

/** Applies the extracted multi-glow and chameleon accent CSS custom properties to `:root`. */
export function applyArtworkPaletteCssVars(palette: ArtworkPalette): void {
  if (typeof document === 'undefined') {
    return;
  }
  const style = document.documentElement.style;
  style.setProperty('--art-ambient-rgb', palette.ambientRgb);
  style.setProperty('--art-glow-2-rgb', palette.glow2Rgb);
  style.setProperty('--art-glow-3-rgb', palette.glow3Rgb);
  style.setProperty('--accent-rgb', palette.accentRgb);
  style.setProperty('--accent-gold', palette.accentHex);
  style.setProperty('--accent', palette.accentHex);
  style.setProperty('--accent-gold-soft', `rgba(${palette.accentRgb}, 0.16)`);
  style.setProperty('--accent-gold-border', `rgba(${palette.accentRgb}, 0.42)`);
}

/** Evicts the in-memory artwork ambient color and palette caches. */
export function clearArtworkAmbientCache(): void {
  ambientCache.clear();
  paletteCache.clear();
}
