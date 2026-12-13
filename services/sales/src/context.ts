import { AppError } from "@rally/service-kit";

type Req = { rallyContext?: { userId?: string; tenantId?: string } };

/** The signed-in member and their agency, from the gateway's context token. */
export function member(req: Req): { userId: string; tenantId: string } {
  const userId = req.rallyContext?.userId;
  if (!userId) throw new AppError("unauthenticated", "Sign in first");
  const tenantId = req.rallyContext?.tenantId;
  if (!tenantId) throw new AppError("forbidden", "Choose an agency first");
  return { userId, tenantId };
}
