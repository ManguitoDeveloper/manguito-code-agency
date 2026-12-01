const plainItem = "[A-Za-z0-9_][A-Za-z0-9_./-]*";
const plain = new RegExp(`^${plainItem}(, ${plainItem})*$`);
const typed = /^(?:true|false|null|-?\d+)$/;

function scalar(value) {
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string" && plain.test(value) && !typed.test(value)) {
    return value;
  }
  return JSON.stringify(value);
}

function format(value) {
  if (Array.isArray(value)) return `[${value.map(scalar).join(", ")}]`;
  return scalar(value);
}

export function renderFrontmatter(entries) {
  const lines = Object.entries(entries).map(
    ([key, value]) => `${key}: ${format(value)}`,
  );
  return `---\n${lines.join("\n")}\n---\n`;
}
