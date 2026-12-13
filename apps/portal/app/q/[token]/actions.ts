"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { toMinor } from "@rally/shared";
import { reportPayment, respondToQuote } from "../../../lib/quotes";

const ipOf = async () => (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim();

/** The client accepts: a typed name and a tick (FR-4.6). Works as a plain form post, without JavaScript. */
export async function acceptQuote(token: string, data: FormData): Promise<void> {
  const name = String(data.get("name") ?? "").trim();
  const r =
    data.get("agree") !== "on" || name.length < 2
      ? "invalid"
      : await respondToQuote(token, { accept: { name } }, await ipOf());
  redirect(`/q/${token}?${r === "ok" ? "done=accepted" : `error=${r}`}#respond`);
}

/** The client asks for changes with a short note; the planner gets a new version to work on. */
export async function askForChanges(token: string, data: FormData): Promise<void> {
  const comment = String(data.get("comment") ?? "").trim();
  const r = comment.length < 3 ? "invalid" : await respondToQuote(token, { changes: { comment } }, await ipOf());
  redirect(`/q/${token}?${r === "ok" ? "done=changes" : `error=${r}`}#respond`);
}

/** "I've paid": the client sends the transaction ID; the agency checks it and records the payment (FR-10.4). */
export async function reportPaid(token: string, quote: string, number: string, data: FormData): Promise<void> {
  const amountMinor = minorOrZero(String(data.get("amount") ?? ""));
  const reference = String(data.get("reference") ?? "").trim();
  const paidOn = String(data.get("paidOn") ?? "");
  const r =
    amountMinor <= 0 || reference.length < 3 || !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)
      ? "invalid"
      : await reportPayment({
          quote,
          number,
          method: String(data.get("method") ?? "bkash"),
          reference,
          amountMinor,
          paidOn,
        });
  redirect(`/q/${token}?paid=${r}#pay`);
}

function minorOrZero(text: string): number {
  try {
    return toMinor(text, "BDT");
  } catch {
    return 0;
  }
}
