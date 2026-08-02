# Booked & Blessed

A shared book club library — no Claude login needed, works for anyone with the link.

This is a real Vite + React app. It talks to a small Supabase project for the shared
data (books, ratings, votes, meeting date, discussion, avatar colors, etc.) instead of
Claude's artifact storage, and it searches Google Books directly instead of going
through Claude's API — so nobody visiting the site ever needs to sign into anything.

## 1. Create a free Supabase project

1. Go to [supabase.com](https://supabase.com) and sign up (free tier is plenty for this).
2. Click **New project**. Pick any name/region, set a database password (you won't need
   to remember it — you won't use it directly), and wait ~2 minutes for it to spin up.
3. In your new project, go to **SQL Editor > New query**, paste in the contents of
   `supabase-setup.sql` (included in this folder), and click **Run**. This creates the
   one table the app needs and turns on realtime updates.
4. Go to **Project Settings > API**. You'll need two values from this page:
   - **Project URL** (looks like `https://xxxxx.supabase.co`)
   - **anon public** key (a long string under "Project API keys")

## 2. Run it locally (optional, to check it works)

```bash
npm install
cp .env.example .env.local
# paste your Project URL and anon key into .env.local
npm run dev
```

Open the local URL it prints. Try adding a book — if it saves and reappears after a
refresh, Supabase is wired up correctly.

## 3. Push to GitHub

```bash
git init
git add .
git commit -m "Booked & Blessed"
```

Create a new repository on [github.com](https://github.com/new) (keep it private if
you'd rather), then follow GitHub's instructions to push this folder to it — something
like:

```bash
git remote add origin https://github.com/YOUR_USERNAME/booked-and-blessed.git
git branch -M main
git push -u origin main
```

## 4. Deploy on Vercel

1. Go to [vercel.com](https://vercel.com), sign up/log in, click **Add New > Project**.
2. Import the GitHub repo you just pushed.
3. Vercel will auto-detect it as a Vite project — leave the build settings as default.
4. Before deploying, open **Environment Variables** and add the same two values from
   step 1:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
5. Click **Deploy**. In about a minute you'll get a live URL like
   `booked-and-blessed.vercel.app` — that's the link to send to your club. No login,
   no Claude account, nothing required on their end.

## Updating it later

Any time you want a change, edit the code (or ask Claude to help), commit, and push to
GitHub — Vercel automatically redeploys on every push to `main`.

## A note on privacy

The Supabase setup here allows anyone who has your `anon` key (which is baked into the
public website, so anyone technical could find it) to read and write the shared data.
That's fine for a small private link among six friends, but don't put anything
sensitive in the app, and don't post the link somewhere public.

## What changed from the Claude version

- **Storage**: `window.storage` → Supabase (shared data) + `localStorage` (your saved
  name, stored per-device instead of per-Claude-account).
- **Book search**: was calling Claude's API (which required viewer login inside Claude's
  sandbox) → now calls Google Books directly, which works fine from a normal website.
- Everything else — the wheel, voting, calendar, shelves, discussion board, avatar
  colors — is unchanged.
