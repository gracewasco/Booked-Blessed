import { getServiceClient, configureWebPush, notifyAll } from "./_lib.js";

// Runs once a day via Vercel Cron (see vercel.json). Sends a simple nightly
// Bible reading nudge, and separately checks whether the club meeting is
// exactly two days away — if so, sends a second, separate reminder too.
export default async function handler(req, res) {
  const auth = req.headers.authorization;
  if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const supabase = getServiceClient();
  configureWebPush();

  // --- Nightly Bible reading nudge (fixed message, no plan lookup) ---
  const readingResult = await notifyAll(supabase, {
    title: "Read your Bible!",
    body: "",
    tag: "bible-reading",
  });

  // --- Meeting reminder, exactly 2 days out ---
  let meetingResult = { sent: 0, failed: 0, skipped: true };

  const { data: row, error } = await supabase
    .from("club_state")
    .select("data")
    .eq("id", "main")
    .maybeSingle();

  if (!error && row) {
    const today = new Date();
    const meetingDate = row.data?.meeting?.date;
    if (meetingDate) {
      const inTwoDays = new Date(today);
      inTwoDays.setUTCDate(inTwoDays.getUTCDate() + 2);
      const inTwoDaysKey = inTwoDays.toISOString().slice(0, 10);

      if (meetingDate === inTwoDaysKey) {
        const { time, location } = row.data.meeting;
        const dateLabel = new Date(`${meetingDate}T00:00:00`).toLocaleDateString(
          "en-US",
          { weekday: "long", month: "long", day: "numeric" }
        );
        const bodyParts = [dateLabel];
        if (time) bodyParts.push(`at ${time}`);
        if (location) bodyParts.push(`— ${location}`);

        meetingResult = await notifyAll(supabase, {
          title: "Upcoming meeting in 2 days",
          body: bodyParts.join(" "),
          tag: "meeting-reminder",
        });
      }
    }
  }

  return res.status(200).json({ reading: readingResult, meeting: meetingResult });
}
