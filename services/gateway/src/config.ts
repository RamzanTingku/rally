import { z } from "zod";
import {
  ConfigError,
  generateContextKeys,
  parseEnv,
  privateKeyFrom,
  publicKeyFrom,
  type Config,
} from "@rally/service-kit";
import type { KeyObject } from "node:crypto";
import { SERVICES, type ServiceName } from "./routes.js";
import type { Limit } from "./rate-limit.js";

const url = z.url({ protocol: /^https?$/ }).optional();
const perMinute = (d: number) => z.coerce.number().int().min(1).default(d);

/** The gateway's own variables (TDD §22.3). */
const GatewayEnv = z.object({
  ...Object.fromEntries(SERVICES.map((s) => [`SERVICE_URL_${s.toUpperCase()}`, url])),
  CONTEXT_SIGNING_KEY: z.string().min(1).optional(),
  /** The identity service's access-token public key; without it every signed-in route answers 401. */
  ACCESS_TOKEN_PUBLIC_KEY: z.string().min(1).optional(),
  RATE_LIMIT_PUBLIC_PER_MIN: perMinute(60),
  RATE_LIMIT_USER_PER_MIN: perMinute(300),
  RATE_LIMIT_TENANT_PER_MIN: perMinute(1200),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),
});

export interface GatewaySettings {
  /** Where each service lives. A service with no URL answers 503 until it is deployed. */
  services: Partial<Record<ServiceName, string>>;
  signingKey: KeyObject;
  /** True when no key was set and a throwaway one was made (development and tests only). */
  ephemeralKey: boolean;
  accessTokenPublicKey?: KeyObject;
  limits: { public: Limit; user: Limit; tenant: Limit };
  upstreamTimeoutMs: number;
}

export function loadGatewaySettings(config: Config, env: NodeJS.ProcessEnv = process.env): GatewaySettings {
  const e = parseEnv(GatewayEnv, env) as z.infer<typeof GatewayEnv> & Record<string, string | undefined>;
  if (!e.CONTEXT_SIGNING_KEY && config.env === "production") {
    throw new ConfigError("Invalid environment:\n  CONTEXT_SIGNING_KEY: required in production");
  }
  const services: Partial<Record<ServiceName, string>> = {};
  for (const s of SERVICES) {
    const u = e[`SERVICE_URL_${s.toUpperCase()}`];
    if (u) services[s] = u.replace(/\/+$/, "");
  }
  const minute = 60_000;
  return {
    services,
    signingKey: e.CONTEXT_SIGNING_KEY ? privateKeyFrom(e.CONTEXT_SIGNING_KEY) : generateContextKeys().privateKey,
    ephemeralKey: !e.CONTEXT_SIGNING_KEY,
    ...(e.ACCESS_TOKEN_PUBLIC_KEY ? { accessTokenPublicKey: publicKeyFrom(e.ACCESS_TOKEN_PUBLIC_KEY) } : {}),
    limits: {
      public: { max: e.RATE_LIMIT_PUBLIC_PER_MIN, windowMs: minute },
      user: { max: e.RATE_LIMIT_USER_PER_MIN, windowMs: minute },
      tenant: { max: e.RATE_LIMIT_TENANT_PER_MIN, windowMs: minute },
    },
    upstreamTimeoutMs: e.UPSTREAM_TIMEOUT_MS,
  };
}
