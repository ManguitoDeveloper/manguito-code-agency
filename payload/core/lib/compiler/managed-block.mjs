export const beginMarker = "<!-- agency:begin -->";
export const endMarker = "<!-- agency:end -->";
export const blockFiles = ["AGENTS.md", "CLAUDE.md"];

export function renderBlock(content) {
  return `${beginMarker}\n${content}\n${endMarker}`;
}

export function lineEnding(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function markerLines(lines, marker) {
  const found = [];
  lines.forEach((line, index) => {
    if (line.trimEnd() === marker) found.push(index);
  });
  return found;
}

export function applyBlock(existing, block) {
  if (existing === null || existing === "") return `${block}\n`;
  const eol = lineEnding(existing);
  const carriage = eol === "\r\n" ? "\r" : "";
  const blockLines = block.replaceAll("\r\n", "\n").split("\n");
  const lines = existing.split("\n");
  const begins = markerLines(lines, beginMarker);
  const ends = markerLines(lines, endMarker);
  if (begins.length === 0 && ends.length === 0) {
    const head = existing.endsWith("\n") ? existing : `${existing}${eol}`;
    return `${head}${eol}${blockLines.join(eol)}${eol}`;
  }
  if (begins.length !== 1 || ends.length !== 1 || begins[0] > ends[0]) {
    throw new Error(
      "unbalanced or duplicated agency:begin / agency:end markers",
    );
  }
  const tail = lines[ends[0]].endsWith("\r") ? carriage : "";
  const inserted = blockLines.map((line, index) =>
    index < blockLines.length - 1 ? `${line}${carriage}` : `${line}${tail}`,
  );
  lines.splice(begins[0], ends[0] - begins[0] + 1, ...inserted);
  return lines.join("\n");
}

export function locateBlock(text) {
  const lines = text.split("\n");
  const begins = [];
  const ends = [];
  let offset = 0;
  for (const line of lines) {
    const marker = line.trimEnd();
    if (marker === beginMarker) begins.push(offset);
    if (marker === endMarker)
      ends.push(offset + line.replace(/\r$/, "").length);
    offset += line.length + 1;
  }
  if (begins.length === 0 && ends.length === 0) return null;
  if (begins.length !== 1 || ends.length !== 1 || begins[0] > ends[0]) {
    throw Object.assign(
      new Error("unbalanced or duplicated agency:begin / agency:end markers"),
      { code: "MD_UNBALANCED" },
    );
  }
  return { start: begins[0], end: ends[0] };
}

export function extractBlock(text) {
  const found = locateBlock(text);
  return found === null ? null : text.slice(found.start, found.end);
}

export function hasLine(text, line) {
  return text.split("\n").some((candidate) => candidate.trim() === line);
}
