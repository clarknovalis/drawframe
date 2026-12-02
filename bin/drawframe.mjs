#!/usr/bin/env node
// A host for one file on this machine: opens the editor in the browser,
// hands it the file and writes back what it saves.
//
//   drawframe edit <file> [--editor <url>] [--no-open]
//
// The ending names the editor: `.excalidraw.svg` a sketch, `.drawio.svg` a
// diagram. A file that is not there yet is made by the first save.
//
// The editor is the one at `--editor` or DRAWFRAME_URL, else this
// repository's `dist/`, served here on a port of its own. The host page
// is served on another port of 127.0.0.1, under a path only this run
// knows: no other page on this machine can read or write the file.
//
// Exit codes: 0 the editor was closed, 1 it failed, 2 wrong usage.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: drawframe edit <file.excalidraw.svg | file.drawio.svg> [--editor <url>] [--no-open]";

// Keep in step with deploy/Caddyfile.
const DRAWIO_CSP =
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

const KINDS = [
  { ending: ".excalidraw.svg", kind: "sketch", page: "" },
  { ending: ".drawio.svg", kind: "diagram", page: "drawio/" },
];

function fail(message, code = 1) {
  console.error(`drawframe: ${message}`);
  process.exit(code);
}

function listen(server) {
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));
}

/// Hands out `dist/` as deploy/'s Caddy does, for a run without a server.
async function serveDist() {
  const root = fileURLToPath(new URL("../dist/", import.meta.url));
  if (!(await stat(join(root, "index.html")).catch(() => null))) {
    fail("no editor: build this repository (corepack pnpm build), or name one with --editor or DRAWFRAME_URL");
  }
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
    const file = join(root, path.endsWith("/") ? `${path}index.html` : path);
    try {
      const body = await readFile(file);
      const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream" };
      if (path.startsWith("/drawio/app/")) headers["content-security-policy"] = DRAWIO_CSP;
      response.writeHead(200, headers).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return `http://127.0.0.1:${await listen(server)}/`;
}

/// The host page: what the README asks of a host, for one file.
function hostPage({ editor, kind, name, nonce }) {
  const config = JSON.stringify({ editor, kind }).replaceAll("<", "\\u003c");
  const title = name.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  return `<!doctype html>
<meta charset="utf-8" />
<title>${title}</title>
<link rel="icon" href="data:," />
<style nonce="${nonce}">
  html, body { margin: 0; height: 100%; font: 16px system-ui, sans-serif; }
  iframe { border: 0; width: 100%; height: 100%; display: block; }
  p { margin: 0; padding: 2rem; }
</style>
<script nonce="${nonce}">
  const { editor, kind } = ${config};
  const origin = new URL(editor).origin;
  window.log = [];
  let over = false;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.allow = "clipboard-read; clipboard-write";
  frame.src = editor;
  const say = (type, body = {}) =>
    frame.contentWindow.postMessage({ frame: "draw", version: 1, type, ...body }, origin);
  /// Ends the run: the page says why, the command leaves with that.
  const end = (text, error) => {
    if (over) return;
    over = true;
    frame.remove();
    document.body.append(Object.assign(document.createElement("p"), { textContent: text }));
    navigator.sendBeacon(error == null ? "closed" : "failed", error ?? "");
  };
  window.addEventListener("message", async (event) => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    const message = event.data;
    if (message?.frame !== "draw") return;
    window.log.push(message);
    if (message.type === "ready") {
      if (message.kind !== kind) return end("Not the editor for this file.", \`the page at \${editor} is not the editor for a \${kind}\`);
      const file = await fetch("file");
      say("load", {
        svg: file.status === 200 ? await file.text() : null,
        theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        language: navigator.language.startsWith("de") ? "de" : "en",
      });
    } else if (message.type === "loaded") {
      if (message.ok) frame.focus();
      else end(\`This file cannot be opened: \${message.error}\`, String(message.error));
    } else if (message.type === "save") {
      const kept = await fetch("file", { method: "PUT", body: message.svg }).catch((error) => error);
      if (kept.ok) say("saved", { ok: true });
      else say("saved", { ok: false, error: kept.ok === false ? await kept.text() : String(kept) });
    } else if (message.type === "close") {
      end("Closed. This tab can go.");
      window.close();
    }
  });
  // A tab that is closed ends the run as the editor's own button does.
  window.addEventListener("pagehide", () => over || navigator.sendBeacon("closed"));
  document.addEventListener("DOMContentLoaded", () => document.body.append(frame));
</script>
`;
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
let editorBase = process.env.DRAWFRAME_URL || null;
let open = true;
const words = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--no-open") open = false;
  else if (args[i] === "--editor" && args[i + 1]) editorBase = args[(i += 1)];
  else if (args[i].startsWith("--")) fail(`unknown option ${args[i]}\n${USAGE}`, 2);
  else words.push(args[i]);
}
if (words.length !== 2 || words[0] !== "edit") fail(USAGE, 2);
const file = resolve(words[1]);
const found = KINDS.find(({ ending }) => file.endsWith(ending));
if (!found) fail(`${basename(file)}: the name must end in ${KINDS.map((k) => k.ending).join(" or ")}`, 2);
if (editorBase && !URL.canParse(editorBase)) fail(`--editor: not an address: ${editorBase}`, 2);
if ((await stat(file).catch(() => null))?.isDirectory()) fail(`${file} is a directory`, 2);

editorBase ??= await serveDist();
const editor = new URL(found.page, editorBase.endsWith("/") ? editorBase : `${editorBase}/`).href;
const token = randomBytes(16).toString("hex");
const nonce = randomBytes(16).toString("base64");
const page = hostPage({ editor, kind: found.kind, name: basename(file), nonce });
const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-src ${new URL(editor).origin}; connect-src 'self'; img-src data:`;

const bodyOf = async (request) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
};

const server = createServer(async (request, response) => {
  const [, given, what, ...rest] = new URL(request.url, "http://x").pathname.split("/");
  if (given !== token || rest.length) return response.writeHead(404).end();
  const route = `${request.method} ${what}`;
  if (route === "GET ") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": policy }).end(page);
  } else if (route === "GET file") {
    try {
      const body = await readFile(file);
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(body);
    } catch (error) {
      if (error.code === "ENOENT") response.writeHead(204).end();
      else response.writeHead(500).end(error.message);
    }
  } else if (route === "PUT file") {
    try {
      const body = await bodyOf(request);
      // Beside the file and renamed over it: a save that breaks off leaves
      // the drawing as it was.
      const beside = `${file}.${process.pid}.tmp`;
      await writeFile(beside, body);
      await rename(beside, file);
      console.error(`saved ${file} (${body.length} bytes)`);
      response.writeHead(204).end();
    } catch (error) {
      console.error(`drawframe: not saved: ${error.message}`);
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" }).end(error.message);
    }
  } else if (route === "POST closed" || route === "POST failed") {
    const why = (await bodyOf(request)).toString();
    response.writeHead(204).end();
    if (what === "failed") fail(why || "the editor failed");
    process.exit(0);
  } else {
    response.writeHead(404).end();
  }
});

const url = `http://127.0.0.1:${await listen(server)}/${token}/`;
console.error(`editing ${file}\n${url}`);
if (open) {
  const [command, ...rest] =
    process.platform === "darwin" ? ["open"] : process.platform === "win32" ? ["cmd", "/c", "start", ""] : ["xdg-open"];
  spawn(command, [...rest, url], { stdio: "ignore", detached: true })
    .on("error", () => console.error("drawframe: no browser opened; open the address above"))
    .unref();
}
