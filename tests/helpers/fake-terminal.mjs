export function makeStream(options = {}) {
  const { isTTY = true, depth = 24, writes = [] } = options;
  const columns = "columns" in options ? options.columns : 100;
  const colorsOff = (env) =>
    (env.NO_COLOR !== undefined && env.NO_COLOR !== "") ||
    env.FORCE_COLOR === "0" ||
    env.TERM === "dumb" ||
    env.NODE_DISABLE_COLORS !== undefined;
  const stream = {
    isTTY,
    columns,
    writes,
    write: (text) => writes.push(text),
    getColorDepth: (env = {}) => (colorsOff(env) ? 1 : depth),
    hasColors: (env = {}) => !colorsOff(env) && depth > 1,
  };
  if (columns === undefined) delete stream.columns;
  return stream;
}

export function makeTimers() {
  const handles = [];
  return {
    handles,
    setInterval: (fn, ms) => {
      const handle = { fn, ms, cleared: false, unrefed: false };
      handle.unref = () => {
        handle.unrefed = true;
        return handle;
      };
      handles.push(handle);
      return handle;
    },
    clearInterval: (handle) => {
      handle.cleared = true;
    },
    tick: () => handles.filter((h) => !h.cleared).forEach((h) => h.fn()),
  };
}

export const ESC = String.fromCharCode(27);
export const SGR = new RegExp(`${ESC}\\[[0-9;]*m`);

export const sgr = (code) => new RegExp(`${ESC}\\[${code}`);
