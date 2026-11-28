import { describe, expect, it } from "vitest";
import {
  addAsset,
  budgetPenalty,
  lineupIssues,
  makeDouble,
  moveWithin,
  placeIn,
  slotFor,
  teamPrice,
  type LineupAsset,
  type Picks,
} from "@/lib/lineup";

const assets: LineupAsset[] = [
  { id: "s1", kind: "driver", price: 45.91 },
  { id: "s2", kind: "driver", price: 19.99 },
  { id: "s3", kind: "driver", price: 20 },
  { id: "s4", kind: "driver", price: 7.35 },
  { id: "s5", kind: "driver", price: 1.22 },
  { id: "c1", kind: "constructor", price: 27.85 },
];
const byId = new Map(assets.map((a) => [a.id, a]));

describe("budget penalty", () => {
  it("matches the sheet: −10 per whole or partial unit over 100", () => {
    expect(budgetPenalty(100)).toBe(0);
    expect(budgetPenalty(99.99)).toBe(0);
    expect(budgetPenalty(100.3)).toBe(-10);
    expect(budgetPenalty(101)).toBe(-10);
    expect(budgetPenalty(101.5)).toBe(-20);
  });
});

describe("team price", () => {
  it("adds the picked assets without float drift", () => {
    const picks: Picks = { double: "s2", d1: "s1", d2: "s4", d3: "s5", team: "c1" };
    expect(teamPrice(picks, byId)).toBe(102.32);
  });
});

describe("lineup issues", () => {
  it("allows a partial team", () => {
    expect(lineupIssues({ d1: "s1" }, byId)).toEqual([]);
  });
  it("blocks duplicates", () => {
    expect(lineupIssues({ d1: "s1", d2: "s1" }, byId).map((i) => i.code)).toEqual(["duplicate"]);
  });
  it("caps the ×2 driver strictly under 20", () => {
    expect(lineupIssues({ double: "s2" }, byId)).toEqual([]);
    expect(lineupIssues({ double: "s3" }, byId).map((i) => i.code)).toEqual(["double_price_cap"]);
  });
  it("keeps drivers and constructors in their own slots", () => {
    expect(lineupIssues({ d1: "c1" }, byId).map((i) => i.code)).toEqual(["wrong_kind"]);
    expect(lineupIssues({ team: "s1" }, byId).map((i) => i.code)).toEqual(["wrong_kind"]);
    expect(lineupIssues({ double: "c1" }, byId).map((i) => i.code)).toEqual(["double_not_driver"]);
  });
  it("flags assets that aren't available", () => {
    expect(lineupIssues({ d1: "s99" }, byId).map((i) => i.code)).toEqual(["unknown_asset"]);
  });
});

describe("tap to add", () => {
  it("puts the first eligible pick in ×2, ineligible ones in driver slots", () => {
    const full: Picks = { d1: "s1", d2: "s2", d3: "s3", d4: "s4" };
    expect(slotFor(byId.get("s5")!, {}, null)).toBe("double");
    expect(slotFor(byId.get("s5")!, { double: "s4" }, null)).toBe("d1");
    expect(slotFor(byId.get("s1")!, {}, null)).toBe("d1");
    expect(slotFor(byId.get("s3")!, {}, null)).toBe("d1"); // exactly 20: not eligible
    expect(slotFor(byId.get("s5")!, full, null)).toBe("double");
    expect(slotFor(byId.get("s3")!, full, null)).toBeNull();
  });
  it("never gets stuck on an empty ×2: an eligible teammate moves up", () => {
    const picks: Picks = { d1: "s1", d2: "s2", d3: "s4", d4: "s5" };
    const extra: LineupAsset = { id: "s6", kind: "driver", price: 30 };
    const all = new Map([...byId, ["s6", extra]]);
    expect(addAsset(extra, picks, null, all)).toEqual({ d1: "s1", d2: "s6", d3: "s4", d4: "s5", double: "s2" });
    expect(addAsset(extra, { d1: "s1", d2: "s3", d3: "s1", d4: "s3" }, null, all)).toBeNull();
    expect(addAsset(byId.get("s5")!, {}, null, byId)).toEqual({ double: "s5" });
  });
  it("moves within the team: empty slot takes it, filled slot swaps, rules hold", () => {
    const picks: Picks = { double: "s4", d1: "s5", d2: "s1", team: "c1" };
    expect(moveWithin(picks, "double", "d3", byId)).toEqual({ ok: true, picks: { ...picks, double: null, d3: "s4" } });
    expect(moveWithin(picks, "double", "d1", byId)).toEqual({ ok: true, picks: { ...picks, double: "s5", d1: "s4" } });
    expect(moveWithin(picks, "d1", "double", byId)).toEqual({ ok: true, picks: { ...picks, double: "s5", d1: "s4" } });
    expect(moveWithin(picks, "double", "d2", byId)).toMatchObject({ ok: false, reason: "double_cap", assetId: "s1" });
    expect(moveWithin(picks, "d2", "double", byId)).toMatchObject({ ok: false, reason: "double_cap" });
    expect(moveWithin(picks, "team", "d3", byId)).toMatchObject({ ok: false, reason: "wrong_kind" });
    expect(moveWithin(picks, "d4", "d1", byId)).toMatchObject({ ok: false, reason: "empty" });
  });
  it("places a list asset: replaces the occupant, or moves if already in the team", () => {
    const picks: Picks = { double: "s4", d1: "s5", team: "c1" };
    expect(placeIn(byId.get("s2")!, "double", picks, byId)).toEqual({ ok: true, picks: { ...picks, double: "s2" } });
    expect(placeIn(byId.get("s1")!, "d1", picks, byId)).toEqual({ ok: true, picks: { ...picks, d1: "s1" } });
    expect(placeIn(byId.get("s1")!, "double", picks, byId)).toMatchObject({ ok: false, reason: "double_cap" });
    expect(placeIn(byId.get("c1")!, "d2", picks, byId)).toMatchObject({ ok: false, reason: "wrong_kind" });
    expect(placeIn(byId.get("s5")!, "double", picks, byId)).toEqual({ ok: true, picks: { ...picks, double: "s5", d1: "s4" } });
  });
  it("makes ×2: swaps with a teammate, replaces with an outsider", () => {
    const picks: Picks = { double: "s4", d1: "s5", d2: "s1" };
    expect(makeDouble(byId.get("s5")!, picks)).toEqual({ double: "s5", d1: "s4", d2: "s1" });
    expect(makeDouble(byId.get("s2")!, picks)).toEqual({ double: "s2", d1: "s5", d2: "s1" });
    expect(makeDouble(byId.get("s1")!, picks)).toBeNull();
    expect(makeDouble(byId.get("s3")!, picks)).toBeNull();
    expect(makeDouble(byId.get("c1")!, picks)).toBeNull();
  });
  it("respects the chosen slot when the asset fits it", () => {
    expect(slotFor(byId.get("s4")!, {}, "double")).toBe("double");
    expect(slotFor(byId.get("s1")!, {}, "double")).toBe("d1");
    expect(slotFor(byId.get("c1")!, {}, "d2")).toBe("team");
  });
});
