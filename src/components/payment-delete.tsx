"use client";

import { createContext, use, useEffect, useState, useTransition } from "react";
import { useParams } from "next/navigation";
import { ArrowUUpLeft, CheckCircle, Trash, WarningCircle, X } from "@phosphor-icons/react/ssr";
import { deletePayment, restorePayment } from "@/app/actions/money";
import type { ActionState } from "@/lib/types";
import { OrgField } from "@/components/org-field";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/ui";

/** How long the toast stays. After that a payment can still be restored from "Deleted payments". */
const TOAST_MS = 10_000;

type Toast = { text: string; error?: boolean; undoId?: string };

const ToastContext = createContext<(t: Toast) => void>(() => {});

const toToast = (res: ActionState, undoId?: string): Toast =>
  res?.error ? { text: res.error, error: true } : { text: res?.message ?? "Saved", undoId };

/**
 * Holds the "Payment deleted · Undo" toast for the Payments page. It wraps the page, because the
 * deleted payment's own card is gone as soon as the page refreshes. Keep it outside `stagger`:
 * a moving parent would pin the fixed toast to itself instead of the screen.
 */
export function PaymentToasts({ children }: { children: React.ReactNode }) {
  const { slug } = useParams<{ slug: string }>();
  const [toast, setToast] = useState<Toast | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!toast || pending) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast, pending]);

  const undo = (id: string) =>
    start(async () => {
      const f = new FormData();
      f.set("org", slug);
      f.set("id", id);
      setToast(toToast(await restorePayment(f)));
    });

  return (
    <ToastContext value={setToast}>
      {children}
      <div
        role="status"
        className="no-print pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md md:bottom-6"
      >
        {toast && (
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-line bg-surface py-2 pr-2 pl-3 text-sm text-ink shadow-[var(--deep-shadow)]">
            {toast.error ? (
              <WarningCircle size={18} weight="fill" className="shrink-0 text-danger" aria-hidden="true" />
            ) : (
              <CheckCircle size={18} weight="fill" className="shrink-0 text-brand" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">{toast.text}</span>
            {toast.undoId && (
              <button
                type="button"
                disabled={pending}
                onClick={() => undo(toast.undoId!)}
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 font-semibold text-brand hover:bg-surface-2"
              >
                <ArrowUUpLeft size={14} aria-hidden="true" /> {pending ? "Undoing…" : "Undo"}
              </button>
            )}
            <button
              type="button"
              aria-label="Close"
              onClick={() => setToast(null)}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </ToastContext>
  );
}

/** "Delete payment", asking first with everything that tells this payment from a similar one. */
export function DeletePayment({ id, facts }: { id: string; facts: { label: string; value: string }[] }) {
  const show = use(ToastContext);
  return (
    <ActionForm action={async (f) => show(toToast(await deletePayment(f), id))}>
      <OrgField />
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        className="btn-danger min-h-9 px-3 py-1.5 text-xs"
        pendingText="Deleting…"
        title="Delete this payment?"
        confirmText="Delete payment"
        danger
        message={
          <div className="space-y-3">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {facts.map((x) => (
                <div key={x.label} className="contents">
                  <dt>{x.label}</dt>
                  <dd className="min-w-0 font-medium break-words text-ink">{x.value}</dd>
                </div>
              ))}
            </dl>
            <p>Balances will be recalculated.</p>
          </div>
        }
      >
        <Trash size={14} aria-hidden="true" /> Delete payment
      </ConfirmButton>
    </ActionForm>
  );
}

export function RestorePayment({ id, label }: { id: string; label: string }) {
  const show = use(ToastContext);
  return (
    <ActionForm action={async (f) => show(toToast(await restorePayment(f)))}>
      <OrgField />
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn-ghost min-h-9 px-3 py-1.5 text-xs" pendingText="Restoring…" aria-label={label}>
        <ArrowUUpLeft size={14} aria-hidden="true" /> Restore
      </SubmitButton>
    </ActionForm>
  );
}
