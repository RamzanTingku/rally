import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { btn, input, primaryBtn } from "./ui";

interface Conflict {
  kind: "overlap" | "staff";
  withId: string;
  withTitle: string;
  withEvent: string | null;
  withTime: string;
  userId: string | null;
}
interface Item {
  id: string;
  title: string;
  day: string;
  start: string;
  end: string;
  place: string | null;
  staff: string[];
  conflicts: Conflict[];
}
interface Draft {
  title: string;
  day: string;
  start: string;
  end: string;
  place: string;
  staff: string[];
}
const PX = 1; // pixels per minute on the timeline
const SNAP = 15;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const toClock = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The agenda builder (FR-6.3): sessions by day and place; drag to move or resize; clashes in red. */
export function EventAgenda({ eventId, startDate }: { eventId: string; startDate: string | null }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const key = ["agenda", eventId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<{ items: Item[] }>(`/events/${eventId}/agenda`, { token }),
    enabled: Boolean(token),
  });
  const team = useQuery({
    queryKey: ["team"],
    queryFn: () => api<{ members: { userId: string; name: string }[] }>("/team", { token }),
    enabled: Boolean(token),
  });
  const members = team.data?.members ?? [];
  const nameOf = (id: string | null) => members.find((m) => m.userId === id)?.name ?? t("agenda.someone");
  const items = list.data?.items ?? [];
  const firstDay = startDate ?? new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  const days = [...new Set([firstDay, ...items.map((i) => i.day)])].sort();
  const [day, setDay] = useState<string | null>(null);
  const shown = day && days.includes(day) ? day : days[0]!;
  const done = () => void qc.invalidateQueries({ queryKey: ["agenda"] });
  const save = useMutation({
    mutationFn: (v: { id: string; body: Partial<Draft> }) =>
      api(`/agenda/${v.id}`, { token, method: "PUT", body: v.body }),
    onSettled: done,
  });
  const blank: Draft = { title: "", day: shown, start: "18:00", end: "19:00", place: "", staff: [] };
  const [form, setForm] = useState<Draft>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (d: Draft) => api(`/events/${eventId}/agenda`, { token, body: { ...d, place: d.place || null } }),
    onSuccess: (_r, d) => {
      setForm({ ...blank, day: d.day, start: d.end, end: toClock(Math.min(1440, toMin(d.end) + 60)) });
      setDay(d.day);
      done();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/agenda/${id}`, { token, method: "DELETE" }),
    onSuccess: () => {
      setEditing(null);
      setForm(blank);
      done();
    },
  });

  // Drag: while the pointer is down, the block follows it in 15-minute steps; on release the change is saved.
  const [drag, setDrag] = useState<{ id: string; start: number; end: number } | null>(null);
  const origin = useRef<{ y: number; start: number; end: number; mode: "move" | "resize" } | null>(null);
  const begin = (e: ReactPointerEvent, it: Item, mode: "move" | "resize") => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    origin.current = { y: e.clientY, start: toMin(it.start), end: toMin(it.end), mode };
    setDrag({ id: it.id, start: toMin(it.start), end: toMin(it.end) });
  };
  const follow = (e: ReactPointerEvent) => {
    const o = origin.current;
    if (!o || !drag) return;
    const delta = Math.round((e.clientY - o.y) / PX / SNAP) * SNAP;
    if (o.mode === "move") {
      const len = o.end - o.start;
      const start = clamp(o.start + delta, 0, 1440 - len);
      setDrag({ ...drag, start, end: start + len });
    } else {
      setDrag({ ...drag, end: clamp(o.end + delta, o.start + SNAP, 1440) });
    }
  };
  const finish = (it: Item) => {
    const d = drag;
    origin.current = null;
    if (!d) return;
    if (d.start !== toMin(it.start) || d.end !== toMin(it.end)) {
      save.mutate(
        { id: it.id, body: { start: toClock(d.start), end: toClock(d.end) } },
        { onSettled: () => setDrag(null) },
      );
    } else {
      setDrag(null);
      openEdit(it);
    }
  };
  const openEdit = (it: Item) => {
    setEditing(it.id);
    setForm({ title: it.title, day: it.day, start: it.start, end: it.end, place: it.place ?? "", staff: it.staff });
  };

  const today = items.filter((i) => i.day === shown);
  const places = [...new Set(today.map((i) => i.place?.trim() || ""))].sort((a, b) =>
    a === "" ? 1 : b === "" ? -1 : a.localeCompare(b),
  );
  const from = Math.floor(Math.min(480, ...today.map((i) => toMin(i.start))) / 60) * 60;
  const to = Math.ceil(Math.max(1320, ...today.map((i) => toMin(i.end))) / 60) * 60;
  const reason = (c: Conflict) =>
    c.kind === "overlap"
      ? t("agenda.overlap").replace("{title}", c.withTitle).replace("{time}", c.withTime)
      : t("agenda.busy")
          .replace("{name}", nameOf(c.userId))
          .replace("{title}", c.withEvent ? `${c.withTitle} (${c.withEvent})` : c.withTitle)
          .replace("{time}", c.withTime);
  const clashes = items.reduce((a, i) => a + (i.conflicts.length > 0 ? 1 : 0), 0);

  return (
    <section className="r-card" style={{ padding: 20 }} aria-labelledby="ev-agenda">
      <h2 id="ev-agenda" style={{ margin: "0 0 4px", fontSize: 17 }}>
        {t("agenda.title")}
      </h2>
      <p style={{ margin: "0 0 10px", fontSize: 14, color: clashes ? "#b3261e" : "var(--color-muted)" }}>
        {clashes ? t("agenda.clashes").replace("{n}", String(clashes)) : t("agenda.hint")}
      </p>
      {days.length > 1 && (
        <div role="tablist" style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
          {days.map((d) => (
            <button
              key={d}
              role="tab"
              type="button"
              aria-selected={d === shown}
              onClick={() => setDay(d)}
              style={{ ...btn, ...(d === shown ? { background: "#1f1d1a", color: "#fff" } : {}) }}
            >
              {d}
            </button>
          ))}
        </div>
      )}
      {items.length === 0 && list.isSuccess && <FromTemplate eventId={eventId} hasDate={Boolean(startDate)} />}
      {today.length === 0 ? (
        <p style={{ fontSize: 14 }}>{t("agenda.empty")}</p>
      ) : (
        <div style={{ display: "flex", overflowX: "auto", border: "1px solid #e4e1d8", borderRadius: 8 }}>
          <div style={{ width: 52, flex: "none", position: "relative", height: (to - from) * PX + 28 + 14 }}>
            {Array.from({ length: (to - from) / 60 + 1 }, (_, h) => (
              <div
                key={h}
                style={{ position: "absolute", top: 28 + h * 60 * PX - 7, right: 6, fontSize: 11, color: "#7a7468" }}
              >
                {toClock(from + h * 60)}
              </div>
            ))}
          </div>
          {places.map((p) => (
            <div
              key={p || "-"}
              style={{ flex: "1 0 170px", borderLeft: "1px solid #e4e1d8", position: "relative" }}
              data-testid={`place-${p || "none"}`}
            >
              <div style={{ height: 28, fontSize: 13, fontWeight: 650, padding: "5px 8px", background: "#f6f4ee" }}>
                {p || t("agenda.noPlace")}
              </div>
              <div
                style={{
                  position: "relative",
                  height: (to - from) * PX,
                  backgroundImage: `repeating-linear-gradient(to bottom, #eeebe3 0 1px, transparent 1px ${60 * PX}px)`,
                }}
              >
                {today
                  .filter((i) => (i.place?.trim() || "") === p)
                  .map((it) => {
                    const live = drag?.id === it.id ? drag : { start: toMin(it.start), end: toMin(it.end) };
                    const bad = it.conflicts.length > 0;
                    return (
                      <div
                        key={it.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${it.title}, ${toClock(live.start)}–${toClock(live.end)}`}
                        data-testid={`agenda-${it.id}`}
                        onPointerDown={(e) => begin(e, it, "move")}
                        onPointerMove={follow}
                        onPointerUp={() => finish(it)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openEdit(it);
                          }
                        }}
                        style={{
                          position: "absolute",
                          left: 4,
                          right: 4,
                          top: (live.start - from) * PX,
                          height: Math.max(22, (live.end - live.start) * PX),
                          borderRadius: 7,
                          padding: "3px 7px",
                          boxSizing: "border-box",
                          overflow: "hidden",
                          cursor: "grab",
                          touchAction: "none",
                          userSelect: "none",
                          fontSize: 12,
                          background: bad ? "#fdeceb" : editing === it.id ? "#dfe8ff" : "#eef3ff",
                          border: `1.5px solid ${bad ? "#b3261e" : "#7aa2f7"}`,
                        }}
                      >
                        <b style={{ fontSize: 13 }}>{it.title}</b>{" "}
                        <span>
                          {toClock(live.start)}–{toClock(live.end)}
                        </span>
                        {it.staff.length > 0 && (
                          <div style={{ color: "#5d6b7a" }}>{it.staff.map((s) => nameOf(s)).join(", ")}</div>
                        )}
                        {it.conflicts.map((c, n) => (
                          <div key={n} style={{ color: "#b3261e", fontWeight: 600 }}>
                            ⚠ {reason(c)}
                          </div>
                        ))}
                        <div
                          aria-hidden="true"
                          onPointerDown={(e) => begin(e, it, "resize")}
                          style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 8, cursor: "ns-resize" }}
                        />
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
      )}
      <form
        style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!form.title.trim()) return;
          if (editing)
            save.mutate(
              { id: editing, body: { ...form, place: form.place || null } as Partial<Draft> },
              {
                onSuccess: () => {
                  setEditing(null);
                  setForm(blank);
                },
              },
            );
          else add.mutate(form);
        }}
      >
        <input
          aria-label={t("agenda.session")}
          placeholder={t("agenda.session")}
          value={form.title}
          maxLength={160}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          style={input}
        />
        <input
          aria-label={t("agenda.day")}
          type="date"
          value={form.day}
          onChange={(e) => setForm({ ...form, day: e.target.value })}
          style={input}
        />
        <input
          aria-label={t("agenda.start")}
          type="time"
          step={900}
          value={form.start}
          onChange={(e) => setForm({ ...form, start: e.target.value })}
          style={input}
        />
        <input
          aria-label={t("agenda.end")}
          type="time"
          step={900}
          value={form.end}
          onChange={(e) => setForm({ ...form, end: e.target.value })}
          style={input}
        />
        <input
          aria-label={t("agenda.place")}
          placeholder={t("agenda.place")}
          value={form.place}
          maxLength={120}
          onChange={(e) => setForm({ ...form, place: e.target.value })}
          style={input}
        />
        {members.length > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: 10, flexWrap: "wrap" }}>
            <legend style={{ fontSize: 13, float: "left", marginRight: 6 }}>{t("agenda.staff")}</legend>
            {members.map((m) => (
              <label key={m.userId} style={{ fontSize: 13, display: "flex", gap: 4, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={form.staff.includes(m.userId)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      staff: e.target.checked ? [...form.staff, m.userId] : form.staff.filter((s) => s !== m.userId),
                    })
                  }
                />
                {m.name}
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit" style={primaryBtn} disabled={add.isPending || save.isPending}>
          {editing ? t("agenda.save") : t("agenda.add")}
        </button>
        {editing && (
          <>
            <button type="button" style={btn} onClick={() => remove.mutate(editing)}>
              {t("agenda.delete")}
            </button>
            <button
              type="button"
              style={btn}
              onClick={() => {
                setEditing(null);
                setForm(blank);
              }}
            >
              {t("agenda.cancel")}
            </button>
          </>
        )}
        {(add.isError || save.isError) && (
          <span role="alert" style={{ color: "#b3261e", fontSize: 13 }}>
            {(add.error ?? save.error)?.message}
          </span>
        )}
      </form>
    </section>
  );
}

interface Template {
  id: string;
  name: string;
  days: string[];
  sessions: number;
  tasks: number;
}

/** FR-6.2: an event with no sessions yet can start from a template's days, sessions and tasks. */
function FromTemplate({ eventId, hasDate }: { eventId: string; hasDate: boolean }) {
  const { t } = useI18n();
  const { session } = useSession();
  const token = session?.accessToken ?? "";
  const qc = useQueryClient();
  const templates = useQuery({
    queryKey: ["event-templates"],
    queryFn: () => api<{ templates: Template[] }>("/event-templates", { token }),
    enabled: Boolean(token),
    staleTime: Infinity,
  });
  const [chosen, setChosen] = useState("");
  const apply = useMutation({
    mutationFn: () => api(`/events/${eventId}/template`, { token, body: { template: chosen } }),
    onSuccess: () => {
      for (const key of [["agenda"], ["tasks", eventId], ["event", eventId]])
        void qc.invalidateQueries({ queryKey: key });
    },
  });
  const pick = templates.data?.templates.find((x) => x.id === chosen);
  if (!hasDate) return <p style={{ fontSize: 13, color: "var(--color-muted)" }}>{t("tpl.needDate")}</p>;
  return (
    <form
      style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "4px 0 10px" }}
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen) apply.mutate();
      }}
    >
      <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 14 }}>
        {t("tpl.start")}
        <select value={chosen} onChange={(e) => setChosen(e.target.value)} style={input}>
          <option value="">{t("tpl.choose")}</option>
          {templates.data?.templates.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {pick && (
        <span style={{ fontSize: 13, color: "var(--color-muted)" }}>
          {t("tpl.adds")
            .replace("{days}", pick.days.join(", "))
            .replace("{sessions}", String(pick.sessions))
            .replace("{tasks}", String(pick.tasks))}
        </span>
      )}
      <button type="submit" style={primaryBtn} disabled={!chosen || apply.isPending}>
        {t("tpl.use")}
      </button>
      {apply.isError && (
        <span role="alert" style={{ color: "#b3261e", fontSize: 13 }}>
          {apply.error.message}
        </span>
      )}
    </form>
  );
}
