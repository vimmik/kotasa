"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { AdminLink } from "@/lib/admin-links";

/**
 * The admin tabs. On a phone they don't all fit: the row scrolls sideways, fades out at the
 * edge while there is more to see, and keeps the open tab in view.
 */
export function AdminNav({ links }: { links: AdminLink[] }) {
  const path = usePathname();
  const ref = useRef<HTMLElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = () => {
    const el = ref.current;
    if (!el) return;
    setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  };

  useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && active) {
      // Only sideways: never move the page itself.
      const left = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
      el.scrollTo({ left: Math.max(0, left) });
    }
    measure();
  }, [path]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const fade =
    more.left && more.right
      ? "[mask-image:linear-gradient(to_right,transparent,black_2rem,black_calc(100%-2.5rem),transparent)]"
      : more.right
        ? "[mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]"
        : more.left
          ? "[mask-image:linear-gradient(to_right,transparent,black_2rem)]"
          : "";

  return (
    <nav
      ref={ref}
      onScroll={measure}
      aria-label="Admin"
      className={`no-print -mx-4 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] ${fade}`}
    >
      {links.map((l) => {
        const active = path === l.href || (!l.exact && path.startsWith(l.href + "/"));
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-200 ${active ? "bg-ink text-bg" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
