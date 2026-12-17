const RELEASES = [
  {
    version: "0.3.0",
    lines: [
      "the kit CLI, its commands and its environment names are now mca (mca.mjs, mca-* skills and generated files, MCA_* variables); restart open agent sessions after mca upgrade",
      "skills are on their latest versions; design-taste-frontend 2.5.1 replaces the old v1 and five Emil Kowalski design skills are offered",
      "impeccable and design-taste-frontend run their helper scripts only after you allow them, asked once per skill by mca init and mca update (--allow-scripts <skill,...>, or mca.mjs consent <skill>)",
      "impeccable's helper agents run as the kit's own roles",
      "the guard also covers csh and tcsh functions, su, runuser and script, protects the gated skill folders and .agents/state, and asks before a consent change",
    ],
    offers: [],
  },
];

function coreParts(version) {
  const parts = String(version)
    .split("+")[0]
    .split("-")[0]
    .split(".")
    .map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part))) {
    return null;
  }
  return parts;
}

function compare(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

export function whatsNewLines(from, to) {
  const before = coreParts(from);
  const after = coreParts(to);
  if (before === null || after === null) return [];
  return RELEASES.filter((row) => {
    const at = coreParts(row.version);
    return compare(at, before) > 0 && compare(at, after) <= 0;
  }).flatMap((row) =>
    row.lines.map((line) => `What's new in ${row.version}: ${line}`),
  );
}

export function releaseRows() {
  return RELEASES;
}
