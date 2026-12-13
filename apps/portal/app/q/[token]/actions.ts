"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { respondToQuote } from "../../../lib/quotes";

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
