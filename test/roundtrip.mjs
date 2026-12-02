// Drives the built editor in a headless Chromium as a host would, and
// measures what a host relies on:
// that a saved drawing loads back without loss, how large the file is, and
// that the frame runs in its sandbox.
//
//   node test/roundtrip.mjs [--keep <dir>]

import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import puppeteer from "puppeteer-core";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

function serve(root, fallback) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
    requests.push(path);
    const file = join(root, path === "/" ? fallback : path);
    try {
      const body = await readFile(file);
      requests.served = (requests.served ?? 0) + 1;
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      response.end(body);
    } catch {
      (requests.missing ??= []).push(path);
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, requests, port: server.address().port })),
  );
}

const failures = [];
const check = (what, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(what);
};

const keep = process.argv.includes("--keep") ? process.argv[process.argv.indexOf("--keep") + 1] : null;
const editor = await serve("dist", "index.html");
const host = await serve("test", "host.html");
const editorUrl = `http://127.0.0.1:${editor.port}/`;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  headless: true,
  args: ["--no-proxy-server", "--no-sandbox", "--window-size=1400,900"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
page.on("pageerror", (error) => errors.push(String(error)));
const outside = [];
page.on("request", (request) => {
  const url = request.url();
  if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("data:") && !url.startsWith("blob:")) outside.push(url);
});

await page.goto(`http://127.0.0.1:${host.port}/?editor=${encodeURIComponent(editorUrl)}`);

const waitFor = (type, count = 1) =>
  page.waitForFunction((type, count) => window.log.filter((m) => m.type === type).length >= count, { timeout: 30000 }, type, count);
const last = (type) => page.evaluate((type) => window.log.filter((m) => m.type === type).at(-1), type);
const open = async (sandbox, svg) => {
  await page.evaluate((sandbox) => window.open_frame(sandbox), sandbox);
  await waitFor("ready");
  await page.evaluate((svg) => window.say("load", { svg, theme: "light", language: "en" }), svg);
  await waitFor("loaded");
  const loaded = await last("loaded");
  // The host focuses the frame on `loaded`; keys go there from then on.
  if (loaded.ok) await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME");
  return loaded;
};
const save = async (count) => {
  await page.keyboard.down("Control");
  await page.keyboard.press("s");
  await page.keyboard.up("Control");
  await waitFor("save", count);
  const saved = await last("save");
  await page.evaluate(() => window.say("saved", { ok: true }));
  return saved.svg;
};

const SANDBOX = "allow-scripts allow-same-origin";

// 1. An empty drawing, drawn into with mouse and keys as a person would.
const ready = await open(SANDBOX, null).then(() => last("ready"));
check("ready names versions, build and kind", ready.versions?.includes(1) && /excalidraw/.test(ready.build) && ready.kind === "sketch", `${ready.build}, ${ready.kind}`);
check("an empty drawing opens", (await last("loaded")).ok === true);

await page.keyboard.press("r");
await page.mouse.move(300, 300);
await page.mouse.down();
await page.mouse.move(520, 420, { steps: 5 });
await page.mouse.up();
await page.keyboard.press("a");
await page.mouse.move(540, 360);
await page.mouse.down();
await page.mouse.move(760, 360, { steps: 5 });
await page.mouse.up();
await page.keyboard.press("t");
await page.mouse.click(800, 350);
await page.keyboard.type("Grüße aus dem Rahmen");
await page.keyboard.press("Escape");
await page.keyboard.press("x");
await page.mouse.move(320, 520);
await page.mouse.down();
await page.mouse.move(400, 560, { steps: 4 });
await page.mouse.move(480, 520, { steps: 4 });
await page.mouse.up();
await page.keyboard.press("Escape");

const first = await save(1);
check("the file is an SVG with a scene", first.startsWith("<svg") && first.includes("payload-start"));
check("the text is in the file as text", first.includes("Grüße aus dem Rahmen"));
check("the fonts are inside the file", first.includes("@font-face") && first.includes("data:font/woff2"));
check("white background", /<rect[^>]*fill="#ffffff"/.test(first));
console.log(`     a drawing of rectangle, arrow, text, freehand: ${Buffer.byteLength(first)} bytes`);

// 2. Loaded again and saved untouched: the same scene.
const again = await open(SANDBOX, first);
check("the saved file loads", again.ok === true, again.error ?? "");
await page.keyboard.press("r");
await page.mouse.move(900, 600);
await page.mouse.down();
await page.mouse.move(1000, 680, { steps: 4 });
await page.mouse.up();
const second = await save(1);
await open(SANDBOX, second);
await page.keyboard.press("r");
await page.mouse.move(1100, 600);
await page.mouse.down();
await page.mouse.move(1200, 680, { steps: 4 });
await page.mouse.up();
const third = await save(1);

