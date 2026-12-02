// draw.io behind protocol version 1. The host speaks to this page as to the
// Excalidraw one; this page speaks draw.io's embed protocol to draw.io in a
// frame of its own, on the same origin, and does what a host would
// otherwise do itself:
//
//   - the two-step save: draw.io's `save` carries only its XML, the file
//     comes from an `export` as xmlsvg, light on white;
//   - the check that a file is a diagram before draw.io sees it: an SVG
//     without draw.io's scene is answered `loaded { ok: false }` and never
//     opened as an empty diagram;
//   - telling the host whether the user leaves with unsaved work.
//
// draw.io answers its parent with target "*"; only messages whose source is
// its own frame are taken.

import { VERSION, listen, send } from "../protocol.js";

const WORDS = {
  en: { failed: "Not saved", conflict: "Saved beside a newer version", unread: "not a draw.io diagram" },
  de: { failed: "Nicht gespeichert", conflict: "Neben einer neueren Fassung gespeichert", unread: "kein draw.io-Diagramm" },
};
const LOAD_TIMEOUT = 60_000;

let frame = null;
let words = WORDS.en;
let first = null; // the file `load` brought, once draw.io says `init`
let theme = "light";
let opened = false; // `loaded` has gone out
let timer = null;
let current = null; // the diagram's XML as draw.io last reported it
let kept = null; // the XML the host last kept
let pending = null; // the XML of the save under way
let saving = false;

/// A diagram of draw.io's file: either a graph model inside, or one
/// compressed (deflate, base64, URI-encoded), as draw.io writes it.
async function readable(diagram) {
  if ([...diagram.children].some((child) => child.localName === "mxGraphModel")) return true;
  const text = diagram.textContent.trim();
  if (!text) return false;
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const model = decodeURIComponent(await new Response(stream).text());
  const doc = new DOMParser().parseFromString(model, "application/xml");
  return !doc.getElementsByTagName("parsererror").length && doc.documentElement.localName === "mxGraphModel";
}

/// Why `svg` is no diagram, or null when it is one: an SVG whose root
/// carries draw.io's file in its `content` attribute, every diagram of it
/// readable. draw.io itself opens a file it cannot read as an empty
/// diagram, without an error.
async function unreadable(svg) {
  if (typeof svg !== "string") return "the file is not text";
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (doc.getElementsByTagName("parsererror").length || root.localName !== "svg") return "the file is not an SVG";
  const content = root.getAttribute("content") ?? "";
  if (!/^\s*<mxfile[\s>]/.test(content)) return `the SVG is ${words.unread}`;
  const file = new DOMParser().parseFromString(content, "application/xml");
  const diagrams = [...file.getElementsByTagName("diagram")];
  if (file.getElementsByTagName("parsererror").length || !diagrams.length) return "the draw.io file in the SVG is broken";
  for (const diagram of diagrams) {
    const ok = await readable(diagram).catch(() => false);
    if (!ok) return "a diagram in the draw.io file cannot be read";
  }
  return null;
}

function draw(message) {
  frame?.contentWindow?.postMessage(JSON.stringify(message), location.origin);
}

/// Keys belong to the diagram: when the host gives this page the focus, it
/// goes on to draw.io's drawing area, else the first Ctrl+S goes nowhere.
function focus() {
  if (!frame || !opened) return;
  frame.focus();
  frame.contentDocument?.querySelector(".geDiagramContainer")?.focus({ preventScroll: true });
}

function fail(error) {
  clearTimeout(timer);
  if (!opened) send("loaded", { ok: false, error });
  opened = true;
  frame?.remove();
  frame = null;
}

/// The file the export produced: draw.io hands a data URI.
function svgOf(data) {
  const comma = data.indexOf(",");
  const head = data.slice(0, comma);
  const body = data.slice(comma + 1);
  if (!head.startsWith("data:image/svg+xml")) throw new Error(`export gave ${head}`);
  if (!head.endsWith(";base64")) return decodeURIComponent(body);
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function fromDrawio(event) {
  if (!frame || event.source !== frame.contentWindow || typeof event.data !== "string") return;
  let message;
  try {
    message = JSON.parse(event.data);
  } catch {
    return;
  }
  switch (message.event) {
    case "init":
      draw({
        action: "load",
        xml: first ?? "",
        autosave: 1,
        dark: theme === "dark",
        modified: "unsavedChanges",
        saveAndExit: "0",
      });
      break;
    case "load":
      if (message.error) {
        fail(String(message.error));
        break;
      }
      clearTimeout(timer);
      current = kept = message.xml ?? null;
      opened = true;
      document.getElementById("wait")?.remove();
      send("loaded", { ok: true });
      focus();
      break;
    case "autosave":
      if (typeof message.xml === "string") current = message.xml;
      break;
    case "save":
      if (saving) break;
      saving = true;
      pending = message.xml ?? current;
      if (typeof pending === "string") current = pending;
      draw({ action: "export", format: "xmlsvg", theme: "light", background: "#ffffff", spinKey: "saving" });
      break;
    case "export":
      try {
        send("save", { svg: `${svgOf(message.data)}\n` });
      } catch (error) {
        saving = false;
        draw({ action: "status", message: words.failed, modified: true });
        console.error(error);
      }
      break;
    case "exit":
      send("close", { dirty: current !== kept });
      break;
    default:
      break;
  }
}

async function open(message) {
  words = WORDS[message.language] ?? WORDS.en;
  theme = message.theme === "dark" ? "dark" : "light";
  if (message.svg != null) {
    const why = await unreadable(message.svg);
    if (why) {
      send("loaded", { ok: false, error: why });
      return;
    }
    first = String(message.svg);
  } else {
    first = null;
  }
  const params = new URLSearchParams({
    embed: "1",
    proto: "json",
    spin: "1",
    // The editor stays modified after `save` until the host says it kept
    // the file (`saved`), not when the save is sent.
    keepmodified: "1",
    stealth: "1",
    // The shape libraries in the sidebar; embed mode hides them otherwise.
    libraries: "1",
    "svg-warning": "0",
    lang: message.language === "de" ? "de" : "en",
  });
  frame = document.createElement("iframe");
  frame.title = "draw.io";
  frame.allow = "clipboard-read; clipboard-write";
  frame.src = `app/index.html?${params}`;
  window.addEventListener("message", fromDrawio);
  timer = setTimeout(() => fail("draw.io did not open the diagram"), LOAD_TIMEOUT);
  document.body.append(frame);
}

let loading = false;
listen((type, message) => {
  if (type === "load") {
    if (loading || frame || opened) return;
    loading = true;
    open(message);
  } else if (type === "saved") {
    saving = false;
    if (message.ok) {
      kept = pending;
      draw({ action: "status", modified: current !== kept, ...(message.conflict ? { message: words.conflict } : {}) });
    } else {
      draw({ action: "status", message: words.failed, modified: true });
    }
  } else if (type === "close") {
    // draw.io's own exit asks about unsaved changes, then answers `exit`.
    if (frame && opened) draw({ action: "exit" });
    else send("close", { dirty: false });
  }
});

// The host focuses this page's frame; once that has settled, pass it on.
window.addEventListener("focus", () => setTimeout(focus, 0));
send("ready", { versions: [VERSION], build: DRAWIO_BUILD, kind: "diagram" });
