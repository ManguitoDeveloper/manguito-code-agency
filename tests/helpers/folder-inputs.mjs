import { SHA_A } from "./mca-fixture.mjs";

export const ROLE_TEXT =
  "---\nname: myrole\ndescription: team role\ntier: fast\neffort: low\naccess: read-only\nalwaysOn: false\ntools: [read]\n---\n\nRead only.\n";

export const SETTINGS = ".claude/settings.json";
export const KIT = ".agents/kit.json";

export function plantFolder(world, { kit, files = {} }) {
  if (kit !== undefined) world.box.write(`ws/${KIT}`, JSON.stringify(kit));
  for (const [rel, text] of Object.entries(files)) {
    world.box.write(`ws/${rel}`, text);
  }
}

export function skillEntry(overrides = {}) {
  return {
    name: "extra",
    repo: "owner/extra",
    path: "skills/extra",
    commit: SHA_A,
    license: "MIT",
    stacks: [],
    ...overrides,
  };
}

export function askedQuestions(answers) {
  const asked = [];
  const confirm = async (question) => {
    asked.push(question);
    return answers[asked.length - 1] ?? false;
  };
  return { asked, confirm };
}
