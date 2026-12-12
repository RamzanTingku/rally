import type { z } from "zod";

/**
 * A service-to-service call, used only when an answer is needed right now (TDD §2.3), for example
 * sales asking money for a payment link. The caller sends the context token it received.
 */
export interface CallDefinition<Req extends z.ZodType = z.ZodType, Res extends z.ZodType = z.ZodType> {
  service: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path under /v1/internal on the target service. `:x` parts come from `params`. */
  path: string;
  request: Req;
  response: Res;
}

export const defineCall = <Req extends z.ZodType, Res extends z.ZodType>(def: CallDefinition<Req, Res>) => def;

export class CallError extends Error {
  override name = "CallError";
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface CallOptions {
  baseUrl: string;
  contextToken: string;
  params?: Record<string, string>;
  /** TDD §2.3: 2 s. */
  timeoutMs?: number;
  /** Reads are retried once; writes never are. */
  fetch?: typeof fetch;
}

/** Makes a typed call and checks the answer against the contract. */
export async function call<Req extends z.ZodType, Res extends z.ZodType>(
  def: CallDefinition<Req, Res>,
  input: z.input<Req>,
  opts: CallOptions,
): Promise<z.infer<Res>> {
  const body = def.request.parse(input);
  const path = def.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(opts.params?.[k] ?? ""));
  const isRead = def.method === "GET";
  const url = `${opts.baseUrl}/v1/internal${path}`;
  const attempt = async () =>
    (opts.fetch ?? fetch)(url, {
      method: def.method,
      headers: { "content-type": "application/json", "x-rally-context": opts.contextToken },
      ...(isRead ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
    });

  let res: Response;
  try {
    res = await attempt();
  } catch (e) {
    if (!isRead) throw new CallError(`${def.service} did not answer: ${(e as Error).message}`);
    try {
      res = await attempt();
    } catch (e2) {
      throw new CallError(`${def.service} did not answer: ${(e2 as Error).message}`);
    }
  }
  if (!res.ok) throw new CallError(`${def.service} answered ${res.status}`, res.status);
  const parsed = def.response.safeParse(await res.json());
  if (!parsed.success) throw new CallError(`${def.service} broke its contract: ${parsed.error.message}`, res.status);
  return parsed.data;
}
