// The ×3 chip: league maths, pure (no database).
//
// Rules (voted in December 2026):
// 1. After each race, if a player is CHIP_GAP or more points behind the player directly
//    ahead of them, that player and everyone behind them earn a ×3 chip.
// 2. Only players ranked 6th or lower can earn or play one; a chip held by someone in the
//    top 5 is frozen until they drop back to 6th or lower.
// 3. At most CHIP_MAX chips played per season. One held at a time: playing it frees the
//    slot, and the next qualifying race grants a new one.
// 4. Only the player can switch it on (random / auto-filled teams never do). If the ×2
//    driver doesn't score at all that race (not racing, or no ×2 picked), the chip
//    doesn't count as played and is kept.
//
// Chip state is never stored: it's replayed from the season's results and the
// `triple` flag on picks, so corrections to points or teams flow through by themselves.
import type { Db } from "@/db";
import { loadLeague, type LeagueData } from "@/lib/league-data";
import { standings, teamScore, type RaceTeam } from "@/lib/standings";

export const CHIP_GAP = 100;
/** Ranks 1..CHIP_TOP can't earn or play a chip. */
export const CHIP_TOP = 5;
export const CHIP_MAX = 3;

export type ChipState = {
  /** Holding an unplayed chip. */
  holding: boolean;
  /** Chips played so far this season (that counted). */
  used: number;
  /** Rank in the standings the state was worked out from (null before any race). */
  rank: number | null;
  /** Holding, but in the top 5: can't play it until they drop to 6th or lower. */
  frozen: boolean;
  /** Can switch the chip on for the next race. */
  canPlay: boolean;
  /** Race ids where a chip was granted, and where one was played (oldest first). */
  grantedAfter: number[];
  playedAt: number[];
};

type Score = (playerId: number, raceId: number) => { total: number; x2: number } | null;

/** A chip played at this race counts only if its ×2 driver actually scored. */
export function chipCounted(team: RaceTeam | undefined, pts: Record<string, number | null> | undefined): boolean {
  if (!team?.triple) return false;
  const x2 = team.picks.find((p) => p.slot === "x2");
  return !!x2 && pts?.[x2.assetId] != null;
}

/**
 * Who earns a chip from these standings (best first): everyone from the first player who
 * sits `gap`+ behind the player ahead downwards, minus the top `top` ranks.
 */
export function chipTriggered(rows: { playerId: number; total: number; rank: number }[], gap = CHIP_GAP, top = CHIP_TOP): number[] {
  const first = rows.findIndex((r, i) => i > 0 && rows[i - 1].total - r.total >= gap);
  if (first < 0) return [];
  return rows.slice(first).filter((r) => r.rank > top).map((r) => r.playerId);
}

/**
 * Every player's chip state going into the race after `raceIds` (scored races of the
 * season, oldest first). `played(pid, rid)` says whether a chip counted at that race.
 */
export function chipStates(
  playerIds: number[],
  raceIds: number[],
  score: Score,
  played: (playerId: number, raceId: number) => boolean,
  opts: { gap?: number; top?: number; max?: number } = {},
): Record<number, ChipState> {
  const gap = opts.gap ?? CHIP_GAP;
  const top = opts.top ?? CHIP_TOP;
  const max = opts.max ?? CHIP_MAX;
  const st: Record<number, ChipState> = Object.fromEntries(
    playerIds.map((p) => [
      p,
      { holding: false, used: 0, rank: null, frozen: false, canPlay: false, grantedAfter: [], playedAt: [] },
    ]),
  );
  for (let i = 0; i < raceIds.length; i++) {
    const rid = raceIds[i];
    // Chips played at this race.
    for (const pid of playerIds) {
      const s = st[pid];
      if (s.holding && played(pid, rid)) {
        s.holding = false;
        s.used += 1;
        s.playedAt.push(rid);
      }
    }
    // Standings after it, and who earns a chip from them.
    const rows = standings(playerIds, raceIds.slice(0, i + 1), score);
    for (const r of rows) st[r.playerId].rank = r.rank;
    for (const pid of chipTriggered(rows, gap, top)) {
      const s = st[pid];
      if (!s.holding && s.used < max) {
        s.holding = true;
        s.grantedAfter.push(rid);
      }
    }
  }
  for (const s of Object.values(st)) {
    s.frozen = s.holding && s.rank != null && s.rank <= top;
    s.canPlay = s.holding && !s.frozen;
  }
  return st;
}

/* ───────────────────────── From the database ───────────────────────── */


/** Chip states from a loaded league season, going into the race after its last scored, locked race. */
export function chipStatesFromLeague(data: LeagueData, beforeRaceId?: number): Record<number, ChipState> {
  const order = data.races.map((r) => r.id);
  const stop = beforeRaceId != null ? order.indexOf(beforeRaceId) : -1;
  const raceIds = data.races
    .filter((r, i) => r.locked && r.results !== "none" && (stop < 0 || i < stop))
    .map((r) => r.id);
  const score = (pid: number, rid: number) => {
    const t = data.teams[rid]?.[pid];
    return t ? teamScore(t, data.points[rid]) : null;
  };
  return chipStates(
    data.players.map((p) => p.id),
    raceIds,
    score,
    (pid, rid) => chipCounted(data.teams[rid]?.[pid], data.points[rid]),
  );
}

/** One player's chip state for an open race, or null when the season has no chips. */
export async function chipStatusFor(
  db: Db,
  leagueId: number,
  playerId: number,
  race: { id: number; seasonId: number },
): Promise<ChipState | null> {
  const data = await loadLeague(db, leagueId, playerId, race.seasonId);
  if (!data?.season.chips || data.season.id !== race.seasonId) return null;
  return (
    chipStatesFromLeague(data, race.id)[playerId] ?? {
      holding: false,
      used: 0,
      rank: null,
      frozen: false,
      canPlay: false,
      grantedAfter: [],
      playedAt: [],
    }
  );
}
