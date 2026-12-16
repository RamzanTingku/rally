import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useI18n } from "./i18n";
import { useSession } from "./session";
import { btn, input } from "./ui";

/** Long enough for any request, short enough that a forgotten microphone stops by itself. */
const MAX_SECONDS = 120;
/** Chrome and Firefox record WebM, Safari MP4. */
const TYPES = ["audio/webm;codecs=opus", "audio/mp4"];

const dataUrl = (b: Blob) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).replace(/; /g, ";"));
    r.onerror = () => fail(r.error ?? new Error("unreadable"));
    r.readAsDataURL(b);
  });

/** FR-16.6: say it instead of typing it. The words land in a box to check; nothing is saved. */
export function SpeakButton({ onText, onBusy }: { onText: (text: string) => void; onBusy?: (busy: boolean) => void }) {
  const { t, lang } = useI18n();
  const { session } = useSession();
  const [language, setLanguage] = useState<"en" | "bn">(lang);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const gone = useRef(false);
  const recording = seconds !== null;

  const write = useMutation({
    mutationFn: async (sound: Blob) =>
      api<{ text: string }>("/quotes/ai-listen", {
        token: session?.accessToken ?? "",
        body: { audio: await dataUrl(sound), language },
      }),
    onSuccess: (r) => (r.text ? onText(r.text) : setProblem(t("speak.nothing"))),
    onError: (e) => setProblem(e.message),
  });

  // Closing the window must let go of the microphone and send nothing.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
    };
  }, []);
  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setSeconds((s) => (s === null ? s : s + 1)), 1000);
    return () => window.clearInterval(id);
  }, [recording]);
  useEffect(() => {
    if (seconds !== null && seconds >= MAX_SECONDS && recorder.current?.state === "recording") recorder.current.stop();
  }, [seconds]);
  const busy = asking || recording || write.isPending;
  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices) return null;

  const start = async () => {
    setProblem(null);
    setAsking(true);
    let mic: MediaStream;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setProblem(t("speak.blocked"));
      return;
    } finally {
      setAsking(false);
    }
    const letGo = () => mic.getTracks().forEach((track) => track.stop());
    if (gone.current) return letGo();
    const type = TYPES.find((x) => MediaRecorder.isTypeSupported(x));
    const r = new MediaRecorder(mic, { audioBitsPerSecond: 32_000, ...(type ? { mimeType: type } : {}) });
    const parts: Blob[] = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = () => {
      letGo();
      if (gone.current) return;
      setSeconds(null);
      write.mutate(new Blob(parts, { type: r.mimeType }));
    };
    recorder.current = r;
    r.start();
    setSeconds(0);
  };

  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button
        type="button"
        style={{ ...btn, ...(recording ? { background: "#b3261e", borderColor: "#b3261e", color: "#fff" } : {}) }}
        disabled={asking || write.isPending}
        onClick={() => (recording ? recorder.current?.stop() : void start())}
      >
        {write.isPending
          ? t("speak.writing")
          : recording
            ? `■ ${t("speak.stop")} ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
            : `🎤 ${t("speak.start")}`}
      </button>
      <select
        aria-label={t("speak.language")}
        value={language}
        disabled={busy}
        onChange={(e) => setLanguage(e.target.value as "en" | "bn")}
        style={input}
      >
        <option value="bn">বাংলা</option>
        <option value="en">English</option>
      </select>
      <span role="status" style={{ color: "var(--color-muted)", fontSize: 13 }}>
        {asking ? t("speak.allow") : recording ? t("speak.listening") : ""}
      </span>
      {problem && (
        <span role="alert" style={{ color: "#b3261e", fontSize: 14 }}>
          {problem}
        </span>
      )}
    </div>
  );
}
