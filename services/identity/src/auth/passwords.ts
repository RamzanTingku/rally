import { createHash } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { AppError } from "@rally/service-kit";

/** argon2id with the OWASP-recommended minimum (19 MiB, 2 passes). */
/** algorithm 2 is Argon2id (the package's const enum can't be imported under verbatimModuleSyntax). */
const OPTIONS = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => hash(password, OPTIONS);

/** A real hash of nothing in particular, checked when the email is unknown so both cases take as long. */
let dummy: Promise<string> | undefined;
export async function checkPassword(stored: string | null | undefined, password: string): Promise<boolean> {
  if (!stored) {
    await verify(await (dummy ??= hashPassword("not-a-real-password")), password).catch(() => false);
    return false;
  }
  return verify(stored, password).catch(() => false);
}

/** Says whether a password appears in a known breach. */
export type BreachCheck = (password: string) => Promise<boolean>;

/**
 * Have I Been Pwned's range API (k-anonymity): only the first 5 characters of the SHA-1 leave Rally.
 * If the service is down the check is skipped (logged), so sign-up never depends on it.
 */
export function hibpCheck(opts: { fetch?: typeof fetch; onError?: (e: unknown) => void } = {}): BreachCheck {
  const f = opts.fetch ?? fetch;
  return async (password) => {
    const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const res = await f(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { "Add-Padding": "true", "user-agent": "rally-identity" },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`HIBP answered ${res.status}`);
      return (await res.text()).split("\n").some((line) => {
        const [s, count] = line.trim().split(":");
        return s === suffix && Number(count) > 0;
      });
    } catch (e) {
      opts.onError?.(e);
      return false;
    }
  };
}

export const noBreachCheck: BreachCheck = async () => false;

/** FR-2.1: at least 8 characters, at most 128 (argon2 cost), and not in a known breach. */
export async function assertGoodPassword(password: string, breached: BreachCheck): Promise<void> {
  const problem = (message: string) => new AppError("validation", message, { errors: [{ path: "password", message }] });
  if (password.length < 8) throw problem("Use at least 8 characters");
  if (password.length > 128) throw problem("Use at most 128 characters");
  if (await breached(password)) {
    throw problem("This password appears in a known data breach; choose another");
  }
}
