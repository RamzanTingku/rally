import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatMoney, toMinor } from "@rally/shared";
import { api } from "./api";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { btn, field, input, primaryBtn } from "./ui";

const CATEGORIES = ["venue", "catering", "decor", "photo", "music", "transport", "printing", "other"] as const;
export type Vendor = {
  id: string;
  name: string;
  category: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  bookings: number;
  rating?: number | null;
  ratings?: number;
};
type Booking = {
  id: string;
  vendorId: string;
  vendorName: string;
  category: string;
  phone: string | null;
  service: string;
  amountMinor: number;
  status: string;
  quality?: number | null;
  onTime?: number | null;
  /** FR-7.3 */
  po?: string;
};

function useVendors() {
  const { session } = useSession();
  return useQuery({
    queryKey: ["vendors", session?.tenantId],
    queryFn: () => api<{ vendors: Vendor[] }>("/vendors", { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
}

/** Vendors (FR-7.1): the agency's caterers, decorators, photographers and the rest. */
export function VendorsPage() {
  const { t } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const vendors = useVendors();
  const [form, setForm] = useState({ name: "", category: "catering", phone: "", email: "" });
  const add = useMutation({
    mutationFn: () => api("/vendors", { token: session?.accessToken ?? "", body: form }),
    onSuccess: () => {
      setForm({ ...form, name: "", phone: "", email: "" });
      void qc.invalidateQueries({ queryKey: ["vendors"] });
    },
  });
  const cat = (c: string) => t(`vendor.cat.${c}` as MessageKey);
  return (
    <main className="r-page">
      <header>
        <div>
          <h1>{t("vendor.title")}</h1>
          <p className="r-sub">{t("vendor.sub")}</p>
        </div>
      </header>
      <form
        className="r-card"
        style={{ padding: 20, display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <label style={{ ...field, flex: "2 1 200px" }}>
          {t("vendor.name")}
          <input
            required
            maxLength={160}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            style={input}
          />
        </label>
        <label style={field}>
          {t("vendor.category")}
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} style={input}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {cat(c)}
              </option>
            ))}
          </select>
        </label>
        <label style={{ ...field, flex: "1 1 140px" }}>
          {t("vendor.phone")}
          <input
            inputMode="tel"
            maxLength={20}
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            style={input}
          />
        </label>
        <label style={{ ...field, flex: "1 1 180px" }}>
          {t("vendor.email")}
          <input
            type="email"
            maxLength={254}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            style={input}
          />
        </label>
        <button type="submit" style={primaryBtn} disabled={add.isPending}>
          {t("vendor.add")}
        </button>
      </form>
      {add.error && <p style={{ color: "#b3261e" }}>{add.error.message}</p>}
      <table className="r-card" style={{ width: "100%", borderCollapse: "collapse", marginTop: 16 }}>
        <tbody>
          {vendors.data?.vendors.map((v) => (
            <tr key={v.id} style={{ borderTop: "1px solid var(--color-line)" }}>
              <td style={{ padding: "14px 20px" }}>
                <b>{v.name}</b>
                <br />
                <small>{cat(v.category)}</small>
              </td>
              <td style={{ padding: "14px 20px" }}>{[v.phone, v.email].filter(Boolean).join(" · ") || "—"}</td>
              <td style={{ padding: "14px 20px", textAlign: "right" }}>
                {t("vendor.bookings").replace("{n}", String(v.bookings))}
              </td>
              <td
                style={{ padding: "14px 20px", textAlign: "right", whiteSpace: "nowrap" }}
                data-testid={`rating-${v.id}`}
              >
                {v.rating != null
                  ? `★ ${v.rating.toFixed(1)} · ${t("vendor.ratings").replace("{n}", String(v.ratings ?? 0))}`
                  : t("vendor.noRating")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}

/** Vendors booked for one event (FR-7.2), with the agreed prices and their total. */
export function EventVendors({ eventId, currency }: { eventId: string; currency: string }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const vendors = useVendors();
  const key = ["bookings", eventId];
  const bookings = useQuery({
    queryKey: key,
    queryFn: () => api<{ bookings: Booking[]; totalMinor: number }>(`/events/${eventId}/bookings`, { token }),
    enabled: Boolean(token),
  });
  const [form, setForm] = useState({ vendorId: "", service: "", amount: "" });
  const done = () => void qc.invalidateQueries({ queryKey: key });
  const book = useMutation({
    mutationFn: () =>
      api(`/events/${eventId}/bookings`, {
        token,
        body: { vendorId: form.vendorId, service: form.service, amountMinor: toMinor(form.amount || "0", currency) },
      }),
    onSuccess: () => {
      setForm({ vendorId: "", service: "", amount: "" });
      done();
    },
  });
  const change = useMutation({
    mutationFn: (v: { id: string; status: string }) =>
      api(`/bookings/${v.id}`, { token, method: "PUT", body: { status: v.status } }),
    onSuccess: done,
  });
  const rate = useMutation({
    mutationFn: (v: { id: string; quality: number; onTime: number }) =>
      api(`/bookings/${v.id}`, { token, method: "PUT", body: { quality: v.quality, onTime: v.onTime } }),
    onSuccess: () => {
      done();
      void qc.invalidateQueries({ queryKey: ["vendors"] });
    },
  });
  const money = (m: number) => formatMoney(m, currency, lang);
  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-vendors">
      <h2 id="ev-vendors" style={{ margin: "0 0 8px", fontSize: 17 }}>
        {t("vendor.forEvent")} · <span data-testid="vendor-total">{money(bookings.data?.totalMinor ?? 0)}</span>
      </h2>
      {bookings.data?.bookings.map((b) => (
        <div
          key={b.id}
          style={{
            display: "flex",
            gap: 10,
            alignItems: "center",
            padding: "5px 0",
            opacity: b.status === "cancelled" ? 0.5 : 1,
          }}
        >
          <span style={{ flex: 1 }}>
            {b.po && <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--color-muted)" }}>{b.po} · </span>}
            <b>{b.vendorName}</b> · {b.service}
            {b.phone ? <small> · {b.phone}</small> : null}
          </span>
          <span style={{ fontVariantNumeric: "tabular-nums" }}>{money(b.amountMinor)}</span>
          <select
            aria-label={`${t("vendor.status")}: ${b.vendorName}`}
            value={b.status}
            onChange={(e) => change.mutate({ id: b.id, status: e.target.value })}
            style={input}
          >
            {["requested", "confirmed", "cancelled"].map((s) => (
              <option key={s} value={s}>
                {t(`vendor.st.${s}` as MessageKey)}
              </option>
            ))}
          </select>
          {b.status === "confirmed" &&
            (["quality", "onTime"] as const).map((k) => (
              <select
                key={k}
                aria-label={`${t(`vendor.rate.${k}`)}: ${b.vendorName}`}
                title={t(`vendor.rate.${k}`)}
                value={b[k] ?? ""}
                onChange={(e) =>
                  rate.mutate({
                    id: b.id,
                    quality: k === "quality" ? Number(e.target.value) : (b.quality ?? Number(e.target.value)),
                    onTime: k === "onTime" ? Number(e.target.value) : (b.onTime ?? Number(e.target.value)),
                  })
                }
                style={input}
              >
                <option value="" disabled>
                  {t(`vendor.rate.${k}`)}
                </option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {`${t(`vendor.rate.${k}`)} ${"★".repeat(n)}`}
                  </option>
                ))}
              </select>
            ))}
        </div>
      ))}
      <form
        style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (form.vendorId && form.service.trim()) book.mutate();
        }}
      >
        <select
          aria-label={t("vendor.pick")}
          value={form.vendorId}
          onChange={(e) => setForm({ ...form, vendorId: e.target.value })}
          style={input}
        >
          <option value="">{t("vendor.pick")}</option>
          {vendors.data?.vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <input
          aria-label={t("vendor.service")}
          placeholder={t("vendor.service")}
          maxLength={200}
          value={form.service}
          onChange={(e) => setForm({ ...form, service: e.target.value })}
          style={{ ...input, flex: "1 1 180px" }}
        />
        <input
          aria-label={t("vendor.price")}
          placeholder={t("vendor.price")}
          inputMode="decimal"
          value={form.amount}
          onChange={(e) => setForm({ ...form, amount: e.target.value })}
          style={{ ...input, width: 130 }}
        />
        <button type="submit" style={btn} disabled={book.isPending}>
          {t("vendor.book")}
        </button>
      </form>
      {(book.error ?? change.error) && <p style={{ color: "#b3261e" }}>{(book.error ?? change.error)!.message}</p>}
    </section>
  );
}
