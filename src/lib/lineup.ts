// Lineup rules, pure (no database), shared by the browser and the server.
// Ported from the 2026 app's lineup-rules.ts and the sheet's formulas.

export const SLOTS = ["double", "d1", "d2", "d3", "d4", "team"] as const;
export type Slot = (typeof SLOTS)[number];
export const DRIVER_SLOTS: Slot[] = ["d1", "d2", "d3", "d4"];

/** Asset ids: "s<stintId>" for a driver (current stint), "c<constructorId>" for a constructor. */
export type AssetId = string;
export type Picks = Partial<Record<Slot, AssetId | null>>;

export type LineupAsset = {
  id: AssetId;
  kind: "driver" | "constructor";
  price: number;
  /**
   * Not racing this race: taken out by a commissioner ("weekend" for this race only,
   * "inactive" until turned back on) or dropped by f1fantasytools ("fft"). Only present
   * when someone's saved team still has them; they can't be picked.
   */
  out?: "weekend" | "inactive" | "fft";
};

export type Issue =
  | { code: "duplicate"; assetId: AssetId }
  | { code: "double_not_driver"; assetId: AssetId }
  | { code: "double_price_cap"; assetId: AssetId; price: number }
  | { code: "wrong_kind"; slot: Slot; assetId: AssetId }
  | { code: "unknown_asset"; slot: Slot; assetId: AssetId }
  | { code: "not_racing"; slot: Slot; assetId: AssetId };

export const driverId = (stintId: number): AssetId => `s${stintId}`;
export const constructorAssetId = (constructorId: number): AssetId => `c${constructorId}`;

export function parseAssetId(id: AssetId): { kind: "driver" | "constructor"; num: number } | null {
  const m = /^([sc])(\d+)$/.exec(id);
  if (!m) return null;
  return { kind: m[1] === "s" ? "driver" : "constructor", num: Number(m[2]) };
}

/** Rounded to 2 decimals to avoid float drift (prices have 2 decimals). */
export function teamPrice(picks: Picks, byId: ReadonlyMap<AssetId, LineupAsset>): number {
  let sum = 0;
  for (const s of SLOTS) {
    const id = picks[s];
    const a = id ? byId.get(id) : undefined;
    if (a) sum += a.price;
  }
  return Math.round(sum * 100) / 100;
}

/** −10 points per whole or partial unit over the budget (100.3 → −10, 101.5 → −20). */
export function budgetPenalty(price: number, budget = 100): number {
  if (price <= budget + 1e-9) return 0;
  return -10 * Math.ceil(price - budget - 1e-9);
}

/** Rule problems that block saving. Empty slots are allowed (the lock auto-fills them). */
export function lineupIssues(
  picks: Picks,
  byId: ReadonlyMap<AssetId, LineupAsset>,
  doubleCap = 20,
): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<AssetId>();
  for (const slot of SLOTS) {
    const id = picks[slot];
    if (!id) continue;
    const a = byId.get(id);
    if (!a) {
      issues.push({ code: "unknown_asset", slot, assetId: id });
      continue;
    }
    if (a.out) issues.push({ code: "not_racing", slot, assetId: id });
    if (seen.has(id)) issues.push({ code: "duplicate", assetId: id });
    seen.add(id);
    if (slot === "double") {
      if (a.kind !== "driver") issues.push({ code: "double_not_driver", assetId: id });
      else if (a.price >= doubleCap) issues.push({ code: "double_price_cap", assetId: id, price: a.price });
    } else if ((slot === "team") !== (a.kind === "constructor")) {
      issues.push({ code: "wrong_kind", slot, assetId: id });
    }
  }
  return issues;
}

export function emptySlots(picks: Picks): Slot[] {
  return SLOTS.filter((s) => !picks[s]);
}

/** Can this asset take the ×2 slot? Drivers strictly under the cap; never constructors. */
export function doubleEligible(asset: Pick<LineupAsset, "kind" | "price">, doubleCap = 20): boolean {
  return asset.kind === "driver" && asset.price < doubleCap;
}

/**
 * Where a tapped asset should go: the chosen slot if it fits, else the first suitable empty
 * one. ×2 comes first for eligible drivers, so the first eligible pick fills it.
 */
export function slotFor(
  asset: LineupAsset,
  picks: Picks,
  preferred: Slot | null,
  doubleCap = 20,
): Slot | null {
  const fits = (s: Slot) =>
    asset.kind === "constructor"
      ? s === "team"
      : s !== "team" && (s !== "double" || doubleEligible(asset, doubleCap));
  if (preferred && fits(preferred)) return preferred;
  const order: Slot[] = asset.kind === "constructor" ? ["team"] : ["double", ...DRIVER_SLOTS];
  return order.find((s) => fits(s) && !picks[s]) ?? null;
}

