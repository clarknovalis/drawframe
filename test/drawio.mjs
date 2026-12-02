// Drives the draw.io page as a host would, through protocol version 1, and
// measures what a host relies on: that a saved diagram loads back without
// loss, that what is not a diagram is refused, that leaving with unsaved
// work is told, and that draw.io runs under the policy the server sends
// (CSP below, the same as deploy/Caddyfile) without asking any other host.
//
//   node test/drawio.mjs [--keep <dir>]
//
// DRAWFRAME_URL=http://127.0.0.1:8493/ runs it against a server of its
// own, such as deploy/'s Caddy, instead of the one here.

import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import puppeteer from "puppeteer-core";

// Keep in step with deploy/Caddyfile.
export const DRAWIO_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; media-src 'self' data: blob:; frame-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
  ".json": "application/json",
  ".txt": "text/plain",
  ".xml": "application/xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function serve(root, fallback) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
    requests.push(path);
    let file = join(root, path === "/" ? fallback : path);
    if (file.endsWith("/")) file = join(file, "index.html");
    try {
      const body = await readFile(file);
      const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream" };
      if (path.startsWith("/drawio/app/")) headers["content-security-policy"] = DRAWIO_CSP;
      response.writeHead(200, headers);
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
const editorUrl = `${process.env.DRAWFRAME_URL || `http://127.0.0.1:${editor.port}/`}drawio/`;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  headless: true,
  // draw.io folds its shape sidebar away on a small screen, and headless
  // Chromium reports one of 800 pixels. The flag reaches every renderer,
  // also that of an editor on another site (DRAWFRAME_URL).
  args: ["--no-proxy-server", "--no-sandbox", "--window-size=1400,900", "--screen-info={1920x1080}"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const errors = [];
page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
page.on("pageerror", (error) => errors.push(String(error)));
const outside = [];
page.on("request", (request) => {
  const url = request.url();
  if (!url.startsWith("http://127.0.0.1:") && !url.startsWith(new URL(editorUrl).origin) && !url.startsWith("data:") && !url.startsWith("blob:")) outside.push(url);
});

await page.goto(`http://127.0.0.1:${host.port}/?editor=${encodeURIComponent(editorUrl)}`);

const SANDBOX = "allow-scripts allow-same-origin";
const waitFor = (type, count = 1, timeout = 60000) =>
  page.waitForFunction((type, count) => window.log.filter((m) => m.type === type).length >= count, { timeout }, type, count);
const last = (type) => page.evaluate((type) => window.log.filter((m) => m.type === type).at(-1), type);
const count = (type) => page.evaluate((type) => window.log.filter((m) => m.type === type).length, type);
const drawio = () => page.frames().find((frame) => frame.url().includes("/drawio/app/"));
const open = async (svg, language = "en", theme = "light") => {
  await page.evaluate((sandbox) => window.open_frame(sandbox), SANDBOX);
  await waitFor("ready");
  await page.evaluate((svg, language, theme) => window.say("load", { svg, theme, language }), svg, language, theme);
  await waitFor("loaded");
  const loaded = await last("loaded");
  // The focus travels from the host through this page into draw.io after
  // `loaded`; on another site that crosses processes and takes a moment.
  // Keys sent before it arrives are lost (as with Excalidraw, samu cab342a4).
  if (loaded.ok) await drawio().waitForFunction(() => document.hasFocus(), { timeout: 5000 });
  return loaded;
};
const save = async () => {
  const before = await count("save");
  await page.keyboard.down("Control");
  await page.keyboard.press("s");
  await page.keyboard.up("Control");
  await waitFor("save", before + 1);
  const saved = await last("save");
  await page.evaluate(() => window.say("saved", { ok: true }));
  return saved.svg;
};
/// The diagram a file carries: the `<diagram>` elements of its `content`.
const diagram = (svg) =>
  page.evaluate((svg) => {
    const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    const file = new DOMParser().parseFromString(root.getAttribute("content"), "application/xml");
    return [...file.getElementsByTagName("diagram")].map((d) => new XMLSerializer().serializeToString(d)).join("\n");
  }, svg);
/// A shape from the sidebar, with a label typed into it, as a person would.
const addShape = async (label) => {
  const frame = drawio();
  const item = await frame.waitForSelector(".geSidebarContainer a.geItem", { visible: true });
  await item.click();
  // draw.io inserts the shape and selects it a moment after the click.
  await new Promise((resolve) => setTimeout(resolve, 500));
  // The click leaves the focus on the sidebar; the label is typed into the
  // shape, which the click left selected.
  await frame.evaluate(() => document.querySelector(".geDiagramContainer").focus());
  await page.keyboard.press("Enter");
  await frame.waitForSelector(".mxCellEditor", { timeout: 5000 }).catch((error) => {
    console.log(errors.join("\n").slice(0, 3000));
    throw error;
  });
  await page.keyboard.type(label);
  // A click on the empty page ends the editing and keeps the text.
  const area = await (await frame.$(".geDiagramContainer")).boundingBox();
  await page.mouse.click(area.x + 30, area.y + area.height - 30);
};

// 1. An empty diagram, a shape put into it and labelled.
const t0 = Date.now();
const loaded = await open(null);
const ready = await last("ready");
check("ready names versions, build and kind", ready.versions?.includes(1) && /draw\.io/.test(ready.build) && ready.kind === "diagram", `${ready.build}, ${ready.kind}`);
check("an empty diagram opens", loaded.ok === true, loaded.error ?? "");
console.log(`     from the frame to loaded: ${Date.now() - t0} ms`);
await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME");

await addShape("Grüße aus dem Rahmen");
const first = await save();
check("the file is an SVG carrying draw.io's file", first.startsWith("<svg") && /content="&lt;mxfile/.test(first));
check("the label is in the file", first.includes("Grüße aus dem Rahmen"));
check("no 'Text is not SVG' line", !first.includes("Text is not SVG"));
check("white background", /background(-color)?:\s*#(ffffff|FFFFFF)/.test(first) || /<rect[^>]*fill="#ffffff"/i.test(first));
console.log(`     a diagram of one labelled shape: ${Buffer.byteLength(first)} bytes`);
if (keep) await mkdir(keep, { recursive: true }).then(() => writeFile(join(keep, "first.drawio.svg"), first));

// 2. Loaded again and saved untouched: the same diagram. Then one more shape.
const again = await open(first);
check("the saved file loads", again.ok === true, again.error ?? "");
const second = await save();
check("load and save keeps the diagram as it was", (await diagram(first)) === (await diagram(second)));
await open(second);
await addShape("Zweite Form");
const third = await save();
check("a second shape is added", third.includes("Zweite Form") && third.includes("Grüße aus dem Rahmen"), `${Buffer.byteLength(third)} bytes`);

// The editor dark, the file still light on white.
await open(third, "en", "dark");
const dark = await save();
check("a diagram saved from the dark editor is light on white", /<rect fill="#ffffff"/.test(dark) && (await diagram(dark)) === (await diagram(third)));

// 3. What must not open.
const plain = await open('<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/></svg>');
check("an SVG without a diagram is refused, not opened empty", plain.ok === false, plain.error ?? "");
const junk = await open("not an svg");
check("junk is refused", junk.ok === false, junk.error ?? "");
const broken = await open('<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;&lt;diagram&gt;no diagram here"><rect width="5" height="5"/></svg>');
check("a broken draw.io file is refused, not opened empty", broken.ok === false, broken.error ?? "");
const compressed = await open('<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;&lt;diagram id=&quot;a&quot;&gt;bm90IGRlZmxhdGVk&lt;/diagram&gt;&lt;/mxfile&gt;"/>');
check("a diagram that does not unpack is refused", compressed.ok === false, compressed.error ?? "");

// 4. Closing: at once when clean; when dirty only after draw.io's own
// question, then with `dirty`.
await open(first);
await page.evaluate(() => window.say("close"));
await waitFor("close");
check("a clean diagram closes at once", (await last("close")).dirty === false);

await open(first, "de");
await addShape("ungespeichert");
await new Promise((resolve) => setTimeout(resolve, 500));
await page.evaluate(() => window.say("close"));
await new Promise((resolve) => setTimeout(resolve, 1000));
check("a dirty diagram does not close without asking", (await count("close")) === 0);
const asked = await drawio().evaluate(() => [...document.querySelectorAll(".geDialog button")].map((b) => b.textContent));
const discard = await drawio().evaluateHandle(() =>
  [...document.querySelectorAll(".geDialog button")].find((b) => !/abbrechen|cancel/i.test(b.textContent)),
);
await discard.click();
await waitFor("close", 1, 5000).catch(() => {});
check("after discarding it closes, dirty", (await last("close"))?.dirty === true, `asked: ${asked.join(" | ")}`);

// 5. A failed save leaves it modified and says so.
await open(first);
await addShape("nochmal");
await page.keyboard.down("Control");
await page.keyboard.press("s");
await page.keyboard.up("Control");
await waitFor("save");
await page.evaluate(() => window.say("saved", { ok: false, error: "test" }));
await new Promise((resolve) => setTimeout(resolve, 500));
const status = await drawio().evaluate(() => document.querySelector(".geStatus")?.textContent ?? "");
check("a failed save is shown", /Not saved/.test(status), status);
await page.evaluate(() => window.say("close"));
await new Promise((resolve) => setTimeout(resolve, 800));
check("and the diagram still counts as unsaved", (await count("close")) === 0);

check("no errors in the console", errors.length === 0, [...new Set(errors)].slice(0, 6).join(" / ").slice(0, 900));
check("nothing asked outside the two servers", outside.length === 0, [...new Set(outside)].slice(0, 4).join(" "));
check("no message from elsewhere", (await page.evaluate(() => window.refused.length)) === 0);
console.log(`     missing: ${[...new Set(editor.requests.missing ?? [])].slice(0, 8).join(" ") || "none"}`);
console.log(`     files of the editor fetched in this run: ${new Set(editor.requests).size}`);

if (keep) {
  await mkdir(keep, { recursive: true });
  await writeFile(join(keep, "first.drawio.svg"), first);
  await writeFile(join(keep, "third.drawio.svg"), third);
  await open(third, "de");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await page.screenshot({ path: join(keep, "drawio.png") });
}

await browser.close();
editor.server.close();
host.server.close();
if (failures.length) {
  console.error(`${failures.length} failed`);
  process.exit(1);
}
