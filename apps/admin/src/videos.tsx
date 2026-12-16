import { useEffect, useRef, useState } from "react";
import { useI18n, type MessageKey } from "./i18n";

/** One wedding from enquiry to profit, in order, then the AI helpers. Files come from copy-clips.mjs. */
export const CLIPS = [
  { id: "1", seconds: 58 },
  { id: "2", seconds: 52 },
  { id: "3", seconds: 35 },
  { id: "4", seconds: 61 },
  { id: "5", seconds: 32 },
  { id: "6", seconds: 34 },
  { id: "7", seconds: 53 },
  { id: "8", seconds: 56 },
  { id: "9", seconds: 25 },
  { id: "10", seconds: 36 },
  { id: "ai", seconds: 320 },
] as const;
type Clip = (typeof CLIPS)[number];

const title = (c: Clip) => `videos.${c.id}` as MessageKey;

/** 95 is "1:35", in the reader's digits. */
function useClock() {
  const { lang } = useI18n();
  return (seconds: number) => {
    const digits = (n: number, pad = 1) =>
      n.toLocaleString(lang === "bn" ? "bn-BD" : "en-GB", { minimumIntegerDigits: pad, useGrouping: false });
    return `${digits(Math.floor(seconds / 60))}:${digits(seconds % 60, 2)}`;
  };
}

/** The videos as a run sheet, the timed list planners work from on the day. */
export function RunSheet({ playing, onPick }: { playing?: string; onPick?: (id: string) => void }) {
  const { t } = useI18n();
  const clock = useClock();
  let at = 0;
  return (
    <ol className="r-runsheet">
      {CLIPS.map((c) => {
        const start = at;
        at += c.seconds;
        return (
          <li key={c.id} className={c.id === "ai" ? "r-runsheet-extra" : undefined}>
            {/* A real link, so it can be shared; the video page opens without waiting for the server. */}
            <a
              href={`/videos#${c.id}`}
              aria-current={playing === c.id ? "true" : undefined}
              onClick={(e) => {
                if (!onPick || e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                onPick(c.id);
              }}
            >
              <time>{clock(start)}</time>
              {t(title(c))}
            </a>
          </li>
        );
      })}
    </ol>
  );
}

const fromHash = () => CLIPS.find((c) => `#${c.id}` === window.location.hash) ?? CLIPS[0];

/** /videos: see Rally work before signing up. Needs no server, so it opens even while the API sleeps. */
export function VideosPage() {
  const { t, lang, setLang } = useI18n();
  const [clip, setClip] = useState<Clip>(fromHash);
  // Plays by itself only after the visitor has chosen a video.
  const [chosen, setChosen] = useState(false);
  const player = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    document.title = `${t("videos.title")} · Rally`;
  }, [t]);
  useEffect(() => {
    const follow = () => setClip(fromHash());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  const pick = (id: string) => {
    setChosen(true);
    window.history.replaceState(null, "", `#${id}`);
    setClip(fromHash());
    // On a phone the list is below the player.
    player.current?.scrollIntoView?.({ block: "nearest" });
  };
  const next = CLIPS[CLIPS.indexOf(clip) + 1];

  return (
    <div className="r-videos">
      <header>
        <a href="/sign-in" className="r-videos-name">
          {t("app.name")}
        </a>
        <button type="button" onClick={() => setLang(lang === "en" ? "bn" : "en")} lang={lang === "en" ? "bn" : "en"}>
          {t("lang.switch")}
        </button>
        <a href="/sign-in">{t("signIn.submit")}</a>
        <a href="/sign-up" className="r-videos-go">
          {t("signIn.trial")}
        </a>
      </header>
      <main>
        <section>
          <h1>{t("videos.title")}</h1>
          <video
            ref={player}
            key={clip.id}
            src={`/clips/${clip.id}.mp4`}
            poster={`/posters/${clip.id}.jpg`}
            controls
            playsInline
            preload="metadata"
            autoPlay={chosen}
            aria-label={t(title(clip))}
            onEnded={() => next && next.id !== "ai" && pick(next.id)}
          />
          <h2>{t(title(clip))}</h2>
          <p>{t(`videos.${clip.id}.about` as MessageKey)}</p>
          <small>{t(clip.id === "ai" ? "videos.noteAi" : "videos.note")}</small>
        </section>
        <nav aria-label={t("videos.list")}>
          <RunSheet playing={clip.id} onPick={pick} />
        </nav>
      </main>
    </div>
  );
}
