/**
 * Makes the demo video: node demo/record.ts <output.mp4>
 * It runs the real page and the real scripted agent on a new demo shop, and takes
 * a sharp picture of the page after each step. The pictures are then joined with
 * title cards, a camera and a pointer. Needs ffmpeg and a finished `npm run build`.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium, type Locator } from "@playwright/test";

const FPS = 30;
const PAGE = { width: 1280, height: 720 };
const FULL = { x: 640, y: 360, zoom: 1 };
/** Seconds for a cross-fade between two pictures or to a title card. */
const FADE = 0.35;

const ROOT = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? "video.mp4");
const folder = mkdtempSync(join(tmpdir(), "preflight-video-"));
const db = join(folder, "demo.db");
const node = (args: string[], env = {}) => spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env } });

/** A value that moves smoothly from one place to the next. */
class Track<T extends Record<string, number>> {
  private readonly first: { start: number; seconds: number; from: T; to: T };
  private readonly moves: { start: number; seconds: number; from: T; to: T }[] = [];
  constructor(first: T) { this.first = { start: 0, seconds: 0, from: first, to: first }; }
  move(to: T, start: number, seconds: number): void { this.moves.push({ start, seconds, from: this.at(start), to }); }
  at(time: number): T {
    const { start, seconds, from, to } = this.moves.findLast((m) => m.start <= time) ?? this.first;
    const part = seconds === 0 ? 1 : Math.min(1, (time - start) / seconds);
    const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
    return Object.fromEntries(Object.keys(to).map((key) => [key, (from[key] ?? 0) + ((to[key] ?? 0) - (from[key] ?? 0)) * eased])) as T;
  }
}

execFileSync(process.execPath, [join(ROOT, "src/store/create.ts"), db, "--demo"]);
const web = node(["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4322"], { PREFLIGHT_DB: db });
const signInLink = await new Promise<string>((found) => {
  let text = "";
  web.stdout.on("data", (chunk: Buffer) => {
    text += chunk.toString();
    const link = /http:\S+token=\S+/.exec(text)?.[0];
    if (link && text.includes("Ready")) found(link);
  });
});
const agent = node(["demo/agent.ts", db]);
let said = "";
agent.stdout.on("data", (chunk: Buffer) => { said += chunk.toString(); });
const browser = await chromium.launch();

