import { getServiceClient, configureWebPush, notifyAll } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { who, dateLabel, time, location } = req.body || {};
  if (!dateLabel) {
    return res.status(400).json({ error: "dateLabel is required" });
  }

  const supabase = getServiceClient();
  configureWebPush();

  const bodyParts = [dateLabel];
  if (time) bodyParts.push(`at ${time}`);
  if (location) bodyParts.push(`— ${location}`);

  const result = await notifyAll(supabase, {
    title: "Meeting date updated",
    body: `${who ? `${who} changed it: ` : ""}${bodyParts.join(" ")}`,
    tag: "meeting-update",
  });

  return res.status(200).json(result);
}
