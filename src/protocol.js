// The messages between a host page and this editor, version 1.
//
// Every message is `{ frame: "draw", version: 1, type, … }`:
//
//   editor → host  ready   { versions, build }
//   host → editor  load    { svg | null, theme, language }
//   editor → host  loaded  { ok, error? }
//   editor → host  save    { svg }
//   host → editor  saved   { ok, error?, conflict? }
//   editor → host  close   { dirty }
//   host → editor  close   {}
//
// The host reads and writes the file. The editor holds nothing and knows no
// address: it answers its parent, at the origin its `load` came from.

export const FRAME = "draw";
export const VERSION = 1;

/// The host, once it has said `load`. Until then only `ready` goes out, to
/// any origin: it says nothing but that an editor is here.
let host = null;

export function send(type, body = {}) {
  if (window.parent === window) return;
  const target = type === "ready" ? "*" : host;
  if (!target) return;
  window.parent.postMessage({ frame: FRAME, version: VERSION, type, ...body }, target);
}

/// Calls `handle(type, message)` for each message of the parent in this
/// protocol. The first `load` fixes who the host is; a message from another
/// origin after that is dropped.
export function listen(handle) {
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || window.parent === window) return;
    const message = event.data;
    if (!message || message.frame !== FRAME || typeof message.type !== "string") return;
    if (host === null) {
      if (message.type !== "load") return;
      host = event.origin;
    } else if (event.origin !== host) {
      return;
    }
    if (message.version !== VERSION) {
      send("loaded", { ok: false, error: `this editor speaks version ${VERSION}` });
      return;
    }
    handle(message.type, message);
  });
}
