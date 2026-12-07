import Link from "next/link";
import { ArrowRight, Megaphone, X } from "@phosphor-icons/react/ssr";
import { dismissAnnouncementAction } from "@/app/actions/announcements";
import { linkKind, liveAnnouncementFor, type Announcement } from "@/lib/announcements";

/** The newest update from Kotasa this person hasn't closed, at the top of Me, Groups and every group. */
export async function AnnouncementBanner({ profileId, className }: { profileId: string; className?: string }) {
  const a = await liveAnnouncementFor(profileId);
  return a ? <AnnouncementCard a={a} className={className} /> : null;
}

/** The banner itself. `preview` (in /ops) leaves out the close button. */
export function AnnouncementCard({
  a,
  preview,
  className = "mb-4",
}: {
  a: Pick<Announcement, "id" | "title" | "body" | "link">;
  preview?: boolean;
  className?: string;
}) {
  const kind = linkKind(a.link);
  return (
    <aside
      aria-label="Update from Kotasa"
      className={`no-print flex items-start gap-3 ${className} rounded-2xl border border-line bg-info-soft px-4 py-3 text-info-ink`}
    >
      <Megaphone size={20} weight="duotone" className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{a.title}</p>
        {a.body && <p className="mt-0.5 text-sm whitespace-pre-line">{a.body}</p>}
        {a.link &&
          kind &&
          (kind === "internal" ? (
            <Link href={a.link} className="mt-1 inline-flex items-center gap-1 text-sm font-semibold underline">
              Read more <ArrowRight size={14} aria-hidden="true" />
            </Link>
          ) : (
            <a
              href={a.link}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-sm font-semibold underline"
            >
              Read more <ArrowRight size={14} aria-hidden="true" />
            </a>
          ))}
      </div>
      {!preview && (
        <form action={dismissAnnouncementAction}>
          <input type="hidden" name="id" value={a.id} />
          <button
            type="submit"
            aria-label="Close this update"
            className="-m-1 rounded-lg p-1.5 opacity-70 transition-opacity hover:opacity-100"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </form>
      )}
    </aside>
  );
}
