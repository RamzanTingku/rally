import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { AssignmentSettings } from "./assignment";
import { AuditLog } from "./audit";
import { BrandingSettings } from "./branding";
import { askYes } from "./question";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, field, input, primaryBtn } from "./ui";

const ROLES = ["owner", "planner", "finance"] as const;
/** What an owner can pick for a member: one role, or planner and finance together (FR-2.10). */
const ROLE_CHOICES = ["owner", "planner", "finance", "planner+finance"] as const;
type Team = {
  myRole: string;
  members: {
    userId: string;
    name: string;
    email: string;
    role: string;
    /** Every role, main first (FR-2.10); older APIs send only role. */
    roles?: string[];
    you: boolean;
    suspended?: boolean;
  }[];
  invites: { id: string; email: string; role: string; expiresAt: string }[];
};

/** Settings → Team (FR-2.4): who is in the agency, their roles, and invitations by email. */
export function TeamPage() {
  const { t, lang } = useI18n();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: () => api<Team>("/team", { token }), enabled: Boolean(token) });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("planner");
  const done = () => void qc.invalidateQueries({ queryKey: ["team"] });
  const invite = useMutation({
    mutationFn: () => api("/team/invites", { token, body: { email, role } }),
    onSuccess: () => {
      setEmail("");
      done();
    },
  });
  const change = useMutation({
    mutationFn: (v: { method: "PUT" | "DELETE" | "POST"; path: string; body?: object }) =>
      api(v.path, { token, method: v.method, ...(v.body ? { body: v.body } : {}) }),
    onSuccess: done,
  });
  const roleName = (r: string) => t(`team.role.${r}` as MessageKey);
  const owner = team.data?.myRole === "owner";
  const error = invite.error ?? change.error;
  return (
    <main className="r-page">
      <header>
        <div>
          <h1>{t("team.title")}</h1>
          <p className="r-sub">{t("team.sub")}</p>
        </div>
      </header>
      {owner && (
        <form
          className="r-card"
          style={{ padding: 20, display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            invite.mutate();
          }}
        >
          <label style={{ ...field, flex: "1 1 240px" }}>
            {t("team.email")}
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} style={input} />
          </label>
          <label style={field}>
            {t("team.role")}
            <select value={role} onChange={(e) => setRole(e.target.value)} style={input}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleName(r)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" style={primaryBtn} disabled={invite.isPending}>
            {t("team.invite")}
          </button>
        </form>
      )}
      {error && <p style={{ color: "#b3261e" }}>{error.message}</p>}
      <table className="r-card" style={{ width: "100%", borderCollapse: "collapse", marginTop: 16 }}>
        <tbody>
          {team.data?.members.map((m) => (
            <tr key={m.userId} style={{ borderTop: "1px solid var(--color-line)" }}>
              <td style={{ padding: "14px 20px" }}>
                <b>{m.name}</b> {m.you && `(${t("team.you")})`}{" "}
                {m.suspended && (
                  <span
                    style={{
                      fontSize: 12,
                      padding: "1px 8px",
                      borderRadius: 999,
                      background: "#fdecea",
                      color: "#8c1d18",
                    }}
                  >
                    {t("team.suspended")}
                  </span>
                )}
                <br />
                <small>{m.email}</small>
              </td>
              <td style={{ padding: "14px 20px" }}>
                {owner && !m.you ? (
                  <select
                    aria-label={`${t("team.role")}: ${m.name}`}
                    value={(m.roles ?? [m.role]).join("+")}
                    onChange={(e) =>
                      change.mutate({
                        method: "PUT",
                        path: `/team/members/${m.userId}`,
                        body: { roles: e.target.value.split("+") },
                      })
                    }
                    style={input}
                  >
                    {ROLE_CHOICES.map((r) => (
                      <option key={r} value={r}>
                        {r.split("+").map(roleName).join(" + ")}
                      </option>
                    ))}
                  </select>
                ) : (
                  (m.roles ?? [m.role]).map(roleName).join(" + ")
                )}
              </td>
              <td style={{ padding: "14px 20px", textAlign: "right" }}>
                {owner && !m.you && (
                  <button
                    type="button"
                    style={{ ...btn, marginRight: 8 }}
                    onClick={async () => {
                      if (m.suspended) change.mutate({ method: "POST", path: `/team/members/${m.userId}/resume` });
                      else if (await askYes(t("team.suspendAsk").replace("{name}", m.name)))
                        change.mutate({ method: "POST", path: `/team/members/${m.userId}/suspend` });
                    }}
                  >
                    {m.suspended ? t("team.resume") : t("team.suspend")}
                  </button>
                )}
                {owner && !m.you && (
                  <button
                    type="button"
                    style={btn}
                    onClick={async () => {
                      if (await askYes(t("team.removeAsk").replace("{name}", m.name)))
                        change.mutate({ method: "DELETE", path: `/team/members/${m.userId}` });
                    }}
                  >
                    {t("team.remove")}
                  </button>
                )}
              </td>
            </tr>
          ))}
          {team.data?.invites.map((i) => (
            <tr key={i.id} style={{ borderTop: "1px solid var(--color-line)", color: "var(--color-muted)" }}>
              <td style={{ padding: "14px 20px" }}>
                {i.email}
                <br />
                <small>
                  {t("team.pending").replace(
                    "{date}",
                    new Date(i.expiresAt).toLocaleDateString(locale, { dateStyle: "medium" }),
                  )}
                </small>
              </td>
              <td style={{ padding: "14px 20px" }}>{roleName(i.role)}</td>
              <td style={{ padding: "14px 20px", textAlign: "right" }}>
                {owner && (
                  <button
                    type="button"
                    style={btn}
                    onClick={() => change.mutate({ method: "DELETE", path: `/team/invites/${i.id}` })}
                  >
                    {t("team.cancel")}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {team.data && <AssignmentSettings people={team.data.members} owner={owner} />}
      <BrandingSettings />
      {(team.data?.myRole === "owner" || team.data?.myRole === "finance") && (
        <AuditLog role={team.data.myRole} people={team.data.members.map((m) => ({ userId: m.userId, name: m.name }))} />
      )}
    </main>
  );
}
