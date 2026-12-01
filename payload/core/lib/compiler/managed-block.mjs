export const beginMarker = "<!-- agency:begin -->";
export const endMarker = "<!-- agency:end -->";

export function renderBlock(content) {
  return `${beginMarker}\n${content}\n${endMarker}`;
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
  const lines = existing.split("\n");
  const begins = markerLines(lines, beginMarker);
  const ends = markerLines(lines, endMarker);
  if (begins.length === 0 && ends.length === 0) {
    const head = existing.endsWith("\n") ? existing : `${existing}\n`;
    return `${head}\n${block}\n`;
  }
  if (begins.length !== 1 || ends.length !== 1 || begins[0] > ends[0]) {
    throw new Error(
      "unbalanced or duplicated agency:begin / agency:end markers",
    );
  }
  lines.splice(begins[0], ends[0] - begins[0] + 1, ...block.split("\n"));
  return lines.join("\n");
}
