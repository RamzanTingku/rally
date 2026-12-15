import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, input, primaryBtn } from "./ui";

const RSVP = ["pending", "yes", "maybe", "no"] as const;
type Rsvp = (typeof RSVP)[number];
interface Guest {
  id: string;
  name: string;
  phone: string | null;
  group: string | null;
  plusOnes: number;
  rsvp: Rsvp;
  notes: string | null;
  token: string;
}
interface Counts {
  pending: number;
  yes: number;
  no: number;
  maybe: number;
  attending: number;
}
const PORTAL = ((import.meta.env.VITE_PORTAL_URL as string | undefined) ?? "http://localhost:3001").replace(/\/+$/, "");
const RSVP_COLOR: Record<Rsvp, string> = { pending: "#5d6b7a", yes: "#1e8e3e", maybe: "#a05a00", no: "#b3261e" };

/** Guests and RSVPs for one event (FR-6.6): groups, plus-ones, notes, each guest's own RSVP link, live counts. */
export function EventGuests({ eventId, eventName }: { eventId: string; eventName: string }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["guests", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<{ guests: Guest[]; counts: Counts }>(`/events/${eventId}/guests`, { token }),
    refetchInterval: 15_000,
    enabled: Boolean(token),
  });
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const [form, setForm] = useState({ name: "", phone: "", group: "" });
  const [paste, setPaste] = useState("");
  const [imported, setImported] = useState<number | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => api(`/events/${eventId}/guests`, { token, body: form }),
    onSuccess: () => {
      setForm({ ...form, name: "", phone: "" });
      done();
    },
  });
  const bulk = useMutation({
    mutationFn: () =>
      api<{ added: number }>(`/events/${eventId}/guests/import`, {
        token,
        body: { text: paste, group: form.group || null },
      }),
    onSuccess: (r) => {
      setImported(r.added);
      setPaste("");
      done();
    },
  });
  const change = useMutation({
    mutationFn: (v: { id: string; body: object }) => api(`/guests/${v.id}`, { token, method: "PUT", body: v.body }),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/guests/${id}`, { token, method: "DELETE" }),
    onSuccess: done,
  });
  const guests = list.data?.guests ?? [];
  const c = list.data?.counts;
  const groups = [...new Set(guests.map((g) => g.group ?? ""))];
  const link = (g: Guest) => `${PORTAL}/r/${g.token}`;
  const invite = (g: Guest) => t("guest.invite").replace("{event}", eventName).replace("{link}", link(g));
  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-guests">
      <h2 id="ev-guests" style={{ margin: "0 0 4px", fontSize: 17 }}>
        {t("guest.title")}
      </h2>
      {c && (
        <p style={{ margin: "0 0 10px", fontSize: 14 }} data-testid="guest-counts">
          <b>{t("guest.coming").replace("{n}", String(c.attending))}</b>
          {RSVP.map((r) => (
            <span key={r} style={{ marginLeft: 12, color: RSVP_COLOR[r] }}>
              {t(`guest.rsvp.${r}` as MessageKey)}: {c[r]}
            </span>
          ))}
        </p>
      )}
      {groups.map((grp) => (
        <div key={grp || "-"} style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 650, color: "var(--color-muted)", margin: "6px 0 2px" }}>
            {grp || t("guest.noGroup")}
          </div>
          {guests
            .filter((g) => (g.group ?? "") === grp)
            .map((g) => (
              <div
                key={g.id}
                style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "4px 0" }}
              >
                <span style={{ flex: "1 1 180px" }}>
                  <b>{g.name}</b>
                  {g.plusOnes > 0 ? ` +${g.plusOnes}` : ""}
                  {g.phone ? <small> · {g.phone}</small> : null}
                  {g.notes ? <small style={{ color: "var(--color-muted)" }}> · {g.notes}</small> : null}
                </span>
                <select
                  aria-label={`${t("guest.rsvp")}: ${g.name}`}
                  value={g.rsvp}
                  onChange={(e) => change.mutate({ id: g.id, body: { rsvp: e.target.value } })}
                  style={{ ...input, color: RSVP_COLOR[g.rsvp] }}
                >
                  {RSVP.map((r) => (
                    <option key={r} value={r}>
                      {t(`guest.rsvp.${r}` as MessageKey)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  style={btn}
                  onClick={() => {
                    void navigator.clipboard?.writeText(link(g)).then(() => setCopied(g.id));
                  }}
                >
                  {copied === g.id ? t("guest.copied") : t("guest.copy")}
                </button>
                {g.phone && (
                  <a
                    style={{ fontSize: 14 }}
                    target="_blank"
                    rel="noreferrer"
                    href={`https://wa.me/${g.phone.replace(/^0/, "880").replace(/\D/g, "")}?text=${encodeURIComponent(invite(g))}`}
                  >
                    {t("guest.whatsapp")}
                  </a>
                )}
                <button
                  type="button"
                  aria-label={`${t("guest.remove")}: ${g.name}`}
                  style={btn}
                  onClick={() => remove.mutate(g.id)}
                >
                  ✕
                </button>
              </div>
            ))}
        </div>
      ))}
      <form
        style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) add.mutate();
        }}
      >
        <input
          aria-label={t("guest.name")}
          placeholder={t("guest.name")}
          value={form.name}
          maxLength={120}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          style={input}
        />
        <input
          aria-label={t("guest.phone")}
          placeholder={t("guest.phone")}
          value={form.phone}
          maxLength={20}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
          style={input}
        />
        <input
          aria-label={t("guest.group")}
          placeholder={t("guest.group")}
          value={form.group}
          maxLength={60}
          onChange={(e) => setForm({ ...form, group: e.target.value })}
          style={input}
        />
        <button type="submit" style={primaryBtn} disabled={add.isPending}>
          {t("guest.add")}
        </button>
      </form>
      <details style={{ marginTop: 10 }}>
        <summary style={{ cursor: "pointer", fontSize: 14 }}>{t("guest.paste")}</summary>
        <p style={{ fontSize: 13, color: "var(--color-muted)", margin: "6px 0" }}>{t("guest.pasteHint")}</p>
        <textarea
          aria-label={t("guest.paste")}
          value={paste}
          rows={5}
          onChange={(e) => setPaste(e.target.value)}
          style={{ ...input, width: "100%", boxSizing: "border-box", fontFamily: "inherit" }}
        />
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 6 }}>
          <button type="button" style={btn} disabled={!paste.trim() || bulk.isPending} onClick={() => bulk.mutate()}>
            {t("guest.import")}
          </button>
          {imported !== null && <span role="status">{t("guest.imported").replace("{n}", String(imported))}</span>}
        </div>
      </details>
    </section>
  );
}
