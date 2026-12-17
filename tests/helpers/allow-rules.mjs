import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERMISSIONS_QUESTION } from "../../src/installer/permissions.mjs";
import {
  convergeBase,
  openSession,
  writeLock,
} from "../../src/installer/apply.mjs";

export function syncRules(world, allowRules, extra = {}) {
  const session = openSession({
    workspace: world.ws,
    engineHome: world.engine,
    homedir: world.home,
    options: { allowRules, ...extra },
  });
  convergeBase(session);
  writeLock(session);
  return session;
}

export const ALLOW = "permissions.allow";
export const SETTINGS = ".claude/settings.json";

export const allowOf = (world) => world.json(SETTINGS).permissions?.allow;

export function writePnpmRepo(world, repo, scripts, { remote } = {}) {
  world.box.write(`ws/${repo}/package.json`, JSON.stringify({ scripts }));
  world.box.write(`ws/${repo}/pnpm-lock.yaml`, "lockfileVersion: 9\n");
  if (remote !== undefined) {
    world.box.write(
      `ws/${repo}/.git/config`,
      `[remote "origin"]\n\turl = ${remote}\n`,
    );
  }
}

export function unanswerAt(root) {
  const file = join(root, ".agents", "kit.json");
  const kit = JSON.parse(readFileSync(file, "utf8"));
  delete kit.permissions;
  writeFileSync(file, `${JSON.stringify(kit, null, 2)}\n`);
}

export const unanswer = (world) => unanswerAt(world.ws);

export function answers(...replies) {
  const asked = [];
  let at = 0;
  const confirm = async (question) => {
    asked.push(question);
    const reply = replies[Math.min(at, replies.length - 1)];
    at += 1;
    return reply;
  };
  return { asked, confirm };
}

export function permissionAnswer(reply) {
  const asked = [];
  const confirm = async (question) => {
    asked.push(question);
    return question === PERMISSIONS_QUESTION && reply;
  };
  return { asked, confirm };
}

export const permissionAsks = (recorder) =>
  recorder.asked.filter((question) => question === PERMISSIONS_QUESTION).length;
