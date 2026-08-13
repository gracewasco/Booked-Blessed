import { getServiceClient, configureWebPush, notifyAll } from "./_lib.js";

// Runs once a week via Vercel Cron (see vercel.json). Announces the current
// next-meeting date to everyone, as a standing weekly reminder — separate
// from the "changed" alert (notify-meeting.js) and the "2 days out" alert
// (part of daily-reading-reminder.js).
export default async function handler(req, res) {
  const auth = req.headers.authorization;
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const supabase = getServiceClient();

  const { data: row, error } = await supabase
    .from("club_state")
    .select("data")
    .eq("id", "main")
    .maybeSingle();

  if (error || !row) {
    return res.status(500).json({ error: "Could not load club data" });
  }

  const meeting = row.data?.meeting;
  if (!meeting?.date) {
    return res.status(200).json({ sent: 0, skipped: "no meeting date set" });
  }

  const dateLabel = new Date(`${meeting.date}T00:00:00`).toLocaleDateString(
    "en-US",
    { weekday: "long", month: "long", day: "numeric" }
  );
  const bodyParts = [dateLabel];
  if (meeting.time) bodyParts.push(`at ${meeting.time}`);
  if (meeting.location) bodyParts.push(`— ${meeting.location}`);

  configureWebPush();
  const result = await notifyAll(supabase, {
    title: "Next book club meeting",
    body: bodyParts.join(" "),
    tag: "weekly-meeting-reminder",
  });

  return res.status(200).json(result);
}
