// Design tokens for admin and portal. The "field operations" visual identity lands with its own ticket.
export const tokens = {
  color: {
    ink: "#1b1f24",
    paper: "#ffffff",
    accent: "#e8590c",
  },
  font: {
    sans: "system-ui, sans-serif",
  },
} as const;

export type Tokens = typeof tokens;
