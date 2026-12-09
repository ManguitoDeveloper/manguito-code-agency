const NAMED = new Map([
  ["amp", "&"],
  ["AMP", "&"],
  ["lt", "<"],
  ["LT", "<"],
  ["gt", ">"],
  ["GT", ">"],
  ["quot", '"'],
  ["QUOT", '"'],
  ["nbsp", "\u00a0"],
]);

const NAMED_WITH_SEMICOLON = new Map([
  ["apos", "'"],
  ["Tab", "\t"],
  ["NewLine", "\n"],
  ["excl", "!"],
  ["num", "#"],
  ["dollar", "$"],
  ["percnt", "%"],
  ["lpar", "("],
  ["rpar", ")"],
  ["ast", "*"],
  ["midast", "*"],
  ["plus", "+"],
  ["comma", ","],
  ["period", "."],
  ["sol", "/"],
  ["colon", ":"],
  ["semi", ";"],
  ["equals", "="],
  ["quest", "?"],
  ["commat", "@"],
  ["lsqb", "["],
  ["lbrack", "["],
  ["bsol", "\\"],
  ["rsqb", "]"],
  ["rbrack", "]"],
  ["Hat", "^"],
  ["lowbar", "_"],
  ["UnderBar", "_"],
  ["grave", "`"],
  ["DiacriticalGrave", "`"],
  ["lcub", "{"],
  ["lbrace", "{"],
  ["verbar", "|"],
  ["vert", "|"],
  ["VerticalLine", "|"],
  ["rcub", "}"],
  ["rbrace", "}"],
]);

const REFERENCE =
  /&(?:#([xX][0-9a-fA-F]+|[0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g;

function fromCodePoint(value) {
  if (!Number.isFinite(value) || value === 0 || value > 0x10ffff) {
    return "\ufffd";
  }
  if (value >= 0xd800 && value <= 0xdfff) return "\ufffd";
  return String.fromCodePoint(value);
}

function numeric(digits) {
  const hex = digits[0] === "x" || digits[0] === "X";
  return fromCodePoint(
    hex ? Number.parseInt(digits.slice(1), 16) : Number.parseInt(digits, 10),
  );
}

function named(whole, name, semicolon) {
  if (NAMED.has(name)) return NAMED.get(name);
  if (semicolon === ";" && NAMED_WITH_SEMICOLON.has(name)) {
    return NAMED_WITH_SEMICOLON.get(name);
  }
  return whole;
}

export function decodeEntities(text) {
  return text.replace(REFERENCE, (whole, digits, name, semicolon) => {
    if (digits !== undefined) return numeric(digits);
    return named(whole, name, semicolon);
  });
}

const STRIPPED = /[\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]/g;

export function urlText(value) {
  return [...decodeEntities(value)]
    .filter((char) => char.charCodeAt(0) > 32)
    .join("")
    .replace(STRIPPED, "")
    .toLowerCase();
}
