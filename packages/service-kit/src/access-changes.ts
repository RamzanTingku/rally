import type { Redis } from "ioredis";
import { ACCESS_TOKEN_TTL_SECONDS } from "./access-token.js";

/**
 * FR-2.10: a role change, suspension or removal, or an agency turning read-only, takes effect on the
 * next request. Identity writes when a member's (or a whole agency's) access last changed; the gateway
 * refuses access tokens issued before that, and the app fetches a fresh one. The marks only need to
 * outlive the tokens they cancel.
 */
const KEEP_SECONDS = ACCESS_TOKEN_TTL_SECONDS + 60;
const memberKey = (tenantId: string, userId: string) => `rally:access-changed:${tenantId}:${userId}`;
const agencyKey = (tenantId: string) => `rally:access-changed:${tenantId}`;

/** Marks that this member's access changed now (or the whole agency's, without a user). */
export async function markAccessChanged(redis: Redis, tenantId: string, userId?: string, now = Date.now()) {
  await redis.set(
    userId ? memberKey(tenantId, userId) : agencyKey(tenantId),
    String(Math.floor(now / 1000)),
    "EX",
    KEEP_SECONDS,
  );
}

/** The latest change, in epoch seconds, for this member or their agency; 0 when nothing changed lately. */
export async function accessChangedAt(redis: Redis, tenantId: string, userId: string): Promise<number> {
  const [member, agency] = await redis.mget(memberKey(tenantId, userId), agencyKey(tenantId));
  return Math.max(Number(member ?? 0), Number(agency ?? 0));
}
