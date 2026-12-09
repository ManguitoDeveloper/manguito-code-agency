export function skillTree({
  name = "demo",
  files = 2,
  bytes = 0,
  executable = [],
} = {}) {
  const tree = [
    ["SKILL.md", `---\nname: ${name}\ndescription: d\n---\n`, false],
    ...executable.map((path) => [path, "#!/usr/bin/env python3\n", true]),
  ];
  const fillers = Math.max(files - tree.length, 0);
  for (let index = 0; index < fillers; index += 1) {
    const size = index === fillers - 1 ? bytes : 1;
    tree.push([`data/${index}.txt`, "x".repeat(size), false]);
  }
  return tree;
}
