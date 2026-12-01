import * as antigravity from "./antigravity.mjs";
import * as claude from "./claude.mjs";

export const adapters = {
  [claude.id]: claude,
  [antigravity.id]: antigravity,
};

export const normalizedEvents = [
  "pre-tool",
  "post-tool",
  "prompt",
  "stop",
  "session-start",
];
