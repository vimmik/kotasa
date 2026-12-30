"use server";

import { cookies, headers } from "next/headers";
import { getCurrentProfile } from "@/lib/auth";
import { pushTo, removeSubscription, saveSubscription } from "@/lib/push";
import { PUSH_COOKIE, readSubscription } from "@/lib/push-rule";

// Notifications on this device. Whose they are comes from the session only.

export async function savePushAction(sub: unknown): Promise<{ ok: boolean }> {
  const profile = await getCurrentProfile();
  const s = readSubscription(sub);
  if (!profile || !s) return { ok: false };
  const id = await saveSubscription(profile.id, s, (await headers()).get("user-agent"));
  if (!id) return { ok: false };
  // Logging out uses this to stop notifications on this device.
  (await cookies()).set(PUSH_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 400 * 86400,
  });
  return { ok: true };
}

export async function removePushAction() {
  const jar = await cookies();
  const id = jar.get(PUSH_COOKIE)?.value;
  if (id && /^[0-9a-f-]{36}$/.test(id)) await removeSubscription(id);
  jar.delete(PUSH_COOKIE);
}

export async function testPushAction(): Promise<{ ok: boolean }> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false };
  return {
    ok: await pushTo(profile.id, {
      title: "Notifications are working",
      body: "You'll hear about payments here. Tap to open Kotasa.",
      url: "/groups",
      tag: "test",
    }),
  };
}
