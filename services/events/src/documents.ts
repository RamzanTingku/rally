import { ulid } from "ulid";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { AppError, FILE_KINDS, tenantKey, type FileStorage } from "@rally/service-kit";
import type { DbPool } from "@rally/service-kit/db";
import { member } from "./context.js";

const KIND = "event-document" as const;
const TYPES = Object.keys(FILE_KINDS[KIND].types) as [string, ...string[]];

const Doc = z.object({
  id: z.string(),
  name: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sharedWithClient: z.boolean(),
  /** Vendor bookings on this event that may see it */
  sharedBookingIds: z.array(z.string()),
  uploadedBy: z.string(),
  createdAt: z.iso.datetime(),
});
type Row = {
  id: string;
  name: string;
  content_type: string;
  size_bytes: number;
  shared_with_client: boolean;
  shared_booking_ids: string[];
  uploaded_by: string;
  created_at: Date;
  file_key: string;
};
const docOf = (r: Row): z.infer<typeof Doc> => ({
  id: r.id,
  name: r.name,
  contentType: r.content_type,
  sizeBytes: r.size_bytes,
  sharedWithClient: r.shared_with_client,
  sharedBookingIds: r.shared_booking_ids.map((b) => b.trim()),
  uploadedBy: r.uploaded_by.trim(),
  createdAt: r.created_at.toISOString(),
});

/**
 * Event documents (FR-6.5): contracts, designs and menus up to 20 MB, kept in the private bucket. The
 * browser uploads straight to storage with a signed URL limited to the declared type and size, then
 * records the file here. Nothing is shared until the agency ticks the client or a vendor booking.
 */
