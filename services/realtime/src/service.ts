import { defineService } from "@rally/service-kit";

/**
 * Socket.IO for the admin and the app; holds no data and is fed by the event bus (TDD §8).
 * Keeps no data of its own.
 */
export const service = defineService({
  name: "realtime",
  port: 4111,
  database: false,
  // Routes arrive with their feature tickets; every one sits under /v1 behind the gateway's context token.
  routes: () => {},
});
