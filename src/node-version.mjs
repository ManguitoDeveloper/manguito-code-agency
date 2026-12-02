export const MIN_NODE_MAJOR = 22;

export function nodeVersionProblem(version = process.versions.node) {
  const major = Number.parseInt(version.split(".")[0], 10);
  if (major >= MIN_NODE_MAJOR) return null;
  return `Node.js ${MIN_NODE_MAJOR} or newer is required (found ${version}); install it from https://nodejs.org and run again`;
}
