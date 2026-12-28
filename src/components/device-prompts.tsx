import { cookies } from "next/headers";
import { pushKey } from "@/lib/push";
import { PUSH_COOKIE } from "@/lib/push-rule";
import { DeviceCards } from "@/components/app-device";

/** "Install Kotasa" and "Turn on notifications", for the signed-in person. */
export async function DevicePrompts({ profileId, className }: { profileId: string; className?: string }) {
  const saved = (await cookies()).has(PUSH_COOKIE);
  return <DeviceCards profileId={profileId} vapidKey={pushKey()} saved={saved} className={className} />;
}
