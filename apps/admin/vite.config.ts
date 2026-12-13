import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // /v1 goes to the gateway (the bundle listens on 4500), so the refresh cookie stays first-party.
  server: {
    port: 5173,
    proxy: {
      "/v1": process.env.RALLY_API ?? "http://localhost:4500",
      "/socket.io": { target: process.env.RALLY_API ?? "http://localhost:4500", ws: true },
    },
  },
});
