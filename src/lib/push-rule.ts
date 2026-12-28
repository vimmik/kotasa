// Which push services we send to. The browser gives us the address and our server calls it, so only
// the real ones are accepted; anything else could point our server at someone else's machine.
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];

export type PushSub = { endpoint: string; p256dh: string; auth: string };

export function readSubscription(x: unknown): PushSub | null {
  const s = x as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const { endpoint, keys } = s ?? {};
  if (typeof endpoint !== "string" || endpoint.length > 1000) return null;
  const key = (k: unknown): k is string => typeof k === "string" && /^[\w-]{16,200}={0,2}$/.test(k);
  if (!key(keys?.p256dh) || !key(keys?.auth)) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.port || url.username || !HOSTS.some((h) => h.test(url.hostname))) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/** The payment SMS text as a notification: no "Kotasa:" in front, and no "here:" pointing at a link. */
export function pushBody(sms: string, app: string) {
  return sms.replace(`${app}: `, "").replace(/Confirm here:$/, "Tap to confirm.");
}

/** Cookie holding this device's push_subscriptions id. */
export const PUSH_COOKIE = "kotasa_push";
