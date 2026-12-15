import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatMoney, toMinor } from "@rally/shared";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, input, primaryBtn } from "./ui";

interface TicketType {
  id: string;
  name: string;
  priceMinor: number;
  currency: string;
  quantity: number;
  sold: number;
  held: number;
  available: number;
  salesStart: string | null;
  salesEnd: string | null;
  perOrderLimit: number;
  state: "on-sale" | "not-yet" | "ended" | "sold-out";
}
const STATE_COLOR = { "on-sale": "#1e8e3e", "not-yet": "#5d6b7a", ended: "#5d6b7a", "sold-out": "#b3261e" } as const;
/** datetime-local value (Dhaka time) to ISO with offset, and back */
const toIso = (local: string) => (local ? `${local}:00+06:00` : null);
const toLocal = (iso: string | null) =>
  iso ? new Date(new Date(iso).getTime() + 6 * 3_600_000).toISOString().slice(0, 16) : "";

/** Ticket types for an event (FR-6.7): free or paid, quantity, sales window and limit per order. */
export function EventTickets({ eventId, currency }: { eventId: string; currency: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["ticket-types", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<{ ticketTypes: TicketType[] }>(`/events/${eventId}/ticket-types`, { token }),
    enabled: Boolean(token),
  });
  const blank = { name: "", price: "0", quantity: "100", start: "", end: "", limit: "10" };
  const [f, setF] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const body = () => ({
    name: f.name.trim(),
    priceMinor: toMinor(f.price || "0", currency) ?? 0,
    quantity: Number(f.quantity),
    salesStart: toIso(f.start),
    salesEnd: toIso(f.end),
    perOrderLimit: Number(f.limit),
  });
  const save = useMutation({
    mutationFn: () =>
      editing
        ? api(`/ticket-types/${editing}`, { token, method: "PUT", body: body() })
        : api(`/events/${eventId}/ticket-types`, { token, body: body() }),
    onSuccess: () => {
      setF(blank);
      setEditing(null);
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/ticket-types/${id}`, { token, method: "DELETE" }),
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const types = list.data?.ticketTypes ?? [];
  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang === "bn" ? "bn-BD" : "en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Dhaka",
    });

  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-tickets">
      <h2 id="ev-tickets" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("tix.title")}
      </h2>
      {types.length === 0 && <p style={{ margin: "0 0 8px", fontSize: 14 }}>{t("tix.none")}</p>}
      <div style={{ display: "grid", gap: 8 }}>
        {types.map((x) => (
          <div
            key={x.id}
            data-testid={`tix-${x.id}`}
            style={{ border: "1px solid #e4e1d8", borderRadius: 8, padding: "8px 10px", display: "grid", gap: 4 }}
          >
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline" }}>
              <b style={{ flex: "1 1 160px" }}>{x.name}</b>
              <span>{x.priceMinor === 0 ? t("tix.free") : formatMoney(x.priceMinor, x.currency, lang)}</span>
              <b style={{ color: STATE_COLOR[x.state], fontSize: 13 }}>{t(`tix.st.${x.state}` as MessageKey)}</b>
            </div>
            <div
              role="meter"
              aria-label={t("tix.sold")}
              aria-valuenow={x.sold + x.held}
              aria-valuemin={0}
              aria-valuemax={x.quantity}
              style={{ height: 6, background: "#eeebe3", borderRadius: 3, overflow: "hidden" }}
            >
              <div
                style={{
                  width: `${Math.min(100, ((x.sold + x.held) / x.quantity) * 100)}%`,
                  height: "100%",
                  background: x.state === "sold-out" ? "#b3261e" : "#2f5fe0",
                }}
              />
            </div>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 13, color: "var(--color-muted)" }}>
              <span>
                {t("tix.count")
                  .replace("{sold}", String(x.sold))
                  .replace("{held}", String(x.held))
                  .replace("{qty}", String(x.quantity))}
              </span>
              <span>{t("tix.limit").replace("{n}", String(x.perOrderLimit))}</span>
              {x.salesStart && <span>{t("tix.from").replace("{when}", when(x.salesStart))}</span>}
              {x.salesEnd && <span>{t("tix.until").replace("{when}", when(x.salesEnd))}</span>}
              <button
                type="button"
                style={{ ...btn, minHeight: 28, padding: "1px 8px", fontSize: 12 }}
                onClick={() => {
                  setEditing(x.id);
                  setF({
                    name: x.name,
                    price: String(x.priceMinor / 100),
                    quantity: String(x.quantity),
                    start: toLocal(x.salesStart),
                    end: toLocal(x.salesEnd),
                    limit: String(x.perOrderLimit),
                  });
                }}
              >
                {t("tix.edit")}
              </button>
              {x.sold + x.held === 0 && (
                <button
                  type="button"
                  aria-label={`${t("tix.remove")}: ${x.name}`}
                  style={{ ...btn, minHeight: 28, padding: "1px 8px", fontSize: 12 }}
                  onClick={() => remove.mutate(x.id)}
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <form
        style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (f.name.trim() && Number(f.quantity) > 0) save.mutate();
        }}
      >
        <input
          aria-label={t("tix.name")}
          placeholder={t("tix.name")}
          value={f.name}
          maxLength={80}
          onChange={(e) => setF({ ...f, name: e.target.value })}
          style={input}
        />
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("tix.price")}
          <input
            inputMode="decimal"
            value={f.price}
            onChange={(e) => setF({ ...f, price: e.target.value })}
            style={{ ...input, width: 100 }}
          />
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("tix.quantity")}
          <input
            type="number"
            min={1}
            value={f.quantity}
            onChange={(e) => setF({ ...f, quantity: e.target.value })}
            style={{ ...input, width: 90 }}
          />
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("tix.salesStart")}
          <input
            type="datetime-local"
            value={f.start}
            onChange={(e) => setF({ ...f, start: e.target.value })}
            style={input}
          />
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("tix.salesEnd")}
          <input
            type="datetime-local"
            value={f.end}
            onChange={(e) => setF({ ...f, end: e.target.value })}
            style={input}
          />
        </label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          {t("tix.perOrder")}
          <input
            type="number"
            min={1}
            max={100}
            value={f.limit}
            onChange={(e) => setF({ ...f, limit: e.target.value })}
            style={{ ...input, width: 70 }}
          />
        </label>
        <button type="submit" style={primaryBtn} disabled={save.isPending}>
          {editing ? t("tix.save") : t("tix.add")}
        </button>
        {editing && (
          <button
            type="button"
            style={btn}
            onClick={() => {
              setEditing(null);
              setF(blank);
            }}
          >
            {t("tix.cancel")}
          </button>
        )}
        {(save.isError || remove.isError) && (
          <span role="alert" style={{ color: "#b3261e", fontSize: 13 }}>
            {(save.error ?? remove.error)?.message}
          </span>
        )}
      </form>
    </section>
  );
}
