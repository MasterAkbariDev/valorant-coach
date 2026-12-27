/**
 * Parser for VALORANT crosshair profile share codes.
 * Supports primary (P) settings: color index/custom hex, outlines, center dot,
 * inner lines (0*), and outer lines (1*).
 */

export interface ValorantCrosshairSpec {
  raw: string;
  color: string;
  outlineEnabled: boolean;
  outlineOpacity: number;
  outlineThickness: number;
  centerDotEnabled: boolean;
  centerDotSize: number;
  centerDotOpacity: number;
  innerEnabled: boolean;
  innerThickness: number;
  innerLength: number;
  innerLengthV: number;
  innerOffset: number;
  innerOpacity: number;
  outerEnabled: boolean;
  outerThickness: number;
  outerLength: number;
  outerLengthV: number;
  outerOffset: number;
  outerOpacity: number;
}

const VALORANT_COLORS: Record<number, string> = {
  0: "#ffffff", // White
  1: "#00ff00", // Green
  2: "#7fff00", // Yellow Green
  3: "#dfff00", // Green Yellow
  4: "#ffff00", // Yellow
  5: "#00ffff", // Cyan
  6: "#ff00ff", // Pink
  7: "#ff0000", // Red
  8: "#ffffff", // Custom (overridden by `u`)
};

export const CROSSHAIR_PRESETS: Array<{ label: string; code: string }> = [
  {
    label: "Classic 4×4 Cross",
    code: "0;P;h;0;f;0;0l;4;0v;4;0o;0;0a;1;0f;0;1b;0",
  },
  {
    label: "Green Outlined Dot",
    code: "0;c;1;P;o;0.404;d;1;m;1;0b;0;1t;0;1l;0;1o;0;1a;0;1m;0;1f;0",
  },
  {
    label: "Cyan Precision",
    code: "0;P;c;5;h;0;0l;3;0o;2;0a;1;0f;0;1b;0",
  },
];

function num(val: string | undefined, fallback: number): number {
  if (val === undefined) return fallback;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined) return fallback;
  return val === "1" || val === "true";
}

export function parseValorantCrosshair(code: string): ValorantCrosshairSpec {
  const raw = code.trim();
  const tokens = raw.split(";").map((t) => t.trim());

  // Extract global flags (like `c` before `P`) and `P` (primary) key-value pairs
  const kv: Record<string, string> = {};
  let section: "global" | "primary" | "other" = "global";

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (!t) continue;
    if (t === "0") {
      if (i === 0) continue;
    }
    if (t === "P") {
      section = "primary";
      continue;
    }
    if (t === "A" || t === "S") {
      section = "other";
      continue;
    }
    const next = tokens[i + 1];
    if (next !== undefined && section !== "other") {
      // Primary overrides global if duplicated
      if (section === "primary" || !(t in kv)) {
        kv[t] = next;
      }
      i += 1;
    }
  }

  const colorIdx = Math.round(num(kv.c, 0));
  let color = VALORANT_COLORS[colorIdx] ?? "#ffffff";
  if (colorIdx === 8 && kv.u && /^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(kv.u)) {
    color = `#${kv.u.slice(0, 6)}`;
  }

  const innerLen = Math.max(0, Math.min(20, num(kv["0l"], 6)));
  const innerLenV = kv["0v"] !== undefined ? Math.max(0, Math.min(20, num(kv["0v"], innerLen))) : innerLen;
  const outerLen = Math.max(0, Math.min(10, num(kv["1l"], 2)));
  const outerLenV = kv["1v"] !== undefined ? Math.max(0, Math.min(10, num(kv["1v"], outerLen))) : outerLen;

  return {
    raw,
    color,
    outlineEnabled: bool(kv.h, true),
    outlineOpacity: Math.max(0, Math.min(1, num(kv.o, 0.5))),
    outlineThickness: Math.max(1, Math.min(6, num(kv.t, 1))),
    centerDotEnabled: bool(kv.d, false),
    centerDotSize: Math.max(1, Math.min(6, num(kv.z, 2))),
    centerDotOpacity: Math.max(0, Math.min(1, num(kv.a, 1))),
    innerEnabled: bool(kv["0b"], true),
    innerThickness: Math.max(1, Math.min(10, num(kv["0t"], 2))),
    innerLength: innerLen,
    innerLengthV: innerLenV,
    innerOffset: Math.max(0, Math.min(20, num(kv["0o"], 3))),
    innerOpacity: Math.max(0, Math.min(1, num(kv["0a"], 0.8))),
    outerEnabled: bool(kv["1b"], true),
    outerThickness: Math.max(1, Math.min(10, num(kv["1t"], 2))),
    outerLength: outerLen,
    outerLengthV: outerLenV,
    outerOffset: Math.max(0, Math.min(40, num(kv["1o"], 10))),
    outerOpacity: Math.max(0, Math.min(1, num(kv["1a"], 0.35))),
  };
}
