import { getServiceClient } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { member, subscription } = req.body || {};
  if (!member || !subscription) {
    return res.status(400).json({ error: "member and subscription are required" });
  }

  const supabase = getServiceClient();

  // One subscription per member+device. Keyed loosely by member name since
  // this app has no real accounts — good enough for a small private club.
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      member,
      endpoint: subscription.endpoint,
      subscription,
    },
    { onConflict: "endpoint" }
  );

  if (error) {
    console.error("subscribe error:", error);
    return res.status(500).json({ error: "Could not save subscription" });
  }

  return res.status(200).json({ ok: true });
}
