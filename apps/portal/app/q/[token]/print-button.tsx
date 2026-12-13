"use client";

/** Opens the browser's print dialog, where the client can also choose "Save as PDF" (FR-4.3). */
export function PrintButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      className="no-print"
      onClick={() => window.print()}
      style={{
        font: "inherit",
        padding: "8px 14px",
        borderRadius: 8,
        border: "1px solid currentColor",
        background: "transparent",
        cursor: "pointer",
      }}
    >
      🖨 {label}
    </button>
  );
}
