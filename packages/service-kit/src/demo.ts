import type { RallyEnv } from "./config.js";

/**
 * The public demo: anyone can look around a made-up agency without signing up. Every visitor acts as this one
 * person, can only read, and gets a session of their own. It never runs in the live environment.
 */
export const DEMO_USER_ID = "01DEM0V1S1T0R0000000000000";
/** `.invalid` can never receive mail, and the mailers drop it. */
export const DEMO_EMAIL = "visitor@demo.invalid";
/** Redis: the agency visitors are shown. Set by the bundle once its data is complete. */
export const DEMO_AGENCY_KEY = "rally:demo:agency";

export const isDemoUser = (userId: string | undefined): boolean => userId === DEMO_USER_ID;

/** On in dev unless PUBLIC_DEMO=off, off locally unless PUBLIC_DEMO=on, and never in live. */
export function demoEnabled(rallyEnv: RallyEnv, env: Record<string, string | undefined>): boolean {
  if (rallyEnv === "live") return false;
  return rallyEnv === "dev" ? env.PUBLIC_DEMO !== "off" : env.PUBLIC_DEMO === "on";
}

/** Addresses that can't exist get no mail: sending there only harms the sender's reputation. */
export const undeliverable = (to: string): boolean => to.toLowerCase().endsWith(".invalid");
