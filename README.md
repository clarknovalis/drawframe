# drawframe

Two drawing editors as static pages that another page opens in a frame:
Excalidraw for a sketch, draw.io for a diagram. The host hands one a
drawing and gets a drawing back; the editor itself stores nothing, signs
nobody in and speaks to no server but the one it was loaded from. Both
speak the same protocol, so a host learns only which address opens which
kind.

| Page | Editor | Kind | File |
| --- | --- | --- | --- |
| `/` | Excalidraw | `sketch` | `.excalidraw.svg` |
| `/drawio/` | draw.io | `diagram` | `.drawio.svg` |

Either file is an SVG that any viewer shows as a picture and that carries
the drawing, so its editor can open it again. Light on a white
background, whatever theme the editor shows. A sketch carries the fonts
it uses; a diagram names Helvetica, which a viewer replaces with its sans
serif, and puts its labels both as HTML (browsers) and as SVG text
(librsvg, so Emacs).

It knows nothing of the application that opens it. Whatever speaks the
protocol below can be its host.

## At a glance

- Two editors behind one protocol: Excalidraw (`/`) and draw.io
  (`/drawio/`), each in a frame of the host's page.
- One file per drawing, an SVG that is picture and source at once.
- The editor keeps nothing: no storage, no sign-in, no server of its
  own. The host reads and writes the file.
- Save by button or Ctrl+S, with the host's answer shown: saving, not
  saved, saved beside a newer version.
- Leaving with unsaved work asks first.
- English or German, light or dark, as the host says; the file is the
  same either way.
- A file that is no drawing is refused with a reason, never opened
  empty.
- Nothing is fetched from outside the editor's own origin: fonts,
  scripts and draw.io are all in `dist/`, under a policy that forbids
  the rest.
- A command that is a host for one file on this machine
  (`drawframe edit`), for use without an application around it.
- Static files, a container that serves them, and a script that builds,
  tests and rolls them out.

## In the editor

Opened without a host, in a tab of its own, either page shows "Waiting
for the drawing …" (or "… the diagram …") and stays there: it has nobody to get a drawing from.

**Excalidraw.** At the top right are *Save* and *Close*. *Save* is grey
while nothing has changed since the last save the host kept; Ctrl+S (or
Cmd+S) saves too. While the host has not answered, the button reads
"Saving …". Beside the buttons a note appears when the host answers that
it did not keep the file ("Not saved") or kept it beside a newer version
("Saved beside a newer version"). *Close* on unsaved work turns the two
buttons into "Discard changes" and "Keep drawing".

The canvas is white and stays white, and the view starts at the drawing.
Excalidraw's own ways around the host are taken out of its menu: open
and save to a file, export, the theme switch and the background colour.
"Reset the canvas" and "Help" remain. Images pasted or dropped into a
sketch are stored inside the file.

**draw.io.** The interface is draw.io's own, in its embed mode: its
save and exit, Ctrl+S, its shape libraries in the sidebar. The
diagram counts as modified until the host has answered that it kept the
file, not from the moment the save is sent. "Not saved" and "Saved
beside a newer version" appear in draw.io's status line. Leaving with
unsaved changes is asked by draw.io itself. If draw.io has not opened the diagram
within 60 seconds, the page answers `loaded { ok: false }`.

## The protocol, version 1

Every message is `{ frame: "draw", version: 1, type, … }`, sent with
`postMessage`.

| From | Type | Carries | Means |
| --- | --- | --- | --- |
| editor | `ready` | `versions`, `build`, `kind` | loaded, waits for `load` |
| host | `load` | `svg` or `null`, `theme`, `language` | open this drawing, or an empty one |
| editor | `loaded` | `ok`, `error` | the scene is on screen, or why not |
| editor | `save` | `svg` | the user saved (button or Ctrl+S) |
| host | `saved` | `ok`, `error`, `conflict` | the host kept it, or did not |
| editor | `close` | `dirty` | the user wants out; `dirty` after "discard" |
| host | `close` | | the host wants it closed; the editor asks if there is unsaved work, then answers `close` |

`theme` is `light` or `dark`, `language` is `en` or `de`; anything else
counts as `light` and `en`. Neither changes the file. `kind` is `sketch`
or `diagram`: a host can check that the page it opened is the one it
meant. `versions` lists the protocol versions the page speaks and
`build` names it, such as `drawframe 0.1.0, excalidraw 0.18.0`. A
`load` of another version is answered with `loaded { ok: false }`.

`conflict` in `saved` says that the host kept the file, but beside a
version newer than the one it had loaded; the editor shows that and
counts the drawing as saved. One frame is for one drawing: the draw.io
page takes only its first `load`, so for another file a host opens a
new frame.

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
never opened as an empty drawing. That holds for a diagram too: the
draw.io page checks that the SVG carries draw.io's file and that every
diagram in it can be read before draw.io sees it, because draw.io itself
opens a file it cannot read as an empty diagram, without an error.

