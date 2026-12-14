import { NextResponse } from "next/server";
import { loadQuote, documentLink } from "../../../../../lib/quotes";

/**
 * /q/<token>/docs/<id>: opens a document shared with the client (FR-6.5). The private link is checked here on
 * the server, then the browser goes to a 10-minute download link; the token never leaves this page's address.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; docId: string }> }) {
  const { token, docId } = await params;
  const q = await loadQuote(token);
  const url = q?.quoteId && /^[0-9A-Z]{26}$/.test(docId) ? await documentLink(q.quoteId, docId) : null;
  if (!url) return new NextResponse("This document isn't available.", { status: 404 });
  return NextResponse.redirect(url, 303);
}
