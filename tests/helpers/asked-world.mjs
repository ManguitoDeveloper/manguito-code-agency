import { runAskedCommand } from "../../payload/core/lib/state/cli.mjs";
import { makeHookWorld } from "./hooks-fixture.mjs";

export const SESSION = "11111111-2222-3333-4444-555555555555";
export const OTHER_SESSION = "99999999-8888-7777-6666-555555555555";

export function askedWorld(kit) {
  const made = makeHookWorld({ kit });
  made.say = (message, { harness = "claude", session = SESSION, env } = {}) => {
    if (harness === "claude") {
      const stdin = made.fixture("claude", "prompt", {
        prompt: message,
        session_id: session,
      });
      return made.run("claude", "prompt", stdin, env);
    }
    const stdin = made.fixture("antigravity", "pre-invocation", {
      lastUserInput: message,
      conversationId: session,
    });
    return made.run("antigravity", "prompt", stdin, env);
  };
  made.ask = (
    intent,
    { session = SESSION, extraEnv = {}, args = [], now } = {},
  ) => {
    const out = [];
    const err = [];
    const code = runAskedCommand(
      [intent, ...args, "--workspace", made.workspace],
      {
        cwd: made.workspace,
        env: { ...made.env, CLAUDE_CODE_SESSION_ID: session, ...extraEnv },
        now,
        write: (text) => out.push(text),
        writeErr: (text) => err.push(text),
      },
    );
    return { code, out: out.join(""), err: err.join("") };
  };
  return made;
}
