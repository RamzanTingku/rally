// Makes the beginner's set-up video: one slide per step (screenshot, what, why) with a spoken line.
// Usage: node tools/setup-video/make.mjs <scenes.json> <screens folder> <out.mp4> [--slides-only]
// Needs macOS (`say`), Google Chrome and ffmpeg. No packages.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [scenesFile, shots, out, flag] = process.argv.slice(2);
if (!out) throw new Error("Usage: make.mjs <scenes.json> <screens folder> <out.mp4> [--slides-only]");
const CHROME = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const VOICE = process.env.VOICE ?? "Samantha";
const scenes = JSON.parse(readFileSync(scenesFile, "utf8"));
const work = mkdtempSync(join(tmpdir(), "setup-video-"));
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

const css = `*{box-sizing:border-box;margin:0}body{width:1280px;height:720px;background:#f5f3ee;color:#1d2430;font:24px/1.4 -apple-system,Helvetica,Arial,sans-serif;display:flex;overflow:hidden}
.left{width:712px;padding:36px 0 36px 36px;display:flex;align-items:center}.left img{width:676px;max-height:648px;object-fit:contain;border-radius:10px;box-shadow:0 6px 24px #0003}
.right{flex:1;padding:48px 40px 36px 36px;display:flex;flex-direction:column}.part{font-size:17px;font-weight:600;color:#a3461b}
h1{font-size:36px;line-height:1.15;margin:8px 0 26px}h2{font-size:18px;color:#5b6472;margin-bottom:4px}p{margin-bottom:24px}.why{background:#fff;border-left:5px solid #c8561f;padding:16px 18px;border-radius:6px}.why p{margin:0}
.n{margin-top:auto;font-size:16px;color:#5b6472}.full{width:100%;padding:60px 90px;display:flex;flex-direction:column;justify-content:center}.full h1{font-size:52px}
.boxes{display:flex;gap:22px;margin-top:14px}.box{flex:1;background:#fff;border-radius:10px;padding:22px;font-size:21px;border-top:5px solid #c8561f}.box b{display:block;font-size:25px;margin-bottom:6px}`;

const page = (s, i) => {
  const n = `<div class="n">${i + 1} of ${scenes.length}</div>`;
  const body = s.shot
    ? `<div class="left"><img src="${pathToFileURL(resolve(shots, s.shot))}"></div><div class="right"><div class="part">${esc(s.part)}</div><h1>${esc(s.title)}</h1><h2>What to do</h2><p>${esc(s.what)}</p><div class="why"><h2>Why</h2><p>${esc(s.why)}</p></div>${n}</div>`
    : `<div class="full"><div class="part">${esc(s.part)}</div><h1>${esc(s.title)}</h1>${s.text ? `<p>${esc(s.text)}</p>` : ""}${s.boxes ? `<div class="boxes">${s.boxes.map(([b, t]) => `<div class="box"><b>${esc(b)}</b>${esc(t)}</div>`).join("")}</div>` : ""}</div>`;
  return `<!doctype html><meta charset="utf-8"><style>${css}</style>${body}`;
};

try {
  const slidesDir = flag === "--slides-only" ? out : work;
  mkdirSync(slidesDir, { recursive: true });
  const clips = [];
  for (const [i, s] of scenes.entries()) {
    if (s.shot && !existsSync(join(shots, s.shot))) throw new Error(`Missing screen: ${s.shot}`);
    const id = String(i + 1).padStart(2, "0");
    const html = join(work, `${id}.html`);
    const png = join(slidesDir, `${id}.png`);
    writeFileSync(html, page(s, i));
    run(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1280,720", `--user-data-dir=${join(work, "chrome")}`, "--allow-file-access-from-files", `--screenshot=${png}`, pathToFileURL(html).href]);
    if (flag === "--slides-only") continue;
    const voice = join(work, `${id}.aiff`);
    run("say", ["-v", VOICE, "-r", "165", "-o", voice, s.say ?? `${s.title}. ${s.what} Why? ${s.why}`]);
    const clip = join(work, `${id}.mp4`);
    // A short breath before and after each line.
    const length = Number(run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", voice])) + 1.4;
    run("ffmpeg", ["-v", "error", "-y", "-loop", "1", "-framerate", "10", "-i", png, "-i", voice, "-af", "adelay=500:all=1,apad", "-t", String(length), "-c:v", "libx264", "-tune", "stillimage", "-crf", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ar", "44100", "-ac", "1", clip]);
    clips.push(`file '${clip}'`);
  }
  if (clips.length) {
    const list = join(work, "list.txt");
    writeFileSync(list, clips.join("\n"));
    run("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
  }
  console.log(`${scenes.length} scenes → ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
