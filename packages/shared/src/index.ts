/** Problem types returned by the API as RFC 9457 problem details (TDD §7.1). */
export const PROBLEM_TYPES = [
  "validation",
  "unauthenticated",
  "forbidden",
  "not-found",
  "conflict",
  "plan-limit",
  "rate-limited",
  "provider-error",
  "demo-blocked",
  "internal",
] as const;

export type ProblemType = (typeof PROBLEM_TYPES)[number];

export const PROBLEM_TYPE_BASE = "https://rally.dev/problems/";

export const problemTypeUri = (type: ProblemType): string => `${PROBLEM_TYPE_BASE}${type}`;

/** RFC 9457 problem details body, with Rally's extension members. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errors?: { path: string; message: string }[];
  requestId?: string;
}

export * from "./money.js";
export * from "./quote.js";
export * from "./color.js";
export * from "./plans.js";

export { amountOf, runAsk, type AskAnswer, type AskPlan, type AskRow } from "./ask.js";
