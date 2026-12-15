import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { formatMoney, fromMinor, LINE_UNITS, percentOf, toMinor, type LineUnit } from "@rally/shared";
import { api, ApiError } from "./api";
import { useAgency } from "./agency";
import { useI18n, type MessageKey } from "./i18n";
import { useSession } from "./session";
import { backdrop, btn, field, input, panelBox, primaryBtn } from "./ui";

export interface CatalogItem {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: LineUnit;
  currency: string;
  priceMinor: number;
  costMinor: number;
  vendorName: string | null;
  archived: boolean;
}
export interface CatalogPackage {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  currency: string;
  parts: { itemId: string; name: string; unit: LineUnit; qtyMilli: number; priceMinor: number; costMinor: number }[];
  fixedPriceMinor: number;
  fixedCostMinor: number;
  perGuestPriceMinor: number;
  perGuestCostMinor: number;
  archived: boolean;
}
export interface Catalog {
  items: CatalogItem[];
  packages: CatalogPackage[];
}

/** Margin as a share of the sell price, e.g. "27.5%"; blank when there's no price. */
export function marginText(price: number, cost: number): string {
  if (price <= 0) return "—";
  return `${(Math.round(((price - cost) * 1000) / price) / 10).toFixed(1)}%`;
}

export function useCatalog(archived = false, q = "") {
  const { session } = useSession();
  const params = new URLSearchParams();
  if (archived) params.set("archived", "true");
  if (q.trim()) params.set("q", q.trim());
  const qs = params.size ? `?${params}` : "";
  return useQuery({
    queryKey: ["catalog", session?.tenantId, qs],
    queryFn: () => api<Catalog>(`/catalog${qs}`, { token: session?.accessToken ?? "" }),
    enabled: Boolean(session?.accessToken),
  });
}

