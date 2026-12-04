// Best-team search used at the lock, ported from the sheet's bestFill_.
// Pure: no database. Asset ids are the app's ("s12" drivers, "c3" constructors).

export type Team = { x2: string | null; x1: string[]; c: string | null };
export type Scored = { team: Team; score: number; cost: number };

export const teamKey = (t: Team) => `${t.x2}|${[...t.x1].sort().join(",")}|${t.c}`;

/**
 * The topK highest-expected teams that keep `fixed` and stay within budget.
 * The ×2 driver scores double and must cost under the cap.
 */
export function bestFill(
  fixed: Team,
  drivers: string[],
  constructors: string[],
  xp: Record<string, number>,
  price: Record<string, number>,
  topK: number,
  budget = 100,
  doubleCap = 20,
): Scored[] {
  const used = new Set([fixed.x2, ...fixed.x1, fixed.c].filter(Boolean) as string[]);
  let spent = 0;
  used.forEach((t) => (spent += price[t] ?? 0));
  const needX1 = 4 - fixed.x1.length;
  const out: Scored[] = [];
  const fixedScore =
    (fixed.x2 ? 2 * (xp[fixed.x2] ?? 0) : 0) +
    fixed.x1.reduce((s, t) => s + (xp[t] ?? 0), 0) +
    (fixed.c ? xp[fixed.c] ?? 0 : 0);
  const x2opts: (string | null)[] = fixed.x2
    ? [null]
    : drivers.filter((t) => !used.has(t) && (price[t] ?? 0) < doubleCap);
  const cOpts: (string | null)[] = fixed.c ? [null] : constructors.filter((t) => !used.has(t));
  const push = (team: Team, score: number, cost: number) => {
    if (out.length < topK || score > out[out.length - 1].score) {
      let i = out.length;
      while (i > 0 && out[i - 1].score < score) i--;
      out.splice(i, 0, { team, score, cost: Math.round(cost * 100) / 100 });
      if (out.length > topK) out.pop();
    }
  };
  const eps = 1e-9;
  for (const x2 of x2opts) {
    const c2 = x2 ? price[x2] ?? 0 : 0;
    const s2 = x2 ? 2 * (xp[x2] ?? 0) : 0;
    if (spent + c2 > budget + eps) continue;
    const pool = drivers.filter((t) => !used.has(t) && t !== x2);
    const chosen: string[] = [];
    const rec = (start: number, cost: number, score: number) => {
      if (chosen.length === needX1) {
        for (const c of cOpts) {
          const cc = c ? price[c] ?? 0 : 0;
          if (spent + c2 + cost + cc > budget + eps) continue;
          push(
            { x2: fixed.x2 ?? x2, x1: [...fixed.x1, ...chosen], c: fixed.c ?? c },
            fixedScore + s2 + score + (c ? xp[c] ?? 0 : 0),
            spent + c2 + cost + cc,
          );
        }
        return;
      }
      for (let i = start; i < pool.length; i++) {
        const t = pool[i];
        const p = price[t] ?? 0;
        if (spent + c2 + cost + p > budget + eps) continue;
        chosen.push(t);
        rec(i + 1, cost + p, score + (xp[t] ?? 0));
        chosen.pop();
      }
    };
    rec(0, 0, 0);
  }
  return out;
}

export function combos<T>(arr: T[], k: number): T[][] {
  const res: T[][] = [];
  const cur: T[] = [];
  const r = (s: number) => {
    if (cur.length === k) {
      res.push([...cur]);
      return;
    }
    for (let i = s; i < arr.length; i++) {
      cur.push(arr[i]);
      r(i + 1);
      cur.pop();
    }
  };
  r(0);
  return res;
}

type Pick = { slot: "x2" | "x1" | "c"; v: string };

/**
 * A partial team keeps as many of its picks as possible: try keeping all,
 * then dropping 1, then 2... and take the best affordable fill.
 */
export function fillPartial(
  team: Team,
  drivers: string[],
  constructors: string[],
  xp: Record<string, number>,
  price: Record<string, number>,
  budget = 100,
  doubleCap = 20,
): Scored | null {
  const picks: Pick[] = [];
  if (team.x2) picks.push({ slot: "x2", v: team.x2 });
  team.x1.forEach((v) => picks.push({ slot: "x1", v }));
  if (team.c) picks.push({ slot: "c", v: team.c });
  for (let drop = 0; drop <= picks.length; drop++) {
    let best: Scored | null = null;
    for (const rem of combos(picks.map((_, i) => i), drop)) {
      const keep = picks.filter((_, i) => !rem.includes(i));
      const fx: Team = {
        x2: keep.find((p) => p.slot === "x2")?.v ?? null,
        x1: keep.filter((p) => p.slot === "x1").map((p) => p.v),
        c: keep.find((p) => p.slot === "c")?.v ?? null,
      };
      const r = bestFill(fx, drivers, constructors, xp, price, 1, budget, doubleCap)[0];
      if (r && (!best || r.score > best.score)) best = r;
    }
    if (best) return best;
  }
  return null;
}

