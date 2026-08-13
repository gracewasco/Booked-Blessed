import { getServiceClient } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { endpoint } = req.body || {};
  if (!endpoint) {
    return res.status(400).json({ error: "endpoint is required" });
  }

  const supabase = getServiceClient();
  const { error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint);

  if (error) {
    console.error("unsubscribe error:", error);
    return res.status(500).json({ error: "Could not remove subscription" });
  }

  return res.status(200).json({ ok: true });
}
