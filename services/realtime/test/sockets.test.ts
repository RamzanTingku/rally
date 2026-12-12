import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Redis } from "ioredis";
import { io as connect, type Socket as ClientSocket } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import { generateContextKeys, signAccessToken, verifyAccessToken } from "@rally/service-kit";
import { attachSockets, userRoom } from "../src/sockets.js";

const keys = generateContextKeys();
const A = "A".repeat(26);
const B = "B".repeat(26);
const token = (tenantId: string | undefined, userId = "u_1") =>
  signAccessToken({ userId, ...(tenantId ? { tenantId } : {}) }, keys.privateKey);

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function server(redis?: { pub: Redis; sub: Redis }) {
  const http: HttpServer = createServer();
  const io = attachSockets(http, { verify: (t) => verifyAccessToken(t, keys.publicKey), ...(redis ? { redis } : {}) });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise((r) => io.close(() => r(undefined))));
  return { io, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}` };
}

function client(url: string, auth: Record<string, unknown>): Promise<ClientSocket> {
  const s = connect(url, { auth, transports: ["websocket"], reconnection: false, forceNew: true });
  cleanup.push(() => s.close());
  return new Promise((resolve, reject) => {
    s.on("connect", () => resolve(s));
    s.on("connect_error", reject);
  });
}

const received = (s: ClientSocket, event: string) =>
  new Promise<unknown>((r) => s.once(event, (payload: unknown) => r(payload)));

describe("sockets (TDD §8)", () => {
  it("refuses a socket without a valid access token", async () => {
    const { url } = await server();
    await expect(client(url, {})).rejects.toThrow("unauthenticated");
    await expect(client(url, { token: "not-a-jwt" })).rejects.toThrow("unauthenticated");
    const other = generateContextKeys();
    await expect(
      client(url, { token: signAccessToken({ userId: "u", tenantId: A }, other.privateKey) }),
    ).rejects.toThrow("unauthenticated");
    const expired = signAccessToken({ userId: "u", tenantId: A }, keys.privateKey, Date.now() - 16 * 60 * 1000);
    await expect(client(url, { token: expired })).rejects.toThrow("unauthenticated");
    await expect(client(url, { token: token(undefined) })).rejects.toThrow("unauthenticated");
  });

  it("puts each socket in its agency's room and its own, prefixed with the tenant", async () => {
    const { io, url } = await server();
    const a = await client(url, { token: token(A, "u_a") });
    const b = await client(url, { token: token(B, "u_b") });

    const aGets = received(a, "lead.created");
    const bGets = received(b, "notification");
    io.to(`t:${A}`).emit("lead.created" as never, { leadId: "l1" } as never);
    io.to(userRoom("u_b")).emit("notification" as never, { text: "hi" } as never);
    expect(await aGets).toEqual({ leadId: "l1" });
    expect(await bGets).toEqual({ text: "hi" });
    expect([...io.of("/").adapter.rooms.keys()].filter((r) => !r.match(/^[\w-]{20}$/)).sort()).toEqual(
      [`t:${A}`, `t:${B}`, "user:u_a", "user:u_b"].sort(),
    );
  });

  it("lets a socket join rooms only inside its own agency", async () => {
    const { io, url } = await server();
    const a = await client(url, { token: token(A) });
    const join = (room: string) => a.emitWithAck("rooms.join", room);
    expect(await join(`t:${A}:event:ev1:ops`)).toEqual({ ok: true });
    expect(await join(`t:${B}:event:ev1:ops`)).toEqual({ ok: false, error: "forbidden" });
    expect(await join(`t:${A}`.slice(0, -1))).toEqual({ ok: false, error: "forbidden" });
    expect(await join("user:someone-else")).toEqual({ ok: false, error: "forbidden" });
    expect(io.of("/").adapter.rooms.get(`t:${B}:event:ev1:ops`)).toBeUndefined();
  });

  it("delivers across instances through the Redis adapter", async (ctx) => {
    const url = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379";
    const probe = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
      await probe.connect();
      await probe.quit();
    } catch {
      ctx.skip();
    }
    const pair = () => {
      const pub = new Redis(url);
      const sub = pub.duplicate();
      cleanup.push(() => Promise.all([pub.quit(), sub.quit()]));
      return { pub, sub };
    };
    const one = await server(pair());
    const two = await server(pair());
    const a = await client(two.url, { token: token(A) });
    await new Promise((r) => setTimeout(r, 100));
    const got = received(a, "checkin.created");
    one.io.to(`t:${A}`).emit("checkin.created" as never, { ticketId: "tk1" } as never);
    expect(await got).toEqual({ ticketId: "tk1" });
  });
});
