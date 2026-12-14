import { describe, expect, it } from "vitest";
import brazil from "./fixtures/fft-brazil.json";
import type { FftLive, FftRace } from "@/lib/fft";
import { jobMode, realRace, shouldRun } from "@/lib/quiet";

const base = brazil as unknown as FftLive;
const at = (iso: string) => new Date(iso);
const withRace = (race: Partial<FftRace>, next?: Partial<FftRace> | null): FftLive => ({
  ...base,
  race: { ...base.race, ...race, nextRace: next === undefined ? base.race.nextRace : (next as FftRace | null) },
});
const final = { status: { race: { started: true, finished: true, finalized: true } } };

describe("job mode", () => {
  it("busy while a weekend is running or results aren't final", () => {
    const live = withRace({ status: { race: { started: true, finished: true } } }, null);
    expect(jobMode(live, at("2026-12-14T12:00:00Z"))).toBe("busy");
  });

  it("busy within 3 days of the next session (Vegas qualifying is 2026-11-21 04:00)", () => {
    expect(jobMode(withRace(final), at("2026-11-19T12:00:00Z"))).toBe("busy");
  });

  it("quiet earlier in the week between races", () => {
    expect(jobMode(withRace(final), at("2026-11-12T12:00:00Z"))).toBe("quiet");
  });

  it("off-season after the last race: no next race, an empty one, or one months away", () => {
    const now = at("2026-12-14T12:00:00Z");
    expect(jobMode(withRace(final, null), now)).toBe("offseason");
    expect(jobMode(withRace(final, {} as FftRace), now)).toBe("offseason");
    expect(jobMode(withRace(final, { ...base.race.nextRace!, start_times: { qualifying: "2027-03-06T05:00:00Z" } }), now)).toBe(
      "offseason",
    );
  });

  it("an empty next race isn't a real race", () => {
    expect(realRace({} as FftRace)).toBe(false);
    expect(realRace(null)).toBe(false);
    expect(realRace(base.race.nextRace)).toBe(true);
  });
});

describe("when to run", () => {
  it("busy: every call", () => {
    expect(shouldRun("busy", "timer", at("2026-12-14T12:37:00Z"))).toBe(true);
  });
  it("quiet: the timer once an hour, the backup whenever it comes", () => {
    expect(shouldRun("quiet", "timer", at("2026-12-14T07:00:16Z"))).toBe(true);
    expect(shouldRun("quiet", "timer", at("2026-12-14T07:05:16Z"))).toBe(false);
    expect(shouldRun("quiet", "backup", at("2026-12-14T07:41:00Z"))).toBe(true);
  });
  it("off-season: once a day at 12:00 UTC", () => {
    expect(shouldRun("offseason", "timer", at("2026-12-14T12:00:16Z"))).toBe(true);
    expect(shouldRun("offseason", "timer", at("2026-12-14T12:05:16Z"))).toBe(false);
    expect(shouldRun("offseason", "timer", at("2026-12-14T13:00:16Z"))).toBe(false);
    expect(shouldRun("offseason", "backup", at("2026-12-14T12:40:00Z"))).toBe(true);
    expect(shouldRun("offseason", "backup", at("2026-12-14T02:06:00Z"))).toBe(false);
  });
});
