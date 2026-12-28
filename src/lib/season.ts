import { todayColombo } from "@/lib/time";

/** New Year decorations: 1 to 5 January 2027, Sri Lanka time (components/new-year.tsx). */
export const NEW_YEAR_SEASON = { year: 2027, from: "2027-01-01", to: "2027-01-05" };

export const isNewYearSeason = (date = todayColombo()) => date >= NEW_YEAR_SEASON.from && date <= NEW_YEAR_SEASON.to;
