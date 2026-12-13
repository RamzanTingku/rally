"use server";
import { redirect } from "next/navigation";
import { sendRsvp } from "../../../lib/rsvp";

/** The guest's answer: a plain form post, so it works in WhatsApp's in-app browser without JavaScript. */
export async function answer(token: string, data: FormData): Promise<void> {
  const rsvp = String(data.get("rsvp") ?? "");
  if (rsvp !== "yes" && rsvp !== "no" && rsvp !== "maybe") redirect(`/r/${token}?error=1`);
  const plusOnes = Math.min(20, Math.max(0, Math.floor(Number(data.get("plusOnes") ?? 0)) || 0));
  const notes =
    String(data.get("notes") ?? "")
      .trim()
      .slice(0, 500) || null;
  const ok = await sendRsvp(token, { rsvp, plusOnes, notes });
  redirect(`/r/${token}?${ok ? "done=1" : "error=1"}`);
}
