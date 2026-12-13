import { z } from "zod";

/** Services that publish events (the gateway and realtime publish none). */
export const SOURCES = [
  "identity",
  "tenancy",
  "leads",
  "sales",
  "events",
  "logistics",
  "money",
  "comms",
  "marketing",
  "reports",
] as const;
export type Source = (typeof SOURCES)[number];

/**
 * A versioned event (TDD §2.3). Within one version a schema may only grow optional fields;
 * anything else needs a new version, published alongside the old one until every consumer moves.
 */
export interface EventDefinition<T extends string = string, S extends z.ZodObject = z.ZodObject> {
  type: T;
  version: number;
  source: Source;
  data: S;
  description: string;
}

export const defineEvent = <T extends string, S extends z.ZodObject>(def: EventDefinition<T, S>) => def;

/** Every event travels in this envelope, whatever its type. */
export const Envelope = z.object({
  /** ULID: unique and time-ordered. Consumers record it to handle each event once. */
  id: z.string().min(10),
  type: z.string(),
  version: z.number().int().min(1),
  source: z.enum(SOURCES),
  /** Absent only for platform-wide events. */
  tenantId: z.string().optional(),
  occurredAt: z.iso.datetime(),
  /** The user whose action caused it, for the audit log (FR-14.4); absent for system actions. */
  actorId: z.string().optional(),
  /** W3C traceparent of the request that caused it. */
  traceparent: z.string().optional(),
  data: z.record(z.string(), z.unknown()),
});
export type Envelope = z.infer<typeof Envelope>;

/** An envelope whose data has been checked against its event's schema. */
export type EventOf<D extends EventDefinition> = Omit<Envelope, "data"> & { data: z.infer<D["data"]> };
