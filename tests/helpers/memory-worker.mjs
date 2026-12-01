import { addEntry } from "../../payload/core/lib/memory/store.mjs";

const [workspace, label, count] = process.argv.slice(2);
for (let index = 0; index < Number(count); index += 1) {
  addEntry(
    workspace,
    {
      name: `${label} note ${index}`,
      description: `written by ${label}`,
      type: "fact",
      body: `body ${label} ${index}`,
    },
    { author: label },
  );
}