/** How much of each asset a team holds: 2 for the ×2 driver, 1 for a regular pick. */
export function teamShares(t: Team): Map<string, number> {
  const m = new Map<string, number>();
  const add = (id: string | null, n: number) => id && m.set(id, (m.get(id) ?? 0) + n);
  add(t.x2, 2);
  t.x1.forEach((id) => add(id, 1));
  add(t.c, 1);
  return m;
}

/** Picks two teams have in common, out of 7 (the ×2 counts twice). */
export function sharedPicks(a: Team, b: Team): number {
  const sb = teamShares(b);
  let n = 0;
  teamShares(a).forEach((v, id) => (n += Math.min(v, sb.get(id) ?? 0)));
  return n;
}

/**
 * Diff %: how different a team is from the others, as FPL Gameweek's "importance".
 * For each asset, the team's share minus the others' average share; the sum of the
 * gaps over 14 (two full teams' worth). 0 = same as everyone, 100 = nothing in common.
 */
export function diffPct(team: Team, others: Team[]): number {
  if (!others.length) return 0;
  const mine = teamShares(team);
  const avg = new Map<string, number>();
  for (const o of others) teamShares(o).forEach((v, id) => avg.set(id, (avg.get(id) ?? 0) + v / others.length));
  let gap = 0;
  new Set([...mine.keys(), ...avg.keys()]).forEach((id) => (gap += Math.abs((mine.get(id) ?? 0) - (avg.get(id) ?? 0))));
  return (gap / 14) * 100;
}

export type RandomRule = {
  /** Only the best this many teams by expected points (after skipping submitted teams). */
  pool: number;
  /** A random team shares at most this many of 7 picks with another random team (if possible). */
  maxShared: number;
  /** Draw among this many of the most different teams. */
  drawFrom: number;
};
export const RANDOM_RULE: RandomRule = { pool: 50, maxShared: 4, drawFrom: 3 };

/**
 * Teams for players who picked nothing, one at a time: from the top 50 expected teams
 * (never a copy of a team already in the league), skip any sharing more than 4 of 7 picks
 * with a random team already given out (when none is left, keep only the teams sharing the
 * fewest), then draw among the 3 with the highest Diff %
 * against every team set so far (the players' own and earlier random ones).
 */
export function randomTeams(
  count: number,
  field: Team[],
  drivers: string[],
  constructors: string[],
  xp: Record<string, number>,
  price: Record<string, number>,
  rng: () => number = Math.random,
  budget = 100,
  doubleCap = 20,
  rule: RandomRule = RANDOM_RULE,
): Scored[] {
  if (count <= 0) return [];
  const taken = new Set(field.map(teamKey));
  const pool: Scored[] = [];
  const seen = new Set<string>();
  const size = Math.max(rule.pool, count);
  for (const r of bestFill({ x2: null, x1: [], c: null }, drivers, constructors, xp, price, size + taken.size + 50, budget, doubleCap)) {
    const k = teamKey(r.team);
    if (seen.has(k) || taken.has(k)) continue;
    seen.add(k);
    pool.push(r);
    if (pool.length >= size) break;
  }
  const others = [...field];
  const out: Scored[] = [];
  while (out.length < count) {
    const left = pool.filter((p) => !out.includes(p));
    if (!left.length) break;
    // Most picks shared with any random team already given out (0 for the first one).
    const closest = (p: Scored) => out.reduce((m, o) => Math.max(m, sharedPicks(p.team, o.team)), 0);
    const near = new Map(left.map((p) => [p, closest(p)]));
    // Keep teams within the limit; if none are, keep only the least similar ones (5 of 7 before 6 of 7).
    const fewest = Math.min(...near.values());
    const apart = left.filter((p) => near.get(p)! <= Math.max(rule.maxShared, fewest));
    const cands = apart.map((p) => ({ p, d: diffPct(p.team, others) }));
    // Shuffle first so equal Diff % (e.g. nobody else has a team yet) is a fair draw.
    for (let i = cands.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    cands.sort((a, b) => b.d - a.d);
    const top = cands.slice(0, Math.max(1, rule.drawFrom));
    const pick = top[Math.min(top.length - 1, Math.floor(rng() * top.length))].p;
    out.push(pick);
    others.push(pick.team);
  }
  return out;
}
