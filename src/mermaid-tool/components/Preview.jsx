import React, { useEffect, useRef, useState, useCallback } from "react";

// Mermaid is a large third-party engine (~600 kB minified). Load it on demand
// so the editor shell paints before the engine downloads, and so the bundler
// emits it as its own lazy chunk instead of inflating the page entry chunk.
// One shared promise keeps every caller on the same instance.
let mermaidPromise = null;
const loadMermaid = () => {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid")
      .then((mod) => mod.default)
      .catch((err) => {
        mermaidPromise = null;
        throw err;
      });
  }
  return mermaidPromise;
};

// The diagram sits on its own sheet, so it reads the same in every editor theme
// and matches the background of the exported PNG.
export const diagramBackground = (diagramTheme) => (diagramTheme === "dark" ? "#111827" : "#ffffff");

/**
 * Render `code` as SVG text without HTML labels. Labels drawn as HTML inside an
 * SVG foreignObject make some browsers (Safari, older Chrome) refuse to turn the
 * picture into a PNG, so PNG export falls back to this plain-text version.
 */
export async function renderPlainSvg(code) {
  const mermaid = await loadMermaid();
  const init = '%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false}}}%%\n';
  const id = `mermaid-export-${Date.now()}`;
  try {
    const { svg } = await mermaid.render(id, init + code);
    return svg;
  } finally {
    document.getElementById(`d${id}`)?.remove();
    document.getElementById(id)?.remove();
  }
}

