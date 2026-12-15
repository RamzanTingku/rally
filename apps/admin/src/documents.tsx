import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { askYes } from "./question";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { btn } from "./ui";

interface Doc {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  sharedWithClient: boolean;
  sharedBookingIds: string[];
  createdAt: string;
}
interface Ticket {
  key: string;
  url: string;
  method: "PUT";
  headers: Record<string, string>;
}
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const MAX = 20 * 1024 * 1024;

/**
 * Event documents (FR-6.5): contracts, designs and menus. The file goes straight to storage with a signed
 * URL; Rally then records it. Ticks choose whether the client and each booked vendor may see it.
 */
export function EventDocuments({ eventId }: { eventId: string }) {
  const { t, lang } = useI18n();
  const locale = lang === "bn" ? "bn-BD" : "en-GB";
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["documents", eventId];
  const docs = useQuery({
    queryKey: key,
    queryFn: () => api<{ documents: Doc[] }>(`/events/${eventId}/documents`, { token }),
    enabled: Boolean(token),
  });
  const bookings = useQuery({
    queryKey: ["bookings", eventId],
    queryFn: () =>
      api<{ bookings: { id: string; vendorName: string; service: string }[] }>(`/events/${eventId}/bookings`, {
        token,
      }),
    enabled: Boolean(token),
  });
  const [problem, setProblem] = useState("");
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const body = { name: file.name.slice(0, 160), contentType: file.type, size: file.size };
      const ticket = await api<Ticket>(`/events/${eventId}/documents/uploads`, { token, body });
      const put = await fetch(ticket.url, { method: "PUT", headers: ticket.headers, body: file });
      if (!put.ok) throw new Error(t("docs.uploadFailed"));
      await api(`/events/${eventId}/documents`, { token, body: { ...body, key: ticket.key } });
    },
    onSuccess: done,
  });
  const change = useMutation({
    mutationFn: (v: { id: string; body: object }) =>
      api(`/events/${eventId}/documents/${v.id}`, { token, method: "PATCH", body: v.body }),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/events/${eventId}/documents/${id}`, { token, method: "DELETE" }),
    onSuccess: done,
  });
  const open = async (id: string) => {
    const { url } = await api<{ url: string }>(`/events/${eventId}/documents/${id}/download`, { token });
    window.open(url, "_blank", "noopener");
  };
  const error = problem || (upload.error ?? change.error ?? remove.error)?.message;
  const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-docs">
      <h2 id="ev-docs" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("docs.title")}
      </h2>
      <p style={{ margin: "0 0 10px", fontSize: 14, color: "var(--color-muted)" }}>{t("docs.help")}</p>
      <label style={{ ...btn, display: "inline-block", cursor: "pointer" }}>
        {upload.isPending ? t("docs.uploading") : t("docs.add")}
        <input
          type="file"
          accept={ACCEPT}
          hidden
          disabled={upload.isPending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            setProblem("");
            if (!file) return;
            if (!ACCEPT.split(",").includes(file.type)) return setProblem(t("docs.badType"));
            if (file.size > MAX) return setProblem(t("docs.tooBig"));
            upload.mutate(file);
          }}
        />
      </label>
      {error && <p style={{ color: "#b3261e" }}>{error}</p>}
      {docs.data && !docs.data.documents.length && <p style={{ fontSize: 14 }}>{t("docs.none")}</p>}
      <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "grid", gap: 10 }}>
        {docs.data?.documents.map((d) => (
          <li key={d.id} style={{ borderTop: "1px solid var(--color-line)", paddingTop: 10 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => void open(d.id)}
                style={{ ...btn, minHeight: 28, padding: "2px 8px" }}
              >
                📄 {d.name}
              </button>
              <small>
                {size(d.sizeBytes)} · {new Date(d.createdAt).toLocaleDateString(locale, { dateStyle: "medium" })}
              </small>
              <button
                type="button"
                style={{ ...btn, marginLeft: "auto", padding: "2px 8px" }}
                aria-label={`${t("docs.remove")}: ${d.name}`}
                onClick={async () => {
                  if (await askYes(t("docs.removeAsk").replace("{name}", d.name))) remove.mutate(d.id);
                }}
              >
                {t("docs.remove")}
              </button>
            </div>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 14, marginTop: 6 }}>
              <span>{t("docs.sharedWith")}</span>
              <label>
                <input
                  type="checkbox"
                  checked={d.sharedWithClient}
                  onChange={(e) => change.mutate({ id: d.id, body: { sharedWithClient: e.target.checked } })}
                />{" "}
                {t("docs.client")}
              </label>
              {bookings.data?.bookings.map((b) => (
                <label key={b.id}>
                  <input
                    type="checkbox"
                    checked={d.sharedBookingIds.includes(b.id)}
                    onChange={(e) =>
                      change.mutate({
                        id: d.id,
                        body: {
                          sharedBookingIds: e.target.checked
                            ? [...d.sharedBookingIds, b.id]
                            : d.sharedBookingIds.filter((x) => x !== b.id),
                        },
                      })
                    }
                  />{" "}
                  {b.vendorName} ({b.service})
                </label>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
