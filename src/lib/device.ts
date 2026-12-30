"use client";

import { savePushAction, removePushAction } from "@/app/actions/push";

// What this phone or browser can do: install Kotasa as an app, and show notifications.

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
declare global {
  interface Window {
    /** kept by the inline script in app/layout.tsx, because it can fire before React is ready */
    kotasaInstall?: InstallEvent | null;
  }
}

export type Device = {
  /** opened from the home screen */
  installed: boolean;
  /** Chrome, Edge, Samsung…: our button can open the browser's install box */
  canPrompt: boolean;
  /** iPhone / iPad: only through Share › Add to Home Screen */
  ios: boolean;
  notifications: "unsupported" | "default" | "granted" | "denied";
  /** profile id that turned notifications on here */
  pushFor: string | null;
  installClosed: boolean;
  pushClosed: boolean;
};

const PUSH_FOR = "kotasa-push-for";
const CLOSED = { install: "kotasa-install-closed", push: "kotasa-push-closed" };
/** A closed card comes back after this long, if it still applies. */
const CLOSED_FOR = 14 * 86400_000;
const CHANGED = "kotasa:device";

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    // private mode: the card just comes back next time
  }
};
const changed = () => window.dispatchEvent(new Event(CHANGED));

function look(): Device {
  const ua = navigator.userAgent;
  const push = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const closed = (k: string) => Date.now() - Number(read(k) ?? 0) < CLOSED_FOR;
  return {
    installed:
      matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    canPrompt: !!window.kotasaInstall,
    ios: /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1),
    notifications: push ? Notification.permission : "unsupported",
    pushFor: read(PUSH_FOR),
    installClosed: closed(CLOSED.install),
    pushClosed: closed(CLOSED.push),
  };
}

// useSyncExternalStore needs the same object back until something really changed.
let last: Device | null = null;
export function deviceSnapshot(): Device {
  const now = look();
  if (last && (Object.keys(now) as (keyof Device)[]).every((k) => now[k] === last![k])) return last;
  return (last = now);
}
export function onDeviceChange(cb: () => void) {
  const events = [CHANGED, "kotasa:install", "appinstalled", "focus"];
  events.forEach((e) => window.addEventListener(e, cb));
  return () => events.forEach((e) => window.removeEventListener(e, cb));
}

export function closeCard(card: keyof typeof CLOSED) {
  write(CLOSED[card], String(Date.now()));
  changed();
}

export async function promptInstall() {
  const e = window.kotasaInstall;
  if (!e) return;
  await e.prompt();
  const { outcome } = await e.userChoice;
  window.kotasaInstall = null; // the browser lets each one be used once
  if (outcome === "dismissed") closeCard("install");
  changed();
}

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  const x = a ? new Uint8Array(a) : null;
  return !!x && x.length === b.length && x.every((v, i) => v === b[i]);
};

/** Register this device with its push service and save it for the signed-in person. */
async function subscribe(vapidKey: string) {
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const reg = await navigator.serviceWorker.ready;
  const raw = atob(vapidKey.replace(/-/g, "+").replace(/_/g, "/"));
  const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return (await savePushAction(sub.toJSON())).ok;
}

/** Ask, then turn notifications on for this person on this device. Call it straight from a tap. */
export async function turnOnPush(vapidKey: string, profileId: string): Promise<"on" | "denied" | "failed"> {
  try {
    if ((await Notification.requestPermission()) !== "granted") return "denied";
    if (!(await subscribe(vapidKey))) return "failed";
    write(PUSH_FOR, profileId);
    return "on";
  } catch {
    return "failed";
  } finally {
    changed();
  }
}

/** Browsers replace a device's push address now and then, and logging out removes it: save it again. */
export async function refreshPush(vapidKey: string) {
  try {
    await subscribe(vapidKey);
  } catch {
    // offline or blocked: next time
  }
}

export async function turnOffPush() {
  write(PUSH_FOR, null);
  try {
    await removePushAction();
    const reg = await navigator.serviceWorker.getRegistration();
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  } finally {
    changed();
  }
}
