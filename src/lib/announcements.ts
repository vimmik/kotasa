import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

// In-app updates from Kotasa to everyone with an account (Kavi, 2026-12-06). Made in /ops, shown
// as a banner on Me, Groups and every group until the person closes it.

export type Announcement = {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
};

/**
 * Where an update's link goes: a page in Kotasa ("/me"), another site ("https://…"), or nowhere.
 * "//site" and "/\site" start with "/" but browsers open another site, so they don't count.
 */
export function linkKind(link: string | null | undefined): "internal" | "external" | null {
  if (!link) return null;
  if (/^\/(?![/\\])/.test(link)) return "internal";
  if (link.startsWith("https://")) return "external";
  return null;
}

/** The newest live update this person hasn't closed yet, or null (also before the migration). */
export async function liveAnnouncementFor(profileId: string): Promise<Announcement | null> {
  const db = createAdminClient();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("announcements")
    .select("id, title, body, link, starts_at, ends_at, created_at")
    .lte("starts_at", now)
    .or(`ends_at.is.null,ends_at.gt."${now}"`)
    .order("starts_at", { ascending: false })
    .limit(5);
  if (error || !data?.length) return null;
  const live = data as Announcement[];
  const { data: closed } = await db
    .from("announcement_dismissals")
    .select("announcement_id")
    .eq("profile_id", profileId)
    .in(
      "announcement_id",
      live.map((a) => a.id),
    );
  const seen = new Set(((closed ?? []) as { announcement_id: string }[]).map((d) => d.announcement_id));
  return live.find((a) => !seen.has(a.id)) ?? null;
}

/** This person closed the banner: don't show that update to them again. */
export async function dismissAnnouncement(profileId: string, announcementId: string) {
  await createAdminClient()
    .from("announcement_dismissals")
    .upsert({ announcement_id: announcementId, profile_id: profileId }, { onConflict: "announcement_id,profile_id" });
}
