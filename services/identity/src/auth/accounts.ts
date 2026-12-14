import { createHash, randomBytes } from "node:crypto";
import { ulid } from "ulid";
import { AppError } from "@rally/service-kit";
import type { EmailPurpose, SessionStore } from "../db/sessions.js";
import type { Mailer } from "../mail.js";
import { assertGoodPassword, checkPassword, hashPassword, type BreachCheck } from "./passwords.js";
import type { TokenPair, TokenService } from "./tokens.js";

const TTL: Record<EmailPurpose, number> = { "verify-email": 24 * 3600_000, "reset-password": 3600_000 };
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** Failed sign-ins allowed in 15 minutes, per email and per IP, before a 15-minute pause (FR-2.9). */
export const SIGN_IN_LIMIT = 10;

export interface AccountDeps {
  store: SessionStore;
  tokens: TokenService;
  mail: Mailer;
  breached: BreachCheck;
  /** Where links in emails point: the admin app (e.g. https://app.rally.dev). */
  appUrl: string;
  now?: () => number;
}

/** Email and password accounts (FR-2.1): sign-up, verification, sign-in and reset. */
export function accounts(d: AccountDeps) {
  const now = d.now ?? Date.now;

  async function sendLink(userId: string, email: string, purpose: EmailPurpose) {
    const token = randomBytes(32).toString("base64url");
    await d.store.createEmailToken({
      id: ulid(),
      userId,
      purpose,
      tokenHash: hash(token),
      expiresAt: new Date(now() + TTL[purpose]),
    });
    const link = `${d.appUrl}/${purpose === "verify-email" ? "verify-email" : "reset-password"}?token=${token}`;
    await d.mail(
      purpose === "verify-email"
        ? {
            to: email,
            subject: "Confirm your email for Rally",
            text: `Open this link to confirm your email (it works for 24 hours):\n\n${link}\n`,
          }
        : {
            to: email,
            subject: "Reset your Rally password",
            text: `Open this link to choose a new password. It works once, for 1 hour:\n\n${link}\n\nIf you didn't ask for this, ignore this email.`,
          },
    );
  }

  return {
    /**
     * Creates an account and emails a confirmation link. The answer is the same whether or not the
     * email is already registered, so nobody can find out who has an account.
     */
    async register(input: { email: string; password: string; name: string }): Promise<void> {
      await assertGoodPassword(input.password, d.breached);
      const email = input.email.trim().toLowerCase();
      const existing = await d.store.findUserByEmail(email);
      if (existing) {
        await d.mail({
          to: email,
          subject: "You already have a Rally account",
          text: `Someone tried to create a Rally account with this email. If it was you, sign in or reset your password at ${d.appUrl}/sign-in.`,
        });
        return;
      }
      const id = ulid();
      await d.store.createUser({
        id,
        email,
        name: input.name.trim(),
        passwordHash: await hashPassword(input.password),
      });
      await sendLink(id, email, "verify-email");
    },

    async verifyEmail(token: string): Promise<void> {
      const userId = await d.store.useEmailToken(hash(token), "verify-email");
      if (!userId) throw new AppError("validation", "This confirmation link is not valid or has expired");
      await d.store.markEmailVerified(userId);
    },

    async login(input: { email: string; password: string; userAgent?: string; ip?: string }): Promise<TokenPair> {
      // FR-2.9: 10 failures in 15 minutes for one email or one IP block further tries for 15 minutes.
      const key = input.email.trim().toLowerCase();
      const ip = input.ip ?? null;
      const before = await d.store.recentSignInFailures(key, ip);
      if (before.email >= SIGN_IN_LIMIT || before.ip >= SIGN_IN_LIMIT)
        throw new AppError(
          "rate-limited",
          "Too many sign-in attempts. Wait 15 minutes, or reset your password with Forgot password.",
        );
      const user = await d.store.findUserByEmail(input.email);
      const ok = await checkPassword(user?.passwordHash, input.password);
      if (!user || !ok) {
        await d.store.recordSignInFailure(key, ip);
        // The account holder hears about it once, when the lock starts.
        if (user && before.email + 1 === SIGN_IN_LIMIT)
          await d.mail({
            to: key,
            subject: "Someone kept trying to sign in to your Rally account",
            text:
              `There were ${SIGN_IN_LIMIT} wrong passwords for your Rally account in the last 15 minutes, so sign-in is ` +
              `paused for 15 minutes.\n\nIf it was you, wait, or choose a new password at ${d.appUrl}/forgot-password.\n` +
              `If it wasn't you, your account is safe, but choose a new password to be sure.`,
          });
        throw new AppError("unauthenticated", "Email or password is wrong");
      }
      await d.store.clearSignInFailures(key);
      if (!user.emailVerifiedAt) throw new AppError("forbidden", "Confirm your email first; we sent you a link");
      return d.tokens.startSession(user.id, input.userAgent ? { userAgent: input.userAgent } : {});
    },

    /**
     * Changes the password from My account (FR-2.6): the current one must be right. Every other device is
     * signed out, so anyone who knew the old password loses access; this device stays signed in.
     */
    async changePassword(input: { userId: string; sessionId: string; current: string; next: string }): Promise<void> {
      const stored = await d.store.passwordHashOf(input.userId);
      if (!(await checkPassword(stored, input.current)))
        throw new AppError("validation", "Your current password is wrong", {
          errors: [{ path: "currentPassword", message: "Your current password is wrong" }],
        });
      await assertGoodPassword(input.next, d.breached);
      await d.store.setPassword(input.userId, await hashPassword(input.next));
      await d.store.revokeOtherSessions(input.userId, input.sessionId, "password-changed");
    },

    /** Always answers the same way, whether or not the email has an account. */
    async forgotPassword(email: string): Promise<void> {
      const user = await d.store.findUserByEmail(email);
      if (user) await sendLink(user.id, email.trim().toLowerCase(), "reset-password");
    },

    /** Sets a new password from a reset link (single use, 1 hour) and signs the user out everywhere. */
    async resetPassword(token: string, password: string): Promise<void> {
      await assertGoodPassword(password, d.breached);
      const userId = await d.store.useEmailToken(hash(token), "reset-password");
      if (!userId) throw new AppError("validation", "This reset link is not valid or has expired");
      await d.store.setPassword(userId, await hashPassword(password));
      // Whoever had the old password is signed out; reaching the link also proves the email.
      await d.store.revokeAllSessions(userId, "password-reset");
      await d.store.markEmailVerified(userId);
    },
  };
}

export type Accounts = ReturnType<typeof accounts>;
