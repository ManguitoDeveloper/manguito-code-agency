const cache = new Map();

function escapeLiteral(ch) {
  return ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

export function globToRegExp(glob) {
  const cached = cache.get(glob);
  if (cached) return cached;
  let out = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      i += slash ? 2 : 1;
      out += slash ? "(?:.*/)?" : ".*";
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "{") {
      depth += 1;
      out += "(?:";
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      out += ")";
    } else if (ch === "," && depth > 0) {
      out += "|";
    } else {
      out += escapeLiteral(ch);
    }
  }
  const regex = new RegExp(`^${out}${")".repeat(depth)}$`);
  cache.set(glob, regex);
  return regex;
}

export function matchesAny(globs, path) {
  if (!Array.isArray(globs)) return false;
  return globs.some(
    (glob) => typeof glob === "string" && globToRegExp(glob).test(path),
  );
}
