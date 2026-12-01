// Excalidraw fetches its fonts from here; without it, from a CDN. A script
// of its own, before the module: bundled into it, this line would run after
// Excalidraw's chunks, which read the path as they load.
window.EXCALIDRAW_ASSET_PATH = new URL("./", location.href).href;
