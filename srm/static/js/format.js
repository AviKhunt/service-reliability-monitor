// Numbers and times in plain words.

export const WINDOW_NAMES = { "1h": "hour", "24h": "24 hours", "7d": "7 days", "30d": "30 days" };
export const STATE_WORDS = { up: "Healthy", slow: "Slow", down: "Down", unknown: "Not checked yet" };

export const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function milliseconds(value) {
  if (value === null) return "no answer";
  return value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(2)} s`;
}

// Rounds down: 99.996% must not turn into 100% when a check did fail.
export const percent = (share) => `${Math.floor(share * 10_000) / 100}%`;

export function duration(seconds) {
  if (seconds < 90) return plural(Math.round(seconds), "second");
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 48 * 3600) return `${Number((seconds / 3600).toFixed(1))} hours`;
  return `${Number((seconds / 86400).toFixed(1))} days`;
}

export function clock(seconds, withDay = true) {
  const options = { hour: "numeric", minute: "2-digit" };
  if (withDay) Object.assign(options, { month: "short", day: "numeric" });
  return new Intl.DateTimeFormat(undefined, options).format(seconds * 1000);
}

// "Dec 15, 5:00 AM to 5:30 AM": the day is only repeated when it changes.
export function timeRange(start, end) {
  const sameDay = new Date(start * 1000).toDateString() === new Date(end * 1000).toDateString();
  return `${clock(start)} to ${clock(end, !sameDay)}`;
}
