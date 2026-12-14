// Run by GitHub Actions as a backup to the cron-job.org timer (see .github/workflows/job.yml).
// Skips in the off-season outside 12:00 UTC so the database can sleep (see src/lib/quiet.ts);
// a manual "Run workflow" (FORCE=1) always runs.
import { getDb } from "../src/db";
import { fetchLive } from "../src/lib/fft";
import { runScheduledJob } from "../src/lib/job";
import { jobMode, shouldRun } from "../src/lib/quiet";

async function main() {
  const live = await fetchLive();
  const mode = jobMode(live);
  if (process.env.FORCE !== "1" && !shouldRun(mode, "backup")) {
    console.log(JSON.stringify({ skipped: true, mode }));
    return;
  }
  const res = await runScheduledJob(getDb(), "job", live);
  console.log(JSON.stringify({ mode, ...res }, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
