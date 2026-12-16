import {
  quoteAcceptedV2,
  quoteChangesRequested,
  quoteDrafted,
  quoteSent,
  tenantCreated,
  tenantPlanChanged,
} from "@rally/contracts";
import { aiFromEnv, type Ai, defineService, on, rememberPlan } from "@rally/service-kit";
import { leadAiRoutes } from "./ai.js";
import { createDefaultForm, linkQuote, recordQuoteEvent } from "./db/store.js";
import { leadRoutes } from "./routes.js";

/**
 * Forms, submissions, the inbox, and the WhatsApp and Facebook channels (FR-3).
 * Owns the Postgres schema `rally_leads`, reached as role `rally_leads`; no other service reads it (ADR-017).
 */
export const leadsService = (opts: { ai?: Ai | null } = {}) =>
  defineService({
    name: "leads",
    port: 4103,
    database: true,
    migrations: new URL("../drizzle", import.meta.url),
    // A new agency gets its enquiry form straight away, so it has something to share on day one.
    handlers: [
      on(tenantCreated, async (event, db) => {
        await createDefaultForm(db, event.data.tenantId);
        await rememberPlan(db, event.data.tenantId, event.data.plan);
      }),
      // The plan decides how many new leads a month the agency gets (FR-1.2).
      on(tenantPlanChanged, async (event, db) => rememberPlan(db, event.data.tenantId, event.data.to)),
      // A quote made from an enquiry shows on its timeline, linked (FR-3.16).
      on(quoteDrafted, async (event, db) => {
        if (event.data.leadId && event.tenantId) {
          await linkQuote(db, event.tenantId, event.data.leadId, event.data.quoteId, event.data.number);
        }
      }),
      on(quoteSent, async (event, db) => {
        if (event.data.leadId && event.tenantId) {
          const { quoteId, number, via } = event.data;
          await recordQuoteEvent(
            db,
            event.tenantId,
            event.data.leadId,
            "quote-sent",
            { quoteId, number, via },
            {
              from: ["new", "contacted", "qualified"],
              to: "quoted",
            },
          );
        }
      }),
      on(quoteAcceptedV2, async (event, db) => {
        if (event.data.leadId && event.tenantId) {
          const { quoteId, number, revision, acceptedName } = event.data;
          await recordQuoteEvent(
            db,
            event.tenantId,
            event.data.leadId,
            "quote-accepted",
            { quoteId, number, revision, name: acceptedName },
            { from: ["new", "contacted", "qualified", "quoted"], to: "won" },
          );
        }
      }),
      on(quoteChangesRequested, async (event, db) => {
        if (event.data.leadId && event.tenantId) {
          const { quoteId, number, revision, comment } = event.data;
          await recordQuoteEvent(db, event.tenantId, event.data.leadId, "changes-requested", {
            quoteId,
            number,
            revision,
            comment,
          });
        }
      }),
    ],
    // Every route sits under /v1 behind the gateway's context token.
    routes: (v1, { pool, env, logger }) => {
      leadRoutes(v1, { pool });
      leadAiRoutes(v1, { pool, ai: opts.ai !== undefined ? opts.ai : aiFromEnv(env, logger) });
    },
  });

export const service = leadsService();
