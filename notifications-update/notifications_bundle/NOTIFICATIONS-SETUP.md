# Adding Push Notifications — Setup Guide

This adds:
1. **Meeting date change alerts** — everyone with notifications on gets pinged
   when the meeting date/time/location changes.
2. **A daily reminder at 6:00 PM Eastern** saying "Time to read your Bible!"
   (plus today's specific reading, if one's set on the Reading Plan card).
3. **A weekly reminder, Monday mornings at 9:00 AM Eastern**, announcing the
   current next meeting date — a standing weekly nudge regardless of whether
   anything changed.
4. **A 2-days-before reminder** — if today is exactly two days before the
   meeting date, everyone gets an extra "Upcoming meeting in 2 days" alert.

## iOS requirement (important)

Notifications on iPhone **only work if the app has been "Added to Home Screen"**
first (Share icon → Add to Home Screen), and only from iOS 16.4 onward. Opening
it in a regular Safari tab, the "Enable notifications" button won't even show up.

## 1. Files in this download

```
booked-and-blessed/
  api/
    _lib.js                       — shared server helper
    subscribe.js                  — saves a device's notification subscription
    unsubscribe.js                — removes one
    notify-meeting.js             — sends the "meeting changed" push
    daily-reading-reminder.js     — daily Bible reminder + 2-days-before meeting check
    weekly-meeting-reminder.js    — weekly "next meeting is..." announcement
  src/
    App.jsx                       — updated with the Reading Plan card + notification toggle
    notifications.js              — client-side subscribe/unsubscribe logic
  public_sw.js                    — REPLACES your existing public/sw.js
  vercel.json                     — sets up the daily automatic schedule
  package.json                    — REPLACES your existing one (adds the web-push library)
  supabase-notifications-setup.sql — new database table for subscriptions
```

## 2. Run the new SQL in Supabase

Same as before: Supabase dashboard → SQL Editor → New query → paste in
`supabase-notifications-setup.sql` → Run.

## 3. Get your Supabase Service Role key

This is different from the key you've used before — it's a more powerful key
that only your server code should ever use, never the browser.

- Supabase dashboard → Settings → API Keys
- Look for a "service_role" key (may be under a "Legacy API Keys" tab, labeled
  `service_role` / `secret`) — copy it

## 4. Add new Environment Variables in Vercel

Go to Vercel → your project → Settings → Environment Variables, and add these
**five** new ones (in addition to your existing two Supabase ones):

| Key | Value |
|---|---|
| `SUPABASE_URL` | same as your `VITE_SUPABASE_URL` value |
| `SUPABASE_SERVICE_ROLE_KEY` | the service_role key from step 3 |
| `VAPID_PUBLIC_KEY` | `BNohOU9M7eJTNE7EObnTmxEJEb_Mz1Es4EBWIlLN1GVQ76fgcTCJ9PsOgj5Pd6O2BoEzmm92KCj6jLPl_l_XSo4` |
| `VAPID_PRIVATE_KEY` | `vd5AToQi4rprIxZDrEKiAsvzrxx2vdbFGZfzqq-p-58` |
| `VITE_VAPID_PUBLIC_KEY` | same value as `VAPID_PUBLIC_KEY` above (yes, both — one's for the server, one's for the browser) |

**Important:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY`
should NOT have the `VITE_` prefix — that prefix means "expose this to the
browser," and these three must stay server-only. Only `VITE_VAPID_PUBLIC_KEY`
gets the prefix. As always: Sensitive should be OFF for all of them, Key field
is just the name, Value field is the actual value.

## 5. Update your files

- Copy the new `api` folder into your project (sits next to `src`, at the top
  level — same place as `package.json`)
- Replace `src/App.jsx` with the new one
- Add `src/notifications.js`
- Rename `public_sw.js` to `sw.js` and use it to replace the one already in
  your `public` folder
- Add `vercel.json` to the top level of your project (next to `package.json`)
- Replace `package.json` with the new one (adds the `web-push` library the
  server functions need)
- Run `npm install` once locally so your local `node_modules` picks up the
  new dependency too (only needed if you test locally — Vercel installs it
  automatically on deploy either way)

## 6. Push it

```
git add .
git commit -m "add push notifications"
git push
```

Vercel will pick up the new `/api` folder automatically as serverless
functions, and `vercel.json` automatically sets up the daily cron job — no
extra dashboard clicking needed for those two.

## 7. Test it

1. On your phone, make sure the app is added to your home screen, then open
   it from there (not from Safari directly)
2. On Home, tap "Enable notifications" and allow when prompted
3. Change the meeting date — you should get a push within a few seconds
4. Add a reading for today's date on the Reading Plan card, then check back
   around the scheduled time (see note below) to confirm the daily reminder
   arrives

## About the notification timing

Both schedules are set in `vercel.json` using cron syntax (times in UTC):

- **Daily reminder**: `0 22 * * *` → 6:00 PM Eastern (currently EDT, UTC-4)
- **Weekly reminder**: `0 13 * * 1` → Monday, 9:00 AM Eastern

**Daylight saving heads-up**: these are fixed UTC times, so they don't
automatically shift with daylight saving. When clocks fall back in November,
6:00 PM Eastern will need the schedule changed from `22` to `21` to stay at
6:00 PM local time (and back to `22` in spring). If this becomes annoying,
switching time zones or adjusting twice a year is the tradeoff of Vercel's
cron system — there's no built-in "always 6pm local time" option.

To change either time, edit the `schedule` value in `vercel.json` and push.

## Known limitations

- **No per-user "who to notify" targeting yet** — everyone subscribed gets every
  notification (both meeting changes and daily readings). If you want to be
  able to notify just specific people later, that's a further build.
- **The Reading Plan only holds one week at a time** in the UI (today + next 6
  days) to keep it simple, but you can still set any date's reading by going
  through the days as they come up.
- If someone disables notifications at the iOS system level (Settings → the
  app → Notifications → Off), the app can't detect that directly — the
  notification will just silently fail to show, and Apple doesn't provide a
  live status. It'll get cleaned up automatically from the database next time a
  push to it comes back as invalid.
