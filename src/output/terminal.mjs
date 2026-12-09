import { isUnprintable } from "../../payload/core/lib/printable.mjs";

const ESC = String.fromCharCode(27);
const RESET = `${ESC}[0m`;
const ESCAPE_SEQUENCES = new RegExp(
  `${ESC}\\][^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)|${ESC}\\[[0-?]*[ -/]*[@-~]`,
  "g",
);

const RED_BELOW = 30;
const GREEN_FROM = 75;

function parseHex(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function hue([r, g, b]) {
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span === 0) return 0;
  if (max === r) return (60 * (((g - b) / span) % 6) + 360) % 360;
  if (max === g) return 60 * ((b - r) / span + 2);
  return 60 * ((r - g) / span + 4);
}

function nearestBasic(rgb) {
  const angle = hue(rgb);
  if (angle < RED_BELOW) return 31;
  if (angle < GREEN_FROM) return 33;
  return 32;
}

function nearest256([r, g, b]) {
  const level = (v) => Math.round((v / 255) * 5);
  return 16 + 36 * level(r) + 6 * level(g) + level(b);
}

export function createTerminal({
  stream,
  env = {},
  platform = process.platform,
} = {}) {
  const tty = stream?.isTTY === true && env.TERM !== "dumb";
  const noColor = env.NO_COLOR !== undefined && env.NO_COLOR !== "";
  const colorCapable = stream?.hasColors?.(env) === true;
  const color = tty && !noColor && colorCapable;
  const depth = color ? (stream.getColorDepth?.(env) ?? 1) : 1;
  const unicode =
    platform !== "win32" ||
    Boolean(env.WT_SESSION) ||
    env.TERM_PROGRAM === "vscode" ||
    env.ConEmuANSI === "ON";
  const columns = stream?.columns ?? 80;

  const wrap = (code, text) =>
    color ? `${ESC}[${code}m${text}${RESET}` : text;

  const paint = (hex, text) => {
    if (!color || !hex || depth < 4) return text;
    const rgb = parseHex(hex);
    if (depth >= 24) return wrap(`38;2;${rgb.join(";")}`, text);
    if (depth >= 8) return wrap(`38;5;${nearest256(rgb)}`, text);
    return wrap(nearestBasic(rgb), text);
  };

  return {
    tty,
    color,
    depth,
    unicode,
    columns,
    env,
    printable: (text) =>
      [...String(text ?? "").replace(ESCAPE_SEQUENCES, "")]
        .filter((char) => !isUnprintable(char))
        .join(""),
    bold: (text) => wrap(1, text),
    dim: (text) => wrap(2, text),
    green: (text) => wrap(32, text),
    red: (text) => wrap(31, text),
    cyan: (text) => wrap(36, text),
    paint,
  };
}
