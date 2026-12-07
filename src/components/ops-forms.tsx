"use client";

import { useActionState } from "react";
import { Check, Megaphone, X } from "@phosphor-icons/react/ssr";
import {
  createAnnouncementAction,
  decideTopupAction,
  endAnnouncementAction,
  giveCreditsAction,
  savePlatformSettingsAction,
  setPrepaidAction,
} from "@/app/actions/ops";
import { ActionForm, ConfirmButton, FormMessage, SubmitButton } from "@/components/ui";

/** Add the credits of a paid request, or mark it as not received. */
export function DecideTopupForm({ id }: { id: string }) {
  const [state, action] = useActionState(decideTopupAction, null);
  return (
    <ActionForm action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <label className="sr-only" htmlFor={`note-${id}`}>Note for the group (optional)</label>
      <input id={`note-${id}`} name="note" className="input" maxLength={200} placeholder="Note for the group (optional)" />
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="decision" value="approve" className="btn-primary" pendingText="Saving…">
          <Check size={16} aria-hidden="true" /> Payment received, add credits
        </SubmitButton>
        <SubmitButton name="decision" value="decline" className="btn-ghost text-danger" pendingText="Saving…">
          <X size={16} aria-hidden="true" /> Not received
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </ActionForm>
  );
}

/** Give credits by hand (a minus number takes them back). */
export function GiveCreditsForm({ orgId }: { orgId: string }) {
  const [state, action] = useActionState(giveCreditsAction, null);
  return (
    <ActionForm action={action} className="space-y-3">
      <input type="hidden" name="org_id" value={orgId} />
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <div>
          <label className="label" htmlFor="give-credits">Credits</label>
          <input id="give-credits" name="credits" inputMode="numeric" className="input" placeholder="100" required />
        </div>
        <div>
          <label className="label" htmlFor="give-note">Why</label>
          <input id="give-note" name="note" className="input" maxLength={200} placeholder="Free start, paid in cash…" required />
        </div>
      </div>
      <p className="text-xs text-muted">A minus number (-50) takes credits back.</p>
      <FormMessage state={state} />
      <SubmitButton className="btn-ghost">Save</SubmitButton>
    </ActionForm>
  );
}

/** Switch a group between prepaid SMS (needs credits) and free SMS. */
export function PrepaidForm({ orgId, prepaid, name }: { orgId: string; prepaid: boolean; name: string }) {
  const [state, action] = useActionState(setPrepaidAction, null);
  return (
    <ActionForm action={action} className="space-y-2">
      <input type="hidden" name="org_id" value={orgId} />
      <input type="hidden" name="prepaid" value={prepaid ? "" : "on"} />
      <ConfirmButton
        className={prepaid ? "btn-ghost" : "btn-primary"}
        title={prepaid ? "Make SMS free for this group?" : "Make SMS need credits?"}
        message={
          prepaid
            ? `${name} can send SMS without credits again. You pay Text.lk for them.`
            : `From now on every SMS ${name} sends uses its credits. With none left, nothing goes out until they buy more.`
        }
        confirmText={prepaid ? "Make it free" : "Needs credits"}
      >
        {prepaid ? "Make SMS free" : "Make SMS need credits"}
      </ConfirmButton>
      <FormMessage state={state} />
    </ActionForm>
  );
}

export function PlatformSettingsForm({ price, payDetails }: { price: number | null; payDetails: string | null }) {
  const [state, action] = useActionState(savePlatformSettingsAction, null);
  return (
    <ActionForm action={action} className="card space-y-4">
      <div>
        <label className="label" htmlFor="price">Price per SMS credit (Rs.)</label>
        <input
          id="price"
          name="sms_credit_price"
          inputMode="decimal"
          className="input max-w-40"
          defaultValue={price ?? ""}
          placeholder="2.00"
        />
        <p className="mt-1 text-xs text-muted">1 credit = 1 SMS part (what Text.lk charges). Empty = groups can&apos;t buy credits.</p>
      </div>
      <div>
        <label className="label" htmlFor="pay">Where groups pay for credits</label>
        <textarea
          id="pay"
          name="pay_details"
          rows={2}
          maxLength={300}
          className="input"
          defaultValue={payDetails ?? ""}
          placeholder="Vimmik, BOC 8012345678, Colombo branch"
        />
        <p className="mt-1 text-xs text-muted">Shown to group admins when they buy credits.</p>
      </div>
      <FormMessage state={state} />
      <SubmitButton>Save</SubmitButton>
    </ActionForm>
  );
}

export function AnnouncementForm() {
  const [state, action] = useActionState(createAnnouncementAction, null);
  return (
    <ActionForm action={action} className="card space-y-4">
      <h2 className="flex items-center gap-1.5 font-semibold">
        <Megaphone size={18} aria-hidden="true" /> New update
      </h2>
      <div>
        <label className="label" htmlFor="a-title">Title</label>
        <input id="a-title" name="title" className="input" maxLength={120} placeholder="New: pick a budget when you add spending" required />
      </div>
      <div>
        <label className="label" htmlFor="a-body">Text (optional)</label>
        <textarea id="a-body" name="body" rows={3} maxLength={600} className="input" />
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <div>
          <label className="label" htmlFor="a-link">Link (optional)</label>
          <input id="a-link" name="link" className="input" maxLength={300} placeholder="https://… or /me" />
        </div>
        <div>
          <label className="label" htmlFor="a-days">Show for (days)</label>
          <input id="a-days" name="days" inputMode="numeric" className="input" placeholder="Until ended" />
        </div>
      </div>
      <p className="text-xs text-muted">
        Everyone with an account sees it at the top of Me, Groups and their groups until they close it. Free: no SMS.
      </p>
      <FormMessage state={state} />
      <SubmitButton pendingText="Posting…">Post update</SubmitButton>
    </ActionForm>
  );
}

export function EndAnnouncementForm({ id }: { id: string }) {
  const [state, action] = useActionState(endAnnouncementAction, null);
  return (
    <ActionForm action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        className="btn-ghost text-danger"
        title="End this update?"
        message="Nobody sees it after this."
        confirmText="End it"
        danger
      >
        End now
      </ConfirmButton>
      <FormMessage state={state} />
    </ActionForm>
  );
}
