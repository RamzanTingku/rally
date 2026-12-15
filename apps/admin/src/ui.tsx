/** Small shared pieces of the admin's look. */
export const STAGE_COLOR: Record<string, string> = {
  new: "#2f5fe0",
  contacted: "#7a5ce0",
  qualified: "#0f8a9a",
  quoted: "#c27a07",
  won: "#1e8e3e",
  lost: "#b3261e",
};

const AVATAR = ["#2f5fe0", "#7a5ce0", "#0f8a9a", "#c27a07", "#1e8e3e", "#c2185b", "#5d6b7a"];

/** Initials on a colour picked from the name, so a person keeps theirs everywhere. */
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flex: `0 0 ${size}px`,
        borderRadius: "50%",
        background: AVATAR[h % AVATAR.length],
        color: "#fff",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: size * 0.4,
        fontWeight: 700,
      }}
    >
      {initials}
    </span>
  );
}

export function StagePill({ stage, label }: { stage: string; label: string }) {
  const c = STAGE_COLOR[stage] ?? "#5d6b7a";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 10px",
        borderRadius: 999,
        background: `${c}14`,
        color: c,
        fontSize: 12,
        fontWeight: 650,
        whiteSpace: "nowrap",
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: c }} />
      {label}
    </span>
  );
}

/** Shared control styles, so dialogs and forms look the same everywhere. */
export const btn = {
  padding: "6px 14px",
  minHeight: 38,
  borderRadius: 8,
  border: "1.5px solid #d8d5cc",
  background: "#fff",
  font: "inherit",
  cursor: "pointer",
} as const;
export const primaryBtn = { ...btn, background: "var(--color-blue)", color: "#fff", border: 0 } as const;
export const backdrop = {
  backdropFilter: "blur(2px)",
  zIndex: 30,
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,.35)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 12,
} as const;
export const panelBox = {
  background: "#fff",
  borderRadius: 16,
  padding: 28,
  boxShadow: "var(--shadow-2)",
  maxHeight: "calc(100vh - 24px)",
  overflowY: "auto",
} as const;
export const field = { display: "flex", flexDirection: "column", gap: 6, fontWeight: 600, fontSize: 13 } as const;
export const input = { height: 38, padding: "0 10px", font: "inherit", fontWeight: 400 } as const;

/** "40m", "5h 02m", "2d 3h": how long something has waited. */
export function waitFor(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** WhatsApp lets the agency reply freely for 24 hours; after 20 the enquiry is "near the window". */
export const NEAR_WINDOW_MS = 20 * 3_600_000;

/**
 * How long an enquiry has waited for its first reply (FR-3.18): grey for the first hour, amber after,
 * red near the 24-hour window. The label carries the meaning; colour only adds to it.
 */
export function WaitBadge({ since, label }: { since: string; label: string }) {
  const ms = Date.now() - Date.parse(since);
  const c = ms >= NEAR_WINDOW_MS ? "#b3261e" : ms >= 3_600_000 ? "#a05a00" : "#5d6b7a";
  return (
    <span
      title={label}
      aria-label={`${label}: ${waitFor(ms)}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "2px 8px",
        borderRadius: 999,
        background: `${c}14`,
        color: c,
        fontSize: 12,
        fontWeight: 650,
        whiteSpace: "nowrap",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span aria-hidden="true">⏱</span>
      {waitFor(ms)}
    </span>
  );
}
