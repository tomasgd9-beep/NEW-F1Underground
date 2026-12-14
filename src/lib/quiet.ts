// When the timer may skip a run. Neon's free plan bills compute while the database is awake,
// and it only sleeps after 5 minutes with no queries, so a 5-minute timer that touches the
// database every time keeps it awake around the clock (about 6 of the 100 monthly CU-hours a day).
// This decides from the f1fantasytools page alone, before any query, whether a run is needed.
import type { FftLive, FftRace } from "@/lib/fft";
import { resultsState } from "@/lib/fft";

/** busy: a race weekend is close or in progress. quiet: between races. offseason: no race in sight. */
export type JobMode = "busy" | "quiet" | "offseason";

const DAY = 24 * 60 * 60_000;
/** Run every time from this long before the next session (covers the 24-hour reminder and xp snapshots). */
export const BUSY_BEFORE = 3 * DAY;
/** No session for this long: off-season. */
export const OFFSEASON_AFTER = 21 * DAY;

/** A next race f1fantasytools actually filled in (off-season pages can carry an empty one). */
export function realRace(r: FftRace | null | undefined): r is FftRace {
  return !!r && typeof r.id === "string" && !!r.id && typeof r.roundNumber === "number";
}

function sessionTimes(r: FftRace | null | undefined): number[] {
  if (!realRace(r)) return [];
  return Object.values(r.start_times ?? {})
    .filter((v): v is string => !!v)
    .map((v) => new Date(v).getTime())
    .filter((t) => Number.isFinite(t));
}

export function jobMode(live: FftLive, now = new Date()): JobMode {
  const state = resultsState(live.race);
  // Sessions running or results not final yet: keep scoring.
  if (state === "live" || state === "provisional") return "busy";
  const t = now.getTime();
  const upcoming = [...sessionTimes(live.race), ...sessionTimes(live.race.nextRace)].filter((x) => x > t);
  if (!upcoming.length) return "offseason";
  const gap = Math.min(...upcoming) - t;
  if (gap <= BUSY_BEFORE) return "busy";
  return gap > OFFSEASON_AFTER ? "offseason" : "quiet";
}

/**
 * Whether this call should do a full run. The 5-minute timer ("timer") runs every time when busy,
 * once an hour when quiet (the run that lands in the first 5 minutes of the hour) and once a day
 * in the off-season (12:00 UTC). GitHub's backup ("backup") starts at random times a few times a
 * day, so it runs whenever it comes in except in the off-season, where it keeps to the 12:00 UTC hour.
 */
export function shouldRun(mode: JobMode, source: "timer" | "backup", now = new Date()): boolean {
  if (mode === "busy") return true;
  const firstOfHour = now.getUTCMinutes() < 5;
  if (mode === "quiet") return source === "backup" || firstOfHour;
  return now.getUTCHours() === 12 && (source === "backup" || firstOfHour);
}
