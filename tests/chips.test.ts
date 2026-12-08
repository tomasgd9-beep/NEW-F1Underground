import { describe, expect, it } from "vitest";
import { chipCounted, chipStates, chipTriggered } from "@/lib/chips";
import { orderPicks, standings, teamScore, type RaceTeam } from "@/lib/standings";
import season2026 from "./fixtures/chips-2026.json";

const row = (playerId: number, total: number, rank: number) => ({ playerId, total, rank });

describe("chipTriggered", () => {
  it("gives a chip to the player 100+ behind the one ahead and everyone behind, from 6th down", () => {
    const rows = [
      row(1, 1000, 1),
      row(2, 990, 2),
      row(3, 980, 3),
      row(4, 970, 4),
      row(5, 960, 5),
      row(6, 950, 6),
      row(7, 840, 7), // 110 behind 6th: triggers
      row(8, 830, 8),
    ];
    expect(chipTriggered(rows)).toEqual([7, 8]);
  });

  it("never gives one to the top 5, even when the gap opens among them", () => {
    const rows = [row(1, 1000, 1), row(2, 850, 2), row(3, 840, 3), row(4, 830, 4), row(5, 820, 5), row(6, 810, 6)];
    expect(chipTriggered(rows)).toEqual([6]);
  });

  it("needs a gap of at least 100", () => {
    const rows = [1000, 950, 900, 850, 800, 750, 701].map((t, i) => row(i + 1, t, i + 1));
    expect(chipTriggered(rows)).toEqual([]);
    expect(chipTriggered([...rows, row(8, 601, 8)])).toEqual([8]);
  });
});

describe("chip scoring", () => {
  const team: RaceTeam = {
    picks: [
      { assetId: "s1", slot: "x2" },
      { assetId: "s2", slot: "d" },
    ],
    penalty: 0,
    origin: "manual",
  };
  const pts = { s1: 20, s2: 5 };

  it("triples the ×2 driver", () => {
    expect(teamScore(team, pts)).toEqual({ total: 45, x2: 40 });
    expect(teamScore({ ...team, triple: true }, pts)).toEqual({ total: 65, x2: 60 });
    expect(orderPicks(team.picks, pts, true)[0]).toMatchObject({ assetId: "s1", mult: 3, v: 60 });
  });

  it("triples a negative score too", () => {
    expect(teamScore({ ...team, triple: true }, { s1: -8, s2: 5 }).total).toBe(-19);
  });

  it("doesn't count as played when the ×2 driver didn't score", () => {
    expect(chipCounted({ ...team, triple: true }, pts)).toBe(true);
    expect(chipCounted({ ...team, triple: true }, { s2: 5 })).toBe(false);
    expect(chipCounted({ ...team, triple: true, picks: [{ assetId: "s2", slot: "d" }] }, pts)).toBe(false);
    expect(chipCounted(team, pts)).toBe(false);
  });
});

describe("chipStates", () => {
  // Player 7 falls 150 behind after every race; the others score the same.
  const pids = [1, 2, 3, 4, 5, 6, 7];
  const races = [11, 12, 13, 14, 15];
  const flat = (pid: number) => (pid === 7 ? 50 : 200 - pid);

  it("holds one chip at a time and stops after three played", () => {
    const st = chipStates(pids, races, (pid) => ({ total: flat(pid), x2: 0 }), (pid) => pid === 7);
    // Granted after R11, played at R12, granted again after R12, …: three played, then no more.
    expect(st[7].playedAt).toEqual([12, 13, 14]);
    expect(st[7].used).toBe(3);
    expect(st[7].holding).toBe(false);
    expect(st[7].canPlay).toBe(false);
  });

  it("keeps an unplayed chip without stacking", () => {
    const st = chipStates(pids, races, (pid) => ({ total: flat(pid), x2: 0 }), () => false);
    expect(st[7]).toMatchObject({ holding: true, used: 0, canPlay: true, grantedAfter: [11] });
  });

  it("freezes a chip while its holder is in the top 5", () => {
    // Player 7 falls far behind after R11, then jumps to the lead.
    const score = (pid: number, rid: number) => ({ total: pid === 7 ? (rid === 11 ? 0 : 2000) : 200, x2: 0 });
    const st = chipStates(pids, [11, 12], score, () => false);
    expect(st[7]).toMatchObject({ holding: true, rank: 1, frozen: true, canPlay: false });
  });
});

describe("2026 replay (rules as voted: 100 gap, top 5 exempt, 3 chips)", () => {
  // Everyone but Paolo and Marcelo plays a chip at the first race they can.
  const S = season2026 as {
    races: string[];
    totals: Record<string, number[]>;
    x2: Record<string, Record<string, number>>;
  };
  const names = Object.keys(S.totals);
  const pids = names.map((_, i) => i + 1);
  const idle = new Set(["Paolo", "Marcelo"]);
  const raceIds = S.races.map((_, i) => 100 + i);
  const plays = new Set<string>();
  const key = (pid: number, rid: number) => `${pid}@${rid}`;
  const score = (pid: number, rid: number) => {
    const i = rid - 100;
    const name = names[pid - 1];
    const extra = plays.has(key(pid, rid)) ? S.x2[S.races[i]][name] : 0;
    return { total: S.totals[name][i] + extra, x2: 0 };
  };
  for (let i = 0; i < raceIds.length; i++) {
    const st = chipStates(pids, raceIds.slice(0, i), score, (pid, rid) => plays.has(key(pid, rid)));
    for (const pid of pids) if (st[pid].canPlay && !idle.has(names[pid - 1])) plays.add(key(pid, raceIds[i]));
  }
  const final = standings(pids, raceIds, score).map((r) => ({ name: names[r.playerId - 1], total: r.total }));
  const st = chipStates(pids, raceIds, score, (pid, rid) => plays.has(key(pid, rid)));

  it("leaves the top 4 untouched and changes two places lower down", () => {
    expect(final.map((r) => r.name)).toEqual([
      "Alonso",
      "Tomas",
      "Gioacchino",
      "Joaquin",
      "Gianluca",
      "Ana",
      "Mikael",
      "Salvatore",
      "Franco",
      "Paolo",
      "Marcelo",
    ]);
    expect(final.slice(0, 4).map((r) => r.total)).toEqual([4206, 4024, 3948, 3910]);
  });

  it("never lets anyone play more than three, and the idle players none", () => {
    for (const [i, n] of names.entries()) {
      expect(st[i + 1].used).toBeLessThanOrEqual(3);
      if (idle.has(n)) expect(st[i + 1].used).toBe(0);
      if (["Alonso", "Tomas", "Gioacchino", "Joaquin"].includes(n)) expect(st[i + 1].used).toBe(0);
    }
  });
});
