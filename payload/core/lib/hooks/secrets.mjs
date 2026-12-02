import { basename } from "node:path";

const MAX_SCAN = 2 * 1024 * 1024;
const MAX_LINE = 600;

const TOKEN_PATTERNS = [
  ["private key block", /-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["GitHub fine-grained token", /\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ["Stripe-style live key", /\b[sr]k_live_[A-Za-z0-9]{20,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
];

const MEMORY_PATTERNS = [
  ["URL with credentials", /:\/\/[^\s/@:]+:[^\s/@]+@/],
  ["JWT", /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/],
  ["bearer token", /\bBearer\s+ey[A-Za-z0-9_-]{10,}/],
];

const SECRET_WORDS = [
  "SECRET",
  "PASSWORD",
  "TOKEN",
  "API_KEY",
  "PRIVATE_KEY",
  "ACCESS_KEY",
];
const ENV_FILE = /^\.env(?:\..+)?$/;
const ENV_TEMPLATE = /\.(?:example|sample|template|dist)$/;
const NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const PLACEHOLDER =
  /^(?:change.?me|your[-_ ]|example|placeholder|xxx|todo|<|\$\{|\$\(|process\.env)/i;

function isEnvFile(path) {
  const name = basename(path);
  return ENV_FILE.test(name) && !ENV_TEMPLATE.test(name);
}

function separatorIndex(line, loose) {
  const eq = line.indexOf("=");
  if (!loose) return eq;
  const colon = line.indexOf(":");
  if (eq < 1) return colon;
  return colon >= 1 ? Math.min(eq, colon) : eq;
}

function envAssignment(content, { loose = false } = {}) {
  for (const raw of content.split("\n")) {
    const line = raw.length > MAX_LINE ? raw.slice(0, MAX_LINE) : raw;
    const eq = separatorIndex(line, loose);
    if (eq < 1) continue;
    const written = line
      .slice(0, eq)
      .trim()
      .replace(/^export\s+/, "");
    const name = loose
      ? written
          .split(/\s+/)
          .pop()
          .replace(/^[>*`-]+/, "")
          .toUpperCase()
      : written;
    if (!NAME.test(name) || !SECRET_WORDS.some((word) => name.includes(word))) {
      continue;
    }
    const value = line
      .slice(eq + 1)
      .trim()
      .replace(loose ? /^['"`]|['"`]$/g : /^['"]|['"]$/g, "");
    if (
      value.length >= 8 &&
      !PLACEHOLDER.test(value) &&
      new Set(value).size > 3
    ) {
      return name;
    }
  }
  return null;
}

export function findSecret(content, path = "") {
  const text = content.length > MAX_SCAN ? content.slice(0, MAX_SCAN) : content;
  for (const [label, pattern] of TOKEN_PATTERNS) {
    if (pattern.test(text)) return label;
  }
  if (path !== "" && isEnvFile(path)) {
    const name = envAssignment(text);
    if (name) return `${name} assignment in an env file`;
  }
  return null;
}

export function findMemorySecret(content) {
  const text = content.length > MAX_SCAN ? content.slice(0, MAX_SCAN) : content;
  const token = findSecret(text);
  if (token) return token;
  for (const [label, pattern] of MEMORY_PATTERNS) {
    if (pattern.test(text)) return label;
  }
  const name = envAssignment(text, { loose: true });
  return name ? `${name} assignment` : null;
}
