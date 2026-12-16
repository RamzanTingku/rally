// Records a real browser session as an MP4: drives headless Chrome over its DevTools protocol with Node's
// built-in WebSocket (no packages), shows a caption and a pointer, and joins the frames with ffmpeg.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CHROME = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const W = 1280;
const H = 720;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs in the page: the caption bar and the pointer, put back after every navigation. */
const OVERLAY = `(() => {
  if (window.__demo) return;
  const ui = (window.__demo = {});
  // Headless Chrome has no clipboard: keep what the page copies, so a scenario can open a copied link.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (t) => { ui.copied = t; }, readText: async () => ui.copied ?? "" },
  });
  const mount = () => {
    if (document.getElementById("__demo")) return;
    const root = document.createElement("div");
    root.id = "__demo";
    root.setAttribute("aria-hidden", "true");
    root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
    root.innerHTML =
      '<div id="__cap" style="position:absolute;left:50%;bottom:22px;transform:translateX(-50%);max-width:1000px;padding:12px 22px;border-radius:12px;border:1px solid rgba(255,255,255,.35);background:rgba(15,20,30,.95);color:#fff;font:600 21px/1.35 -apple-system,Helvetica,Arial,sans-serif;text-align:center;display:none"></div>' +
      '<div id="__ptr" style="position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(255,140,40,.45);border:2px solid #ff8c28;transition:left .45s ease,top .45s ease,transform .15s;left:640px;top:360px;display:none"></div>';
    document.documentElement.appendChild(root);
    // The Next.js dev badge isn't part of the product.
    const css = document.createElement("style");
    css.textContent = "nextjs-portal{display:none!important}";
    root.appendChild(css);
    ui.caption(ui.text ?? "");
  };
  ui.caption = (t) => {
    ui.text = t;
    const c = document.getElementById("__cap");
    if (c) { c.textContent = t; c.style.display = t ? "block" : "none"; }
  };
  ui.point = (x, y) => {
    const p = document.getElementById("__ptr");
    if (p) { p.style.display = "block"; p.style.left = x + "px"; p.style.top = y + "px"; }
  };
  ui.mount = mount;
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const norm = (s) => (s ?? "").replace(/\\s+/g, " ").trim().toLowerCase();
  /** A CSS selector, or text=… for a button, link, tab or label with that text; label=… for a field. */
  ui.find = (q) => {
    // With a dialog open, look there first: the page behind it can have a button with the same name.
    const dialog = [...document.querySelectorAll("[aria-modal=true],[role=dialog],[role=menu]")].filter(visible).at(-1);
    return (dialog && ui.findIn(dialog, q)) ?? ui.findIn(document, q);
  };
  ui.findIn = (root, q) => {
    if (q.startsWith("text=") || q.startsWith("has=")) {
      const exact = q.startsWith("text=");
      const want = norm(q.slice(q.indexOf("=") + 1));
      const all = [...root.querySelectorAll("button,a,summary,[role=tab],[role=button],[role^=menuitem],label,h1,h2,h3")];
      const ok = all.filter((e) => !e.closest("#__demo") && visible(e));
      return ok.find((e) => norm(e.textContent) === want || norm(e.getAttribute("aria-label")) === want) ??
        (exact ? undefined : ok.find((e) => norm(e.textContent).includes(want)));
    }
    if (q.startsWith("label=")) {
      const want = norm(q.slice(6));
      const aria = [...root.querySelectorAll("input,textarea,select")].find((e) => visible(e) && [e.getAttribute("aria-label"), e.placeholder].some((x) => norm(x) === want));
      if (aria) return aria;
      const l = [...root.querySelectorAll("label")].find((e) => visible(e) && norm(e.textContent).startsWith(want));
      return l?.control ?? undefined;
    }
    return [...root.querySelectorAll(q)].find(visible);
  };
  if (document.documentElement && document.readyState !== "loading") mount();
  document.addEventListener("DOMContentLoaded", mount);
  setInterval(mount, 300);
})()`;

