/** Stable identity colors for icons and labels. The nearest SDK theme sets lightness. */

/** Keep the order fixed: changing the index of a hue changes existing identities. */
const colors = [15, 40, 70, 95, 130, 155, 185, 215, 250, 275, 305, 340].map(hue => ({
  tag: {
    background: `oklch(var(--identity-background-lightness, 95%) 0.027 ${hue})`,
    color: `oklch(var(--identity-text-lightness, 41%) 0.095 ${hue})`,
  },
  tile: {
    background: `oklch(var(--identity-tile-lightness, 90%) 0.055 ${hue})`,
    color: `oklch(var(--identity-text-lightness, 41%) 0.11 ${hue})`,
  },
  icon: `oklch(var(--identity-icon-lightness, 50%) 0.11 ${hue})`,
} as const));

/** Hash the stable ID, not the display name. Multiple IDs may share a palette entry. */
export function color(id: string) {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
  }
  return colors[(hash >>> 0) % colors.length]!;
}
