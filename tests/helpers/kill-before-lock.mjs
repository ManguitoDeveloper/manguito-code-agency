import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const target = process.env.MCA_KILL_LOCK_WRITE;
const writeFileSync = fs.writeFileSync;
let writes = 0;

function shouldKill(data) {
  writes += 1;
  if (target === "last") return /"engineVersion": "/.test(String(data));
  return writes === Number(target);
}

fs.writeFileSync = (path, data, ...rest) => {
  if (String(path).endsWith("kit.lock.json.tmp") && shouldKill(data)) {
    process.kill(process.pid, "SIGKILL");
  }
  return writeFileSync(path, data, ...rest);
};
syncBuiltinESMExports();
