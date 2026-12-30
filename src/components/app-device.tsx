"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { BellRinging, DeviceMobile, DownloadSimple, Export, PlusSquare, X } from "@phosphor-icons/react/ssr";
import { testPushAction } from "@/app/actions/push";
import { closeCard, deviceSnapshot, onDeviceChange, promptInstall, refreshPush, turnOffPush, turnOnPush } from "@/lib/device";

type Props = {
  profileId: string;
  /** null = notifications aren't set up on the server */
  vapidKey: string | null;
  /** this browser has a saved device (cookie) */
  saved: boolean;
};

/** Null on the server and while hydrating, so nothing flashes for people who already did this. */
const useDevice = () => useSyncExternalStore(onDeviceChange, deviceSnapshot, () => null);

let refreshed = false;

const PROBLEM = {
  denied: "Notifications are blocked for Kotasa. Allow them in your browser or phone settings, then try again.",
  failed: "Couldn't turn notifications on. Check your connection and try again.",
};

/** Add to Home Screen steps for iPhone and iPad: Apple has no install button for web apps. */
function IosSteps() {
  return (
    <ol className="mt-1 space-y-1 text-sm">
      <li className="flex items-center gap-1.5">
        1. Tap Share <Export size={16} aria-hidden="true" /> in your browser
      </li>
      <li className="flex items-center gap-1.5">
        2. Tap Add to Home Screen <PlusSquare size={16} aria-hidden="true" />
      </li>
      <li>3. Open Kotasa from your Home Screen</li>
    </ol>
  );
}

/** At the top of the app: install it if they haven't, then turn notifications on. One card at a time. */
export function DeviceCards({ profileId, vapidKey, saved, className = "mb-4" }: Props & { className?: string }) {
  const d = useDevice();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<keyof typeof PROBLEM | null>(null);

  const mine = d?.pushFor === profileId && d.notifications === "granted";
  useEffect(() => {
    if (!vapidKey || !mine || (saved && refreshed)) return;
    refreshed = true;
    void refreshPush(vapidKey);
  }, [vapidKey, mine, saved]);

  if (!d) return null;
  const card = `no-print flex items-start gap-3 ${className} rounded-2xl border border-line bg-brand-soft px-4 py-3 text-brand-strong`;

  if (!d.installed && !d.installClosed && (d.canPrompt || d.ios))
    return (
      <aside aria-label="Install Kotasa" className={card}>
        <DeviceMobile size={22} weight="duotone" className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Install Kotasa on this device</p>
          <p className="mt-0.5 text-sm">
            It opens from your home screen like any app{d.ios && vapidKey ? ", and can notify you about payments" : ""}.
          </p>
          {d.canPrompt ? (
            <button type="button" className="btn-primary mt-2.5" onClick={() => void promptInstall()}>
              <DownloadSimple size={16} weight="bold" aria-hidden="true" /> Install
            </button>
          ) : (
            <IosSteps />
          )}
        </div>
        <CloseButton label="Not now" onClick={() => closeCard("install")} />
      </aside>
    );

  if (vapidKey && !mine && !d.pushClosed && (d.notifications === "default" || d.notifications === "granted"))
    return (
      <aside aria-label="Turn on notifications" className={card}>
        <BellRinging size={22} weight="duotone" className="mt-0.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Get notified about payments</p>
          <p className="mt-0.5 text-sm">
            Know right away when someone pays you or confirms your payment. You get these instead of the payment SMS.
          </p>
          <button
            type="button"
            className="btn-primary mt-2.5"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await turnOnPush(vapidKey, profileId);
                setProblem(r === "on" ? null : r);
              })
            }
          >
            {pending ? "Turning on…" : "Turn on notifications"}
          </button>
          {problem && <p role="alert" className="mt-2 text-sm text-danger">{PROBLEM[problem]}</p>}
        </div>
        <CloseButton label="Not now" onClick={() => closeCard("push")} />
      </aside>
    );
  return null;
}

function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="-m-1 rounded-lg p-1.5 opacity-70 transition-opacity hover:opacity-100">
      <X size={16} aria-hidden="true" />
    </button>
  );
}

/** Settings: both, always there, whatever was closed before. */
export function DeviceSettings({ profileId, vapidKey }: Omit<Props, "saved">) {
  const d = useDevice();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  const on = d?.pushFor === profileId && d.notifications === "granted";

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="font-semibold">App and notifications</h2>
        <p className="text-sm text-muted">For this phone or computer.</p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Install</p>
        {!d ? null : d.installed ? (
          <p className="text-sm text-muted">Kotasa is installed. You&apos;re using the app now.</p>
        ) : d.canPrompt ? (
          <button type="button" className="btn-ghost" onClick={() => void promptInstall()}>
            <DownloadSimple size={16} aria-hidden="true" /> Install Kotasa
          </button>
        ) : d.ios ? (
          <IosSteps />
        ) : (
          <p className="text-sm text-muted">
            Open your browser&apos;s menu and choose Install app or Add to Home screen. Already installed? Open it from there.
          </p>
        )}
      </div>

      {vapidKey && (
        <div className="space-y-2 border-t border-line pt-4">
          <p className="text-sm font-medium">Notifications</p>
          <p className="text-sm text-muted">
            Payments come as a notification instead of an SMS. Weekly and monthly messages come as both.
          </p>
          {!d ? null : d.notifications === "unsupported" ? (
            <p className="text-sm">
              {d.ios && !d.installed ? "Install Kotasa first, then turn them on here inside the app." : "This browser can't show notifications."}
            </p>
          ) : on ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-ghost"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const { ok } = await testPushAction();
                    setNote(ok ? { text: "Sent. It should show up in a few seconds." } : { bad: true, text: "Couldn't reach this device. Turn notifications off and on again." });
                  })
                }
              >
                Send a test
              </button>
              <button
                type="button"
                className="btn-ghost text-danger"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    await turnOffPush();
                    setNote({ text: "Notifications are off on this device. Payments come by SMS again if your group uses it." });
                  })
                }
              >
                Turn off
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await turnOnPush(vapidKey, profileId);
                  setNote(r === "on" ? { text: "Notifications are on." } : { bad: true, text: PROBLEM[r] });
                })
              }
            >
              <BellRinging size={16} aria-hidden="true" /> {pending ? "Turning on…" : "Turn on notifications"}
            </button>
          )}
          {note && (
            <p role="status" className={`text-sm ${note.bad ? "text-danger" : "text-brand-strong"}`}>
              {note.text}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
