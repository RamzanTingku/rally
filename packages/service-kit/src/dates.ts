import { z } from "zod";

/**
 * A date someone typed, as YYYY-MM-DD. A date box happily accepts the year 0545, which then counts as long
 * past everywhere (a quote's link is switched off, for one), so years outside 2000–2100 are refused.
 */
export const typedDate = () =>
  z.iso.date().refine((d) => d >= "2000-01-01" && d < "2101-01-01", { error: "Check the year of the date" });
