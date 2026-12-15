import { describe, expect, it } from "vitest";
import { FileStorage } from "../src/index.js";

// Runs against the local Docker MinIO (bucket rally-files). Skipped when it isn't there.
const endpoint = process.env.TEST_S3_ENDPOINT ?? "http://127.0.0.1:9000";
const opts = { bucket: "rally-files", endpoint, accessKeyId: "rally", secretAccessKey: "rally-minio" };
const A = "A".repeat(26);
const B = "B".repeat(26);
const available = await fetch(`${endpoint}/minio/health/live`).then(
  (r) => r.ok,
  () => false,
);
if (!available) console.warn("file tests on MinIO skipped: not reachable");

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const put = (url: string, body: Buffer, contentType: string) =>
  fetch(url, { method: "PUT", body, headers: { "content-type": contentType } });

describe("file storage (TDD §17.3)", () => {
  const files = new FileStorage(opts);

  it("refuses types and sizes a kind doesn't allow, before signing anything", async () => {
    await expect(
      files.uploadUrl({ tenantId: A }, { kind: "image", contentType: "text/html", size: 10 }),
    ).rejects.toThrow(/image\/jpeg/);
    await expect(
      files.uploadUrl({ tenantId: A }, { kind: "image", contentType: "image/png", size: 11 * 1024 * 1024 }),
    ).rejects.toThrow(/10 MB/);
    await expect(files.uploadUrl({}, { kind: "image", contentType: "image/png", size: 10 })).rejects.toThrow(/agency/);
  });

  it("keeps an agency's keys under t:{tenantId}/ and won't sign another agency's file", async () => {
    const t = await files.uploadUrl({ tenantId: A }, { kind: "receipt", contentType: "application/pdf", size: 5 });
    expect(t.key).toMatch(new RegExp(`^t:${A}/receipt/[0-9A-Z]{26}\\.pdf$`));
    await expect(files.downloadUrl({ tenantId: B }, t.key)).rejects.toThrow(/No such file/);
    await expect(files.downloadUrl({ tenantId: A }, `t:${A}/../t:${B}/x.pdf`)).rejects.toThrow(/No such file/);
  });

  it.runIf(available)("accepts only the declared file on upload", async () => {
    const t = await files.uploadUrl({ tenantId: A }, { kind: "image", contentType: "image/png", size: png.length });
    expect((await put(t.url, Buffer.concat([png, png]), "image/png")).status).toBe(403);
    expect((await put(t.url, png, "image/jpeg")).status).toBe(403);
    expect((await put(t.url, png, "image/png")).status).toBe(200);

    const d = await files.downloadUrl({ tenantId: A }, t.key);
    const got = await fetch(d.url);
    expect(got.status).toBe(200);
    expect(Buffer.from(await got.arrayBuffer())).toEqual(png);

    // Another agency can't delete it; the owner can, and twice is fine.
    await expect(files.remove({ tenantId: B }, t.key)).rejects.toThrow(/No such file/);
    expect((await fetch(d.url)).status).toBe(200);
    await files.remove({ tenantId: A }, t.key);
    expect((await fetch(d.url)).status).toBe(404);
    await files.remove({ tenantId: A }, t.key);
  });

  it.runIf(available)("expires uploads after 5 minutes and downloads after 10", async () => {
    let now = Date.now();
    const clocked = new FileStorage({ ...opts, now: () => now });
    const fresh = await clocked.uploadUrl(
      { tenantId: A },
      { kind: "image", contentType: "image/png", size: png.length },
    );
    expect((await put(fresh.url, png, "image/png")).status).toBe(200);

    now = Date.now() - 5 * 60 * 1000 - 5000;
    const stale = await clocked.uploadUrl(
      { tenantId: A },
      { kind: "image", contentType: "image/png", size: png.length },
    );
    expect((await put(stale.url, png, "image/png")).status).toBe(403);

    now = Date.now() - 9 * 60 * 1000;
    expect((await fetch((await clocked.downloadUrl({ tenantId: A }, fresh.key)).url)).status).toBe(200);
    now = Date.now() - 10 * 60 * 1000 - 5000;
    const old = await clocked.downloadUrl({ tenantId: A }, fresh.key);
    expect(new Date(old.expiresAt).getTime()).toBeLessThan(Date.now());
    expect((await fetch(old.url)).status).toBe(403);
  });
});
