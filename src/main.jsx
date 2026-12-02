import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, MainMenu, exportToSvg, getSceneVersion, loadFromBlob } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./frame.css";

import { VERSION, listen, send } from "./protocol.js";

const WORDS = {
  en: {
    wait: "Waiting for the drawing …",
    save: "Save",
    saving: "Saving …",
    close: "Close",
    discard: "Discard changes",
    keep: "Keep drawing",
    failed: "Not saved",
    conflict: "Saved beside a newer version",
  },
  de: {
    wait: "Warte auf die Zeichnung …",
    save: "Speichern",
    saving: "Speichere …",
    close: "Schließen",
    discard: "Änderungen verwerfen",
    keep: "Weiterzeichnen",
    failed: "Nicht gespeichert",
    conflict: "Neben einer neueren Fassung gespeichert",
  },
};

/// The scene an SVG carries. Rejects for an SVG without one: a drawing
/// that cannot be read is never opened as an empty one.
async function sceneOf(svg) {
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const scene = await loadFromBlob(blob, null, null);
  return { elements: scene.elements, files: scene.files };
}

/// The file: the scene and its fonts inside, light on white whatever the
/// editor shows, so it looks the same wherever it is shown.
async function fileOf(api) {
  const svg = await exportToSvg({
    elements: api.getSceneElements(),
    files: api.getFiles(),
    appState: {
      exportEmbedScene: true,
      exportBackground: true,
      exportWithDarkMode: false,
      viewBackgroundColor: "#ffffff",
    },
  });
  return `${new XMLSerializer().serializeToString(svg)}\n`;
}

function Frame() {
  const [drawing, setDrawing] = useState(null);
  const [api, setApi] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState("idle");
  const [asking, setAsking] = useState(false);
  const saved = useRef(0);
  const pending = useRef(0);
  const apiRef = useRef(null);
  const dirtyRef = useRef(false);
  apiRef.current = api;
  dirtyRef.current = dirty;

  const words = WORDS[drawing?.language] ?? WORDS.en;

  const save = useCallback(async () => {
    const current = apiRef.current;
    if (!current) return;
    setState("saving");
    try {
      pending.current = getSceneVersion(current.getSceneElements());
      send("save", { svg: await fileOf(current) });
    } catch (error) {
      setState("failed");
      console.error(error);
    }
  }, []);

  const close = useCallback(() => {
    if (dirtyRef.current) setAsking(true);
    else send("close", { dirty: false });
  }, []);

  useEffect(() => {
    listen(async (type, message) => {
      if (type === "load") {
        const language = message.language === "de" ? "de" : "en";
        const theme = message.theme === "dark" ? "dark" : "light";
        try {
          const scene = message.svg == null ? { elements: [], files: {} } : await sceneOf(String(message.svg));
          saved.current = getSceneVersion(scene.elements);
          setDrawing({ ...scene, language, theme });
        } catch (error) {
          send("loaded", { ok: false, error: String(error?.message ?? error) });
        }
      } else if (type === "saved") {
        if (message.ok) {
          saved.current = pending.current;
          const current = apiRef.current;
          setDirty(current ? getSceneVersion(current.getSceneElements()) !== saved.current : false);
          setState(message.conflict ? "conflict" : "idle");
        } else {
          setState("failed");
        }
      } else if (type === "close") {
        close();
      }
    });
    send("ready", { versions: [VERSION], build: BUILD, kind: "sketch" });
  }, [close]);

  useEffect(() => {
    if (!api) return undefined;
    // Excalidraw takes its keys on its own container. Whenever the frame
    // gets the focus without an element having it, the container takes it:
    // else the first key after opening goes nowhere.
    const toCanvas = () => {
      const active = document.activeElement;
      if (!active || active === document.body) document.querySelector(".excalidraw-container")?.focus();
    };
    window.addEventListener("focus", toCanvas);
    toCanvas();
    send("loaded", { ok: true });
    return () => window.removeEventListener("focus", toCanvas);
  }, [api]);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        save();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [save]);

  if (!drawing) return <div className="frame-wait">{WORDS.en.wait}</div>;

  return (
    <Excalidraw
      excalidrawAPI={setApi}
      autoFocus
      initialData={{
        elements: drawing.elements,
        files: drawing.files,
        appState: { viewBackgroundColor: "#ffffff" },
        scrollToContent: true,
      }}
      theme={drawing.theme}
      langCode={drawing.language === "de" ? "de-DE" : "en"}
      onChange={(elements) => setDirty(getSceneVersion(elements) !== saved.current)}
      UIOptions={{
        canvasActions: {
          loadScene: false,
          saveToActiveFile: false,
          saveAsImage: false,
          export: false,
          toggleTheme: false,
          changeViewBackgroundColor: false,
        },
      }}
      renderTopRightUI={() => (
        <div className="frame-actions">
          {state === "failed" && <span className="note">{words.failed}</span>}
          {state === "conflict" && <span className="note">{words.conflict}</span>}
          {asking ? (
            <>
              <button type="button" onClick={() => send("close", { dirty: true })}>
                {words.discard}
              </button>
              <button type="button" className="primary" onClick={() => setAsking(false)}>
                {words.keep}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="primary" disabled={!dirty || state === "saving"} onClick={save}>
                {state === "saving" ? words.saving : words.save}
              </button>
              <button type="button" onClick={close}>
                {words.close}
              </button>
            </>
          )}
        </div>
      )}
    >
      <MainMenu>
        <MainMenu.DefaultItems.ClearCanvas />
        <MainMenu.DefaultItems.Help />
      </MainMenu>
    </Excalidraw>
  );
}

createRoot(document.getElementById("root")).render(<Frame />);
