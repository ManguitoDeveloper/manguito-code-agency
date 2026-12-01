import { root } from "../tests/helpers/genericity-patterns.mjs";
import {
  commitIdentities,
  hasCommits,
  scanHistory,
} from "../tests/helpers/genericity-history.mjs";

if (!hasCommits(root)) {
  console.log("No commits yet: nothing to scan.");
  process.exit(0);
}

console.log("Commit identities (informational):");
for (const identity of commitIdentities(root)) console.log(`  ${identity}`);

const hits = scanHistory(root);
if (hits.length > 0) {
  console.error("History matches:");
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}
console.log("History clean.");
