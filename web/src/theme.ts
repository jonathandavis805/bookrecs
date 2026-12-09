import { api } from "./api";
import {
  contrast,
  DEFAULT_THEME,
  FONTS,
  isDark,
  onAccent,
  type Palette,
  PRESETS,
  paletteOf,
  parseTheme,
  type ThemeSetting,
} from "./palette";

function hsl(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

// ---------- Random ("I'm feeling lucky") ----------

export function randomTheme(rand: () => number = Math.random): ThemeSetting {
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];

  const dark = rand() < 0.5;
  const hue = between(0, 360);
  const tint = between(4, 22);
  const accentHue = (hue + pick([0, 30, -30, 150, 180, 210]) + between(-15, 15) + 360) % 360;

  const bg = hsl(hue, tint, dark ? between(6, 10) : between(92, 96));
  const card = hsl(hue, tint, dark ? between(12, 15) : between(98, 100));
  // HSL lightness is a poor proxy for luminance (yellow at 40% is far brighter than blue),
  // so walk lightness away from the surface until the color is legible on it.
  const legible = (h: number, s: number) => {
    let l = dark ? 55 : 50;
    while (contrast(hsl(h, s, l), card) < 4.5 && l > 0 && l < 100) l += dark ? 2 : -2;
    return hsl(h, s, l);
  };

  const colors: Palette = {
    bg,
    card,
    border: hsl(hue, tint, dark ? between(22, 26) : between(82, 86)),
    text: hsl(hue, Math.min(tint, 15), dark ? between(88, 94) : between(10, 16)),
    muted: hsl(hue, Math.min(tint, 15), dark ? between(64, 70) : between(36, 42)),
    accent: legible(accentHue, between(50, 80)),
    danger: legible(between(350, 370) % 360, 70),
    success: legible(between(110, 150), 50),
  };

  return { preset: "custom", colors, font: pick(FONTS).id };
}

// ---------- Applying ----------

function tokens(colors: Palette, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    ...colors,
    "border-strong": "color-mix(in srgb, var(--border), var(--text) 25%)",
    "accent-dark": "color-mix(in srgb, var(--accent) 85%, #000)",
    "on-accent": onAccent(colors),
    "danger-dark": "color-mix(in srgb, var(--danger) 85%, #000)",
    "danger-bg": "color-mix(in srgb, var(--danger) 10%, var(--card))",
    "danger-border": "color-mix(in srgb, var(--danger) 30%, var(--card))",
    "danger-hover": "color-mix(in srgb, var(--danger) 10%, transparent)",
    "success-bg": "color-mix(in srgb, var(--success) 10%, var(--card))",
    "success-border": "color-mix(in srgb, var(--success) 30%, var(--card))",
    hover: "color-mix(in srgb, var(--text) 6%, transparent)",
    unread: "color-mix(in srgb, var(--text) 5%, var(--bg))",
    "cover-bg": "color-mix(in srgb, var(--text) 10%, var(--bg))",
    ...overrides,
  };
}

// Each theme is scoped to [data-theme], so preview swatches can wear one regardless of the page's theme.
function block(id: string, colors: Palette, overrides?: Record<string, string>): string {
  const decls = Object.entries(tokens(colors, overrides)).map(([k, v]) => `--${k}:${v};`);
  return `[data-theme="${id}"]{color-scheme:${isDark(colors) ? "dark" : "light"};${decls.join("")}}`;
}

const STATIC_CSS = [
  ...PRESETS.map((t) => block(t.id, t.colors, t.overrides)),
  ...FONTS.map((f) => `[data-font="${f.id}"]{--font:${f.stack};font-family:var(--font);}`),
].join("\n");

let styleEl: HTMLStyleElement | null = null;

export function applyTheme(setting: ThemeSetting) {
  if (!styleEl) {
    styleEl = document.createElement("style");
    document.head.append(styleEl);
  }
  const custom = setting.colors ? block("custom", setting.colors) : "";
  styleEl.textContent = `${STATIC_CSS}\n${custom}`;
  document.documentElement.dataset.theme = setting.preset;
  document.documentElement.dataset.font = setting.font;
  // The phone's status bar matches the page top, which is the theme's background.
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", paletteOf(setting).bg);
}

const STORAGE_KEY = "bookrecs-theme";

export function loadTheme(): ThemeSetting {
  try {
    return parseTheme(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")) ?? DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function cacheTheme(setting: ThemeSetting) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(setting));
  } catch {
    // Private mode or blocked storage: the theme still applies for this visit
  }
}

// The account's theme wins over this browser's cached one once the user is known.
export function adoptAccountTheme(raw: unknown) {
  const setting = parseTheme(raw);
  if (!setting) return;
  applyTheme(setting);
  cacheTheme(setting);
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;

export function saveTheme(setting: ThemeSetting) {
  cacheTheme(setting);
  // Color pickers fire on every drag step; only the value they settle on is sent.
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    api("/api/me/theme", { method: "POST", body: JSON.stringify({ theme: setting }) }).catch(() => {});
  }, 600);
}
