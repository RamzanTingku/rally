import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { backdrop, btn, panelBox } from "./ui";

interface Session {
  id: string;
  title: string;
  day: string;
  start: string;
  end: string;
  place: string | null;
  staff: string[];
}
interface Booking {
  id: string;
  vendorName: string;
  service: string;
  phone: string | null;
  status: string;
}
export interface RunSheetEvent {
  id: string;
  name: string;
  startDate: string | null;
  venue: string | null;
  clientName: string;
  clientPhone: string | null;
  guests: number;
}

/** FR-6.8: the day on paper. Sessions in time order with place and staff, then who to call. Never any money. */
export function RunSheetButton({ event }: { event: RunSheetEvent }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" style={btn} onClick={() => setOpen(true)}>
        🖨 {t("run.open")}
      </button>
      {/* Outside the app's own page, so that a long sheet prints on as many pages as it needs. */}
      {open && createPortal(<RunSheet event={event} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

const cell = { padding: "7px 10px 7px 0", verticalAlign: "top", textAlign: "left" } as const;

function RunSheet({ event: e, onClose }: { event: RunSheetEvent; onClose: () => void }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const agenda = useQuery({
    queryKey: ["agenda", e.id],
    queryFn: () => api<{ items: Session[] }>(`/events/${e.id}/agenda`, { token }),
  });
  const bookings = useQuery({
    queryKey: ["bookings", e.id],
    queryFn: () => api<{ bookings: Booking[] }>(`/events/${e.id}/bookings`, { token }),
  });
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<{ members: { userId: string; name: string }[] }>("/team", { token }),
  });
  useEffect(() => {
    const onKey = (k: KeyboardEvent) => k.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const sessions = [...(agenda.data?.items ?? [])].sort((a, b) =>
    `${a.day} ${a.start} ${a.end}`.localeCompare(`${b.day} ${b.start} ${b.end}`),
  );
  const days = [...new Set(sessions.map((s) => s.day))];
  const vendors = (bookings.data?.bookings ?? []).filter((b) => b.status !== "cancelled");
  const nameOf = (id: string) => team.data?.members.find((m) => m.userId === id)?.name ?? t("agenda.someone");
  const long = (d: string) =>
    new Date(`${d}T00:00:00`).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  const failed = agenda.error ?? bookings.error ?? team.error;
  const ready = agenda.data && bookings.data && team.data;
  return (
    <div data-print-root role="dialog" aria-modal="true" aria-label={t("run.title")} style={backdrop} onClick={onClose}>
      <div data-print style={{ ...panelBox, width: 760 }} onClick={(x) => x.stopPropagation()}>
        <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={btn} disabled={!ready} onClick={() => window.print()}>
            🖨 {t("inv.print")}
          </button>
          <button type="button" style={btn} onClick={onClose}>
            {t("plan.close")}
          </button>
        </div>
        <p style={{ margin: 0, color: "var(--color-muted)", fontSize: 13 }}>
          {session?.agency} · {t("run.title")}
        </p>
        <h2 style={{ margin: "2px 0 6px" }}>{e.name}</h2>
        <p style={{ margin: 0 }}>
          {e.startDate ? long(e.startDate) : t("ev.noDate")} · 📍 {e.venue ?? t("ev.noVenue")} · {e.guests}{" "}
          {t("inbox.guests")}
        </p>
        {failed ? (
          <p role="alert" style={{ color: "#b3261e" }}>
            {failed.message}
          </p>
        ) : !ready ? (
          <p>…</p>
        ) : (
          <>
            {days.length === 0 && <p>{t("run.empty")}</p>}
            {days.map((d) => (
              <table key={d} style={{ width: "100%", borderCollapse: "collapse", marginTop: 16, fontSize: 14 }}>
                <caption style={{ textAlign: "left", fontWeight: 700, fontSize: 16, paddingBottom: 4 }}>
                  {long(d)}
                </caption>
                <thead>
                  <tr style={{ borderBottom: "2px solid #222" }}>
                    <th style={{ ...cell, width: 110 }}>{t("run.time")}</th>
                    <th style={cell}>{t("agenda.session")}</th>
                    <th style={cell}>{t("run.place")}</th>
                    <th style={cell}>{t("run.staff")}</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions
                    .filter((s) => s.day === d)
                    .map((s) => (
                      <tr key={s.id} style={{ borderBottom: "1px solid #ccc", breakInside: "avoid" }}>
                        <td style={{ ...cell, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          {s.start}–{s.end}
                        </td>
                        <td style={{ ...cell, fontWeight: 600 }}>{s.title}</td>
                        <td style={cell}>{s.place ?? "—"}</td>
                        <td style={cell}>{s.staff.map(nameOf).join(", ") || "—"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            ))}
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 20, fontSize: 14 }}>
              <caption style={{ textAlign: "left", fontWeight: 700, fontSize: 16, paddingBottom: 4 }}>
                {t("run.contacts")}
              </caption>
              <tbody>
                {[
                  { id: "client", name: e.clientName, what: t("run.client"), phone: e.clientPhone },
                  ...vendors.map((v) => ({
                    id: v.id,
                    name: v.vendorName,
                    what: `${v.service}${v.status === "requested" ? ` (${t("run.unconfirmed")})` : ""}`,
                    phone: v.phone,
                  })),
                ].map((c) => (
                  <tr key={c.id} style={{ borderBottom: "1px solid #ccc", breakInside: "avoid" }}>
                    <td style={{ ...cell, fontWeight: 600 }}>{c.name}</td>
                    <td style={cell}>{c.what}</td>
                    <td style={{ ...cell, fontVariantNumeric: "tabular-nums" }}>{c.phone ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
