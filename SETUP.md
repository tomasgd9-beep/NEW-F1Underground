# Setting up F1 Underground

About 30 minutes, all free tiers, no commands to type. Keep a note open
(Notepad is fine) to paste values into as you go.

## 1. A new Vercel project (the old app stays untouched)

1. vercel.com → **Add New… → Project** → **Import** next to
   **NEW-F1Underground**. (If it isn't listed, click "Adjust GitHub App
   Permissions" and allow Vercel access to that repository.)
2. Project name: `new-f1-underground` (that becomes the address
   https://new-f1-underground.vercel.app; if Vercel says the name is taken,
   pick another and use that address everywhere below).
3. Leave everything else as it is and click **Deploy**. The first deploy
   fails or shows errors until the settings below are in; that's expected.

The old app keeps running at f1-underground.vercel.app. When you're ready to
retire it, the address can be moved to the new project in one step
(Settings → Domains).

## 2. Database (Neon, through Vercel)

1. In the project, open the **Storage** tab → **Create Database** → **Neon**
   (Serverless Postgres) → accept the free plan, region **US East**.
2. Connect it to the project for all environments. Vercel adds
   `DATABASE_URL` for you; nothing to copy.

The tables are created automatically on the next deploy.

## 3. Sign-in secret

1. Open https://generate-secret.vercel.app/32 and copy the text it shows.
2. Vercel → Settings → Environment Variables → add `AUTH_SECRET` = that text.

## 4. Email (Gmail app password)

The free `*.vercel.app` address can't be verified with an email service, so
the app sends from an ordinary Gmail account (500 emails a day, plenty).

1. myaccount.google.com → **Security** → make sure **2-Step Verification**
   is on.
2. Search the page for **App passwords**, create one named `F1 Underground`,
   copy the 16 letters (no spaces).
3. Add to Vercel:
   - `EMAIL_SERVER` = `smtps://YOURNAME%40gmail.com:THE16LETTERS@smtp.gmail.com:465`
     (write your Gmail address with `%40` instead of `@`)
   - `EMAIL_FROM` = `F1 Underground <YOURNAME@gmail.com>`

## 5. Google sign-in

1. console.cloud.google.com → project picker → **New project** →
   `F1 Underground`.
2. **APIs & Services → OAuth consent screen** → External → app name
   `F1 Underground`, your email in both email fields → save. Then
   **Publish app** (no Google review is needed for name and email only).
3. **Credentials → Create credentials → OAuth client ID** → Web
   application. Under **Authorised redirect URIs** add
   `https://new-f1-underground.vercel.app/api/auth/callback/google`.
4. Copy the **Client ID** and **Client secret** into Vercel as
   `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.

## 6. You as commissioner, then publish

1. Vercel: add `BOOTSTRAP_COMMISSIONER_EMAILS` = your Gmail address.
2. **Deployments** tab → the latest one → **⋯ → Redeploy**. Wait for
   "Ready" (about 2 minutes).
3. Open https://new-f1-underground.vercel.app and sign in with that Gmail
   address: you're the commissioner. On **Admin**, add the 2026 players as
   profiles and copy the join link.

From now on every change pushed to GitHub publishes itself.

## 7. The 15-minute job (GitHub)

The job that syncs races and points, locks teams and prices the next race
runs on GitHub. It needs the database address:

1. vercel.com → the project → **Storage** → your Neon database → **Open in
   Neon** → **Connect** → copy the connection string (starts with
   `postgresql://`).
2. github.com/tomasgd9-beep/NEW-F1Underground → **Settings → Secrets and
   variables → Actions → New repository secret**. Name `DATABASE_URL`, paste
   the value, **Add secret**.
3. Add two more secrets the same way, with the same values as on Vercel, so
   the job can send emails (24-hour deadline reminder, race summary, and an
   alert to commissioners if the job fails): `EMAIL_SERVER` and `EMAIL_FROM`.
   Without them the job still runs; it just sends no email.
4. **Actions** tab → **League job** → **Run workflow** to run it once now.
   After that it runs by itself every 15 minutes.

If a run fails, Admin → Race control shows the error under "Last sync".

### A reliable timer (recommended)

GitHub often runs "every 15 minutes" jobs hours late. To keep locks, scores and
emails on time, have a free outside timer call the site every 5 minutes:

1. Make up a long random password (for example from a password manager).
2. Vercel → the project → **Settings → Environment Variables** → add
   `JOB_SECRET` with that value → **Save** → redeploy (Deployments → ⋯ → Redeploy).
3. cron-job.org → free account → **Create cronjob**:
   - URL: `https://new-f1-underground.vercel.app/api/job`
   - Schedule: every 5 minutes
   - **Advanced → Headers**: name `Authorization`, value `Bearer ` followed by the
     same password (one space after Bearer)
   - Save, then **Test run**: it should answer `{"ok":true,...}`.
   - Keep it at every 5 minutes all year. Between races it only does a full run once an
     hour, and in the off-season once a day (12:00 UTC); the other calls answer
     `{"ok":true,"skipped":true,...}` without touching the database, so Neon can sleep and
     stay inside the free plan's 100 compute-hours a month. Add `?force=1` to the URL for a
     full run on demand.

The GitHub job can stay on as a backup. As a last resort, the first page visit
after a deadline also locks the race.

## Trying it on your own computer (optional, no accounts needed)

1. Install Node.js (the "LTS" button on nodejs.org) once.
2. Open this folder in a terminal (in GitHub Desktop: Repository → Open in
   Command Prompt).
3. Run, one at a time: `npm install`, then `npm run db:local`, then
   `npm run dev:local`.
4. Open http://localhost:3000 and click **Local demo: skip sign-in**.
5. To stop it, press Ctrl+C in the terminal.

Sign-in links and invite emails are printed in the terminal instead of sent.
`npm run db:local` resets the demo data whenever you want a clean start.

## Checks (for developers)

```
npm test        # league rules against a real Postgres (PGlite)
npm run lint
npm run build   # also updates the database when DATABASE_URL is set
```
