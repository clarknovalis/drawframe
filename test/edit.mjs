// Runs `drawframe edit` as a person would: the command, a browser at the
// address it prints, a drawing, a save, and then the file on the disk.
//
//   node test/edit.mjs [--keep <dir>]
//
// DRAWFRAME_URL=<address> runs it against an editor on a server of its
// own instead of `dist/`.

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const failures = [];
const check = (what, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(what);
};

const keep = process.argv.includes("--keep") ? process.argv[process.argv.indexOf("--keep") + 1] : null;
const dir = keep ?? (await mkdtemp(join(tmpdir(), "drawframe-edit-")));
await mkdir(dir, { recursive: true });

/// The command, its address once it has printed one, and how it ended.
function edit(...args) {
  const child = spawn(process.execPath, ["bin/drawframe.mjs", "edit", ...args, "--no-open"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  const exit = new Promise((resolve) => child.on("exit", (code) => resolve({ code, stderr, stdout })));
  const url = new Promise((resolve, reject) => {
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      const found = stderr.match(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/$/m);
      if (found) resolve(found[0]);
    });
    exit.then(({ code }) => reject(new Error(`left with ${code} before printing an address: ${stderr}`)));
  });
  url.catch(() => {});
  return { child, url, exit, saved: () => (stderr.match(/^saved /gm) ?? []).length };
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  headless: true,
  args: ["--no-proxy-server", "--no-sandbox", "--window-size=1400,900", "--screen-info={1920x1080}"],
});
const errors = [];
const visit = async (url) => {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on("console", (message) => message.type() === "error" && !/favicon/.test(message.text()) && errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(url);
  return page;
};
const waitFor = (page, type, timeout = 60000) =>
  page.waitForFunction((type) => window.log.some((m) => m.type === type), { timeout }, type);
const last = (page, type) => page.evaluate((type) => window.log.filter((m) => m.type === type).at(-1), type);
const until = async (what, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; ) {
    if (await what()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};
const rectangle = async (page, x, y) => {
  await page.keyboard.press("r");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y + 120, { steps: 5 });
  await page.mouse.up();
};
const ctrlS = async (page) => {
  await page.keyboard.down("Control");
  await page.keyboard.press("s");
  await page.keyboard.up("Control");
};
/// The elements of the scene a sketch carries.
const elements = (page, svg) =>
  page.evaluate(async (svg) => {
    const outer = JSON.parse(atob(svg.match(/<!-- payload-start -->(.*?)<!-- payload-end -->/s)[1].trim()));
    if (!outer.compressed) return JSON.parse(outer.encoded).elements.length;
    const bytes = Uint8Array.from(outer.encoded, (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    return JSON.parse(await new Response(stream).text()).elements.length;
  }, svg);

// 1. What is not a call of it.
const none = await edit().exit;
check("without a file: usage, exit 2", none.code === 2 && /usage/.test(none.stderr) && none.stdout === "");
const wrong = await edit(join(dir, "picture.svg")).exit;
check("a name of neither kind: exit 2", wrong.code === 2 && /must end in/.test(wrong.stderr), wrong.stderr.trim());

// 2. A sketch that is not there yet: drawn, saved, on the disk.
const sketch = join(dir, "new.excalidraw.svg");
await rm(sketch, { force: true });
let run = edit(sketch);
let url = await run.url;
let page = await visit(url);
await waitFor(page, "loaded");
check("a file that is not there opens as an empty sketch", (await last(page, "loaded")).ok === true && (await last(page, "ready")).kind === "sketch");
await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME");
await rectangle(page, 300, 300);
await ctrlS(page);
check("the save reaches the disk", await until(() => run.saved() === 1));
const first = await readFile(sketch, "utf8");
check("the file is an SVG with one element", first.startsWith("<svg") && (await elements(page, first)) === 1, `${Buffer.byteLength(first)} bytes`);
check("nothing is left beside it", (await readdir(dir)).every((name) => !name.endsWith(".tmp")));

// Nobody without the path gets at the file.
const port = new URL(url).port;
const other = await fetch(`http://127.0.0.1:${port}/${"0".repeat(32)}/file`);
const put = await fetch(`http://127.0.0.1:${port}/file`, { method: "PUT", body: "<svg/>" });
check("another path reads and writes nothing", other.status === 404 && put.status === 404 && (await readFile(sketch, "utf8")) === first);

// The editor's own way out ends the command.
await page.evaluate((origin) => document.querySelector("iframe").contentWindow.postMessage({ frame: "draw", version: 1, type: "close" }, origin), new URL((await page.frames()[1].url())).origin);
const closed = await run.exit;
check("closing the editor ends the command with 0", closed.code === 0 && closed.stdout === "", closed.stderr.trim().split("\n").at(-1));
await page.close();

// 3. The same file again: what was drawn is there, and one more is added.
run = edit(sketch);
page = await visit(await run.url);
await waitFor(page, "loaded");
check("the saved file opens again", (await last(page, "loaded")).ok === true);
await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME");
await rectangle(page, 700, 500);
await ctrlS(page);
await until(() => run.saved() === 1);
const second = await readFile(sketch, "utf8");
check("it holds both rectangles", (await elements(page, second)) === 2);
if (keep) await page.screenshot({ path: join(dir, "edit.png") });
// A tab that is closed ends the command too.
await page.close();
check("closing the tab ends the command with 0", (await run.exit).code === 0);

// 4. A file the editor cannot read fails the command and stays as it is.
const plain = join(dir, "plain.excalidraw.svg");
await writeFile(plain, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/></svg>');
run = edit(plain);
page = await visit(await run.url);
const refused = await run.exit;
check("an SVG without a scene: exit 1, with the reason", refused.code === 1 && /drawframe: \S/.test(refused.stderr), refused.stderr.trim().split("\n").at(-1));
check("and is not written over", (await readFile(plain, "utf8")).includes('<rect width="5"'));
await page.close();

// 5. The other ending opens the other editor.
const diagram = join(dir, "new.drawio.svg");
await rm(diagram, { force: true });
run = edit(diagram);
page = await visit(await run.url);
await waitFor(page, "loaded");
check("a .drawio.svg opens draw.io", (await last(page, "loaded")).ok === true && (await last(page, "ready")).kind === "diagram");
const drawio = page.frames().find((frame) => frame.url().includes("/drawio/app/"));
await drawio.waitForFunction(() => document.hasFocus(), { timeout: 5000 });
await (await drawio.waitForSelector(".geSidebarContainer a.geItem", { visible: true })).click();
await new Promise((resolve) => setTimeout(resolve, 500));
await drawio.evaluate(() => document.querySelector(".geDiagramContainer").focus());
await ctrlS(page);
check("its save reaches the disk", await until(() => run.saved() === 1));
const drawn = await readFile(diagram, "utf8").catch(() => "");
check("the file carries draw.io's file", drawn.startsWith("<svg") && /content="&lt;mxfile/.test(drawn), `${Buffer.byteLength(drawn)} bytes`);
await page.close();
check("closing the tab ends the command with 0", (await run.exit).code === 0);

check("no errors in the console", errors.length === 0, [...new Set(errors)].slice(0, 6).join(" / ").slice(0, 900));

await browser.close();
if (!keep) await rm(dir, { recursive: true });
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
