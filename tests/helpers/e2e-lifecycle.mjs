import { afterEach } from "node:test";
import { makeE2eWorld } from "./e2e-fixture.mjs";

export function useWorlds() {
  const worlds = [];
  afterEach(() => {
    for (const world of worlds.splice(0)) world.cleanup();
  });
  return (template, options) => {
    const world = makeE2eWorld(template, options);
    worlds.push(world);
    return world;
  };
}
