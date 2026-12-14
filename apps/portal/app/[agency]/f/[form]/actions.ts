"use server";
import { headers } from "next/headers";
import { sendSubmission, sentByBot, type SubmitResult } from "../../../../lib/forms";

/** Posts the form to the API. Works without JavaScript too (a plain form post). */
export async function submitForm(
  target: { tenantId: string; form: string; keys: string[]; lang: "en" | "bn" },
  _prev: SubmitResult,
  data: FormData,
): Promise<SubmitResult> {
  const answers: Record<string, string> = {};
  for (const k of target.keys) answers[k] = String(data.get(k) ?? "");
  // Sent faster than a person can type (FR-3.6): looks sent, but nothing goes to the agency.
  if (sentByBot(data.get("started"))) return { status: "sent" };
  const utm: Record<string, string> = {};
  for (const [k, v] of data.entries()) if (k.startsWith("utm_") && String(v)) utm[k.slice(4)] = String(v).slice(0, 200);
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim();
  const result = await sendSubmission(
    target.tenantId,
    target.form,
    {
      answers,
      consent: data.get("consent") === "on",
      lang: target.lang,
      website: String(data.get("website") ?? ""),
      ...(Object.keys(utm).length ? { utm } : {}),
    },
    ip,
  );
  // React clears the form after an action; the page puts back what was typed when something needs fixing.
  return result.status === "error" ? { ...result, values: answers } : result;
}
