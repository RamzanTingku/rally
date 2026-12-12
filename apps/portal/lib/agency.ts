import { notFound } from "next/navigation";
import { directory, type Agency } from "./tenant";

/** The agency named by the {agency} segment, or the 404 page. */
export async function agencyOr404(slug: string): Promise<Agency> {
  const agency = await directory().bySlug(slug);
  if (!agency) notFound();
  return agency;
}
