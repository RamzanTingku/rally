import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError } from "./api";
import { useI18n } from "./i18n";
import { btn, primaryBtn } from "./ui";

/** A request that failed for a reason the person can retry: no connection, or the server failed (NFR-09). */
const retryable = (error: unknown) => !(error instanceof ApiError) || error.problem.status >= 500;

/**
 * NFR-09: no blank screens on failed requests. When any screen's data fails to load, one banner says so
 * and retries every failed request. Validation and permission errors stay with the form that caused them.
 */
export function RequestStatus() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    const count = () =>
      qc
        .getQueryCache()
        .findAll({ type: "active" })
        .filter((q) => q.state.status === "error" && retryable(q.state.error)).length;
    setFailed(count());
    return qc.getQueryCache().subscribe(() => setFailed(count()));
  }, [qc]);
  if (!failed) return null;
  return (
    <div
      role="alert"
      data-testid="request-failed"
      style={{
        position: "fixed",
        bottom: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 50,
        display: "flex",
        gap: 12,
        alignItems: "center",
        padding: "10px 14px",
        borderRadius: 10,
        background: "#fff4e5",
        border: "1px solid #f0c27a",
        color: "#5c3b00",
        boxShadow: "0 4px 16px rgba(0,0,0,.12)",
      }}
    >
      <span>{t("state.failed")}</span>
      <button
        type="button"
        style={btn}
        onClick={() => void qc.refetchQueries({ type: "active", predicate: (q) => q.state.status === "error" })}
      >
        {t("state.retry")}
      </button>
    </div>
  );
}

/** NFR-09: a screen that crashed shows what happened and a way back, never a blank page. */
export function ScreenError({ reset }: { error: unknown; reset: () => void }) {
  const { t } = useI18n();
  return (
    <main role="alert" style={{ padding: "var(--space-6)", maxWidth: 560 }}>
      <h1 style={{ fontFamily: "var(--font-heading)" }}>{t("state.crashTitle")}</h1>
      <p style={{ color: "var(--color-muted)" }}>{t("state.crashBody")}</p>
      <button type="button" style={primaryBtn} onClick={reset}>
        {t("state.retry")}
      </button>{" "}
      <a href="/" style={{ marginLeft: 8 }}>
        {t("notFound.back")}
      </a>
    </main>
  );
}
