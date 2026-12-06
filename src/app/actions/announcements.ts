"use server";

import { refresh } from "next/cache";
import { getCurrentProfile } from "@/lib/auth";
import { dismissAnnouncement } from "@/lib/announcements";

/** Close the update banner for the signed-in person. Who closed it comes from the session only. */
export async function dismissAnnouncementAction(f: FormData) {
  const profile = await getCurrentProfile();
  const id = String(f.get("id") ?? "");
  if (!profile || !/^[0-9a-f-]{36}$/.test(id)) return;
  await dismissAnnouncement(profile.id, id);
  refresh();
}