/**
 * Add a tapped asset to the team. Returns the new picks, or null if there's no room.
 * If the only free spot is ×2 and the new driver can't take it, an eligible driver already
 * in the team moves up into ×2 and the new one takes their slot, so the team never gets stuck.
 */
export function addAsset(
  asset: LineupAsset,
  picks: Picks,
  preferred: Slot | null,
  byId: ReadonlyMap<AssetId, LineupAsset>,
  doubleCap = 20,
): Picks | null {
  const slot = slotFor(asset, picks, preferred, doubleCap);
  if (slot) return { ...picks, [slot]: asset.id };
  if (asset.kind !== "driver" || picks.double) return null;
  const mover = DRIVER_SLOTS.find((s) => {
    const a = picks[s] ? byId.get(picks[s]!) : undefined;
    return a && !a.out && doubleEligible(a, doubleCap);
  });
  if (!mover) return null;
  return { ...picks, double: picks[mover], [mover]: asset.id };
}

/** Can this asset sit in this slot? Constructors only in "team"; ×2 needs an eligible driver. */
export function fitsSlot(asset: Pick<LineupAsset, "kind" | "price">, slot: Slot, doubleCap = 20): boolean {
  if (asset.kind === "constructor") return slot === "team";
  if (slot === "team") return false;
  return slot !== "double" || doubleEligible(asset, doubleCap);
}

export type MoveResult = { ok: true; picks: Picks } | { ok: false; reason: "same" | "empty" | "wrong_kind" | "double_cap"; assetId?: AssetId };

/**
 * Move the asset in `from` to `to`, inside your own team. An empty `to` takes it and `from` is
 * left empty; a filled `to` swaps places with it. Both assets must fit their new slots.
 */
export function moveWithin(
  picks: Picks,
  from: Slot,
  to: Slot,
  byId: ReadonlyMap<AssetId, LineupAsset>,
  doubleCap = 20,
): MoveResult {
  if (from === to) return { ok: false, reason: "same" };
  const aId = picks[from];
  const a = aId ? byId.get(aId) : undefined;
  if (!a) return { ok: false, reason: "empty" };
  const check = (x: LineupAsset, s: Slot): MoveResult | null =>
    fitsSlot(x, s, doubleCap)
      ? null
      : { ok: false, reason: s === "double" && x.kind === "driver" ? "double_cap" : "wrong_kind", assetId: x.id };
  const bad = check(a, to);
  if (bad) return bad;
  const bId = picks[to];
  const b = bId ? byId.get(bId) : undefined;
  if (b) {
    const badB = check(b, from);
    if (badB) return badB;
  }
  return { ok: true, picks: { ...picks, [to]: a.id, [from]: bId ?? null } };
}

/**
 * Put an asset from the list into a slot: whoever was there leaves the team. If the asset is
 * already in your team, it's a move within the team instead (swap or move).
 */
export function placeIn(
  asset: LineupAsset,
  slot: Slot,
  picks: Picks,
  byId: ReadonlyMap<AssetId, LineupAsset>,
  doubleCap = 20,
): MoveResult {
  const at = SLOTS.find((s) => picks[s] === asset.id);
  if (at) return at === slot ? { ok: true, picks } : moveWithin(picks, at, slot, byId, doubleCap);
  if (!fitsSlot(asset, slot, doubleCap))
    return {
      ok: false,
      reason: slot === "double" && asset.kind === "driver" ? "double_cap" : "wrong_kind",
      assetId: asset.id,
    };
  return { ok: true, picks: { ...picks, [slot]: asset.id } };
}

/**
 * Put an asset in ×2. If it's already in the team, the two swap places (the old ×2 takes its
 * slot); if it's from outside, it replaces the old ×2, who leaves the team.
 * Returns null if the asset can't be ×2.
 */
export function makeDouble(asset: LineupAsset, picks: Picks, doubleCap = 20): Picks | null {
  if (!doubleEligible(asset, doubleCap)) return null;
  const at = SLOTS.find((s) => picks[s] === asset.id);
  if (at === "double") return picks;
  if (at) return { ...picks, double: asset.id, [at]: picks.double ?? null };
  return { ...picks, double: asset.id };
}

export function describeIssue(i: Issue, name: (id: AssetId) => string, doubleCap = 20): string {
  switch (i.code) {
    case "duplicate":
      return `${name(i.assetId)} is in your team twice.`;
    case "double_not_driver":
      return "The ×2 slot takes a driver.";
    case "double_price_cap":
      return `${name(i.assetId)} costs ${i.price.toFixed(2)}; the ×2 driver must cost under ${doubleCap}.`;
    case "wrong_kind":
      return i.slot === "team" ? "The constructor slot takes a constructor." : "Driver slots take drivers.";
    case "unknown_asset":
      return "One of your picks is no longer available; pick someone else.";
    case "not_racing":
      return `${name(i.assetId)} isn't racing this weekend: swap them out, or they score 0.`;
  }
}
