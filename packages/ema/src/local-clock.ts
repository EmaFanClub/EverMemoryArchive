// Calendar arithmetic uses UTC fields to represent local wall times, not instants.
export function localClock(timeZone?: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit",
    weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function read(ms: number) {
    const p = Object.fromEntries(formatter.formatToParts(ms).map(({ type, value }) => [type, value]));
    const year = +p.year, month = +p.month;
    const midnight = Date.UTC(year, month - 1, +p.day);
    const minuteOfDay = +p.hour * 60 + +p.minute;
    return {
      year, month, midnight, minuteOfDay, dayOfWeek: p.weekday,
      localTimeText: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`,
      wallMs: midnight + minuteOfDay * 60_000 + +p.second * 1000,
    };
  }
  function resolve(wallMs: number) {
    let guess = wallMs;
    for (let i = 0; i < 4; i++) {
      const offset = read(guess).wallMs - wallMs;
      if (!offset) break;
      guess -= offset;
    }
    return guess;
  }
  // Resolve both midnights: the elapsed local day can have 23 or 25 hours.
  function dayBounds(midnight: number) {
    return { dayStartMs: resolve(midnight), dayEndMs: resolve(midnight + 86_400_000) };
  }
  return { read, resolve, dayBounds };
}

export function getLocalTimeParts(nowMs: number, timeZone?: string) {
  const clock = localClock(timeZone);
  const { minuteOfDay, localTimeText, dayOfWeek, midnight } = clock.read(nowMs);
  return { minuteOfDay, localTimeText, dayOfWeek, ...clock.dayBounds(midnight) };
}
