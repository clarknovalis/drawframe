# drawframe

Excalidraw as a static page that another page opens in a frame. The host
hands it a drawing and gets a drawing back; the editor itself stores
nothing, signs nobody in and speaks to no server but the one it was
loaded from.

The drawing is an `.excalidraw.svg`: an SVG that any viewer shows as a
picture and that carries its scene, so the editor can open it again. The
fonts it uses are inside the file, the background is white.

It knows nothing of the application that opens it. Whatever speaks the
protocol below can be its host.

## The protocol, version 1

Every message is `{ frame: "draw", version: 1, type, … }`, sent with
`postMessage`.

| From | Type | Carries | Means |
| --- | --- | --- | --- |
| editor | `ready` | `versions`, `build` | loaded, waits for `load` |
| host | `load` | `svg` or `null`, `theme`, `language` | open this drawing, or an empty one |
| editor | `loaded` | `ok`, `error` | the scene is on screen, or why not |
| editor | `save` | `svg` | the user saved (button or Ctrl+S) |
| host | `saved` | `ok`, `error`, `conflict` | the host kept it, or did not |
| editor | `close` | `dirty` | the user wants out; `dirty` after "discard" |
| host | `close` | | the host wants it closed; the editor asks if there is unsaved work, then answers `close` |

`theme` is `light` or `dark`, `language` is `en` or `de`. Neither changes
the file.

What a host has to do:

- Open the page in an `<iframe>` of **another origin** than its own, with
  `sandbox="allow-scripts allow-same-origin"` and
  `allow="clipboard-read; clipboard-write"`. With `allow-scripts` alone the
  editor does not start: its origin is then `null`, and its own module
  scripts are refused.
- Take messages only when `event.source` is the frame's window and
  `event.origin` the editor's address.
- Answer `ready` with `load`, sent to the editor's origin. The editor takes
  the origin of the first `load` as its host and drops everything else.
- Give the frame the focus after `loaded`, so that keys reach the drawing.
- Treat `svg` as bytes to store, and show the file in an `<img>`, never as
  a document.
- Answer every `save` with `saved`. Until then the editor shows "saving".

An SVG without a scene is answered with `loaded { ok: false }`. It is
never opened as an empty drawing.

## Build

    corepack pnpm install
    corepack pnpm build

The result is `dist/`: `index.html`, scripts, a style sheet and
Excalidraw's fonts with their licenses, which Excalidraw leaves out and
`licenses/` supplies (see `licenses/README.md`). A font folder without a
license fails the build. Any web server can hand it out. The page carries its
own Content-Security-Policy (nothing but its own origin), and the build
fails if Excalidraw's CDN address is still in it.

## Test

    node test/roundtrip.mjs [--keep <dir>]

Needs `/usr/bin/chromium` (or `CHROMIUM=<path>`). It serves `dist/` and a
host page on two ports, draws with mouse and keys, saves, loads and saves
again, and compares the scenes element by element. `--keep` leaves the
files and a screenshot.

## Serving it

`deploy/` holds a Compose file and a Caddyfile that hand out `dist/` on
port 8493, and `deploy/rollout.sh <user@host>`, which builds, runs the
test and copies the result to `/srv/drawframe` there. A `.env` beside
the Compose file sets `DRAWFRAME_BIND` (default `127.0.0.1`),
`DRAWFRAME_PORT` and `DRAWFRAME_IMAGE` (default `caddy:2`).

Give the editor an address of its own, apart from the host's: the frame
is only shut off from the host's page when their origins differ.

## Licence

MIT, see [`LICENSE`](LICENSE).

`dist/` is not only this repository's code. It contains
[Excalidraw](https://github.com/excalidraw/excalidraw) and React, both
MIT, with their notices kept in the scripts, and the fonts Excalidraw
ships, each under its own licence as named there.
