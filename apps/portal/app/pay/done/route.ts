import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Where the API sends the client after SSLCommerz (FR-10.3): back to the private page they paid from, with the
 * result. Only a /q/ path from our own cookie is followed.
 */
export async function GET(req: NextRequest) {
  const jar = await cookies();
  const back = jar.get("rally_pay_back")?.value ?? "";
  jar.delete({ name: "rally_pay_back", path: "/pay" });
  const ok = req.nextUrl.searchParams.get("payment") === "paid";
  const page = /^\/q\/[A-Za-z0-9_-]{16,100}$/.test(back) ? back : "/";
  return NextResponse.redirect(
    new URL(`${page}${page === "/" ? "" : `?paid=${ok ? "online" : "failed"}#pay`}`, req.url),
    303,
  );
}