const SLIDE = `*{box-sizing:border-box;margin:0}body{height:100vh;padding:44px 64px 120px;background:#101828;color:#fff;font:23px/1.42 -apple-system,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;gap:22px;justify-content:center;animation:in .35s}@keyframes in{from{opacity:0}}
h1{font-size:42px;line-height:1.15}p,li{color:#c9d2e3}b{color:#fff}ul{padding-left:26px;display:grid;gap:8px}.row{display:flex;gap:16px;align-items:stretch}.box{flex:1;background:#1c2740;border:1px solid #33415f;border-radius:14px;padding:18px 20px;color:#c9d2e3;font-size:20px}.box b{display:block;font-size:23px;margin-bottom:5px}.arrow{align-self:center;color:#ff9d4d;font-size:30px}
pre{background:#0a0f1c;border:1px solid #33415f;border-radius:14px;padding:18px 22px;font:18.5px/1.5 ui-monospace,Menlo,monospace;color:#d7e0f2;white-space:pre-wrap}em{color:#ffb06b;font-style:normal}i{color:#7ee0b0;font-style:normal}table{border-collapse:collapse;width:100%;font-size:21px}td,th{text-align:left;padding:10px 14px;border-bottom:1px solid #33415f;color:#c9d2e3}th{color:#8fa0c0;font-size:17px}
.s{opacity:.16;transition:opacity .4s}.s.on{opacity:1}`;

/**
 * Films `scenario`. With `voice` (a macOS voice such as "Samantha") every caption is also spoken. Gives back the
 * chapters the scenario named, each with the second it starts at.
 */