try {
  const page = await browser.newPage({ viewport: PAGE, deviceScaleFactor: 3, reducedMotion: "reduce" });
  await page.goto(signInLink);

  // ---- Part 1: use the page, and write down what the video shows when ----
  let time = 0;
  const pictures: { start: number; fade: number; file: string }[] = [];
  const titles: { start: number; end: number; lines: string[]; small: string }[] = [];
  const camera = new Track(FULL);
  const pointer = new Track({ x: 900, y: 560, shown: 0, press: 0 });

  const wait = (seconds: number) => { time += seconds; };
  const picture = async (fade = FADE) => {
    const file = `${pictures.length}.png`;
    await page.screenshot({ path: join(folder, file) });
    pictures.push({ start: time, fade, file });
  };
  const title = (seconds: number, lines: string[], small = "") => {
    titles.push({ start: time, end: time + seconds, lines, small });
    time += seconds;
  };
  const look = (to: typeof FULL, seconds = 1.1) => { camera.move(to, time, seconds); time += seconds; };
  /** Moves the pointer to a button and presses it. */
  const click = async (target: Locator) => {
    const box = await target.boundingBox();
    if (!box) throw new Error("Nothing to click");
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    pointer.move({ ...pointer.at(time), shown: 1 }, time, 0.2);
    time += 0.2;
    pointer.move({ ...to, shown: 1, press: 0 }, time, 0.9);
    time += 0.8;
    await page.mouse.move(to.x, to.y);
    await sleep(250);
    await picture(0.15);
    time += 0.35;
    pointer.move({ ...to, shown: 1, press: 1 }, time, 0.1);
    time += 0.1;
    pointer.move({ ...to, shown: 1, press: 0 }, time, 0.15);
    await page.mouse.click(to.x, to.y);
  };
  const hidePointer = () => { pointer.move({ ...pointer.at(time), shown: 0 }, time, 0.25); };
  const scroll = async (from: number, to: number, seconds: number) => {
    const steps = Math.round(seconds * FPS);
    const track = new Track({ y: from });
    track.move({ y: to }, 0, seconds);
    for (let i = 1; i <= steps; i++) {
      await page.evaluate((y) => { window.scrollTo(0, y); }, track.at(i / FPS).y);
      time += 1 / FPS;
      await picture(0);
    }
  };
  /** The buttons lock for a moment after each answer, then fade back to their usual colour. */
  const unlocked = async () => {
    await page.locator('button[aria-disabled="true"]').first().waitFor({ state: "detached" });
    await sleep(300);
  };
  /** Lets the scripted agent do its next step. */
  const next = async () => {
    while (!said.includes("Press Enter")) await sleep(50);
    said = "";
    agent.stdin.write("\n");
  };

  await page.getByText("Nothing needs your approval.").waitFor();
  title(3.4, ["AI can run your store.", "But would you know what", "you're approving?"]);

  // 90% off everything is blocked.
  title(2.3, ["An AI agent asks for", "90% off everything."]);
  await picture(0);
  wait(0.8);
  const full = page.getByText("Full request").first();
  await next();
  await full.waitFor();
  await picture();
  wait(0.9);
  look({ x: 934, y: 265, zoom: 1.85 });
  wait(1.4);
  await click(full);
  await page.getByText("Blocked by your limits.").waitFor();
  await picture();
  hidePointer();
  wait(0.4);
  await scroll(0, 245, 1.1);
  wait(3.2);
  await page.evaluate(() => { window.scrollTo(0, 0); });
  await full.click();
  await page.mouse.move(640, 640);

  // 25% off six products waits for the merchant.
  title(2.3, ["So it asks for less:", "25% off six old products."]);
  camera.move(FULL, time - 1, 0);
  pointer.move({ x: 900, y: 420, shown: 0, press: 0 }, time - 1, 0);
  const approve = page.getByRole("button", { name: /^Approve/ });
  await next();
  await approve.waitFor();
  await picture(0);
  wait(1.6);
  look({ x: 402, y: 385, zoom: 1.6 });
  wait(2.8);
  await scroll(0, 330, 1.4);
  wait(2.2);
  look(FULL);
  await click(approve);
  await page.getByText("The change is live.").waitFor();
  await page.evaluate(() => { window.scrollTo(0, 0); });
  await page.mouse.move(640, 640);
  await unlocked();
  await picture();
  wait(2);

  // Undo.
  hidePointer();
  title(1.9, ["Changed your mind?", "Undo it."]);
  pointer.move({ x: 700, y: 520, shown: 0, press: 0 }, time - 1, 0);
  wait(0.4);
  await click(page.getByRole("button", { name: /^Undo/ }));
  await page.getByText(/^Undone:/).waitFor();
  await page.mouse.move(640, 640);
  await unlocked();
  await picture();
  wait(2);

  // The sixth small refund waits.
  hidePointer();
  title(2.6, ["Small refunds run", "by themselves.", "The sixth one waits for you."]);
  await next(); // It checks the merchant's answer first.
  await next();
  await approve.waitFor();
  await page.reload(); // Clears the last result line.
  await approve.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await picture(0);
  wait(2);
  look({ x: 402, y: 325, zoom: 1.6 });
  wait(2.4);
  look(FULL);
  wait(0.5);
  title(4, ["Preflight"], "See the cost before you say yes.");
  const length = time;

  // ---- Part 2: draw every frame ----
  const font = (name: string) => `url(data:font/woff2;base64,${readFileSync(join(ROOT, `src/app/fonts/${name}.woff2`), "base64")})`;
  writeFileSync(join(folder, "stage.html"), `<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: Text; font-weight: 700; src: ${font("NationalPark-Bold")}; }
    @font-face { font-family: Price; font-weight: 700; src: ${font("BigShoulders-Bold")}; }
    body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: #fbfcff; color: #1b2063; font: 700 100px/1.15 Text; }
    #world { position: absolute; width: ${PAGE.width}px; height: ${PAGE.height}px; transform-origin: 0 0; }
    img { position: absolute; inset: 0; width: 100%; height: 100%; }
    #pointer { position: absolute; left: 0; top: 0; transform-origin: 3px 3px; filter: drop-shadow(0 3px 5px #1b206355); }
    #title { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; background: #fbfcff; }
    #title[data-end] { background: #ffe88f; }
    #title[data-end] #lines { font: 700 220px/1 Price; }
    #small { font-size: 52px; margin-top: 28px; } #small:empty { display: none; }
  </style><div id="world"><img id="under"><img id="over"></div>
  <svg id="pointer" width="44" height="60" viewBox="0 0 13 18"><path d="M1 1v14l3.5-3.2 2.2 5 2.2-1-2.2-4.8h4.6z" fill="#fbfcff" stroke="#1b2063"/></svg>
  <div id="title"><div id="lines"></div><div id="small"></div></div>`);

  const round = (value: number) => Math.round(value * 1000) / 1000;
  const frameAt = (at: number) => {
    const index = pictures.findLastIndex((p) => p.start <= at + 1e-6);
    const now = pictures[index] ?? { start: 0, fade: 0, file: "0.png" };
    const over = now.fade === 0 ? 1 : Math.min(1, (at - now.start) / now.fade);
    const last = titles.at(-1);
    const card = titles.find((t) => at >= t.start - FADE && at < t.end) ?? titles.find((t) => at >= t.end && at < t.end + FADE);
    // The card fades over the page. Its words come after it and leave before it, so they never overlap the page.
    const follows = card === titles[0] || titles.some((t) => t.end === card?.start);
    const leads = card === last || titles.some((t) => t.start === card?.end);
    const words = card === undefined ? 0 : Math.min(card === titles[0] && at < 1 ? 1 : (at - card.start) / FADE, card === last ? 1 : (card.end - at) / FADE);
    const paper = card === undefined ? 0 : Math.min(follows ? 1 : (at - card.start + FADE) / FADE, leads ? 1 : (card.end + FADE - at) / FADE);
    const { x, y, zoom } = camera.at(at);
    const scale = (1920 / PAGE.width) * zoom;
    const left = Math.min(0, Math.max(1920 - PAGE.width * scale, 960 - x * scale));
    const top = Math.min(0, Math.max(1080 - PAGE.height * scale, 540 - y * scale));
    const p = pointer.at(at);
    return {
      under: over < 1 ? (pictures[index - 1]?.file ?? now.file) : now.file,
      over: now.file, overShown: round(over),
      world: `translate(${round(left)}px, ${round(top)}px) scale(${round(scale)})`,
      pointer: `translate(${round(left + p.x * scale)}px, ${round(top + p.y * scale)}px) scale(${round(1 - 0.14 * p.press)})`,
      pointerShown: round(p.shown),
      title: round(Math.max(0, Math.min(1, paper))), words: round(Math.max(0, Math.min(1, words))),
      lines: card?.lines ?? [], small: card?.small ?? "",
    };
  };

  // A frame that looks the same as the one before is copied, not drawn again.
  const frames = Array.from({ length: Math.round(length * FPS) }, (_, i) => JSON.stringify(frameAt(i / FPS)));
  const name = (i: number) => join(folder, `f${String(i).padStart(5, "0")}.jpg`);
  const drawn = frames.flatMap((frame, i) => (frame === frames[i - 1] ? [] : [i]));
  const WORKERS = 4;
  await Promise.all(Array.from({ length: WORKERS }, async (_, worker) => {
    const stage = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await stage.goto(pathToFileURL(join(folder, "stage.html")).href);
    const share = Math.ceil(drawn.length / WORKERS);
    for (const i of drawn.slice(worker * share, (worker + 1) * share)) {
      await stage.evaluate(async (frame) => {
        const f = JSON.parse(frame) as { under: string; over: string; overShown: number; world: string; pointer: string; pointerShown: number; title: number; words: number; lines: string[]; small: string };
        const find = (id: string) => document.getElementById(id) as HTMLElement;
        for (const id of ["under", "over"] as const) {
          const img = find(id) as HTMLImageElement;
          if (img.getAttribute("src") !== f[id]) { img.src = f[id]; await img.decode(); }
        }
        find("over").style.opacity = String(f.overShown);
        find("world").style.transform = f.world;
        find("pointer").style.transform = f.pointer;
        find("pointer").style.opacity = String(f.pointerShown);
        find("title").style.opacity = String(f.title);
        find("title").toggleAttribute("data-end", f.small !== "");
        find("lines").replaceChildren(...f.lines.map((text) => Object.assign(document.createElement("div"), { textContent: text })));
        find("small").textContent = f.small;
        find("lines").style.opacity = find("small").style.opacity = String(f.words);
        await document.fonts.ready;
      }, frames[i] ?? "");
      await stage.screenshot({ path: name(i), type: "jpeg", quality: 97 });
    }
    await stage.close();
  }));
  frames.forEach((_, i) => { if (!drawn.includes(i)) copyFileSync(name(i - 1), name(i)); });

  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(folder, "f%05d.jpg"), "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]);
  console.log(`Saved ${out}: ${Math.round(length)} seconds, ${pictures.length} pictures of the page.`);
} finally {
  await browser.close();
  agent.kill();
  web.kill();
  rmSync(folder, { recursive: true, force: true });
}
