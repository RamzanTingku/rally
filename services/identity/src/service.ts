import { ulid } from "ulid";
import {
  leadAssigned,
  tenantCreated,
  tenantPlanChanged,
  tenantStatusChanged,
  tenantTrialEnding,
} from "@rally/contracts";
import {
  ConfigError,
  DEMO_AGENCY_KEY,
  defineService,
  demoEnabled,
  generateContextKeys,
  on,
  privateKeyFrom,
  rememberPlan,
  markAccessChanged,
} from "@rally/service-kit";
import { sessionStore } from "./db/sessions.js";
import { tokenService } from "./auth/tokens.js";
import { authRoutes } from "./routes.js";
import { accounts } from "./auth/accounts.js";
import { hibpCheck, noBreachCheck } from "./auth/passwords.js";
import { mailerFromEnv, type Mailer } from "./mail.js";
import { memberContact, ownerContacts, rememberStatus } from "./db/tenant-status.js";
import { teamRoutes } from "./team.js";

/** What event handlers need; set when the routes are registered (handlers get no route context). Tests may set mail first. */
export const identityRuntime: {
  mail?: Mailer;
  appUrl?: string;
  /** Records that access changed, so older tokens stop working on the next request (FR-2.10). */
  accessChanged?: (tenantId: string, userId?: string) => Promise<void>;
} = {};

/**
 * Users, sign-in, two-step email codes, sessions, team, roles and permissions (FR-2).
 * Owns the Postgres schema `rally_identity`, reached as role `rally_identity`; no other service reads it (ADR-017).
 */
export const service = defineService({
  name: "identity",
  port: 4101,
  database: true,
  migrations: new URL("../drizzle", import.meta.url),
  // tenant.created: the user who signed the agency up becomes its owner (FR-1.1).
  handlers: [
    on(tenantCreated, async (event, db) => {
      const { tenantId, ownerUserId } = event.data;
      await rememberPlan(db, tenantId, event.data.plan);
      await rememberStatus(db, tenantId, "trialing");
      if (!ownerUserId) return;
      await db.query(
        `INSERT INTO memberships (id, tenant_id, user_id, role) VALUES ($1, $2, $3, 'owner')
         ON CONFLICT (tenant_id, user_id) DO NOTHING`,
        [ulid(), tenantId, ownerUserId],
      );
    }),
    // The plan decides how many people the agency can have (FR-1.2).
    on(tenantPlanChanged, async (event, db) => rememberPlan(db, event.data.tenantId, event.data.to)),
    // Read-only when the trial ends unpaid, and back when it is paid (FR-1.4).
    on(tenantStatusChanged, async (event, db) => {
      await rememberStatus(db, event.data.tenantId, event.data.to);
      await identityRuntime.accessChanged?.(event.data.tenantId);
    }),
    // A new enquiry given to someone by the agency's rule (FR-3.15): tell them by email, so it reaches
    // people who don't keep Rally open. Someone who has since left or been suspended gets nothing.
    on(leadAssigned, async (event, db) => {
      const tenantId = event.tenantId;
      if (!tenantId) return;
      const mail = identityRuntime.mail;
      if (!mail) throw new Error("identity handlers started before the routes");
      const who = await memberContact(db, tenantId, event.data.assigneeUserId);
      if (!who) return;
      const link = `${identityRuntime.appUrl ?? ""}/pipeline?lead=${event.data.leadId}`;
      await mail({
        to: who.email,
        subject: "A new enquiry is yours in Rally",
        text: `Hello ${who.name},\n\nA new enquiry came in and is now yours to answer. Open it: ${link}\n\nAnswering quickly wins more bookings.\n`,
      });
    }),
    // Trial reminders 7, 3 and 1 days before the end go to every owner (FR-1.4).
    on(tenantTrialEnding, async (event, db) => {
      const { tenantId, daysLeft, trialEndsAt } = event.data;
      const mail = identityRuntime.mail;
      if (!mail) throw new Error("identity handlers started before the routes");
      const day = new Date(trialEndsAt).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "Asia/Dhaka" });
      for (const o of await ownerContacts(db, tenantId)) {
        await mail({
          to: o.email,
          subject: `Your Rally trial ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
          text:
            `Hello ${o.name},\n\nYour free trial of Rally ends on ${day}. After that your agency becomes read-only: ` +
            "you can still see and export everything, but not add or change anything until you choose a plan.\n\n" +
            `To choose a plan, write to Rally support. Sign in: ${identityRuntime.appUrl ?? ""}\n`,
        });
      }
    }),
  ],
  routes: (v1, { env, config, logger, pool, redis }) => {
    if (!pool) return; // a test built without a database registers no routes
    const key = env.ACCESS_TOKEN_SIGNING_KEY;
    if (!key) {
      if (config.env === "production")
        throw new ConfigError("Invalid environment:\n  ACCESS_TOKEN_SIGNING_KEY: required in production");
      logger.warn("ACCESS_TOKEN_SIGNING_KEY is not set; access tokens use a throwaway key the gateway won't accept");
    }
    const signingKey = key ? privateKeyFrom(key) : generateContextKeys().privateKey;
    const store = sessionStore(pool);
    const tokens = tokenService(store, signingKey);
    // BREACHED_PASSWORD_CHECK=off skips Have I Been Pwned (tests, offline work); on by default.
    const breached =
      env.BREACHED_PASSWORD_CHECK === "off"
        ? noBreachCheck
        : hibpCheck({ onError: (e) => logger.warn({ err: e }, "breached-password check unavailable; skipped") });
    const mail = identityRuntime.mail ?? mailerFromEnv(env, logger);
    const appUrl = (env.WEB_ADMIN_URL ?? "http://localhost:5173").replace(/\/+$/, "");
    // A Redis outage must not block the change itself: the token then lapses at its 15 minutes, as before.
    const accessChanged = async (tenantId: string, userId?: string) => {
      if (redis)
        await markAccessChanged(redis, tenantId, userId).catch((e: unknown) =>
          logger.warn({ err: e }, "could not record an access change"),
        );
    };
    Object.assign(identityRuntime, { mail, appUrl, accessChanged });
    const acc = accounts({ store, tokens, breached, mail, appUrl });
    const demoAgency =
      redis && demoEnabled(config.rallyEnv, env)
        ? async () => (await redis.get(DEMO_AGENCY_KEY)) ?? undefined
        : undefined;
    authRoutes(v1, { tokens, store, accounts: acc, ...(demoAgency ? { demoAgency } : {}) });
    teamRoutes(v1, { pool, mail, appUrl, breached, accessChanged });
  },
});
