import { useEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "./i18n";
import { backdrop, btn, field, input, panelBox, primaryBtn } from "./ui";

/**
 * "Are you sure?" and "Why?" in Rally's own window. The browser's confirm() and prompt() are never shown in some
 * in-app browsers, which answer Cancel by themselves: the button then seems to do nothing.
 */
interface Question {
  message: string;
  /** Ask for a line of text as well. */
  text: boolean;
  answer: (value: string | null) => void;
}
let show: ((q: Question) => void) | undefined;

const ask = (message: string, text: boolean) =>
  new Promise<string | null>((resolve) => {
    if (show) show({ message, text, answer: resolve });
    else resolve(null);
  });
/** True when the person says yes. */
export const askYes = async (message: string) => (await ask(message, false)) !== null;
/** What the person typed, or null when they cancelled. */
export const askText = (message: string) => ask(message, true);

/** Shows the questions; mounted once, around the whole app. */
export function AskHost() {
  const { t } = useI18n();
  const [q, setQ] = useState<Question | null>(null);
  const [value, setValue] = useState("");
  const before = useRef<Element | null>(null);
  useEffect(() => {
    show = (next) => {
      before.current = document.activeElement;
      setValue("");
      setQ((open) => {
        open?.answer(null); // a second question replaces the first
        return next;
      });
    };
    return () => {
      show = undefined;
    };
  }, []);
  if (!q) return null;
  const done = (v: string | null) => {
    setQ(null);
    q.answer(v);
    if (before.current instanceof HTMLElement) before.current.focus();
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ask-message"
      style={{ ...backdrop, zIndex: 60 }}
      onKeyDown={(e) => {
        if (e.key === "Escape") done(null);
      }}
    >
      <form
        style={{ ...panelBox, width: 420, maxWidth: "100%", display: "grid", gap: 18 }}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          done(value);
        }}
      >
        {q.text ? (
          <label style={field}>
            <span id="ask-message">{q.message}</span>
            <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} style={input} />
          </label>
        ) : (
          <p id="ask-message" style={{ margin: 0 }}>
            {q.message}
          </p>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn} onClick={() => done(null)}>
            {t("ask.cancel")}
          </button>
          <button type="submit" style={primaryBtn} autoFocus={!q.text}>
            {q.text ? t("ask.done") : t("ask.ok")}
          </button>
        </div>
      </form>
    </div>
  );
}
