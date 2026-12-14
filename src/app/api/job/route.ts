// The same run as the GitHub backup job, for an outside timer (cron-job.org) to call.
// GitHub's schedule is unreliable (runs can be hours apart), so this keeps locks, scores
// and emails on time. Protected by JOB_SECRET: send it as "Authorization: Bearer <secret>".
//
// Between races and in the off-season most calls stop after reading f1fantasytools, without
// touching the database, so Neon can sleep (see src/lib/quiet.ts). Add ?force=1 to run anyway.
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { fetchLive } from "@/lib/fft";
import { runScheduledJob } from "@/lib/job";
import { jobMode, shouldRun } from "@/lib/quiet";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.JOB_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "not allowed" }, { status: 401 });
  }
  let mode: string | undefined;
  try {
    const live = await fetchLive();
    const m = jobMode(live);
    mode = m;
    const force = new URL(req.url).searchParams.get("force") === "1";
    if (!force && !shouldRun(m, "timer")) {
      // A successful answer, so the timer doesn't count it as a failure.
      return NextResponse.json({ ok: true, skipped: true, mode });
    }
    const res = await runScheduledJob(getDb(), "job", live);
    return NextResponse.json({ ok: true, mode, locked: res.lock?.race ?? null, priced: res.prices?.race ?? null });
  } catch (e) {
    return NextResponse.json(
      { ok: false, mode, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
