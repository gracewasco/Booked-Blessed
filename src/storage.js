import { supabase } from "./supabaseClient";

/* ============================================================
   Storage adapter
   Replaces Claude's window.storage with:
   - Supabase (shared club data — books, ratings, votes, meeting, etc.)
   - localStorage (personal — just this browser's saved name)
   ============================================================ */

const CLUB_ROW_ID = "main";
const ME_KEY = "wellread:me";

/** Read the shared club row. Returns null if the row doesn't exist yet. */
export async function readClubRow() {
  const { data, error } = await supabase
    .from("club_state")
    .select("data")
    .eq("id", CLUB_ROW_ID)
    .maybeSingle();

  if (error) {
    console.error("Supabase read error:", error);
    return null;
  }
  return data ? data.data : null;
}

/** Write (upsert) the shared club row. */
export async function writeClubRow(clubData) {
  const { error } = await supabase
    .from("club_state")
    .upsert({ id: CLUB_ROW_ID, data: clubData, updated_at: new Date().toISOString() });

  if (error) {
    console.error("Supabase write error:", error);
    return false;
  }
  return true;
}

/** Subscribe to realtime changes on the club row. Returns an unsubscribe function. */
export function subscribeToClub(onChange) {
  const channel = supabase
    .channel("club_state_changes")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "club_state", filter: `id=eq.${CLUB_ROW_ID}` },
      (payload) => {
        if (payload.new && payload.new.data) onChange(payload.new.data);
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/** Personal "who am I" name, stored locally on this device only. */
export function getMe() {
  try {
    const raw = localStorage.getItem(ME_KEY);
    if (!raw) return null;
    return JSON.parse(raw).name || null;
  } catch {
    return null;
  }
}

export function setMe(name) {
  try {
    localStorage.setItem(ME_KEY, JSON.stringify({ name }));
  } catch {
    // localStorage may be unavailable (private browsing, etc.) — fail silently
  }
}
