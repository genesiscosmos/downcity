/** 作品配色与官方三色组合保护；画作颜色独立于 UI 主题。 */
export const PAPER = "#FAFAFA";
export const UI_INK = "#232323";
export const CREAM = "#F7F6F0";
export const INK = "#1B1B18";
export const BLACK = "#171717";
export const ROSE = "#B96F63";
export const TAN = "#C99A62";
export const PLUM = "#3B2934";
export const GRAY = "#8C8C82";
export const LINE = "#D8D6D0";
export const SWATCHES = [CREAM, INK, ROSE, TAN, PLUM, GRAY, BLACK] as const;
const OFFICIAL = [ROSE, TAN, PLUM];
/** The frozen Downcity mark is the rose / tan / plum tricolor together. */
export function is_official_tricolor(colors: string[]): boolean {
    const have = new Set(colors.map((c) => c.toUpperCase()));
    return OFFICIAL.every((c) => have.has(c));
}
export function luminance(hex: string): number {
    const h = hex.replace("#", "");
    const n = parseInt(h, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
export function ink_on(hex: string): boolean {
    return luminance(hex) > 0.62;
}
