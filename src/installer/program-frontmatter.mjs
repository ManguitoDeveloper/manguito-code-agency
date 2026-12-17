const BOM = "\ufeff";
const OPENING = /^---[ \t]*\r?\n/;
const CLOSING = /^---[ \t]*\r?$/;
const BAD_BREAK = /\r|[\u0085\u2028\u2029]/;
const KEY_LINE = /^([A-Za-z0-9_-]+):(?:\s|$)/;

function continues(line) {
  return (
    line.trim() === "" ||
    /^[ \t]/.test(line) ||
    /^-(\s|$)/.test(line) ||
    line.startsWith("#")
  );
}

function recognized(line) {
  return KEY_LINE.test(line) || continues(line);
}

function frontmatterOf(content) {
  const text = Buffer.from(content).toString("utf8");
  const bom = text.startsWith(BOM) ? BOM : "";
  const rest = text.slice(bom.length);
  const opening = OPENING.exec(rest);
  if (opening === null) return null;
  const lines = rest.slice(opening[0].length).split("\n");
  return {
    head: bom + opening[0],
    lines,
    close: lines.findIndex((line) => CLOSING.test(line)),
  };
}

export function frontmatterProblem(content, keys) {
  if (keys.length === 0) return null;
  const found = frontmatterOf(content);
  if (found === null) return null;
  if (found.close === -1) return "its frontmatter is never closed";
  const header = found.lines.slice(0, found.close);
  if (header.some((l) => BAD_BREAK.test(l.replace(/\r$/, "")))) {
    return "frontmatter holds a line break other than LF or CRLF";
  }
  const first = header.findIndex((l) => l.trim() !== "" && !l.startsWith("#"));
  if (first !== -1 && !KEY_LINE.test(header[first])) {
    return `frontmatter line ${first + 2} must be a plain top-level key`;
  }
  const odd = header.findIndex((l) => !recognized(l));
  if (odd === -1) return null;
  return `frontmatter line ${odd + 2} is not a plain top-level key, an indented line, a list item or a comment`;
}

export function stripFrontmatterKeys(content, keys) {
  const found = frontmatterOf(content);
  if (found === null || keys.length === 0) return content;
  if (frontmatterProblem(content, keys) !== null) return content;
  const kept = [];
  let dropping = false;
  for (const line of found.lines.slice(0, found.close)) {
    const key = KEY_LINE.exec(line);
    if (key !== null) dropping = keys.includes(key[1]);
    else if (dropping && !continues(line)) dropping = false;
    if (!dropping) kept.push(line);
  }
  if (kept.length === found.close) return content;
  const body = kept.map((line) => `${line}\n`).join("");
  return Buffer.from(
    found.head + body + found.lines.slice(found.close).join("\n"),
  );
}
