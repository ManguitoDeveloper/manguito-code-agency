function failure(message) {
  return Object.assign(new Error(message), { code: "CONNECTOR_INVALID" });
}

function validate(item) {
  const valid =
    item !== null &&
    typeof item === "object" &&
    /^[a-z0-9][a-z0-9-]*$/.test(item.name ?? "") &&
    typeof item.command === "string" &&
    item.command !== "" &&
    Array.isArray(item.args ?? []) &&
    (item.args ?? []).every((arg) => typeof arg === "string");
  if (!valid) throw failure("kit.json connectors is malformed");
}

export function readConnectors(kit) {
  const list = kit.connectors ?? [];
  if (!Array.isArray(list)) throw failure("kit.json connectors is malformed");
  list.forEach(validate);
  return list.map((item) => ({
    name: item.name,
    enabled: item.enabled === true,
    command: item.command,
    args: item.args ?? [],
  }));
}

export function enabledNames(connectors) {
  return connectors.filter((item) => item.enabled).map((item) => item.name);
}
