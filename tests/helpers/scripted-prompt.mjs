import { setImmediate } from "node:timers";
import { PassThrough } from "node:stream";

export function scriptedPrompt(replies) {
  const input = new PassThrough();
  const output = new PassThrough();
  const questions = [];
  output.on("data", (chunk) => {
    const reply = replies[questions.length] ?? "";
    questions.push(chunk.toString().trimEnd());
    setImmediate(() => input.write(`${reply}\n`));
  });
  return {
    questions,
    extra: { confirm: undefined, interactive: true, prompt: { input, output } },
  };
}
