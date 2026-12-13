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
