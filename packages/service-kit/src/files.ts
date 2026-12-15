import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ulid } from "ulid";
import { tenantKey } from "./access-token.js";
import { AppError } from "./errors.js";

declare module "fastify" {
  interface FastifyInstance {
    /** Signed upload and download URLs (TDD §17.3), when S3_BUCKET is set. */
    files?: FileStorage;
  }
}

/** What may be uploaded for each purpose: allowed content types and the largest size. */
export const FILE_KINDS = {
  image: { types: { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }, maxBytes: 10 * 1024 * 1024 },
  document: { types: { "application/pdf": ".pdf" }, maxBytes: 20 * 1024 * 1024 },
  /** An event's contracts, designs and menus (FR-6.5). */
  "event-document": {
    types: { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" },
    maxBytes: 20 * 1024 * 1024,
  },
  receipt: {
    types: { "image/jpeg": ".jpg", "image/png": ".png", "application/pdf": ".pdf" },
    maxBytes: 10 * 1024 * 1024,
  },
} as const satisfies Record<string, { types: Record<string, string>; maxBytes: number }>;
export type FileKind = keyof typeof FILE_KINDS;

export interface FileStorageOptions {
  bucket: string;
  /** MinIO locally (http://127.0.0.1:9000), or the store's S3 address (Neon, Cloudflare R2). */
  endpoint?: string;
  /** Neon needs its own region; R2 and MinIO take the default, "auto". */
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** TDD §17.3: 5 minutes for uploads, 10 for downloads. */
  uploadTtlSeconds?: number;
  downloadTtlSeconds?: number;
  now?: () => number;
}

export interface UploadTicket {
  key: string;
  url: string;
  method: "PUT";
  /** The client must send exactly these headers; the signature covers them. */
  headers: { "content-type": string; "content-length": string };
  expiresAt: string;
}

/**
 * Signed URLs for the private bucket (TDD §17.3). Uploads are limited by content type and size: the
 * signature covers the exact Content-Type and Content-Length, so a different file is refused by the
 * store itself (presigned PUT works on R2 and MinIO alike). Keys start with t:{tenantId}/, and a
 * download URL is only signed for the caller's own agency.
 */
export class FileStorage {
  private readonly s3: S3Client;
  private readonly upTtl: number;
  private readonly downTtl: number;
  private readonly now: () => number;

  constructor(private readonly o: FileStorageOptions) {
    this.s3 = new S3Client({
      region: o.region ?? "auto",
      ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : {}),
      credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey },
    });
    this.upTtl = o.uploadTtlSeconds ?? 300;
    this.downTtl = o.downloadTtlSeconds ?? 600;
    this.now = o.now ?? Date.now;
  }

  private prefix(tenantId: string | undefined): string {
    if (!tenantId) throw new AppError("forbidden", "Files belong to an agency");
    return `${tenantKey(tenantId)}/`;
  }

  async uploadUrl(
    ctx: { tenantId?: string },
    req: { kind: FileKind; contentType: string; size: number },
  ): Promise<UploadTicket> {
    const kind = FILE_KINDS[req.kind];
    const ext = (kind.types as Record<string, string>)[req.contentType];
    if (!ext) {
      throw new AppError("validation", `A ${req.kind} must be one of: ${Object.keys(kind.types).join(", ")}`);
    }
    if (!Number.isInteger(req.size) || req.size < 1 || req.size > kind.maxBytes) {
      throw new AppError("validation", `A ${req.kind} must be between 1 byte and ${kind.maxBytes / 1024 / 1024} MB`);
    }
    const key = `${this.prefix(ctx.tenantId)}${req.kind}/${ulid()}${ext}`;
    const signingDate = new Date(this.now());
    const url = await getSignedUrl(
      this.s3,
      new PutObjectCommand({ Bucket: this.o.bucket, Key: key, ContentType: req.contentType, ContentLength: req.size }),
      {
        expiresIn: this.upTtl,
        signingDate,
        signableHeaders: new Set(["content-type", "content-length"]),
        unhoistableHeaders: new Set(["content-type", "content-length"]),
      },
    );
    return {
      key,
      url,
      method: "PUT",
      headers: { "content-type": req.contentType, "content-length": String(req.size) },
      expiresAt: new Date(signingDate.getTime() + this.upTtl * 1000).toISOString(),
    };
  }

  /** A short-lived link to one of the agency's files; another agency's key is "not found". */
  async downloadUrl(
    ctx: { tenantId?: string },
    key: string,
    opts: { fileName?: string } = {},
  ): Promise<{ url: string; expiresAt: string }> {
    if (!key.startsWith(this.prefix(ctx.tenantId)) || key.includes("..")) {
      throw new AppError("not-found", "No such file");
    }
    const signingDate = new Date(this.now());
    const url = await getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.o.bucket,
        Key: key,
        ...(opts.fileName
          ? { ResponseContentDisposition: `attachment; filename="${opts.fileName.replace(/["\\\r\n]/g, "_")}"` }
          : {}),
      }),
      { expiresIn: this.downTtl, signingDate },
    );
    return { url, expiresAt: new Date(signingDate.getTime() + this.downTtl * 1000).toISOString() };
  }

  /** Deletes one of the agency's files for good. A file that is already gone is fine. */
  async remove(ctx: { tenantId?: string }, key: string): Promise<void> {
    if (!key.startsWith(this.prefix(ctx.tenantId)) || key.includes("..")) {
      throw new AppError("not-found", "No such file");
    }
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.o.bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(10_000),
    });
  }
}

/** Builds the store from S3_* settings, or returns undefined when no bucket is configured. */
export function fileStorageFromEnv(env: NodeJS.ProcessEnv): FileStorage | undefined {
  if (!env.S3_BUCKET) return undefined;
  if (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
    throw new AppError("internal", "S3_BUCKET is set without S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
  }
  return new FileStorage({
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    ...(env.S3_REGION ? { region: env.S3_REGION } : {}),
  });
}
