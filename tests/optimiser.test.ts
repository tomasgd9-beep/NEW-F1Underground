import { describe, expect, it } from "vitest";
import { bestFill, diffPct, randomTeams, sharedPicks, teamKey, type Team } from "@/lib/optimiser";

// Abu Dhabi 2026: f1fantasytools expected points and the league's prices.
const XP: Record<string, number> = {
  NOR: 28.01, PIA: 18.12, RUS: 25.7, ANT: 34.76, VER: 23.56, HAD: 17.38, LEC: 20.04, HAM: 20.21, ALB: 5.05, SAI: 4.48,
  LAW: 10.21, LIN: 9.04, ALO: 5.19, STR: 4.22, CAM: 5.78, BEA: 6.44, HUL: 5.15, BOR: 6.86, GAS: 7.36, COL: 7.05,
  PER: 4.17, BOT: 2.14, MCL: 57.11, MER: 73.63, RED: 53.38, FER: 52.03, WIL: 14.36, VRB: 33.2, AST: 13.63,
  HAA: 15.47, AUD: 19.88, ALP: 22.18, CAD: 7.24,
};
const PRICE: Record<string, number> = {
  VER: 45, ANT: 35.51, PIA: 33.67, NOR: 31.22, RUS: 25.71, HAM: 22.65, LEC: 16.22, HAD: 14.69, COL: 10.41, GAS: 10.41,
  BOR: 9.18, SAI: 8.88, LAW: 8.26, HUL: 6.43, ALB: 5.2, ALO: 5.2, BEA: 5.2, BOT: 5.2, CAM: 5.2, LIN: 5.2, PER: 5.2,
  STR: 5.2, MER: 74.07, MCL: 72.54, RED: 65.81, FER: 48.06, AUD: 28.16, ALP: 25.71, VRB: 25.1, HAA: 8.88, WIL: 7.65,
  AST: 5.2, CAD: 5.2,
};
const C = ["MCL", "MER", "RED", "FER", "WIL", "VRB", "AST", "HAA", "AUD", "ALP", "CAD"];
const D = Object.keys(XP).filter((k) => !C.includes(k));
const T = (x2: string, x1: string[], c: string): Team => ({ x2, x1, c });
// The Qatar 2026 field (players' own teams) as a stand-in league.
const FIELD = [
  T("HAD", ["BOR", "PER", "HUL", "LIN"], "MER"),
  T("HAD", ["HUL", "BEA", "GAS", "LIN"], "MER"),
  T("HAD", ["HUL", "BEA", "GAS", "LIN"], "MER"),
  T("HAD", ["ANT", "LEC", "HUL", "LIN"], "VRB"),
  T("LEC", ["ALB", "BEA", "GAS", "LIN"], "MER"),
  T("LEC", ["ANT", "LAW", "SAI", "BEA"], "AUD"),
  T("LEC", ["PIA", "HAD", "GAS", "LIN"], "ALP"),
  T("ALO", ["ANT", "HUL", "BEA", "LIN"], "FER"),
];
const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe("Diff %", () => {
  it("is 0 against identical teams and 100 against teams with nothing in common", () => {
    const a = T("HAD", ["BOR", "PER", "HUL", "LIN"], "MER");
    expect(diffPct(a, [a, a])).toBe(0);
    expect(diffPct(a, [T("LEC", ["ANT", "LAW", "SAI", "BEA"], "AUD")])).toBe(100);
  });
  it("counts the ×2 twice when comparing teams", () => {
    expect(sharedPicks(FIELD[1], FIELD[2])).toBe(7);
    expect(sharedPicks(FIELD[0], FIELD[1])).toBe(5); // HAD×2, HUL, LIN, MER
  });
});

describe("random teams", () => {
  const top50 = new Set(
    bestFill({ x2: null, x1: [], c: null }, D, C, XP, PRICE, 80).map((s) => teamKey(s.team)).slice(0, 50),
  );

  it("come from the top 50, never copy a team, and share at most 4 of 7 picks with each other", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = randomTeams(3, FIELD, D, C, XP, PRICE, seeded(seed));
      expect(r).toHaveLength(3);
      for (const t of r) {
        expect(top50.has(teamKey(t.team))).toBe(true);
        expect(FIELD.map(teamKey)).not.toContain(teamKey(t.team));
        expect(t.cost).toBeLessThanOrEqual(100);
      }
      for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(sharedPicks(r[i].team, r[j].team)).toBeLessThanOrEqual(4);
    }
  });

  it("are more different from the league than the average top-50 team", () => {
    const pool = bestFill({ x2: null, x1: [], c: null }, D, C, XP, PRICE, 50);
    const avg = pool.reduce((s, p) => s + diffPct(p.team, FIELD), 0) / pool.length;
    const first = randomTeams(1, FIELD, D, C, XP, PRICE, seeded(7))[0];
    expect(diffPct(first.team, FIELD)).toBeGreaterThan(avg);
  });

  it("skips a team already in the league and still works with nobody else picked", () => {
    const best = bestFill({ x2: null, x1: [], c: null }, D, C, XP, PRICE, 1)[0].team;
    const r = randomTeams(5, [best], D, C, XP, PRICE, seeded(3));
    expect(r.map((t) => teamKey(t.team))).not.toContain(teamKey(best));
    expect(randomTeams(2, [], D, C, XP, PRICE, seeded(3))).toHaveLength(2);
  });
});

describe("random teams when nobody picked", () => {
  it("gives all 11 players a top-50 team, no copies, and keeps them apart", () => {
    const top50 = new Set(
      bestFill({ x2: null, x1: [], c: null }, D, C, XP, PRICE, 80).map((s) => teamKey(s.team)).slice(0, 50),
    );
    for (let seed = 1; seed <= 10; seed++) {
      const r = randomTeams(11, [], D, C, XP, PRICE, seeded(seed));
      expect(r).toHaveLength(11);
      expect(new Set(r.map((t) => teamKey(t.team))).size).toBe(11);
      for (const t of r) expect(top50.has(teamKey(t.team))).toBe(true);
    }
  });

  it("when nothing is within 4 of 7, takes the least similar team: no 6-of-7 copies even with 11", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const r = randomTeams(11, [], D, C, XP, PRICE, seeded(seed));
      let six = 0;
      for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (sharedPicks(r[i].team, r[j].team) >= 6) six++;
      expect(six).toBe(0);
    }
  });
});
