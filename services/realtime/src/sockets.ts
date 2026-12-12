import type { Server as HttpServer } from "node:http";
import { createAdapter } from "@socket.io/redis-adapter";
import type { Redis } from "ioredis";
import { Server, type Socket } from "socket.io";
import { tenantKey, type AccessClaims } from "@rally/service-kit";

export interface SocketOptions {
  /** Checks the access JWT from the handshake's auth.token (TDD §8, §17.1). */
  verify: (token: unknown) => AccessClaims | Promise<AccessClaims>;
  /** Pub/sub connections for the Redis adapter, so several instances share rooms. */
  redis?: { pub: Redis; sub: Redis };
  corsOrigins?: string[];
}

interface Data {
  user: AccessClaims;
}

export const userRoom = (userId: string) => `user:${userId}`;

/**
 * Socket.IO for the admin and the app (TDD §8). The access token is checked during the handshake;
 * the socket joins its agency's room t:{tenantId} and its own user:{userId}. It may ask to join more
 * rooms only inside its own agency (t:{tenantId}:…); per-event rules arrive with the features.
 */
export function attachSockets(server: HttpServer, opts: SocketOptions): Server {
  const io = new Server<Record<string, never>, Record<string, never>, Record<string, never>, Data>(server, {
    cors: { origin: opts.corsOrigins ?? false },
    serveClient: false,
  });
  if (opts.redis) io.adapter(createAdapter(opts.redis.pub, opts.redis.sub, { key: "rally:socket.io" }));

  io.use(async (socket, next) => {
    try {
      socket.data.user = await opts.verify(socket.handshake.auth?.token);
      if (!socket.data.user.tenantId) throw new Error("no agency");
      next();
    } catch {
      next(new Error("unauthenticated"));
    }
  });

  io.on("connection", (socket: Socket) => {
    const user = (socket.data as Data).user;
    void socket.join([tenantKey(user.tenantId!), userRoom(user.userId)]);

    socket.on("rooms.join", (room: unknown, ack?: (r: { ok: boolean; error?: string }) => void) => {
      const reply = typeof ack === "function" ? ack : () => undefined;
      if (typeof room !== "string" || !room.startsWith(`${tenantKey(user.tenantId!)}:`)) {
        return reply({ ok: false, error: "forbidden" });
      }
      void socket.join(room);
      reply({ ok: true });
    });
    socket.on("rooms.leave", (room: unknown) => {
      if (typeof room === "string") void socket.leave(room);
    });
  });
  return io as unknown as Server;
}