export function documentRoutes(
  app: FastifyInstance,
  deps: { pool?: DbPool | undefined; files?: FileStorage | undefined },
): void {
  const v1 = app.withTypeProvider<ZodTypeProvider>();
  const pool = () => {
    if (!deps.pool) throw new AppError("internal", "No database");
    return deps.pool;
  };
  const storage = (): FileStorage => {
    if (!deps.files) throw new AppError("provider-error", "File storage isn't set up on this Rally server");
    return deps.files;
  };
  const tags = ["events"];
  const Ids = z.object({ id: z.string().length(26) });
  const DocIds = z.object({ id: z.string().length(26), docId: z.string().length(26) });
  const eventOf = async (tenantId: string, id: string) => {
    const { rowCount } = await pool().query("SELECT 1 FROM events WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
    if (!rowCount) throw new AppError("not-found", "No such event");
  };
  const docOfEvent = async (tenantId: string, eventId: string, docId: string) => {
    const { rows } = await pool().query<Row>(
      "SELECT * FROM event_documents WHERE tenant_id = $1 AND event_id = $2 AND id = $3",
      [tenantId, eventId, docId],
    );
    if (!rows[0]) throw new AppError("not-found", "No such document");
    return rows[0];
  };
  const File = z.object({
    name: z.string().trim().min(1).max(160),
    contentType: z.enum(TYPES),
    size: z.number().int().min(1).max(FILE_KINDS[KIND].maxBytes, "A document can be up to 20 MB"),
  });

  v1.post(
    "/events/:id/documents/uploads",
    {
      schema: {
        tags,
        summary: "Get a signed URL to upload an event document (PDF or image, up to 20 MB)",
        params: Ids,
        body: File,
        response: {
          201: z.object({
            key: z.string(),
            url: z.string(),
            method: z.literal("PUT"),
            headers: z.record(z.string(), z.string()),
            expiresAt: z.string(),
          }),
        },
      },
    },
    async (req, reply) => {
      const { tenantId } = member(req);
      await eventOf(tenantId, req.params.id);
      const ticket = await storage().uploadUrl(
        { tenantId },
        { kind: KIND, contentType: req.body.contentType, size: req.body.size },
      );
      return reply.code(201).send(ticket);
    },
  );

  v1.post(
    "/events/:id/documents",
    {
      schema: {
        tags,
        summary: "Record an uploaded document on the event",
        params: Ids,
        body: File.extend({ key: z.string().max(200) }),
        response: { 201: Doc },
      },
    },
    async (req, reply) => {
      const { tenantId, userId } = member(req);
      await eventOf(tenantId, req.params.id);
      // Only a key signed for this agency's event documents, so nobody can claim another agency's file.
      if (!req.body.key.startsWith(`${tenantKey(tenantId)}/${KIND}/`) || req.body.key.includes(".."))
        throw new AppError("validation", "Upload the file first, then record it");
      const { rows } = await pool().query<Row>(
        `INSERT INTO event_documents (id, tenant_id, event_id, name, file_key, content_type, size_bytes, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (file_key) DO NOTHING RETURNING *`,
        [ulid(), tenantId, req.params.id, req.body.name, req.body.key, req.body.contentType, req.body.size, userId],
      );
      if (!rows[0]) throw new AppError("conflict", "This file is already recorded");
      return reply.code(201).send(docOf(rows[0]));
    },
  );

  v1.get(
    "/events/:id/documents",
    {
      schema: {
        tags,
        summary: "The event's documents, newest first",
        params: Ids,
        response: { 200: z.object({ documents: z.array(Doc) }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      await eventOf(tenantId, req.params.id);
      const { rows } = await pool().query<Row>(
        "SELECT * FROM event_documents WHERE tenant_id = $1 AND event_id = $2 ORDER BY created_at DESC, id DESC",
        [tenantId, req.params.id],
      );
      return { documents: rows.map(docOf) };
    },
  );

  v1.get(
    "/events/:id/documents/:docId/download",
    {
      schema: {
        tags,
        summary: "A 10-minute link to download the document",
        params: DocIds,
        response: { 200: z.object({ url: z.string(), expiresAt: z.string() }) },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const d = await docOfEvent(tenantId, req.params.id, req.params.docId);
      return storage().downloadUrl({ tenantId }, d.file_key, { fileName: d.name });
    },
  );

  v1.patch(
    "/events/:id/documents/:docId",
    {
      schema: {
        tags,
        summary: "Rename a document or choose who it is shared with: the client, and vendor bookings",
        params: DocIds,
        body: z.object({
          name: z.string().trim().min(1).max(160).optional(),
          sharedWithClient: z.boolean().optional(),
          sharedBookingIds: z.array(z.string().length(26)).max(50).optional(),
        }),
        response: { 200: Doc },
      },
    },
    async (req) => {
      const { tenantId } = member(req);
      const d = await docOfEvent(tenantId, req.params.id, req.params.docId);
      const bookings = req.body.sharedBookingIds ? [...new Set(req.body.sharedBookingIds)] : undefined;
      if (bookings?.length) {
        const { rows } = await pool().query<{ n: number }>(
          "SELECT count(*)::int AS n FROM vendor_bookings WHERE tenant_id = $1 AND event_id = $2 AND id = ANY($3)",
          [tenantId, req.params.id, bookings],
        );
        if (rows[0]!.n !== bookings.length)
          throw new AppError("validation", "Share only with vendors booked for this event");
      }
      const { rows } = await pool().query<Row>(
        `UPDATE event_documents SET name = $3, shared_with_client = $4, shared_booking_ids = $5
         WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [
          tenantId,
          d.id,
          req.body.name ?? d.name,
          req.body.sharedWithClient ?? d.shared_with_client,
          bookings ?? d.shared_booking_ids.map((b) => b.trim()),
        ],
      );
      return docOf(rows[0]!);
    },
  );

  v1.delete(
    "/events/:id/documents/:docId",
    { schema: { tags, summary: "Remove a document from the event", params: DocIds, response: { 204: z.null() } } },
    async (req, reply) => {
      const { tenantId } = member(req);
      const d = await docOfEvent(tenantId, req.params.id, req.params.docId);
      await pool().query("DELETE FROM event_documents WHERE tenant_id = $1 AND id = $2", [tenantId, d.id]);
      // The document is off the event either way; a file the store couldn't delete is logged, to clear up later.
      await deps.files
        ?.remove({ tenantId }, d.file_key)
        .catch((err: unknown) => req.log.error({ err, key: d.file_key }, "could not delete a removed document's file"));
      return reply.code(204).send(null);
    },
  );

  // The client's booking page (FR-6.5, FR-5.1): only documents the agency shared with the client, on the event
  // made from this quote. The quote ID comes from the client's private link, as for its invoices.
  const ByQuote = z.object({ quote: z.string().length(26) });
  const ClientDoc = z.object({
    id: z.string(),
    name: z.string(),
    contentType: z.string(),
    sizeBytes: z.number().int(),
    createdAt: z.iso.datetime(),
  });
  const sharedWithClient = async (quoteId: string, docId?: string) =>
    (
      await pool().query<Row & { tenant_id: string }>(
        `SELECT d.*, d.tenant_id FROM event_documents d JOIN events e ON e.tenant_id = d.tenant_id AND e.id = d.event_id
         WHERE e.quote_id = $1 AND d.shared_with_client AND ($2::char(26) IS NULL OR d.id = $2)
         ORDER BY d.created_at DESC, d.id DESC LIMIT 100`,
        [quoteId, docId ?? null],
      )
    ).rows;

  v1.get(
    "/public/documents",
    {
      schema: {
        tags,
        summary: "Documents shared with the client, for the booking page",
        querystring: ByQuote,
        response: { 200: z.object({ documents: z.array(ClientDoc) }) },
      },
    },
    async (req) => ({
      documents: (await sharedWithClient(req.query.quote)).map((r) => ({
        id: r.id,
        name: r.name,
        contentType: r.content_type,
        sizeBytes: r.size_bytes,
        createdAt: r.created_at.toISOString(),
      })),
    }),
  );

  v1.get(
    "/public/documents/:docId/download",
    {
      schema: {
        tags,
        summary: "A 10-minute link to a document shared with the client",
        params: z.object({ docId: z.string().length(26) }),
        querystring: ByQuote,
        response: { 200: z.object({ url: z.string(), expiresAt: z.string() }) },
      },
    },
    async (req) => {
      const [d] = await sharedWithClient(req.query.quote, req.params.docId);
      if (!d) throw new AppError("not-found", "This document isn't shared with you");
      return storage().downloadUrl({ tenantId: d.tenant_id.trim() }, d.file_key, { fileName: d.name });
    },
  );
}
