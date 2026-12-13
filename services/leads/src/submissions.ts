import { z } from "zod";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { AppError } from "@rally/service-kit";
import type { FormField } from "./forms.js";

/** Builds the validator for a form's answers from its fields (one schema for web, Flow and import: TDD §14.1). */
export function answersSchema(fields: FormField[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    let s: z.ZodType;
    switch (f.type) {
      case "email":
        s = z
          .email()
          .max(254)
          .transform((v) => v.toLowerCase());
        break;
      case "date":
        s = z.iso.date();
        break;
      case "number":
        s = z.coerce.number().int().min(0).max(100_000);
        break;
      case "select":
        s = z.enum((f.options ?? []).map((o) => o.value) as [string, ...string[]]);
        break;
      case "textarea":
        s = z.string().trim().max(2000);
        break;
      default:
        s = z.string().trim().min(1).max(200);
    }
    // An empty optional answer is the same as no answer.
    const blankToMissing = (v: unknown) => (v === "" || v === null ? undefined : v);
    shape[f.key] = z.preprocess(blankToMissing, f.required ? s : s.optional());
  }
  return z.object(shape);
}

/** Validates answers against the form; problems come back per field, by key. */
export function validateAnswers(fields: FormField[], raw: unknown): Record<string, unknown> {
  const r = answersSchema(fields).safeParse(raw);
  if (!r.success) {
    const errors = r.error.issues.map((i) => {
      const key = String(i.path[0] ?? "");
      const f = fields.find((x) => x.key === key);
      // Judge "missing" by what was sent: the validator reports a blank choice as a bad option.
      const value = (raw as Record<string, unknown> | null)?.[key];
      const blank = value === undefined || value === null || value === "";
      return { path: key, message: f?.required && blank ? "This is required" : messageFor(f, i.message) };
    });
    throw new AppError("validation", "Some answers need attention", { errors });
  }
  return r.data;
}

const MESSAGES: Partial<Record<FormField["type"], string>> = {
  email: "Enter a valid email",
  date: "Enter a valid date",
  select: "Choose one of the options",
  number: "Enter a number",
};
const messageFor = (f: FormField | undefined, fallback: string) => (f && MESSAGES[f.type]) ?? fallback;

/**
 * A phone number in E.164, without a one-time code (FR-3.4): format and country checked here,
 * duplicates folded into one contact by the store. Numbers without a country code are read as local.
 */
export function normalisePhone(raw: string, country: CountryCode = "BD"): string {
  const p = parsePhoneNumberFromString(raw.trim(), country);
  if (!p || !p.isValid()) {
    throw new AppError("validation", "Check the mobile number", {
      errors: [{ path: "phone", message: "Enter a valid mobile number, e.g. 01712 345678 or +880 1712 345678" }],
    });
  }
  return p.number;
}
