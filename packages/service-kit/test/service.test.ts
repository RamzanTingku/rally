import { describe, expect, it } from "vitest";
import { defineService, serviceEnv } from "../src/index.js";
import { testService } from "../src/testing.js";

const sales = defineService({
  name: "sales",
  port: 4104,
  database: true,
  routes: (v1) => {
    v1.get("/whoami", async (req) => ({ tenant: req.rallyContext?.tenantId }));
  },
});

describe("services", () => {
  it("take their own port and database from a shared environment", () => {
    const env = serviceEnv(sales, {
      DATABASE_URL_SALES: "postgres://s@h/rally_sales",
      DATABASE_URL: "postgres://x@h/x",
    });
    expect(env).toMatchObject({
      PORT: "4104",
      DATABASE_URL: "postgres://s@h/rally_sales",
      OTEL_SERVICE_NAME: "rally-sales",
    });
    expect(serviceEnv(sales, { PORT: "10000" }).PORT).toBe("10000");
    expect(serviceEnv(sales, { PORT: "10000", PORT_SALES: "5000" }).PORT).toBe("5000");
  });

  it("answer health and refuse /v1 without the gateway's token", async () => {
    const { app, contextHeaders } = await testService(sales);
    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/v1/whoami" })).statusCode).toBe(401);
    const ok = await app.inject({ method: "GET", url: "/v1/whoami", headers: contextHeaders({ tenantId: "t_1" }) });
    expect(ok.json()).toEqual({ tenant: "t_1" });
    await app.close();
  });
});
