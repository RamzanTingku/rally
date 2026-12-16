import { useEffect, useState, type ReactNode } from "react";
import { api, isWaking } from "./api";
import { useI18n } from "./i18n";
import { Splash } from "./splash";

/** A free server wakes up in about a minute; past this, something else is wrong. */
const LATE_S = 90;
const RETRY_MS = 3_000;

/** Whole seconds since this first showed. */
export function useSeconds(): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const from = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 250);
    return () => window.clearInterval(id);
  }, []);
  return seconds;
}

/**
 * Holds the app until the API answers, counting the seconds (BRD R6). Starting earlier would fail the
 * sign-in check and show a signed-in person the sign-in page.
 */
export function WakeGate({ children }: { children: ReactNode }) {
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const ask = () => {
      // Any answer will do, even "not found": only a sleeping server gives none.
      api("/auth/demo").then(
        () => live && setAwake(true),
        (e: unknown) => {
          if (!live) return;
          if (isWaking(e)) timer = window.setTimeout(ask, RETRY_MS);
          else setAwake(true);
        },
      );
    };
    ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, []);
  return awake ? <>{children}</> : <Waiting />;
}

function Waiting() {
  const { t } = useI18n();
  const seconds = useSeconds();
  const online = useOnline();
  // An awake server answers well within this, so most visits only see the loading page.
  if (seconds < 2 && online) return <Splash />;
  return (
    <main
      style={{
        minHeight: "100vh",
        boxSizing: "border-box",
        padding: 24,
        display: "grid",
        placeContent: "center",
        justifyItems: "center",
        gap: 12,
        textAlign: "center",
        background: "var(--color-nav)",
        color: "#f4f3ef",
      }}
    >
      <b style={{ fontFamily: "var(--font-heading)", fontSize: 26 }}>Rally</b>
      {online && <Count seconds={seconds} size={88} />}
      <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 24, margin: 0 }}>
        {t(!online ? "wake.offlineTitle" : seconds >= LATE_S ? "wake.lateTitle" : "wake.title")}
      </h1>
      <p role="status" style={{ margin: 0, maxWidth: 420, color: "#c9ced4", lineHeight: 1.5 }}>
        {t(!online ? "wake.offline" : seconds >= LATE_S ? "wake.late" : "wake.body")}
      </p>
      {online && (
        <a href="/videos" style={{ marginTop: 12, color: "#f4f3ef" }}>
          {t("videos.waiting")}
        </a>
      )}
    </main>
  );
}

/** The seconds waited. Screen readers get the words beside it, not a number every second. */
export function Count({ seconds, size }: { seconds: number; size: number }) {
  const { t, lang } = useI18n();
  return (
    <span
      aria-hidden="true"
      data-testid="wake-count"
      style={{ fontSize: size, lineHeight: 1, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
    >
      {seconds.toLocaleString(lang === "bn" ? "bn-BD" : "en-GB")}
      <small style={{ fontSize: "0.4em", fontWeight: 600, marginLeft: 4 }}>{t("wake.seconds")}</small>
    </span>
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
