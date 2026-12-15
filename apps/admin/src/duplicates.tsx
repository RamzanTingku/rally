import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { askYes } from "./question";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { btn } from "./ui";

interface Duplicate {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  stage: string;
  channel: string;
  createdAt: string;
  reason: "same-phone" | "same-email";
}

/** FR-3.14: other enquiries from the same person, which can be merged into this one with their whole timeline. */
export function Duplicates({ leadId }: { leadId: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["lead", leadId, "duplicates"],
    queryFn: () => api<{ duplicates: Duplicate[] }>(`/leads/${leadId}/duplicates`, { token }),
    enabled: Boolean(token),
  });
  const merge = useMutation({
    mutationFn: (from: string) => api(`/leads/${leadId}/merge`, { token, body: { from } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["lead"] });
      void qc.invalidateQueries({ queryKey: ["leads"] });
    },
  });
  const dups = list.data?.duplicates ?? [];
  if (dups.length === 0) return null;
  return (
    <section
      aria-labelledby="lead-dups"
      style={{ border: "1px solid #e0a800", borderRadius: 8, padding: "8px 10px", margin: "10px 0" }}
    >
      <h3 id="lead-dups" style={{ fontSize: 15, margin: "0 0 6px" }}>
        {t("dup.title").replace("{n}", String(dups.length))}
      </h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {dups.map((d) => (
          <li key={d.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 14 }}>
            <span style={{ flex: "1 1 180px" }}>
              <b>{d.name}</b> · {d.reason === "same-phone" ? d.phone : d.email} ·{" "}
              {new Date(d.createdAt).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", {
                day: "numeric",
                month: "short",
              })}{" "}
              <small style={{ color: "var(--color-muted)" }}>
                ({d.reason === "same-phone" ? t("dup.samePhone") : t("dup.sameEmail")})
              </small>
            </span>
            <button
              type="button"
              style={{ ...btn, minHeight: 28, padding: "2px 10px", fontSize: 13 }}
              disabled={merge.isPending}
              aria-label={`${t("dup.merge")}: ${d.name}`}
              onClick={async () => (await askYes(t("dup.ask").replace("{name}", d.name))) && merge.mutate(d.id)}
            >
              {t("dup.merge")}
            </button>
          </li>
        ))}
      </ul>
      {merge.isError && (
        <p role="alert" style={{ color: "#b3261e", fontSize: 13, margin: "6px 0 0" }}>
          {merge.error.message}
        </p>
      )}
    </section>
  );
}