const scene = async (svg) =>
  page.evaluate(async (svg) => {
    const payload = svg.match(/<!-- payload-start -->(.*?)<!-- payload-end -->/s)[1].trim();
    // A string of bytes, one character each: no UTF-8 at this layer.
    const outer = JSON.parse(atob(payload));
    if (!outer.compressed) return JSON.parse(outer.encoded);
    const bytes = Uint8Array.from(outer.encoded, (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    return JSON.parse(await new Response(stream).text());
  }, svg);
const [one, two, three] = [await scene(first), await scene(second), await scene(third)];
const byId = (s) => new Map(s.elements.map((element) => [element.id, JSON.stringify(element)]));
const kept = (from, to) => [...byId(from)].every(([id, json]) => byId(to).get(id) === json);
check("first save holds four elements", one.elements.length === 4, one.elements.map((e) => e.type).join(" "));
check("load and save keeps every element as it was", kept(one, two) && two.elements.length === 5);
check("and again", kept(two, three) && three.elements.length === 6, `${three.elements.length} elements`);
if (process.env.DEBUG) {
  for (const [id, json] of byId(two)) if (byId(three).get(id) !== json) console.log(json, "\n", byId(three).get(id));
  console.log([...new Set(editor.requests)].filter((p) => p.includes("font")).slice(0, 5));
}

// 3. What must not open.
const plain = await open(SANDBOX, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/></svg>');
check("an SVG without a scene is refused, not opened empty", plain.ok === false, plain.error ?? "");
const junk = await open(SANDBOX, "not an svg");
check("junk is refused", junk.ok === false, junk.error ?? "");

// 4. Closing asks when there is unsaved work.
await open(SANDBOX, first);
await page.evaluate(() => window.say("close"));
await waitFor("close");
check("a clean drawing closes at once", (await last("close")).dirty === false);

// 5. A photograph inside a drawing: what it does to the size of the file.
await open(SANDBOX, null);
const editorFrame = page.frames().find((frame) => frame.url().startsWith(editorUrl));
const imageBytes = await editorFrame.evaluate(async () => {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext("2d");
  const pixels = context.createImageData(640, 480);
  for (let i = 0; i < pixels.data.length; i += 1) pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
  context.putImageData(pixels, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  const data = new DataTransfer();
  data.items.add(new File([blob], "noise.jpg", { type: "image/jpeg" }));
  document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  return blob.size;
});
await new Promise((resolve) => setTimeout(resolve, 2500));
const withImage = await save(1);
const pasted = (await scene(withImage)).elements.filter((element) => element.type === "image").length;
console.log(
  pasted === 1
    ? `     a drawing holding one image of ${imageBytes} bytes: ${Buffer.byteLength(withImage)} bytes, ${(Buffer.byteLength(withImage) / imageBytes).toFixed(2)} times the image`
    : "     the image could not be pasted in this run: not measured",
);

const before = errors.filter((text) => !/favicon/.test(text)).length;
check("no errors in the console", before === 0, errors.slice(0, before).join(" / ").slice(0, 600));

// 6. The stricter sandbox, without an origin of its own.
await page.evaluate(() => window.open_frame("allow-scripts"));
const strict = await page
  .waitForFunction(() => window.log.some((m) => m.type === "ready"), { timeout: 8000 })
  .then(() => true, () => false);
console.log(`     sandbox="allow-scripts" alone: ${strict ? "the editor starts" : "the editor does not start"}`);

check("nothing asked outside the two servers", outside.length === 0, outside.slice(0, 3).join(" "));
check("no message from elsewhere", (await page.evaluate(() => window.refused.length)) === 0);
const real = errors.filter((text) => !/favicon/.test(text)).slice(before);
console.log(`     console errors of the stricter sandbox: ${real.length}${real.length ? `\n       ${[...new Set(real)].slice(0, 6).join("\n       ")}` : ""}`);

const fonts = editor.requests.filter((path) => path.startsWith("/fonts/"));
console.log(`     missing: ${[...new Set(editor.requests.missing ?? [])].slice(0, 8).join(" ")}`);
console.log(`     font files fetched: ${[...new Set(fonts)].length}`);
let transferred = 0;
for (const path of new Set(editor.requests)) {
  transferred += await stat(join("dist", path === "/" ? "index.html" : path)).then((s) => s.size, () => 0);
}
console.log(`     bytes of the editor fetched in this run, uncompressed: ${transferred}`);

if (keep) {
  await mkdir(keep, { recursive: true });
  await writeFile(join(keep, "first.excalidraw.svg"), first);
  await writeFile(join(keep, "third.excalidraw.svg"), third);
  await page.evaluate((s) => window.open_frame(s), SANDBOX);
  await waitFor("ready");
  await page.evaluate((svg) => window.say("load", { svg, theme: "light", language: "de" }), third);
  await waitFor("loaded");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await page.screenshot({ path: join(keep, "editor.png") });
}

await browser.close();
editor.server.close();
host.server.close();
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
