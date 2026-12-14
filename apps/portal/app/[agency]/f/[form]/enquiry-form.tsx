"use client";
import { useActionState } from "react";
import type { PublicForm, SubmitResult } from "../../../../lib/forms";
import { submitForm } from "./actions";

interface Props {
  tenantId: string;
  formSlug: string;
  form: PublicForm;
  lang: "en" | "bn";
  prefill: Record<string, string>;
  startedAt: number;
  text: { send: string; sending: string; sent: string; sentBody: string };
}

export function EnquiryForm({ tenantId, formSlug, form, lang, prefill, startedAt, text }: Props) {
  const action = submitForm.bind(null, { tenantId, form: formSlug, keys: form.fields.map((f) => f.key), lang });
  const [state, run, pending] = useActionState<SubmitResult, FormData>(action, { status: "idle" });

  if (state.status === "sent") {
    return (
      <div role="status" style={{ ...box, background: "#e6f4ea", color: "#1e5b2e" }}>
        <strong style={{ display: "block", fontSize: 20, marginBottom: 6 }}>{text.sent}</strong>
        {text.sentBody}
      </div>
    );
  }
  const err = state.status === "error" ? state : null;
  return (
    // A new key after each answer re-creates the fields with what was typed, after React's form reset.
    <form
      key={err ? JSON.stringify(err.values) : "new"}
      action={run}
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
      noValidate
    >
      {err && Object.keys(err.fields).length === 0 && (
        <div role="alert" style={{ ...box, background: "#fdecea", color: "#8a1c12" }}>
          {err.message}
        </div>
      )}
      {form.fields.map((f) => {
        const id = `q_${f.key}`;
        const problem = err?.fields[f.key];
        const common = {
          id,
          name: f.key,
          required: f.required,
          defaultValue: err?.values?.[f.key] ?? prefill[f.key] ?? "",
          "aria-invalid": problem ? true : undefined,
          "aria-describedby": problem ? `${id}_err` : undefined,
          style: { ...input, ...(problem ? { borderColor: "#c0392b" } : {}) },
        } as const;
        return (
          <label key={f.key} htmlFor={id} style={label}>
            <span>
              {f.label[lang]}
              {f.required && <span aria-hidden="true"> *</span>}
            </span>
            {f.type === "select" ? (
              <select {...common}>
                <option value="">—</option>
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label[lang]}
                  </option>
                ))}
              </select>
            ) : f.type === "textarea" ? (
              <textarea {...common} rows={4} style={{ ...common.style, height: "auto", padding: 12 }} />
            ) : (
              <input
                {...common}
                type={f.type === "number" ? "number" : f.type}
                inputMode={f.type === "tel" ? "tel" : f.type === "number" ? "numeric" : undefined}
                autoComplete={
                  f.key === "name" ? "name" : f.type === "tel" ? "tel" : f.type === "email" ? "email" : "off"
                }
              />
            )}
            {problem && (
              <span id={`${id}_err`} style={{ color: "#c0392b", fontWeight: 400 }}>
                {problem}
              </span>
            )}
          </label>
        );
      })}
      {/* Bots fill every field; people never see this one (FR-3.6). */}
      <div aria-hidden="true" style={{ position: "absolute", left: -10000, width: 1, height: 1, overflow: "hidden" }}>
        <label>
          Website <input name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
        <input type="hidden" name="started" value={startedAt} />
      </div>
      {["source", "medium", "campaign"].map((k) =>
        prefill[`utm_${k}`] ? <input key={k} type="hidden" name={`utm_${k}`} value={prefill[`utm_${k}`]} /> : null,
      )}
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15 }}>
        <input type="checkbox" name="consent" style={{ width: 22, height: 22, marginTop: 2 }} />
        <span>
          {form.consentText[lang]}
          {err?.fields.consent && <span style={{ display: "block", color: "#c0392b" }}>{err.fields.consent}</span>}
        </span>
      </label>
      <button type="submit" disabled={pending} style={{ ...button, opacity: pending ? 0.7 : 1 }}>
        {pending ? text.sending : text.send}
      </button>
    </form>
  );
}

const box = { padding: 16, borderRadius: 10, fontSize: 16 } as const;
const label = { display: "flex", flexDirection: "column", gap: 6, fontWeight: 600, fontSize: 15 } as const;
const input = {
  height: 48,
  padding: "0 12px",
  border: "1.5px solid #d8d5cc",
  borderRadius: 10,
  font: "inherit",
  fontSize: 16,
  fontWeight: 400,
  background: "#fff",
  width: "100%",
  boxSizing: "border-box",
} as const;
const button = {
  height: 52,
  background: "var(--color-brand, var(--color-blue, #1f4fd1))",
  color: "var(--color-on-brand, #fff)",
  border: 0,
  borderRadius: 10,
  font: "inherit",
  fontWeight: 600,
  fontSize: 17,
  cursor: "pointer",
} as const;
