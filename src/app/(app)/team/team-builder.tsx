"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Countdown } from "@/components/countdown";
import {
  DRIVER_SLOTS,
  SLOTS,
  addAsset,
  budgetPenalty,
  describeIssue,
  doubleEligible,
  lineupIssues,
  moveWithin,
  placeIn,
  type MoveResult,
  teamPrice,
  type AssetId,
  type Picks,
  type Slot,
} from "@/lib/lineup";
import type { TeamAsset } from "@/lib/team";
import { saveTeam } from "./actions";

type RaceInfo = {
  id: number;
  label: string;
  name: string;
  isSprint: boolean;
  deadline: string | null;
  locked: boolean;
};

const SLOT_LABEL: Record<Slot, string> = { double: "D1", d1: "D2", d2: "D3", d3: "D4", d4: "D5", team: "C" };
type SortKey = "price" | "season" | "last3" | "name";

const fmt = (n: number) => n.toFixed(2);
const pts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function ago(iso: string, now: number) {
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric" });
}

export function TeamBuilder({
  race,
  budget,
  doubleCap,
  assets,
  initialPicks,
  savedAt: initialSavedAt,
  origin,
}: {
  race: RaceInfo;
  budget: number;
  doubleCap: number;
  assets: TeamAsset[];
  initialPicks: Picks;
  savedAt: string | null;
  origin: "manual" | "random" | "auto_filled" | null;
}) {
  const byId = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const [picks, setPicks] = useState<Picks>(initialPicks);
  const [saved, setSaved] = useState<Picks>(initialPicks);
  const [savedAt, setSavedAt] = useState(initialSavedAt);
  const [active, setActive] = useState<Slot | null>(null);
  const listRef = useRef<HTMLElement>(null);
  const builderRef = useRef<HTMLElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [dock, setDock] = useState(false);
  const [barH, setBarH] = useState(48);
  useEffect(() => {
    const measure = () => setBarH(document.getElementById("top-bar")?.offsetHeight ?? 48);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  useEffect(() => {
    const el = summaryRef.current;
    if (!el) return;
    // Show the pinned bar as soon as any part of the real one slides under the top bar.
    // The top bar is taller on phones (it holds the tabs), so measure it.
    const barH = document.getElementById("top-bar")?.offsetHeight ?? 48;
    const io = new IntersectionObserver(([e]) => setDock(e.intersectionRatio < 1 && e.boundingClientRect.top < barH + 24), {
      rootMargin: `-${barH + 8}px 0px 0px 0px`,
      threshold: [0, 0.25, 0.5, 0.75, 1],
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // On phones and tablets the list sits below the team: jump between them.
  const stacked = () => typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;

  const driversRef = useRef<HTMLDivElement>(null);
  const constructorsRef = useRef<HTMLDivElement>(null);
  const listHeadRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"driver" | "constructor">("driver");
  // Drivers and constructors are one scroll; the tabs only jump, and follow the scroll.
  useEffect(() => {
    const onScroll = () => {
      const c = constructorsRef.current;
      if (!c) return;
      const line = barH + (listHeadRef.current?.offsetHeight ?? 0) + 40;
      setTab(c.getBoundingClientRect().top <= line ? "constructor" : "driver");
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [barH]);
  function jumpTo(kind: "driver" | "constructor") {
    const el = (kind === "driver" ? driversRef : constructorsRef).current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY - barH - (listHeadRef.current?.offsetHeight ?? 0) + 1;
    window.scrollTo({ top, behavior: "smooth" });
  }

  function whyNot(r: MoveResult): string {
    if (r.ok) return "";
    const a = r.assetId ? byId.get(r.assetId) : undefined;
    if (r.reason === "double_cap" && a)
      return `${a.ticker} costs ${fmt(a.price)}: the ×2 driver must cost under ${doubleCap}.`;
    if (r.reason === "wrong_kind")
      return a?.kind === "constructor" ? "Constructors only go in the C slot." : "Drivers can't go in the C slot.";
    return "";
  }
  /** Apply a move; on failure explain it and keep the current selection. */
  function apply(r: MoveResult): boolean {
    if (r.ok) {
      setPicks(r.picks);
      setActive(null);
      setError(null);
      return true;
    }
    setError(whyNot(r) || null);
    return false;
  }

  /**
   * Tap a slot. With another slot selected, the two act together: the filled one moves into
   * the other (an empty slot takes it, a filled one swaps). Tap the same slot again to cancel.
   */
  function chooseSlot(slot: Slot) {
    if (locked) return;
    setError(null);
    if (active === slot) {
      setActive(null);
      return;
    }
    if (active && (picks[active] || picks[slot])) {
      const r = picks[active]
        ? moveWithin(picks, active, slot, byId, doubleCap)
        : moveWithin(picks, slot, active, byId, doubleCap);
      // Drivers and the constructor never mix: just switch to the tapped slot.
      const mixesKinds = (active === "team") !== (slot === "team");
      if (r.ok || !mixesKinds) {
        apply(r);
        return;
      }
    }
    setActive(slot);
    // A filled slot is usually moved within the team right here: don't scroll away.
    if (picks[slot]) return;
    if (stacked() || slot === "team") requestAnimationFrame(() => jumpTo(slot === "team" ? "constructor" : "driver"));
  }

  // Drag: a team slot onto another slot (move or swap) or onto a list row (that asset replaces
  // it); a list row onto a slot (it replaces whoever's there).
  type Drag = { slot: Slot } | { asset: AssetId };
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };
  const startDrag = (d: Drag) => (e: React.DragEvent) => {
    e.dataTransfer.setData("text/plain", JSON.stringify(d));
    e.dataTransfer.effectAllowed = "move";
    setDrag(d);
  };
  /** What dropping the current drag on a slot / a list asset would do. */
  function dropOnSlot(d: Drag, slot: Slot): MoveResult {
    if ("slot" in d) return moveWithin(picks, d.slot, slot, byId, doubleCap);
    const a = byId.get(d.asset);
    return a ? placeIn(a, slot, picks, byId, doubleCap) : { ok: false, reason: "empty" };
  }
  function dropOnAsset(d: Drag, a: TeamAsset): MoveResult {
    if ("asset" in d) return { ok: false, reason: "same" };
    return placeIn(a, d.slot, picks, byId, doubleCap);
  }
  const slotDnd = (slot: Slot) =>
    locked
      ? {}
      : {
          ...(picks[slot] ? { draggable: true, onDragStart: startDrag({ slot }), onDragEnd: endDrag } : {}),
          onDragOver: (e: React.DragEvent) => {
            if (!drag) return;
            e.preventDefault();
            setOver(`slot:${slot}`);
          },
          onDragLeave: () => setOver((o) => (o === `slot:${slot}` ? null : o)),
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            if (drag) apply(dropOnSlot(drag, slot));
            endDrag();
          },
        };
  const rowDnd = (a: TeamAsset) =>
    locked
      ? {}
      : {
          draggable: true,
          onDragStart: startDrag({ asset: a.id }),
          onDragEnd: endDrag,
          onDragOver: (e: React.DragEvent) => {
            if (!drag || !("slot" in drag)) return;
            e.preventDefault();
            setOver(`asset:${a.id}`);
          },
          onDragLeave: () => setOver((o) => (o === `asset:${a.id}` ? null : o)),
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            if (drag) apply(dropOnAsset(drag, a));
            endDrag();
          },
        };
  /** While dragging, or with a filled slot selected: can this slot take part? */
  function slotTarget(slot: Slot): boolean | null {
    if (drag) {
      if ("slot" in drag && drag.slot === slot) return null;
      return dropOnSlot(drag, slot).ok;
    }
    if (active && active !== slot && picks[active] && (active === "team") === (slot === "team"))
      return moveWithin(picks, active, slot, byId, doubleCap).ok;
    return null;
  }
  function rowTarget(a: TeamAsset): boolean | null {
    if (drag && "slot" in drag) return dropOnAsset(drag, a).ok;
    if (active && !drag) return placeIn(a, active, picks, byId, doubleCap).ok;
    return null;
  }
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("price");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const locked = race.locked || (!!race.deadline && new Date(race.deadline).getTime() <= now);
  const price = teamPrice(picks, byId);
  const penalty = budgetPenalty(price, budget);
  const issues = lineupIssues(picks, byId, doubleCap);
  const badIds = new Set(issues.map((i) => ("assetId" in i ? i.assetId : "")));
  const dirty = SLOTS.some((s) => (picks[s] ?? null) !== (saved[s] ?? null));
  const savedEmpty = SLOTS.filter((s) => !saved[s]).map((s) => (s === "double" ? "D1 ×2" : SLOT_LABEL[s]));
  const inTeam = new Set(SLOTS.map((s) => picks[s]).filter(Boolean) as AssetId[]);
  const name = (id: AssetId) => byId.get(id)?.ticker ?? "?";
  const driversIn = (["double", ...DRIVER_SLOTS] as Slot[]).filter((s) => picks[s]).length;
  const constructorIn = picks.team ? 1 : 0;

  function tap(a: TeamAsset) {
    if (locked) return;
    setError(null);
    // A slot is selected: the tapped asset goes there (replacing whoever's in it).
    if (active) {
      const r = placeIn(a, active, picks, byId, doubleCap);
      if (r.ok || picks[active]) {
        if (apply(r) && stacked())
          requestAnimationFrame(() => builderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
        return;
      }
      // An empty slot it can't take (e.g. a constructor while D3 is selected): add it normally.
    }
    const at = SLOTS.find((s) => picks[s] === a.id);
    if (at) {
      setPicks({ ...picks, [at]: null });
      return;
    }
    const next = addAsset(a, picks, null, byId, doubleCap);
    if (!next) {
      setError(
        a.kind === "driver" && !picks.double && !doubleEligible(a, doubleCap)
          ? `Your last driver spot is ×2, and ${a.ticker} costs ${doubleCap} or more. Pick a driver under ${doubleCap}, or remove one.`
          : "That slot is full. Remove a pick first.",
      );
      return;
    }
    setPicks(next);
    const cameFromSlot = active !== null;
    setActive(null);
    if (cameFromSlot && stacked()) {
      requestAnimationFrame(() => builderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  function save() {
    setError(null);
    start(async () => {
      const r = await saveTeam(race.id, picks);
      if (r.ok) {
        setSaved(picks);
        setSavedAt(r.savedAt);
        setNow(Date.now());
      } else setError(r.error);
    });
  }

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = assets.filter(
      (a) =>
        !a.out &&
        (!q || a.ticker.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || a.team.toLowerCase().includes(q)),
    );
    const cmp: Record<SortKey, (a: TeamAsset, b: TeamAsset) => number> = {
      price: (a, b) => b.price - a.price,
      season: (a, b) => b.season - a.season,
      last3: (a, b) => b.last3 - a.last3,
      name: (a, b) => a.ticker.localeCompare(b.ticker),
    };
    return rows.sort((a, b) => cmp[sort](a, b) || a.ticker.localeCompare(b.ticker));
  }, [assets, query, sort]);
  const drivers = list.filter((a) => a.kind === "driver");
  const teams = list.filter((a) => a.kind === "constructor");

  const deadline = race.deadline ? new Date(race.deadline) : null;
  const groupProps = {
    inTeam,
    onTap: tap,
    choosingDouble: active === "double",
    target: rowTarget,
    over,
    rowDnd,
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[380px_1fr] lg:items-start">
      {/* ───────── Builder ───────── */}
      <section ref={builderRef} className="scroll-mt-24 md:scroll-mt-14 rounded-lg border border-line bg-card lg:sticky lg:top-15">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-line px-3 py-2">
          <h1 className="font-bold">
            {race.label} · {race.name}
          </h1>
          {race.isSprint && <span className="rounded bg-navy px-1.5 text-[11px] font-semibold text-white">SPRINT</span>}
          <span className="ml-auto text-xs text-muted" suppressHydrationWarning>
            {locked ? (
              <b className="text-red">Locked</b>
            ) : deadline ? (
              <>
                Deadline{" "}
                {deadline.toLocaleString("en-CA", {
                  timeZone: "America/Toronto",
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}{" "}
                ET{" "}
                · <b className="text-ink"><Countdown deadline={race.deadline!} /></b>
              </>
            ) : (
              "Deadline not set yet"
            )}
          </span>
        </div>

        <ul className="divide-y divide-line">
          {SLOTS.map((slot) => {
            const id = picks[slot];
            const a = id ? byId.get(id) : undefined;
            const on = active === slot;
            const isDouble = slot === "double";
            // While dragging or with a filled slot selected, show which slots can take part.
            const target = slotTarget(slot);
            const isOver = over === `slot:${slot}`;
            return (
              <li
                key={slot}
                {...slotDnd(slot)}
                className={`${target === true ? (isOver ? "bg-navy/15 dark:bg-white/15" : "bg-navy/5 dark:bg-white/5") : ""} ${
                  target === false ? "opacity-40" : ""
                } ${drag && "slot" in drag && drag.slot === slot ? "opacity-50" : ""}`}
              >
                <div
                  role={locked ? undefined : "button"}
                  tabIndex={locked ? undefined : 0}
                  onClick={() => chooseSlot(slot)}
                  onKeyDown={(e) => e.key === "Enter" && chooseSlot(slot)}
                  className={`flex h-10 items-center gap-2 px-3 text-sm ${on ? "bg-red/10 outline-2 -outline-offset-2 outline-red" : ""} ${
                    target === true && !on ? "outline-2 -outline-offset-2 outline-dashed outline-navy dark:outline-white" : ""
                  } ${
                    locked ? "" : "cursor-pointer"
                  }`}
                >
                  <span className="w-11 shrink-0 text-xs font-bold text-muted">
                    {SLOT_LABEL[slot]}
                    {isDouble && (
                      <span className="ml-1 rounded bg-navy px-1 text-[10px] text-white dark:bg-white dark:text-navy">×2</span>
                    )}
                  </span>
                  {a ? (
                    <>
                      <span className="h-5 w-1 shrink-0 rounded" style={{ background: a.colour }} />
                      <b className={badIds.has(a.id) ? "text-down" : ""}>{a.ticker}</b>
                      <span className="truncate text-muted">
                        {a.out ? <span className="font-semibold text-down">not racing</span> : a.kind === "driver" ? a.team : a.name}
                      </span>
                      <span className="ml-auto">{fmt(a.price)}</span>
                      {!locked && (
                        <button
                          type="button"
                          aria-label={`Remove ${a.ticker}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPicks({ ...picks, [slot]: null });
                          }}
                          className="-mr-1 px-1 text-muted hover:text-down"
                        >
                          ✕
                        </button>
                      )}
                    </>
                  ) : id ? (
                    <span className="text-down">No longer available: pick again</span>
                  ) : (
                    <span className="text-muted">
                      {locked
                        ? "Empty"
                        : active === "double" && picks.double && !isDouble && slot !== "team"
                          ? `Tap to move ${name(picks.double)} here`
                          : on
                          ? isDouble
                            ? `Tap a driver under ${doubleCap}`
                            : "Now tap an asset in the list"
                          : `Empty · tap to choose${isDouble ? ` (under ${doubleCap})` : ""}`}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div ref={summaryRef}>
        {/* Cost bar */}
        <div className="border-t border-line px-3 py-2">
          <div className="flex items-baseline justify-between text-sm">
            <span className="whitespace-nowrap">
              Team <b>{fmt(price)}</b> <span className="text-muted">/ {budget}</span>
            </span>
            {penalty < 0 ? (
              <span className="font-semibold text-down">
                Over by {fmt(price - budget)} → −{Math.abs(penalty)} pts
                <span className="hidden sm:inline"> this race</span>
              </span>
            ) : (
              <span className="text-muted">{fmt(budget - price)} left</span>
            )}
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-line">
            <div
              className={`h-full ${penalty < 0 ? "bg-down" : "bg-navy dark:bg-white/70"}`}
              style={{ width: `${Math.min(100, (price / budget) * 100)}%` }}
            />
          </div>
        </div>

        {(issues.length > 0 || error) && (
          <ul className="border-t border-line px-3 py-2 text-xs text-down">
            {issues.map((i, k) => (
              <li key={k}>{describeIssue(i, name, doubleCap)}</li>
            ))}
            {error && <li>{error}</li>}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line px-3 py-2">
          {origin && origin !== "manual" && !dirty && (
            <span className="rounded bg-black/10 px-1.5 text-[11px] font-semibold uppercase dark:bg-white/10">
              {origin === "random" ? "Random" : "Auto-filled"}
            </span>
          )}
          <span className="text-xs text-muted" suppressHydrationWarning>
            {locked
              ? savedAt
                ? "Your team for this race."
                : "You didn't save a team; one is picked for you at the lock."
              : dirty
                ? "Unsaved changes"
                : savedAt
                  ? `Saved ${ago(savedAt, now)}`
                  : "Not saved yet"}
            {!locked && (dirty || !savedAt) && SLOTS.some((s) => !picks[s]) && " · empty slots are auto-filled at the deadline"}
          </span>
          {!locked && (
            <button
              type="button"
              onClick={save}
              disabled={pending || !dirty || issues.length > 0}
              className="ml-auto rounded bg-red px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
            >
              {pending ? "Saving…" : "Save team"}
            </button>
          )}
          {/* What's wrong with the team as saved: shown in red under "Saved …" until it's fixed. */}
          {!locked && !dirty && savedAt && (savedEmpty.length > 0 || penalty < 0 || issues.length > 0) && (
            <ul className="basis-full text-xs font-semibold text-down">
              {savedEmpty.length > 0 && (
                <li>
                  Saved with {savedEmpty.length} empty slot{savedEmpty.length > 1 ? "s" : ""} ({savedEmpty.join(", ")}): they&apos;ll
                  be auto-filled at the deadline unless you fill them.
                </li>
              )}
              {penalty < 0 && (
                <li>
                  Saved over budget by {fmt(price - budget)}: that&apos;s −{Math.abs(penalty)} pts this race.
                </li>
              )}
              {issues.some((i) => i.code === "not_racing") && (
                <li>
                  {issues
                    .filter((i) => i.code === "not_racing")
                    .map((i) => name(i.assetId))
                    .join(", ")}{" "}
                  won&apos;t race this weekend: swap them out before the deadline, or they stay in your team and score 0.
                </li>
              )}
              {issues.some((i) => i.code !== "not_racing") && <li>Saved team breaks a rule (see above); fix it before the deadline.</li>}
            </ul>
          )}
        </div>
        </div>
      </section>

      {/* Phones: once the price and Save button scroll out of view, keep a copy pinned above the tabs. */}
      {!locked && dock && (
        <div className="fixed inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom)] z-10 border-t border-line bg-card shadow-[0_-2px_8px_rgba(0,0,0,.08)] lg:hidden">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="whitespace-nowrap">
                  Team <b>{fmt(price)}</b> <span className="text-muted">/ {budget}</span>
                </span>
                {penalty < 0 ? (
                  <span className="truncate font-semibold text-down">−{Math.abs(penalty)} pts</span>
                ) : (
                  <span className="truncate text-muted">{fmt(budget - price)} left</span>
                )}
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded bg-line">
                <div
                  className={`h-full ${penalty < 0 ? "bg-down" : "bg-navy dark:bg-white/70"}`}
                  style={{ width: `${Math.min(100, (price / budget) * 100)}%` }}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={save}
              disabled={pending || !dirty || issues.length > 0}
              className="shrink-0 rounded bg-red px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {pending ? "Saving…" : dirty ? "Save team" : "Saved"}
            </button>
          </div>
        </div>
      )}

      {/* ───────── Asset list ───────── */}
      {!locked && (
        <section ref={listRef} className="scroll-mt-24 md:scroll-mt-14 rounded-lg border border-line bg-card">
          <div
            ref={listHeadRef}
            className="sticky z-[5] rounded-t-lg border-b border-line bg-card"
            style={{ top: barH }}
          >
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
            <div className="flex overflow-hidden rounded border border-line text-sm font-semibold">
              {(["driver", "constructor"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => jumpTo(k)}
                  className={`px-2 py-1 sm:px-3 ${tab === k ? "bg-navy text-white" : "text-muted"}`}
                >
                  {k === "driver" ? "Drivers" : "Constructors"}
                </button>
              ))}
            </div>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search"
              className="min-w-[4.5rem] flex-1 rounded border border-line bg-transparent px-2 py-1 text-sm"
            />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="rounded border border-line bg-card px-1 py-1 text-sm"
              aria-label="Sort by"
            >
              <option value="price">Price</option>
              <option value="season">Season</option>
              <option value="last3">Last 3</option>
              <option value="name">Name</option>
            </select>
          </div>
          {/* Progress: always in view while picking. */}
          <div className="flex items-center gap-x-3 border-t border-line px-3 py-1 text-xs">
            <span className={driversIn === 5 ? "text-muted" : "font-semibold"}>Drivers {driversIn}/5</span>
            <span className={constructorIn === 1 ? "text-muted" : "font-semibold"}>Constructor {constructorIn}/1</span>
            <span className={`ml-auto ${penalty < 0 ? "font-semibold text-down" : "text-muted"}`}>
              {penalty < 0 ? `Over by ${fmt(price - budget)} → −${Math.abs(penalty)} pts` : `${fmt(budget - price)} left`}
            </span>
          </div>
          {active && (
            <div className="flex items-center gap-2 border-t border-line bg-red/10 px-3 py-1.5 text-xs">
              <span className="font-semibold">
                {active === "double"
                  ? picks.double
                    ? `Choose new ×2 · your team swaps places, others replace ${name(picks.double)}, empty slot moves ${name(picks.double)} there`
                    : `Choose your ×2 · a driver under ${doubleCap}`
                  : `Choosing ${SLOT_LABEL[active]}`}
              </span>
              <button type="button" onClick={() => setActive(null)} className="ml-auto rounded border border-line bg-card px-2 py-0.5 font-semibold">
                Cancel
              </button>
            </div>
          )}
          {error && <p className="border-t border-line px-3 py-1.5 text-xs font-semibold text-down lg:hidden">{error}</p>}
          </div>

          {/* Every row is the same 5-column grid: each column is as wide as its content
              (ticker, 4-digit season, 3-digit last 3, price + move, button) and the space left
              over is shared equally between the columns. */}
          <div className="text-sm" role="table">
            <div ref={driversRef}>
              {drivers.length > 0 && <ColHead label="Driver" />}
              <Group
                title={`Not eligible for ×2 (${doubleCap} and over)`}
                rows={drivers.filter((a) => !doubleEligible(a, doubleCap))}
                {...groupProps}
              />
              <Group title="Eligible for ×2" rows={drivers.filter((a) => doubleEligible(a, doubleCap))} {...groupProps} />
            </div>
            <div ref={constructorsRef}>
              {teams.length > 0 && <ColHead label="Constructor" divider />}
              <Group rows={teams} {...groupProps} />
            </div>
          </div>
          {list.length === 0 && <p className="px-3 py-3 text-sm text-muted">Nothing matches “{query}”.</p>}
          <p className="border-t border-line px-3 py-1.5 text-[11px] text-muted">
            Season and Last 3 races: points scored so far this season. Price ▲▼: change since the last race.
          </p>
        </section>
      )}
      {!locked && <div aria-hidden className="h-12 lg:hidden" />}
    </div>
  );
}

// ticker | season (4 digits) | last 3 (3 digits) | price + move | button; leftover space split evenly.
const COLS =
  "grid grid-cols-[4.5rem_2.6rem_2.4rem_6rem_2rem] justify-between gap-x-1 px-3 sm:grid-cols-[minmax(0,17rem)_2.6rem_2.4rem_6rem_2rem]";

function ColHead({ label, divider }: { label: string; divider?: boolean }) {
  return (
    <div role="row" className={`${COLS} items-end py-1 text-xs font-semibold text-muted ${divider ? "border-t-4 border-line pt-2" : ""}`}>
      <span role="columnheader">{label}</span>
      <span role="columnheader" className="text-right">Season</span>
      <span role="columnheader" className="text-right leading-tight">Last 3 races</span>
      <span role="columnheader" className="pr-[2.85rem] text-right">Price</span>
      <span role="columnheader" aria-label="Add or remove" />
    </div>
  );
}

function Group({
  title,
  rows,
  inTeam,
  onTap,
  choosingDouble,
  target,
  over,
  rowDnd,
}: {
  title?: string;
  rows: TeamAsset[];
  inTeam: Set<AssetId>;
  onTap: (a: TeamAsset) => void;
  choosingDouble: boolean;
  target: (a: TeamAsset) => boolean | null;
  over: string | null;
  rowDnd: (a: TeamAsset) => object;
}) {
  if (rows.length === 0) return null;
  return (
    <div role="rowgroup">
      {title && (
        <div className="border-t border-line bg-bg px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
          {title}
        </div>
      )}
      {rows.map((a) => {
        const picked = inTeam.has(a.id);
        const t = target(a);
        const dim = t === false;
        const isOver = t === true && over === `asset:${a.id}`;
        return (
          <div
            key={a.id}
            role="row"
            onClick={() => onTap(a)}
            {...rowDnd(a)}
            className={`${COLS} cursor-pointer items-center border-t border-line py-1.5 ${
              picked ? "bg-red/10 dark:bg-red/20" : "hover:bg-black/[.03] dark:hover:bg-white/[.04]"
            } ${dim ? "opacity-40" : ""} ${isOver ? "outline-2 -outline-offset-2 outline-dashed outline-navy dark:outline-white" : ""}`}
          >
            <span role="cell" className="flex min-w-0 items-center gap-2">
              <span className="h-6 w-1 shrink-0 rounded" style={{ background: a.colour }} />
              <span className="min-w-0 truncate">
                <b>{a.ticker}</b>
                <span className="hidden text-muted sm:inline">
                  {" "}
                  {a.name}
                  {a.kind === "driver" && ` · ${a.team}`}
                </span>
              </span>
            </span>
            <span role="cell" className={`text-right tabular-nums ${a.season < 0 ? "text-down" : ""}`}>
              {pts(a.season)}
            </span>
            <span role="cell" className={`text-right tabular-nums ${a.last3 < 0 ? "text-down" : ""}`}>
              {pts(a.last3)}
            </span>
            <span role="cell" className="text-right whitespace-nowrap tabular-nums">
              {fmt(a.price)}
              {/* The change always gets its own slot, so prices line up even when there's no change. */}
              <span
                className={`ml-1 inline-block w-[2.6rem] text-left text-[11px] ${(a.move ?? 0) > 0 ? "text-up" : "text-down"}`}
              >
                {a.move != null && a.move !== 0 && (
                  <>
                    {a.move > 0 ? "▲" : "▼"}
                    {Math.abs(a.move).toFixed(2)}
                  </>
                )}
              </span>
            </span>
            <span role="cell">
              <button
                type="button"
                aria-label={choosingDouble ? `Make ${a.ticker} ×2` : picked ? `Remove ${a.ticker}` : `Add ${a.ticker}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onTap(a);
                }}
                className={`grid h-8 w-8 place-items-center rounded font-bold leading-none ${
                  choosingDouble ? "text-xs" : "text-lg"
                } ${
                  choosingDouble
                    ? "bg-navy text-white dark:bg-white dark:text-navy"
                    : picked
                    ? "border-2 border-navy bg-white text-navy dark:border-white dark:bg-transparent dark:text-white"
                    : "bg-navy text-white dark:bg-white dark:text-navy"
                }`}
              >
                {choosingDouble ? "×2" : picked ? "×" : "+"}
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
