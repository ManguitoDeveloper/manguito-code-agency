import { flipCurrent, installVersion } from "../../src/installer/engine.mjs";

const [mode, payload] = process.argv.slice(2);
const options = JSON.parse(payload);

if (mode === "flip") {
  for (let index = 0; index < options.rounds; index += 1) {
    flipCurrent(options.engine, options.ids[index % options.ids.length]);
  }
  console.log(JSON.stringify({ done: true }));
} else if (mode === "install") {
  const result = installVersion({
    engineHome: options.engine,
    packageRoot: options.packageRoot,
    homedir: options.homedir,
    local: options.local,
    vouched: options.vouched && new Set(options.vouched),
    lock: { timeoutMs: 20000 },
  });
  console.log(JSON.stringify({ id: result.id, reused: result.reused }));
}