function Preview({ code, theme, diagramTheme = "default", onError }) {
  const containerRef = useRef(null);
  const [svg, setSvg] = useState("");
  const [error, setError] = useState(null);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  // Latest view, readable from event handlers without re-binding them.
  const view = useRef({ scale: 1, x: 0, y: 0 });
  view.current = { scale, x: position.x, y: position.y };
  const pointers = useRef(new Map());
  const gesture = useRef(null);

  // Initialize mermaid with diagram theme
  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then((mermaid) => {
        if (cancelled) return;
        mermaid.initialize({
          startOnLoad: false,
          theme: diagramTheme,
          // Diagrams can arrive through a shared link, so labels and links are
          // sanitised and click callbacks stay off.
          securityLevel: "strict",
          fontFamily: '"Hanken Grotesk", system-ui, -apple-system, sans-serif',
          flowchart: {
            useMaxWidth: true,
            htmlLabels: true,
            curve: "basis",
          },
          sequence: {
            useMaxWidth: true,
            diagramMarginX: 50,
            diagramMarginY: 10,
          },
          gantt: {
            useMaxWidth: true,
          },
          themeVariables: getThemeVariables(diagramTheme, theme),
        });
      })
      .catch(() => {
        /* engine unavailable — the render effect reports the failure */
      });
    return () => {
      cancelled = true;
    };
  }, [theme, diagramTheme]);

  // Render diagram
  useEffect(() => {
    const renderDiagram = async () => {
      if (!code.trim()) {
        setSvg("");
        setError(null);
        onError?.(null);
        return;
      }

      const id = `mermaid-${Date.now()}`;
      try {
        const mermaid = await loadMermaid();
        const { svg } = await mermaid.render(id, code);
        setSvg(svg);
        setError(null);
        onError?.(null);
      } catch (err) {
        setError(err.message || "Syntax error in diagram");
        onError?.(err.message);
      } finally {
        // A failed render leaves its scratch element in <body>; drop it.
        document.getElementById(`d${id}`)?.remove();
        document.getElementById(id)?.remove();
      }
    };

    const debounce = setTimeout(renderDiagram, 300);
    return () => clearTimeout(debounce);
  }, [code, theme, diagramTheme, onError]);

  // Zoom with Ctrl or Cmd plus the wheel. React registers wheel listeners as
  // passive, which cannot stop the browser zooming the page, so bind natively.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.9 : 1.1;
      setScale((prev) => Math.min(Math.max(prev * delta, 0.1), 5));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // One pointer pans, two pointers pinch. Works for mouse, pen and touch.
  const handlePointerDown = useCallback((e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = view.current;
    if (pointers.current.size === 1) {
      gesture.current = { kind: "pan", sx: e.clientX - v.x, sy: e.clientY - v.y };
      setIsPanning(true);
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", d: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: v.scale };
    }
  }, []);

  const handlePointerMove = useCallback((e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pan" && pointers.current.size === 1) {
      setPosition({ x: e.clientX - g.sx, y: e.clientY - g.sy });
    } else if (g.kind === "pinch" && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setScale(Math.min(Math.max(g.scale * (d / g.d), 0.1), 5));
    }
  }, []);

  const handlePointerUp = useCallback((e) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      gesture.current = null;
      setIsPanning(false);
    } else if (pointers.current.size === 1) {
      // A finger lifted during a pinch: carry on as a pan from where it is.
      const [p] = [...pointers.current.values()];
      const v = view.current;
      gesture.current = { kind: "pan", sx: p.x - v.x, sy: p.y - v.y };
    }
  }, []);

  const resetView = () => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  };

  // Scale the diagram so all of it is visible, centred.
  const fitView = useCallback(() => {
    const box = containerRef.current;
    const sheet = box?.querySelector(".mermaid-preview");
    if (!box || !sheet) return;
    const r = sheet.getBoundingClientRect();
    const w0 = r.width / view.current.scale;
    const h0 = r.height / view.current.scale;
    if (!w0 || !h0) return;
    const next = Math.min((box.clientWidth * 0.94) / w0, (box.clientHeight * 0.94) / h0, 5);
    setScale(Math.max(next, 0.1));
    setPosition({ x: 0, y: 0 });
  }, []);

  const zoomIn = () => setScale((prev) => Math.min(prev * 1.2, 5));
  const zoomOut = () => setScale((prev) => Math.max(prev / 1.2, 0.1));

  const handleKeyDown = (e) => {
    const step = 40;
    if (e.key === "+" || e.key === "=") zoomIn();
    else if (e.key === "-") zoomOut();
    else if (e.key === "0") resetView();
    else if (e.key === "ArrowLeft") setPosition((p) => ({ ...p, x: p.x + step }));
    else if (e.key === "ArrowRight") setPosition((p) => ({ ...p, x: p.x - step }));
    else if (e.key === "ArrowUp") setPosition((p) => ({ ...p, y: p.y + step }));
    else if (e.key === "ArrowDown") setPosition((p) => ({ ...p, y: p.y - step }));
    else return;
    e.preventDefault();
  };

  return (
    <div className="preview-container">
      {/* Zoom Controls */}
      <div className="zoom-controls">
        <button onClick={zoomOut} title="Zoom out (Ctrl + Scroll)" aria-label="Zoom out">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
            <line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        <span className="zoom-level">{Math.round(scale * 100)}%</span>
        <button onClick={zoomIn} title="Zoom in (Ctrl + Scroll)" aria-label="Zoom in">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
            <line x1="11" y1="8" x2="11" y2="14" />
            <line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        <div className="zoom-divider"></div>
        <button onClick={resetView} title="Actual size (0)" aria-label="Actual size">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
        <button onClick={fitView} title="Fit to view" aria-label="Fit to view">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M8 3H5a2 2 0 0 0-2 2v3" />
            <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
            <path d="M3 16v3a2 2 0 0 0 2 2h3" />
            <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
          </svg>
        </button>
      </div>

      {/* Canvas */}
      <div
        className="preview-canvas"
        ref={containerRef}
        tabIndex={0}
        role="group"
        aria-label="Diagram preview. Arrow keys pan, plus and minus zoom, 0 resets."
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        style={{ cursor: isPanning ? "grabbing" : "grab", touchAction: "none" }}
      >
        {error ? (
          <div className="preview-error">
            <div className="error-icon">
              <svg
                width="48"
                height="48"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <h3>Syntax Error</h3>
            <pre className="error-message">{error}</pre>
            <p className="error-hint">
              Check your Mermaid syntax and try again
            </p>
          </div>
        ) : svg ? (
          <div
            className="mermaid-preview"
            style={{
              transform: `translate(${position.x}px, ${position.y}px) scale(${scale})`,
              transformOrigin: "center center",
              background: diagramBackground(diagramTheme),
              padding: 16,
              borderRadius: 8,
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="preview-empty">
            <div className="empty-icon">
              <svg
                width="64"
                height="64"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <line x1="3" y1="9" x2="21" y2="9" />
                <line x1="9" y1="21" x2="9" y2="9" />
              </svg>
            </div>
            <p>Start typing to see your diagram</p>
          </div>
        )}
      </div>
    </div>
  );
}

// Get theme variables based on diagram theme
function getThemeVariables(diagramTheme, editorTheme) {
  const isDark = editorTheme === "dark";

  switch (diagramTheme) {
    case "forest":
      return {
        primaryColor: "#228B22",
        primaryTextColor: "#fff",
        primaryBorderColor: "#1a6b1a",
        lineColor: "#2d5a2d",
        secondaryColor: "#90EE90",
        tertiaryColor: "#98FB98",
      };
    case "dark":
      return {
        primaryColor: "#1f2937",
        primaryTextColor: "#f3f4f6",
        primaryBorderColor: "#374151",
        lineColor: "#6b7280",
        secondaryColor: "#374151",
        tertiaryColor: "#4b5563",
        background: "#111827",
      };
    case "neutral":
      return {
        primaryColor: "#6b7280",
        primaryTextColor: "#1f2937",
        primaryBorderColor: "#9ca3af",
        lineColor: "#9ca3af",
        secondaryColor: "#e5e7eb",
        tertiaryColor: "#f3f4f6",
      };
    case "base":
      return {
        primaryColor: isDark ? "#3b82f6" : "#2563eb",
        primaryTextColor: "#fff",
        primaryBorderColor: isDark ? "#1d4ed8" : "#1e40af",
        lineColor: isDark ? "#6b7280" : "#9ca3af",
      };
    default:
      return {};
  }
}

export default Preview;
