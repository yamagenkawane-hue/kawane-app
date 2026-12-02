import type { SupabaseClient } from "@supabase/supabase-js";

export async function ensureOrderRoute(client: SupabaseClient, postId: string) {
  const args = { p_post_id: postId };
  const { error } = await client.rpc("ensure_order_route", args);
  if (!error) return;
  if (error.code !== "PGRST202" || !error.message.includes("ensure_order_route")) throw error;

  // Older databases can still initialize an empty route from the product master.
  const existing = await client.from("order_processes").select("id").eq("post_id", postId).limit(1);
  if (existing.error) throw existing.error;
  if (existing.data?.length) return;
  const legacy = await client.rpc("create_order_processes_for_post", args);
  if (legacy.error) throw legacy.error;
}
