import { useState, type ComponentProps } from "react";
import { useI18n } from "./i18n";

/**
 * A password field with a Show/Hide button. `label` names the field for screen readers: the button sits inside the
 * same <label>, and its word would otherwise become part of the field's name.
 */
export function PasswordInput({ label, style, ...props }: Omit<ComponentProps<"input">, "type"> & { label: string }) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  return (
    <span style={{ position: "relative", display: "block" }}>
      <input
        {...props}
        type={shown ? "text" : "password"}
        aria-label={label}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        style={{ ...style, width: "100%", boxSizing: "border-box", paddingRight: 72 }}
      />
      <button
        type="button"
        onClick={() => setShown(!shown)}
        aria-label={t(shown ? "password.hideLabel" : "password.showLabel")}
        style={{
          position: "absolute",
          right: 4,
          top: 4,
          bottom: 4,
          padding: "0 10px",
          border: 0,
          borderRadius: 6,
          background: "transparent",
          color: "var(--color-blue)",
          font: "inherit",
          fontSize: 13,
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        {t(shown ? "password.hide" : "password.show")}
      </button>
    </span>
  );
}
