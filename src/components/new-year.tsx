"use client";

import { useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { isNewYearSeason, NEW_YEAR_SEASON } from "@/lib/season";

// Only downloaded while the season is on.
const Scene = dynamic(() => import("@/components/new-year-scene").then((m) => m.NewYearScene), { ssr: false });

const OFF = `kotasa-new-year-off-${NEW_YEAR_SEASON.year}`;
const PREVIEW = "kotasa-new-year-preview";
const CHANGED = "kotasa:new-year";

/** On from 1 to 5 January, unless this person turned it off. `?newyear=1` shows it early, for this tab. */
function isOn() {
  try {
    if (new URLSearchParams(location.search).get("newyear") === "1") sessionStorage.setItem(PREVIEW, "1");
    if (localStorage.getItem(OFF)) return false;
    return isNewYearSeason() || sessionStorage.getItem(PREVIEW) === "1";
  } catch {
    return isNewYearSeason();
  }
}

function subscribe(cb: () => void) {
  addEventListener(CHANGED, cb);
  addEventListener("focus", cb); // midnight passed while the app was in the background
  return () => {
    removeEventListener(CHANGED, cb);
    removeEventListener("focus", cb);
  };
}

export function NewYear() {
  const on = useSyncExternalStore(subscribe, isOn, () => false);
  if (!on) return null;
  return (
    <Scene
      onOff={() => {
        try {
          localStorage.setItem(OFF, "1");
        } catch {
          // private mode: it comes back on the next visit
        }
        dispatchEvent(new Event(CHANGED));
      }}
    />
  );
}
