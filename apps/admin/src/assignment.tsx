import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { field, input, primaryBtn } from "./ui";

type Mode = "off" | "round-robin" | "by-form";
interface Rules {
  mode: Mode;
  members: string[];
  byForm: Record<string, string>;
}
interface Person {
  userId: string;
  name: string;
  suspended?: boolean;
}

/**
 * Settings → who gets new enquiries (FR-3.15): off, people taking turns, or a person per form with the
 * rest taking turns. The person who gets one is emailed. Owners change it; others see it.
 */
export function AssignmentSettings({ people, owner }: { people: Person[]; owner: boolean }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const saved = useQuery({
    queryKey: ["assignment-rules"],
    queryFn: () => api<Rules>("/leads/assignment-rules", { token }),
    enabled: Boolean(token),
  });
  const forms = useQuery({
    queryKey: ["forms", session?.tenantId],
    queryFn: () => api<{ forms: { id: string; title: string }[] }>("/forms", { token }),
    enabled: Boolean(token),
  });
  const [r, setR] = useState<Rules>({ mode: "off", members: [], byForm: {} });
  useEffect(() => {
    if (saved.data) setR(saved.data);
  }, [saved.data]);
  const save = useMutation({
    mutationFn: () => api<Rules>("/leads/assignment-rules", { token, method: "PUT", body: r }),
    onSuccess: (rules) => qc.setQueryData(["assignment-rules"], rules),
  });
  const active = people.filter((p) => !p.suspended);
  const toggle = (id: string) =>
    setR({ ...r, members: r.members.includes(id) ? r.members.filter((m) => m !== id) : [...r.members, id] });

  return (
    <section className="r-card" style={{ padding: 16, display: "grid", gap: 12 }} aria-labelledby="set-assign">
      <h2 id="set-assign" style={{ margin: 0, fontSize: 18 }}>
        {t("assign.title")}
      </h2>
      <p style={{ margin: 0, fontSize: 14, color: "var(--color-muted)" }}>{t("assign.help")}</p>
      <form
        style={{ display: "grid", gap: 10, maxWidth: 560 }}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!owner} style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 10 }}>
          <label style={field}>
            {t("assign.mode")}
            <select value={r.mode} onChange={(e) => setR({ ...r, mode: e.target.value as Mode })} style={input}>
              <option value="off">{t("assign.off")}</option>
              <option value="round-robin">{t("assign.roundRobin")}</option>
              <option value="by-form">{t("assign.byForm")}</option>
            </select>
          </label>
          {r.mode === "by-form" &&
            forms.data?.forms.map((f) => (
              <label key={f.id} style={field}>
                {f.title}
                <select
                  value={r.byForm[f.id] ?? ""}
                  onChange={(e) => {
                    const byForm = { ...r.byForm };
                    if (e.target.value) byForm[f.id] = e.target.value;
                    else delete byForm[f.id];
                    setR({ ...r, byForm });
                  }}
                  style={input}
                >
                  <option value="">{t("assign.turns")}</option>
                  {active.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          {r.mode !== "off" && (
            <div role="group" aria-label={t("assign.who")} style={{ display: "grid", gap: 4 }}>
              <span style={{ fontSize: 14 }}>{t("assign.who")}</span>
              {active.map((p) => (
                <label key={p.userId} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
                  <input type="checkbox" checked={r.members.includes(p.userId)} onChange={() => toggle(p.userId)} />
                  {p.name}
                </label>
              ))}
            </div>
          )}
          {owner && (
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <button type="submit" style={primaryBtn} disabled={save.isPending}>
                {t("assign.save")}
              </button>
              {save.isSuccess && <span role="status">{t("assign.saved")}</span>}
            </div>
          )}
        </fieldset>
      </form>
      {save.error && <p style={{ color: "#b3261e", margin: 0 }}>{save.error.message}</p>}
    </section>
  );
}