## The draw.io page

`/drawio/` is a small page that speaks the protocol above to the host and
draw.io's own embed protocol (`embed=1&proto=json`) to draw.io, which
runs in a frame inside it, from the same origin. It does what a host
would otherwise do itself: draw.io's `save` carries only its XML, so the
page asks for an export (`xmlsvg`, theme light, background white) and
hands that on as `save`; it tells the host whether the user left with
unsaved work; and it passes the focus on to the drawing area. When the
user leaves with unsaved changes, draw.io asks itself ("Discard
changes"), and the page answers `close { dirty: true }`.

draw.io is not part of this repository. `drawio/pin.json` names a
release (the asset `draw.war` of github.com/jgraph/drawio) and its
sha256; the build fetches it once into `vendor/`, checks the sum and
unpacks the static web app into `dist/drawio/app/`, without the servlets
(sign-ins and services the embed mode does not use) and without the
service worker. A new draw.io is a new version and sum in that file.
About 130 MB on the server; one opening loads about 7 MB with gzip.

draw.io runs under a policy as strict as the Excalidraw page's: nothing
but its own origin, no `eval`. The page carries it in its head; for
draw.io's own files the server sends it as a header (`deploy/Caddyfile`),
and the test serves it the same way.

On a narrow screen draw.io folds its shape sidebar away; the button at
the left of its toolbar opens it.

## Build

    corepack pnpm install
    corepack pnpm build

Needs `unzip`, and the network once to fetch draw.io.

The result is `dist/`: `index.html`, scripts, a style sheet and
Excalidraw's fonts with their licenses, which Excalidraw leaves out and
`licenses/` supplies (see `licenses/README.md`). A font folder without a
license fails the build. Beside them, under `drawio/`, the draw.io
page and draw.io itself. Any web server can hand it out. The page carries its
own Content-Security-Policy (nothing but its own origin), and the build
fails if Excalidraw's CDN address is still in it.

## Without a host: one file on this machine

    node bin/drawframe.mjs edit <file> [--editor <url>] [--no-open]

`bin/drawframe.mjs` is a host for one file. It opens the editor in the
browser, hands it the file and writes back every save; a file that is
not there yet is made by the first one. The ending names the editor:
`.excalidraw.svg` or `.drawio.svg`. The command ends when the editor is
closed, or its tab: 0 then, 1 when the file could not be opened, 2 for a
wrong call.

The editor is the one at `--editor` or `DRAWFRAME_URL`, else `dist/`,
which the command then serves itself on a port of its own:

    export DRAWFRAME_URL=https://draw.example.org/
    node bin/drawframe.mjs edit plan.drawio.svg

The host page is at 127.0.0.1, under a path only that run knows, and
`--no-open` prints its address instead of opening it. Theme and language
are the browser's. Needs Node 20 and nothing from `node_modules`.

## Test

    node test/roundtrip.mjs [--keep <dir>]
    node test/drawio.mjs [--keep <dir>]
    node test/edit.mjs [--keep <dir>]

Needs `/usr/bin/chromium` (or `CHROMIUM=<path>`). Each serves `dist/` and
a host page on two ports, draws with mouse and keys, saves, loads and
saves again, and compares the drawings. The draw.io test also opens
broken files, leaves with and without unsaved work and fails a save.
`--keep` leaves the files and a screenshot. `DRAWFRAME_URL=<address>`
runs the draw.io test against a server of its own, such as `deploy/`'s.
`test/edit.mjs` runs the command above: it draws, saves and reads the
file from the disk, with either editor.

## Serving it

`deploy/` holds a Compose file and a Caddyfile that hand out `dist/` on
port 8493, and `deploy/rollout.sh <user@host>`, which builds, runs the
test and copies the result to `/srv/drawframe` there. A `.env` beside
the Compose file sets `DRAWFRAME_BIND` (default `127.0.0.1`),
`DRAWFRAME_PORT` and `DRAWFRAME_IMAGE` (default `caddy:2`). The
container runs as `nobody`, on a read-only file system, without
capabilities but the one Caddy's binary asks for, and sees `dist/` read
only. It speaks plain HTTP: a reverse proxy in front gives it a name and
TLS. Answers are compressed (zstd, gzip), and the fonts may be cached
for a week.

Give the editor an address of its own, apart from the host's: the frame
is only shut off from the host's page when their origins differ.

## Licence

MIT, see [`LICENSE`](LICENSE).

`dist/` is not only this repository's code. It contains
[Excalidraw](https://github.com/excalidraw/excalidraw) and React, both
MIT, with their notices kept in the scripts, and the fonts Excalidraw
ships, each under its own licence as named there. Under `drawio/` it
contains [draw.io](https://github.com/jgraph/drawio), copyright JGraph
Ltd, under the Apache License 2.0; `drawio/LICENSE` and `drawio/NOTICE`
travel with it into `dist/drawio/`.
