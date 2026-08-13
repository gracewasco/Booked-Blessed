import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";

// Server-side Supabase client. Uses the SERVICE ROLE key (not the public anon
// key) because it needs to read every member's push subscription — something
// the public key intentionally can't do broadly. This key must never be sent
// to the browser; it only exists in Vercel's server environment.
export function getServiceClient() {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function configureWebPush() {
  webpush.setVapidDetails(
    "mailto:noreply@bookedandblessed.app",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

/** Sends a notification to every stored subscription, removing any that are dead. */
export async function notifyAll(supabase, payload) {
  const { data: subs, error } = await supabase
    .from("push_subscriptions")
    .select("id, member, subscription");

  if (error || !subs) return { sent: 0, failed: 0 };

  let sent = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (row) => {
      try {
        await webpush.sendNotification(
          row.subscription,
          JSON.stringify(payload)
        );
        sent++;
      } catch (err) {
        failed++;
        // 404/410 means the subscription is no longer valid (user uninstalled,
        // revoked permission, etc.) — clean it up so we stop trying.
        if (err.statusCode === 404 || err.statusCode === 410) {
          await supabase.from("push_subscriptions").delete().eq("id", row.id);
        }
      }
    })
  );

  return { sent, failed };
}