/** FR-4.2: the things an agency sells, with price, cost and margin; packages bundle items. */
export function CataloguePage() {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | "new" | null>(null);
  const [editingPkg, setEditingPkg] = useState<CatalogPackage | "new" | null>(null);
  const catalog = useCatalog(showArchived, q);
  const archive = useMutation({
    mutationFn: (v: { id: string; archived: boolean }) =>
      api(`/catalog/${v.id}/archived`, {
        method: "PUT",
        body: { archived: v.archived },
        token: session?.accessToken ?? "",
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["catalog"] }),
  });
  const money = (m: number, c: string) => formatMoney(m, c, lang);
  const unit = (u: LineUnit) => t(`unit.${u}` as MessageKey);

  return (
    <main className="r-page">
      <header>
        <div>
          <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("nav.catalogue")}</h1>
          <p className="r-sub">{t("cat.lead")}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" style={btn} onClick={() => setEditingPkg("new")}>
            {t("cat.addPackage")}
          </button>
          <button type="button" style={primaryBtn} onClick={() => setEditing("new")}>
            {t("cat.addItem")}
          </button>
        </div>
      </header>

      <div style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <input
          type="search"
          aria-label={t("cat.search")}
          placeholder={t("cat.search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ ...input, minWidth: 280 }}
        />
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 14 }}>
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          {t("cat.showArchived")}
        </label>
      </div>

      {catalog.data && catalog.data.items.length === 0 && catalog.data.packages.length === 0 && (
        <p className="r-card" style={{ padding: 20, color: "var(--color-muted)" }}>
          {t("cat.empty")}
        </p>
      )}

      {catalog.data && catalog.data.items.length > 0 && (
        <div className="r-card" style={{ overflowX: "auto", marginBottom: 24 }}>
          <table className="r-table" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th style={th}>{t("cat.item")}</th>
                <th style={th}>{t("cat.unit")}</th>
                <th style={{ ...th, textAlign: "right" }}>{t("cat.price")}</th>
                <th style={{ ...th, textAlign: "right" }}>{t("cat.cost")}</th>
                <th style={{ ...th, textAlign: "right" }}>{t("cat.margin")}</th>
                <th style={th} />
              </tr>
            </thead>
            <tbody>
              {catalog.data.items.map((i) => (
                <tr key={i.id} style={i.archived ? { opacity: 0.55 } : undefined}>
                  <td style={td}>
                    <div style={{ fontWeight: 650 }}>{i.name}</div>
                    <div style={{ fontSize: 13, color: "var(--color-muted)" }}>
                      {[i.category, i.vendorName].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{unit(i.unit)}</td>
                  <td style={num} data-label={t("cat.price")}>
                    {money(i.priceMinor, i.currency)}
                  </td>
                  <td style={{ ...num, color: "var(--color-muted)" }} data-label={t("cat.cost")}>
                    {money(i.costMinor, i.currency)}
                  </td>
                  <td style={num} data-label={t("cat.margin")}>
                    {marginText(i.priceMinor, i.costMinor)}
                  </td>
                  <td style={{ ...td, whiteSpace: "nowrap", textAlign: "right" }}>
                    <button type="button" style={btn} onClick={() => setEditing(i)}>
                      {t("cat.edit")}
                    </button>{" "}
                    <button
                      type="button"
                      style={btn}
                      onClick={() => archive.mutate({ id: i.id, archived: !i.archived })}
                    >
                      {i.archived ? t("cat.restore") : t("cat.archive")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {catalog.data && catalog.data.packages.length > 0 && (
        <>
          <h2 style={{ fontFamily: "var(--font-heading)", fontSize: 18 }}>{t("cat.packages")}</h2>
          <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {catalog.data.packages.map((p) => (
              <article key={p.id} className="r-card" style={{ padding: 20, opacity: p.archived ? 0.55 : 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 16 }}>{p.name}</h3>
                  {p.category && <span style={{ fontSize: 12, color: "var(--color-muted)" }}>{p.category}</span>}
                </div>
                <p style={{ margin: "8px 0", fontWeight: 650 }}>{packagePrice(p, money, t)}</p>
                <ul style={{ margin: "0 0 12px", paddingLeft: 18, fontSize: 14, color: "var(--color-muted)" }}>
                  {p.parts.map((x) => (
                    <li key={x.itemId}>
                      {x.name}
                      {x.unit !== "per_guest" && x.qtyMilli !== 1000 ? ` × ${x.qtyMilli / 1000}` : ""} ({unit(x.unit)})
                    </li>
                  ))}
                </ul>
                <div style={{ fontSize: 13, marginBottom: 12 }}>
                  {t("cat.margin")}:{" "}
                  {marginText(
                    p.fixedPriceMinor + p.perGuestPriceMinor * 100,
                    p.fixedCostMinor + p.perGuestCostMinor * 100,
                  )}{" "}
                  <span style={{ color: "var(--color-muted)" }}>{t("cat.at100")}</span>
                </div>
                <button type="button" style={btn} onClick={() => setEditingPkg(p)}>
                  {t("cat.edit")}
                </button>{" "}
                <button type="button" style={btn} onClick={() => archive.mutate({ id: p.id, archived: !p.archived })}>
                  {p.archived ? t("cat.restore") : t("cat.archive")}
                </button>
              </article>
            ))}
          </div>
        </>
      )}

      {editing && <ItemDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {editingPkg && (
        <PackageDialog pkg={editingPkg === "new" ? null : editingPkg} onClose={() => setEditingPkg(null)} />
      )}
    </main>
  );
}

export function packagePrice(
  p: Pick<CatalogPackage, "fixedPriceMinor" | "perGuestPriceMinor" | "currency">,
  money: (m: number, c: string) => string,
  t: (k: MessageKey) => string,
): string {
  const parts: string[] = [];
  if (p.fixedPriceMinor) parts.push(money(p.fixedPriceMinor, p.currency));
  if (p.perGuestPriceMinor) parts.push(`${money(p.perGuestPriceMinor, p.currency)} ${t("cat.perGuest")}`);
  return parts.join(" + ") || money(0, p.currency);
}

function useSave() {
  const { session } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { path: string; method: "POST" | "PUT"; body: unknown }) =>
      api<{ id: string }>(v.path, { method: v.method, body: v.body, token: session?.accessToken ?? "" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["catalog"] }),
  });
}

const amount = (minor: number, currency: string) => (minor ? fromMinor(minor, currency) : "");
/** Reads a typed amount; undefined when it isn't one. */
function parse(text: string, currency: string): number | undefined {
  try {
    return text.trim() ? toMinor(text, currency) : 0;
  } catch {
    return undefined;
  }
}

function ItemDialog({ item, onClose }: { item: CatalogItem | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const agency = useAgency();
  const currency = item?.currency ?? agency.data?.currency ?? "BDT";
  const [name, setName] = useState(item?.name ?? "");
  const [category, setCategory] = useState(item?.category ?? "");
  const [unit, setUnit] = useState<LineUnit>(item?.unit ?? "each");
  const [cost, setCost] = useState(amount(item?.costMinor ?? 0, currency));
  const [mode, setMode] = useState<"price" | "markup">("price");
  const [price, setPrice] = useState(amount(item?.priceMinor ?? 0, currency));
  const [markup, setMarkup] = useState("25");
  const [vendor, setVendor] = useState(item?.vendorName ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const save = useSave();

  const costMinor = parse(cost, currency);
  const markupBp = Math.round(Number(markup) * 100);
  const priceMinor =
    mode === "price"
      ? parse(price, currency)
      : costMinor !== undefined && Number.isFinite(markupBp) && markupBp >= 0
        ? costMinor + percentOf(costMinor, markupBp)
        : undefined;
  const ok = name.trim() && costMinor !== undefined && priceMinor !== undefined;
  const problem = save.error instanceof ApiError ? save.error.message : save.error ? t("cat.failed") : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    save.mutate(
      {
        path: item ? `/catalog/items/${item.id}` : "/catalog/items",
        method: item ? "PUT" : "POST",
        body: {
          name: name.trim(),
          category: category.trim() || null,
          unit,
          currency,
          costMinor,
          priceMinor,
          vendorName: vendor.trim() || null,
          description: description.trim() || null,
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={item ? t("cat.editItem") : t("cat.addItem")} style={backdrop}>
      <form onSubmit={submit} className="r-pop" style={{ ...panelBox, width: 480, display: "grid", gap: 14 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-heading)" }}>{item ? t("cat.editItem") : t("cat.addItem")}</h2>
        <label style={field}>
          {t("cat.name")}
          <input
            autoFocus
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={input}
          />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label style={field}>
            {t("cat.category")}
            <input
              maxLength={60}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder={t("cat.categoryHint")}
              style={input}
            />
          </label>
          <label style={field}>
            {t("cat.unit")}
            <select value={unit} onChange={(e) => setUnit(e.target.value as LineUnit)} style={input}>
              {LINE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(`unit.${u}` as MessageKey)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label style={field}>
          {t("cat.costLabel")} ({currency})
          <input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} style={input} />
          {costMinor === undefined && <span style={err}>{t("cat.badAmount")}</span>}
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
          <legend style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{t("cat.priceHow")}</legend>
          <div style={{ display: "flex", gap: 16, fontSize: 14 }}>
            <label>
              <input type="radio" checked={mode === "price"} onChange={() => setMode("price")} /> {t("cat.byPrice")}
            </label>
            <label>
              <input type="radio" checked={mode === "markup"} onChange={() => setMode("markup")} /> {t("cat.byMarkup")}
            </label>
          </div>
          {mode === "price" ? (
            <input
              aria-label={t("cat.price")}
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              style={input}
            />
          ) : (
            <input
              aria-label={t("cat.markup")}
              inputMode="decimal"
              value={markup}
              onChange={(e) => setMarkup(e.target.value)}
              style={input}
            />
          )}
          {priceMinor !== undefined && costMinor !== undefined && (
            <span style={{ fontSize: 14 }}>
              {t("cat.sellsFor")} <strong>{formatMoney(priceMinor, currency, lang)}</strong> · {t("cat.margin")}{" "}
              {marginText(priceMinor, costMinor)}
            </span>
          )}
        </fieldset>
        <label style={field}>
          {t("cat.vendor")}
          <input maxLength={120} value={vendor} onChange={(e) => setVendor(e.target.value)} style={input} />
        </label>
        <label style={field}>
          {t("cat.description")}
          <textarea
            maxLength={2000}
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            style={{ ...input, height: "auto", padding: 8 }}
          />
        </label>
        {item && <p style={{ margin: 0, fontSize: 13, color: "var(--color-muted)" }}>{t("cat.sentQuotesKeep")}</p>}
        {problem && <p style={err}>{problem}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn} onClick={onClose}>
            {t("pipeline.cancel")}
          </button>
          <button type="submit" style={primaryBtn} disabled={!ok || save.isPending}>
            {t("cat.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

function PackageDialog({ pkg, onClose }: { pkg: CatalogPackage | null; onClose: () => void }) {
  const { t, lang } = useI18n();
  const agency = useAgency();
  const catalog = useCatalog();
  const currency = pkg?.currency ?? agency.data?.currency ?? "BDT";
  const [name, setName] = useState(pkg?.name ?? "");
  const [category, setCategory] = useState(pkg?.category ?? "");
  const [parts, setParts] = useState<{ itemId: string; qty: string }[]>(
    pkg?.parts.map((p) => ({ itemId: p.itemId, qty: String(p.qtyMilli / 1000) })) ?? [{ itemId: "", qty: "1" }],
  );
  const save = useSave();
  const items = (catalog.data?.items ?? []).filter((i) => i.currency === currency);
  const byId = new Map(items.map((i) => [i.id, i]));

  const chosen = parts.filter((p) => p.itemId);
  const totals = { fixedPriceMinor: 0, perGuestPriceMinor: 0, fixedCost: 0, perGuestCost: 0 };
  for (const p of chosen) {
    const i = byId.get(p.itemId);
    if (!i) continue;
    const qty = Math.round(Number(p.qty) * 1000) || 0;
    if (i.unit === "per_guest") {
      totals.perGuestPriceMinor += i.priceMinor;
      totals.perGuestCost += i.costMinor;
    } else {
      totals.fixedPriceMinor += Math.round((i.priceMinor * qty) / 1000);
      totals.fixedCost += Math.round((i.costMinor * qty) / 1000);
    }
  }
  const dupes = new Set(chosen.map((p) => p.itemId)).size !== chosen.length;
  const ok = name.trim() && chosen.length > 0 && !dupes && chosen.every((p) => Number(p.qty) > 0);
  const problem = save.error instanceof ApiError ? save.error.message : save.error ? t("cat.failed") : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    save.mutate(
      {
        path: pkg ? `/catalog/packages/${pkg.id}` : "/catalog/packages",
        method: pkg ? "PUT" : "POST",
        body: {
          name: name.trim(),
          category: category.trim() || null,
          currency,
          parts: chosen.map((p) => ({ itemId: p.itemId, qtyMilli: Math.round(Number(p.qty) * 1000) })),
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={pkg ? t("cat.editPackage") : t("cat.addPackage")} style={backdrop}>
      <form onSubmit={submit} className="r-pop" style={{ ...panelBox, width: 560, display: "grid", gap: 14 }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-heading)" }}>
          {pkg ? t("cat.editPackage") : t("cat.addPackage")}
        </h2>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12 }}>
          <label style={field}>
            {t("cat.name")}
            <input
              autoFocus
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={input}
            />
          </label>
          <label style={field}>
            {t("cat.category")}
            <input maxLength={60} value={category} onChange={(e) => setCategory(e.target.value)} style={input} />
          </label>
        </div>
        <div style={{ display: "grid", gap: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 13 }}>{t("cat.contains")}</span>
          {items.length === 0 && <span style={{ color: "var(--color-muted)" }}>{t("cat.needItems")}</span>}
          {parts.map((p, i) => {
            const item = byId.get(p.itemId);
            return (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 90px auto", gap: 8 }}>
                <select
                  aria-label={t("cat.item")}
                  value={p.itemId}
                  onChange={(e) => setParts(parts.map((x, k) => (k === i ? { ...x, itemId: e.target.value } : x)))}
                  style={input}
                >
                  <option value="">{t("cat.pickItem")}</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} · {formatMoney(it.priceMinor, it.currency, lang)} {t(`unit.${it.unit}` as MessageKey)}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={t("cat.qty")}
                  inputMode="decimal"
                  disabled={item?.unit === "per_guest"}
                  title={item?.unit === "per_guest" ? t("cat.followsGuests") : undefined}
                  value={item?.unit === "per_guest" ? "—" : p.qty}
                  onChange={(e) => setParts(parts.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))}
                  style={input}
                />
                <button
                  type="button"
                  aria-label={t("cat.remove")}
                  style={btn}
                  onClick={() => setParts(parts.filter((_, k) => k !== i))}
                >
                  ×
                </button>
              </div>
            );
          })}
          <button
            type="button"
            style={{ ...btn, justifySelf: "start" }}
            onClick={() => setParts([...parts, { itemId: "", qty: "1" }])}
          >
            + {t("cat.addLine")}
          </button>
          {dupes && <span style={err}>{t("cat.dupes")}</span>}
        </div>
        <p style={{ margin: 0 }}>
          {t("cat.sellsFor")}{" "}
          <strong>{packagePrice({ ...totals, currency }, (m, c) => formatMoney(m, c, lang), t)}</strong>
        </p>
        {problem && <p style={err}>{problem}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn} onClick={onClose}>
            {t("pipeline.cancel")}
          </button>
          <button type="submit" style={primaryBtn} disabled={!ok || save.isPending}>
            {t("cat.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

const th = { padding: "12px 20px", fontWeight: 600 } as const;
const td = { padding: "12px 20px", verticalAlign: "middle" } as const;
const num = { ...td, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" } as const;
const err = { color: "#b3261e", fontSize: 13, margin: 0, fontWeight: 500 } as const;
