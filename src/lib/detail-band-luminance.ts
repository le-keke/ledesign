import type { DetailBg } from '@data/project-details';

/** Solid fills from `detail.css` — keep in sync when bands change. */
export const DETAIL_BG_HEX: Record<DetailBg, string> = {
  detail_bg_light: '#ffffff',
  detail_bg_dark: '#000000',
  detail_bg_grey: '#f0f0f0',
  detail_bg_tbvp_dark: '#5f5f5f',
  detail_bg_tbvp_grey: '#dddddd',
  detail_bg_versionai_grey: '#f5f6f7',
  detail_bg_tbweb_grey: '#d9d9d9',
  detail_bg_tdc_cover: '#e3e3e3',
  detail_bg_tdc_soft: '#f9f9f9',
};

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function channelLinear(c: number) {
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance (sRGB), 0–1. */
export function wcagRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  const R = channelLinear(r);
  const G = channelLinear(g);
  const B = channelLinear(b);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

export function isLightBand(bg: DetailBg): boolean {
  return wcagRelativeLuminance(DETAIL_BG_HEX[bg]) > 0.5;
}

const SKELETON_LIGHT =
  '--detail-skeleton-pulse: rgba(0, 0, 0, 0.025); --detail-skeleton-pulse-peak: rgba(0, 0, 0, 0.045);';
const SKELETON_DARK =
  '--detail-skeleton-pulse: rgba(255, 255, 255, 0.028); --detail-skeleton-pulse-peak: rgba(255, 255, 255, 0.05);';

/** Inline style for skeleton breathe on this band (colored bands need no manual flag). */
export function bandSkeletonStyle(bg: DetailBg): string {
  return isLightBand(bg) ? SKELETON_LIGHT : SKELETON_DARK;
}

/** Client fallback when only computed background-color is available. */
export function skeletonStyleFromCssColor(cssColor: string): string | null {
  const rgb = parseCssRgb(cssColor);
  if (!rgb) return null;
  const [r, g, b] = rgb;
  const lum =
    0.2126 * channelLinear(r / 255) +
    0.7152 * channelLinear(g / 255) +
    0.0722 * channelLinear(b / 255);
  return lum > 0.5 ? SKELETON_LIGHT : SKELETON_DARK;
}

function parseCssRgb(input: string): [number, number, number] | null {
  const s = input.trim();
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16),
      ];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}