export async function record(out, scenario, { before, voice } = {}) {
  const sounds = [];
  const chapters = [];
  const dir = mkdtempSync(join(tmpdir(), "demo-video-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${join(dir, "profile")}`,
      `--window-size=${W},${H}`,
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--force-prefers-reduced-motion=false",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let ws;
  try {
    const port = await new Promise((resolve, reject) => {
      let log = "";
      const timer = setTimeout(() => reject(new Error("Chrome didn't start")), 20_000);
      chrome.stderr.on("data", (d) => {
        log += d;
        const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log);
        if (m) (clearTimeout(timer), resolve(m[1]));
      });
    });
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    let id = 0;
    const waiting = new Map();
    const frames = [];
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        // A laptop that slept mid-recording can lose the answer: fail, don't wait for ever.
        const timer = setTimeout(() => reject(new Error(`${method}: no answer from Chrome in 60 seconds`)), 60_000);
        waiting.set(++id, { resolve, reject, method, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (!w) return;
        clearTimeout(w.timer);
        if (m.error) w.reject(new Error(`${w.method}: ${m.error.message}`));
        else w.resolve(m.result);
      } else if (m.method === "Page.screencastFrame") {
        const file = join(dir, `f${String(frames.length).padStart(5, "0")}.jpg`);
        writeFileSync(file, Buffer.from(m.params.data, "base64"));
        frames.push({ file, at: m.params.metadata.timestamp });
        void send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => undefined);
      }
    };
    const evaluate = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const js = JSON.stringify;
    let text = "";
    const waitFor = async (what, check, ms = 15_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await check().catch(() => false)) return;
        await sleep(150);
      }
      const seen = await evaluate("document.body.innerText.slice(0, 600)").catch(() => "");
      throw new Error(`Waited for ${what} at ${await evaluate("location.pathname")}\n${seen}`);
    };
    const place = async (q) => {
      await waitFor(q, () => evaluate(`Boolean(window.__demo?.find(${js(q)}))`));
      await evaluate(`window.__demo.find(${js(q)}).scrollIntoView({ block: "center" })`);
      await sleep(250);
      return evaluate(
        `(() => { const r = window.__demo.find(${js(q)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      );
    };
    const p = {
      evaluate,
      sleep,
      send,
      async goto(url, settle = 900) {
        text = ""; // a caption belongs to the page it was said on
        await send("Page.navigate", { url });
        await waitFor(url, () => evaluate("document.readyState === 'complete' && Boolean(window.__demo)"), 60_000);
        await evaluate(`window.__demo.mount(); window.__demo.caption(${js(text)})`);
        await sleep(settle);
      },
      /** Shows a caption long enough to read. */
      async say(t, ms = Math.max(2200, t.length * 48), spoken = t) {
        text = t;
        let file;
        if (voice) {
          file = join(dir, `say${sounds.length}.aiff`);
          execFileSync("say", ["-v", voice, "-r", "172", "-o", file, spoken]);
        }
        await evaluate(`window.__demo?.caption(${js(t)})`);
        await sleep(file ? p.sound(file) * 1000 + 300 : ms);
        // A spoken line is over when the voice stops: don't leave it on while the next thing happens.
        if (file) await p.caption("");
        if (file) await sleep(200);
      },
      /** A caption without the voice. */
      caption: (t) => ((text = t), evaluate(`window.__demo?.caption(${js(t)})`)),
      /** Adds a sound to the film from this moment; gives back its length in seconds. */
      sound(file) {
        const seconds = Number(
          execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }),
        );
        sounds.push({ file, at: Date.now() / 1000 });
        return seconds;
      },
      chapter(name) {
        chapters.push({ name, at: Date.now() / 1000 });
      },
      /** A page of our own: headings, boxes, code. Parts with class "s" wait for `reveal`. */
      async slide(html) {
        text = "";
        await send("Page.navigate", {
          url: `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><style>${SLIDE}</style><body>${html}</body>`)}`,
        });
        await waitFor("the slide", () => evaluate("document.readyState === 'complete' && Boolean(window.__demo)"));
        await sleep(500);
      },
      reveal: (n = 1) =>
        evaluate(`[...document.querySelectorAll(".s:not(.on)")].slice(0, ${n}).forEach((e) => e.classList.add("on"))`),
      /** Gives a file to a file field, which no click can do. */
      async upload(selector, file) {
        const { result } = await send("Runtime.evaluate", { expression: `document.querySelector(${js(selector)})` });
        await send("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
      },
      async click(q) {
        const { x, y } = await place(q);
        await evaluate(`window.__demo.point(${x}, ${y})`);
        await sleep(550);
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
          await send("Input.dispatchMouseEvent", {
            type,
            x,
            y,
            button: type === "mouseMoved" ? "none" : "left",
            clickCount: 1,
          });
        await sleep(650);
      },
      /** Picks one thing up and drops it on another, slowly enough to follow. */
      async drag(from, to) {
        const mouse = (type, x, y) =>
          send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: 1, clickCount: 1 });
        await place(from);
        const b = await place(to);
        const a = await evaluate(
          `(() => { const r = window.__demo.find(${js(from)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 24 }; })()`,
        );
        await evaluate(`window.__demo.point(${a.x}, ${a.y})`);
        await sleep(600);
        await mouse("mousePressed", a.x, a.y);
        for (let i = 1; i <= 30; i++) {
          const x = a.x + ((b.x - a.x) * i) / 30;
          const y = a.y + ((b.y - a.y) * i) / 30;
          await evaluate(`window.__demo.point(${x}, ${y})`);
          await mouse("mouseMoved", x, y);
          await sleep(35);
        }
        await sleep(400);
        await mouse("mouseReleased", b.x, b.y);
        await sleep(900);
      },
      /** Types into a field, replacing what is there. */
      async fill(q, value) {
        const { x, y } = await place(q);
        await evaluate(`window.__demo.point(${x}, ${y}); (() => { const e = window.__demo.find(${js(q)}); e.focus(); e.select?.(); })()`);
        await sleep(350);
        for (const ch of String(value)) {
          await send("Input.insertText", { text: ch });
          await sleep(Math.min(45, 900 / String(value).length));
        }
        await sleep(250);
      },
      /** Sets a date, number or select the way a person's choice would. */
      async choose(q, value) {
        const { x, y } = await place(q);
        await evaluate(`window.__demo.point(${x}, ${y}); (() => {
          const e = window.__demo.find(${js(q)});
          const v = e.tagName === "SELECT" ? ([...e.options].find((o) => o.value === ${js(value)} || o.text.includes(${js(value)}))?.value ?? "") : ${js(value)};
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, v);
          e.dispatchEvent(new Event("input", { bubbles: true }));
          e.dispatchEvent(new Event("change", { bubbles: true }));
        })()`);
        await sleep(700);
      },
      async see(t, ms) {
        await waitFor(`"${t}"`, () => evaluate(`document.body.innerText.toLowerCase().includes(${js(t.toLowerCase())})`), ms);
      },
      async show(q, hold = 1200) {
        const { x, y } = await place(q);
        await evaluate(`window.__demo.point(${x}, ${y})`);
        await sleep(hold);
      },
      async scroll(by, hold = 1200) {
        await evaluate(`window.scrollBy({ top: ${by}, behavior: "smooth" })`);
        await sleep(hold);
      },
      async title(heading, sub) {
        text = "";
        await send("Page.navigate", {
          url: `data:text/html;charset=utf-8,${encodeURIComponent(
            `<style>@keyframes in{from{opacity:0}}body>*{animation:in .4s}</style><body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;background:#101828;color:#fff;font-family:-apple-system,Helvetica,Arial,sans-serif"><div style="font-size:56px;font-weight:750">${heading}</div><div style="font-size:25px;color:#b7c0d1;margin-top:14px;max-width:950px">${sub}</div></body>`,
          )}`,
        });
        await sleep(2600);
      },
    };
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: OVERLAY });
    await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    // Off camera: signing in and the like.
    if (before) await before(p);
    // Chrome sometimes starts a screencast that sends nothing: ask again until the first frame is in.
    for (let i = 0; i < 5 && !frames.length; i++) {
      if (i) await send("Page.stopScreencast");
      await send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
      // A fresh page in the title's colour, so that there is something to draw.
      await send("Page.navigate", { url: `data:text/html,<body style="background:%23101828">${i}</body>` });
      await sleep(1000);
    }
    if (!frames.length) throw new Error("Chrome sent no frames to record");
    // The film starts here, not on the blank page.
    frames.splice(0, frames.length - 1);
    frames[0].at = Date.now() / 1000;
    const start = frames[0].at;
    sounds.length = 0;
    let failure;
    try {
      await scenario(p);
      await sleep(800);
    } catch (e) {
      failure = e;
    }
    const end = Date.now() / 1000;
    await send("Page.stopScreencast");
    if (failure) {
      const shot = `${out}.failed.png`;
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(shot, Buffer.from((await send("Page.captureScreenshot")).data, "base64"));
      failure.message += `\nScreenshot: ${shot}`;
      throw failure;
    }
    const list = join(dir, "list.txt");
    writeFileSync(
      list,
      frames
        .map((f, i) => `file '${f.file}'\nduration ${Math.max(0.02, (frames[i + 1]?.at ?? end) - f.at).toFixed(3)}`)
        .join("\n") + `\nfile '${frames.at(-1).file}'\n`,
    );
    mkdirSync(dirname(out), { recursive: true });
    execFileSync("ffmpeg", [
      ...["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list],
      ...sounds.flatMap((s) => ["-i", s.file]),
      ...["-vf", `fps=25,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`],
      ...(sounds.length
        ? [
            "-filter_complex",
            sounds.map((s, i) => `[${i + 1}:a]aresample=44100,adelay=${Math.round((s.at - start) * 1000)}:all=1[a${i}]`).join(";") +
              `;${sounds.map((_, i) => `[a${i}]`).join("")}amix=inputs=${sounds.length}:normalize=0:duration=longest[a]`,
            ...["-map", "0:v", "-map", "[a]", "-c:a", "aac", "-b:a", "80k", "-ac", "1"],
          ]
        : []),
      ...["-c:v", "libx264", "-crf", "27", "-preset", "medium", "-movflags", "+faststart", out],
    ]);
    return chapters.map((c) => ({ name: c.name, at: Math.max(0, Math.round(c.at - start)) }));
  } finally {
    ws?.close();
    if (chrome.exitCode === null) {
      const gone = new Promise((r) => chrome.once("exit", r));
      chrome.kill();
      await gone;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
