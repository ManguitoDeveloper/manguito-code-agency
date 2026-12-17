const HOUR_MS = 3600 * 1000;
const BLOCK_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;

export const WEEK_WINDOW_MS = WEEK_MS;

export function currentBlockStart(stamps, now) {
  const sorted = stamps.filter((stamp) => stamp <= now).sort((a, b) => a - b);
  let start = null;
  let last = null;
  for (const stamp of sorted) {
    if (
      start === null ||
      stamp >= start + BLOCK_MS ||
      stamp - last >= BLOCK_MS
    ) {
      start = Math.floor(stamp / HOUR_MS) * HOUR_MS;
    }
    last = stamp;
  }
  if (start === null || now >= start + BLOCK_MS) return null;
  return start;
}

function sumWithin(items, from, to) {
  let total = 0;
  for (const item of items) {
    if (item.ts !== null && item.ts >= from && item.ts <= to)
      total += item.cost;
  }
  return total;
}

function share(mine, all) {
  if (all <= 0) return null;
  return Math.min(1, mine / all);
}

export function computeShare({ chat, others, now }) {
  const priced = (items) => items.filter((item) => item.cost !== null);
  const mine = priced(chat);
  const everyone = [...mine, ...priced(others)];
  const stamps = everyone
    .filter((item) => item.ts !== null)
    .map((item) => item.ts);
  const start = currentBlockStart(stamps, now);
  const weekFrom = now - WEEK_MS;
  return {
    windowStart: start,
    windowEnd: start === null ? null : start + BLOCK_MS,
    window:
      start === null
        ? null
        : share(sumWithin(mine, start, now), sumWithin(everyone, start, now)),
    week: share(
      sumWithin(mine, weekFrom, now),
      sumWithin(everyone, weekFrom, now),
    ),
    unpriced: chat.length - mine.length + others.length - priced(others).length,
  };
}
