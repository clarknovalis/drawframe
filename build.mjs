// Builds the editors into dist/: the Excalidraw page with its script,
// style and fonts, and under drawio/ the page that puts draw.io behind the
// same protocol, with a pinned copy of draw.io beside it. Static files,
// nothing else.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { access, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const excalidraw = "node_modules/@excalidraw/excalidraw";
const version = JSON.parse(await readFile(`${excalidraw}/package.json`, "utf8")).version;
const own = JSON.parse(await readFile("package.json", "utf8")).version;
const drawio = JSON.parse(await readFile("drawio/pin.json", "utf8"));

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });

// Excalidraw names a CDN (esm.sh) as the second source of every font. The
// page's policy would refuse it, at the price of an error in the console
// for each of some hundred font faces; here the second source becomes the
// page's own origin, so that no address outside is in the build at all.
let replaced = 0;
const noCdn = {
  name: "no-cdn",
  setup(build) {
    build.onLoad({ filter: /@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/].*\.js$/ }, async (args) => {
      const source = await readFile(args.path, "utf8");
      const parts = source.split("`https://esm.sh/");
      replaced += parts.length - 1;
      return { contents: parts.join("`${location.origin}/"), loader: "js" };
    });
  },
};

await build({
  entryPoints: { main: "src/main.jsx", "drawio/adapter": "src/drawio/adapter.js" },
  outdir: "dist",
  bundle: true,
  format: "esm",
  splitting: true,
  minify: true,
  target: "es2022",
  jsx: "automatic",
  conditions: ["production"],
  define: {
    "process.env.NODE_ENV": '"production"',
    "import.meta.env": '{"PROD":true,"DEV":false,"MODE":"production"}',
    BUILD: JSON.stringify(`drawframe ${own}, excalidraw ${version}`),
    DRAWIO_BUILD: JSON.stringify(`drawframe ${own}, draw.io ${drawio.version}`),
  },
  loader: { ".woff2": "file" },
  plugins: [noCdn],
  logLevel: "info",
});

await cp("src/index.html", "dist/index.html");
await cp("src/drawio/index.html", "dist/drawio/index.html");
await cp("src/env.js", "dist/env.js");
await cp(`${excalidraw}/dist/prod/fonts`, "dist/fonts", { recursive: true });

// Excalidraw ships its fonts without their licenses; OFL and GPL require the
// text to travel with the font. licenses/ holds one folder per font folder,
// and a font folder without one fails the build, so that a new font from an
// Excalidraw update is noticed. The Assistant files esbuild puts beside the
// script are the same font as fonts/Assistant.
await cp("licenses", "dist/fonts", { recursive: true });

// Excalidraw's Liberation Sans is release 1.05, under the GPL. fonts/ holds
// release 2.1.5 under the OFL, same metrics, at the path Excalidraw loads;
// it replaces the GPL file, which must not reach dist/.
for (const dir of await readdir("fonts")) {
  for (const file of await readdir(`fonts/${dir}`)) {
    const path = `${dir}/${file}`;
    if (!(await readdir(`${excalidraw}/dist/prod/fonts/${dir}`)).includes(file)) throw new Error(`Excalidraw ${version} has no fonts/${path} to replace`);
    await cp(`fonts/${path}`, `dist/fonts/${path}`);
    if (!(await readFile(`dist/fonts/${path}`)).equals(await readFile(`fonts/${path}`))) throw new Error(`dist/fonts/${path} was not replaced`);
  }
}
const fontDirs = await readdir(`${excalidraw}/dist/prod/fonts`);
for (const name of fontDirs) {
  const files = await readdir(`dist/fonts/${name}`);
  if (!files.some((f) => /^(OFL|LICENSE|License)/.test(f))) throw new Error(`dist/fonts/${name} has no license`);
}
for (const name of await readdir("licenses")) {
  if (name !== "README.md" && !fontDirs.includes(name)) throw new Error(`licenses/${name} names no font of Excalidraw ${version}`);
}

if (replaced !== 1) throw new Error(`expected one CDN address in Excalidraw, found ${replaced}`);
for (const name of await readdir("dist")) {
  if (!/\.(js|css)$/.test(name)) continue;
  if ((await readFile(`dist/${name}`, "utf8")).includes("esm.sh")) throw new Error(`dist/${name} names esm.sh`);
}

// draw.io: the release asset draw.war at the version drawio/pin.json names,
// fetched once into vendor/ and checked against its sha256. Its web app is
// static; the servlets in WEB-INF are sign-ins and services the embed mode
// does not use. The service worker (with its source maps) would cache the
// app in the browser beside the server's own caching.
const war = `vendor/draw-${drawio.version}.war`;
if (!(await access(war).then(() => true, () => false))) {
  console.log(`fetching ${drawio.url}`);
  const response = await fetch(drawio.url);
  if (!response.ok) throw new Error(`${drawio.url}: ${response.status}`);
  await mkdir("vendor", { recursive: true });
  await writeFile(`${war}.part`, Buffer.from(await response.arrayBuffer()));
  await cp(`${war}.part`, war);
  await rm(`${war}.part`);
}
const sum = createHash("sha256").update(await readFile(war)).digest("hex");
if (sum !== drawio.sha256) throw new Error(`${war} has sha256 ${sum}, drawio/pin.json says ${drawio.sha256}`);
execFileSync("unzip", ["-q", war, "-d", "dist/drawio/app", "-x", "WEB-INF/*", "META-INF/*", "service-worker.js*", "workbox-*"]);
for (const name of ["LICENSE", "NOTICE"]) await cp(`drawio/${name}`, `dist/drawio/${name}`);
for (const path of ["index.html", "js/app.min.js"]) await access(`dist/drawio/app/${path}`);
