import React, { useState, useEffect, useCallback, useRef } from 'react';
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import CodeEditor from './components/CodeEditor';
import Preview from './components/Preview';
import StatusBar from './components/StatusBar';
import VisualBuilder from './components/VisualBuilder';
import { renderPlainSvg, diagramBackground } from './components/Preview';
import { encodeShare, decodeShare } from './share';

const DIAGRAM_THEME_IDS = ['default', 'dark', 'forest', 'neutral', 'base'];

const DEFAULT_CODE = `flowchart TD
    A[Write the diagram as text] --> B[The preview updates as you type]
    B --> C{Happy with it?}
    C -->|No| A
    C -->|Yes| D[Export SVG or PNG]
    C -->|Yes| E[Copy a share link]

    subgraph Start faster
        F[Open the templates menu] --> G[Pick a diagram type]
        G --> A
    end

    style A fill:#00776F,stroke:#00776F,color:#fff
    style D fill:#00776F,stroke:#00776F,color:#fff
    style E fill:#E0432A,stroke:#E0432A,color:#fff`;

const EXAMPLE_DIAGRAMS = {
    flowchart: `flowchart TD
    A[Start] --> B{Is it working?}
    B -->|Yes| C[Great!]
    B -->|No| D[Debug]
    D --> B
    C --> E[Deploy]
    E --> F[End]
    
    style A fill:#00776F,stroke:#00776F,color:#fff
    style C fill:#00776F,stroke:#00776F,color:#fff
    style F fill:#E0432A,stroke:#E0432A,color:#fff`,
    
    sequence: `sequenceDiagram
    participant Alice
    participant Bob
    participant John
    
    Alice->>John: Hello John, how are you?
    loop Healthcheck
        John->>John: Fight against hypochondria
    end
    Note right of John: Rational thoughts!
    John-->>Alice: Great!
    John->>Bob: How about you?
    Bob-->>John: Jolly good!`,
    
    class: `classDiagram
    Animal <|-- Duck
    Animal <|-- Fish
    Animal <|-- Zebra
    Animal : +int age
    Animal : +String gender
    Animal: +isMammal()
    Animal: +mate()
    class Duck{
        +String beakColor
        +swim()
        +quack()
    }
    class Fish{
        -int sizeInFeet
        -canEat()
    }
    class Zebra{
        +bool is_wild
        +run()
    }`,
    
    state: `stateDiagram-v2
    [*] --> Still
    Still --> [*]
    Still --> Moving
    Moving --> Still
    Moving --> Crash
    Crash --> [*]`,
    
    er: `erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE-ITEM : contains
    CUSTOMER }|..|{ DELIVERY-ADDRESS : uses
    CUSTOMER {
        string name
        string custNumber
        string sector
    }
    ORDER {
        int orderNumber
        string deliveryAddress
    }`,
    
    gantt: `gantt
    title A Gantt Diagram
    dateFormat YYYY-MM-DD
    section Section
        A task          :a1, 2024-01-01, 30d
        Another task    :after a1, 20d
    section Another
        Task in Another :2024-01-12, 12d
        another task    :24d`,
    
    pie: `pie showData
    title Key elements in Product X
    "Calcium" : 42.96
    "Potassium" : 50.05
    "Magnesium" : 10.01
    "Iron" :  5`,
    
    git: `gitGraph
    commit
    commit
    branch develop
    checkout develop
    commit
    commit
    checkout main
    merge develop
    commit
    commit`,
    
    mindmap: `mindmap
    root((SBS's Mermaid))
        Write
            Code editor
            Visual builder
        Preview
            Zoom and pan
            Diagram themes
        Share
            Export SVG
            Export PNG
            Copy a link
        Templates
            Flowcharts
            Sequences
            Class diagrams
            State diagrams`,

    timeline: `timeline
    title Landmarks in thermodynamics
    section Classical
        1824 : Carnot analyses heat engines
        1850 : Clausius states the second law
    section Statistical
        1877 : Boltzmann links entropy to probability
        1902 : Gibbs publishes statistical mechanics`,

    journey: `journey
    title Writing a paper
    section Idea
        Read related work: 4: Me
        Sketch the method: 3: Me
    section Experiments
        Run the baselines: 3: Me, Advisor
        Fix a bug in the pipeline: 2: Me
    section Writing
        Draft the paper: 4: Me
        Revise with co-authors: 3: Me, Advisor`,

    quadrant: `quadrantChart
    title Retrieval methods (illustrative placement)
    x-axis Lower recall --> Higher recall
    y-axis Slower --> Faster
    quadrant-1 Fast and thorough
    quadrant-2 Fast but shallow
    quadrant-3 Slow and shallow
    quadrant-4 Thorough but slow
    BM25: [0.45, 0.9]
    Dense retrieval: [0.7, 0.6]
    Hybrid with rank fusion: [0.85, 0.55]
    Cross-encoder rerank: [0.9, 0.2]`,

    rag: `flowchart LR
    Q[Question] --> R[Rewrite the query]
    R --> S1[BM25 search]
    R --> S2[Dense search]
    S1 --> F[Fuse the ranked lists]
    S2 --> F
    F --> G[Generate an answer]
    G --> C[Attach citations]
    C --> A[Answer with sources]`
};

function App() {
    const [code, setCode] = useState(() => {
        const saved = localStorage.getItem('sbs-mermaid-code');
        return saved || DEFAULT_CODE;
    });
    // Start from the site-wide theme the pre-paint script resolved
    // (saved choice, else the system setting), so the editor matches the site.
    const [theme, setTheme] = useState(() =>
        document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
    );
    const themeTouched = useRef(false);
    const [diagramTheme, setDiagramTheme] = useState(() => {
        const saved = localStorage.getItem('sbs-mermaid-diagram-theme');
        return saved || 'default';
    });
    const [mode, setMode] = useState(() => {
        const saved = localStorage.getItem('sbs-mermaid-mode');
        return saved || 'code';
    });
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [splitRatio, setSplitRatio] = useState(50);
    const [activeTab, setActiveTab] = useState('editor'); // For mobile
    const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
    const [error, setError] = useState(null);
    const [diagramType, setDiagramType] = useState('flowchart');
    const [notification, setNotification] = useState(null);
    const containerRef = useRef(null);
    const isDragging = useRef(false);
    const toastTimer = useRef(null);
    // Latest values for handlers that are bound once (keyboard shortcuts).
    const latest = useRef({});
    const sharedHandled = useRef(false);

    // Handle responsive
    useEffect(() => {
        const handleResize = () => {
            setIsMobile(window.innerWidth < 768);
        };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Persist state
    useEffect(() => {
        localStorage.setItem('sbs-mermaid-code', code);
    }, [code]);

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', theme);
        document.documentElement.style.colorScheme = theme;
        // Persist only an explicit toggle, using the same key as the rest of the site.
        if (themeTouched.current) {
            try { localStorage.setItem('theme', theme); } catch { /* not persisted */ }
            // An explicit light or dark choice replaces any named palette, as on the rest of the site.
            document.documentElement.removeAttribute('data-palette');
            document.body.removeAttribute('data-palette');
        }
    }, [theme]);

    useEffect(() => {
        localStorage.setItem('sbs-mermaid-diagram-theme', diagramTheme);
    }, [diagramTheme]);

    useEffect(() => {
        localStorage.setItem('sbs-mermaid-mode', mode);
    }, [mode]);

    // Handle split resize
    const handleMouseDown = useCallback((e) => {
        isDragging.current = true;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
    }, []);

    const handleMouseMove = useCallback((e) => {
        if (!isDragging.current || !containerRef.current) return;
        
        const container = containerRef.current;
        const rect = container.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const percentage = (x / rect.width) * 100;
        
        setSplitRatio(Math.min(Math.max(percentage, 20), 80));
    }, []);

    const handleMouseUp = useCallback(() => {
        isDragging.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
    }, []);

    useEffect(() => {
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };
    }, [handleMouseMove, handleMouseUp]);

    // Keyboard shortcuts
    useEffect(() => {
        const handleKeyDown = (e) => {
            // Ctrl/Cmd + B - Toggle sidebar
            if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
                e.preventDefault();
                setSidebarOpen(prev => !prev);
            }
            // Ctrl/Cmd + 1 - Code mode
            if ((e.ctrlKey || e.metaKey) && e.key === '1') {
                e.preventDefault();
                setMode('code');
            }
            // Ctrl/Cmd + 2 - Visual mode
            if ((e.ctrlKey || e.metaKey) && e.key === '2') {
                e.preventDefault();
                setMode('visual');
            }
            // Ctrl/Cmd + E - Export menu (handled in header)
            // Ctrl/Cmd + Shift + L - Toggle theme
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'L') {
                e.preventDefault();
                themeTouched.current = true;
                setTheme(prev => prev === 'dark' ? 'light' : 'dark');
            }
            // Ctrl/Cmd + Shift + S - Export SVG
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'S') {
                e.preventDefault();
                latest.current.handleExport('svg');
            }
            // Ctrl/Cmd + Shift + P - Export PNG
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'P') {
                e.preventDefault();
                latest.current.handleExport('png');
            }
            // Escape - Close sidebar
            if (e.key === 'Escape') {
                setSidebarOpen(false);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    // Show notification. An optional action (for example Undo) keeps the toast longer.
    const showNotification = (message, type = 'success', action = null) => {
        clearTimeout(toastTimer.current);
        setNotification({ message, type, action });
        toastTimer.current = setTimeout(() => setNotification(null), action ? 8000 : 3000);
    };

    // Replace the diagram, and offer to put the old one back.
    const replaceCode = (next, message) => {
        const previous = code;
        setCode(next);
        showNotification(message, 'success', previous.trim() && previous !== next
            ? { label: 'Undo', run: () => { setCode(previous); setNotification(null); } }
            : null);
    };

    const loadExample = (type, name = type) => {
        replaceCode(EXAMPLE_DIAGRAMS[type] || DEFAULT_CODE, `Loaded the ${name.toLowerCase()} template`);
        setDiagramType(type);
        setSidebarOpen(false);
    };

    const openFile = async (file) => {
        if (!file) return;
        if (file.size > 200000) {
            showNotification('That file is over 200 kB, which is too large for a diagram', 'error');
            return;
        }
        const text = await file.text();
        // A Markdown file: take its first mermaid block.
        const fenced = text.match(/```mermaid[^\n]*\n([\s\S]*?)```/);
        const next = (fenced ? fenced[1] : text).trim();
        if (!next) {
            showNotification('That file is empty', 'error');
            return;
        }
        replaceCode(next + '\n', `Opened ${file.name}`);
        setSidebarOpen(false);
    };

    // Open a diagram that arrived in the address (#d=...), once.
    useEffect(() => {
        if (sharedHandled.current || !/[#&](d|c)=/.test(window.location.hash)) return;
        sharedHandled.current = true;
        decodeShare(window.location.hash)
            .then((shared) => {
                if (!shared || !shared.code.trim()) return;
                const mine = code;
                setCode(shared.code);
                if (shared.theme && DIAGRAM_THEME_IDS.includes(shared.theme)) setDiagramTheme(shared.theme);
                history.replaceState(null, '', window.location.pathname + window.location.search);
                showNotification('Opened a shared diagram', 'success', mine.trim() && mine !== shared.code
                    ? { label: 'Restore mine', run: () => { setCode(mine); setNotification(null); } }
                    : null);
            })
            .catch((err) => showNotification(`Could not open the shared link: ${err.message}`, 'error'));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const shareLink = async () => {
        try {
            const fragment = await encodeShare(code, diagramTheme);
            const url = `${window.location.origin}${window.location.pathname}#${fragment}`;
            try {
                await navigator.clipboard.writeText(url);
                showNotification(url.length > 6000 ? 'Link copied. It is long, so some apps may cut it.' : 'Link copied');
            } catch {
                // Clipboard blocked: leave the link in the address bar to copy by hand.
                history.replaceState(null, '', `#${fragment}`);
                showNotification('Copying was blocked. The link is now in the address bar.', 'error');
            }
        } catch (err) {
            showNotification(`Could not build a link: ${err.message}`, 'error');
        }
    };

    // ---- export ----
    const stamp = () => new Date().toISOString().slice(0, 10);

    // Give the SVG a real pixel size (Mermaid sets width 100%), so that image
    // tools and canvases see the diagram at its own size.
    const sizeSvg = (svgText) => {
        const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
        const el = doc.documentElement;
        const vb = (el.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
        const w = vb.length === 4 && vb[2] > 0 ? vb[2] : parseFloat(el.getAttribute('width')) || 800;
        const h = vb.length === 4 && vb[3] > 0 ? vb[3] : parseFloat(el.getAttribute('height')) || 600;
        el.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        el.setAttribute('width', String(w));
        el.setAttribute('height', String(h));
        el.style.maxWidth = 'none';
        return { text: new XMLSerializer().serializeToString(el), w, h };
    };

    const rasterize = (svgText, w, h, scale, background) =>
        new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                try {
                    // Keep the bitmap within what browsers can allocate.
                    const k = Math.max(0.5, Math.min(scale, 8192 / Math.max(w, h)));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round(w * k);
                    canvas.height = Math.round(h * k);
                    const ctx = canvas.getContext('2d');
                    ctx.fillStyle = background;
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('the browser blocked the image'))), 'image/png');
                } catch (err) {
                    reject(err);
                }
            };
            img.onerror = () => reject(new Error('the diagram could not be drawn as an image'));
            // A data URL, not a blob URL: blob URLs taint the canvas when labels are HTML.
            img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
        });

    const handleExport = async (format) => {
        const { code: current, diagramTheme: dt, error: problem } = latest.current;
        const svgElement = document.querySelector('.mermaid-preview svg');

        if (format === 'code') {
            downloadBlob(new Blob([current], { type: 'text/plain' }), `diagram-${stamp()}.mmd`);
            showNotification('Code file downloaded');
            return;
        }
        if (!svgElement) {
            showNotification('Wait for the diagram to render first', 'error');
            return;
        }
        // The preview keeps the last good drawing; do not pass it off as the current one.
        if (problem) {
            showNotification(problem.line ? `Fix the error on line ${problem.line} first` : 'Fix the error in the diagram first', 'error');
            return;
        }
        try {
            if (format === 'svg') {
                // Plain-text labels open correctly in Inkscape, Figma and slide software;
                // HTML labels would come out blank there.
                let sized;
                try {
                    sized = sizeSvg(await renderPlainSvg(current));
                } catch {
                    sized = sizeSvg(new XMLSerializer().serializeToString(svgElement));
                }
                downloadBlob(new Blob([sized.text], { type: 'image/svg+xml' }), `diagram-${stamp()}.svg`);
                showNotification('SVG downloaded');
            } else if (format === 'png' || format === 'png-hd') {
                const scale = format === 'png-hd' ? 4 : 2;
                // The exported picture has its own background so it reads the same
                // in any editor theme.
                const background = diagramBackground(dt);
                let blob;
                try {
                    const s1 = sizeSvg(new XMLSerializer().serializeToString(svgElement));
                    blob = await rasterize(s1.text, s1.w, s1.h, scale, background);
                } catch {
                    const s2 = sizeSvg(await renderPlainSvg(current));
                    blob = await rasterize(s2.text, s2.w, s2.h, scale, background);
                }
                downloadBlob(blob, `diagram-${stamp()}${format === 'png-hd' ? '-4x' : ''}.png`);
                showNotification('PNG downloaded');
            }
        } catch (err) {
            showNotification(`Export failed: ${err.message || 'unknown error'}. Try SVG instead.`, 'error');
        }
    };

    const downloadBlob = (blob, filename) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    latest.current = { code, diagramTheme, handleExport, error };

    const copyCode = async () => {
        try {
            await navigator.clipboard.writeText(code);
            showNotification('Code copied to clipboard');
        } catch (err) {
            showNotification('Could not copy the code', 'error');
        }
    };

    // Handle code from visual builder
    // The builder regenerates the diagram on every edit, so only the first
    // takeover of hand-written code offers an Undo.
    const lastBuilt = useRef(null);
    const handleVisualBuilderCode = (generatedCode) => {
        if (generatedCode && generatedCode.trim()) {
            const takingOver = code.trim() && code !== lastBuilt.current && code !== generatedCode;
            lastBuilt.current = generatedCode;
            if (takingOver) replaceCode(generatedCode, 'Replaced the diagram with the builder output');
            else setCode(generatedCode);
        }
    };

    return (
        <div className={`app ${theme}`}>
            <Header 
                theme={theme}
                setTheme={(t) => { themeTouched.current = true; setTheme(t); }}
                diagramTheme={diagramTheme}
                setDiagramTheme={setDiagramTheme}
                mode={mode}
                setMode={setMode}
                onMenuClick={() => setSidebarOpen(!sidebarOpen)}
                onExport={handleExport}
                onCopy={copyCode}
                onShare={shareLink}
                isMobile={isMobile}
            />
            
            <main className="main-container" id="main-content">
                <Sidebar 
                    isOpen={sidebarOpen}
                    onClose={() => setSidebarOpen(false)}
                    onLoadExample={loadExample}
                    onOpenFile={openFile}
                    currentType={diagramType}
                />
                
                <div className="workspace" ref={containerRef}>
                    {isMobile ? (
                        <>
                            <div className="mobile-tabs">
                                <button 
                                    className={`tab ${activeTab === 'editor' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('editor')}
                                >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>
                                    </svg>
                                    {mode === 'code' ? 'Code' : 'Builder'}
                                </button>
                                <button 
                                    className={`tab ${activeTab === 'preview' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('preview')}
                                >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
                                        <circle cx="12" cy="12" r="3"/>
                                    </svg>
                                    Preview
                                </button>
                            </div>
                            <div className="mobile-content">
                                {activeTab === 'editor' ? (
                                    mode === 'code' ? (
                                        <CodeEditor 
                                            code={code}
                                            onChange={setCode}
                                            theme={theme}
                                        />
                                    ) : (
                                        <VisualBuilder 
                                            onGenerateCode={handleVisualBuilderCode}
                                            theme={theme}
                                        />
                                    )
                                ) : (
                                    <Preview 
                                        code={code}
                                        theme={theme}
                                        diagramTheme={diagramTheme}
                                        onError={setError}
                                    />
                                )}
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="editor-panel" style={{ width: `${splitRatio}%` }}>
                                <div className="panel-header">
                                    <div className="panel-title">
                                        {mode === 'code' ? (
                                            <>
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                    <polyline points="16,18 22,12 16,6"/>
                                                    <polyline points="8,6 2,12 8,18"/>
                                                </svg>
                                                <span>diagram.mmd</span>
                                            </>
                                        ) : (
                                            <>
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                    <rect x="3" y="3" width="7" height="7"/>
                                                    <rect x="14" y="3" width="7" height="7"/>
                                                    <rect x="14" y="14" width="7" height="7"/>
                                                    <rect x="3" y="14" width="7" height="7"/>
                                                </svg>
                                                <span>Visual Builder</span>
                                            </>
                                        )}
                                    </div>
                                    <div className="panel-actions">
                                        {mode === 'code' && (
                                            <button onClick={copyCode} title="Copy code" aria-label="Copy code">
                                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                    <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
                                                    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
                                                </svg>
                                            </button>
                                        )}
                                    </div>
                                </div>
                                {mode === 'code' ? (
                                    <CodeEditor 
                                        code={code}
                                        onChange={setCode}
                                        theme={theme}
                                        error={error}
                                    />
                                ) : (
                                    <VisualBuilder 
                                        onGenerateCode={handleVisualBuilderCode}
                                        theme={theme}
                                    />
                                )}
                            </div>
                            
                            <div 
                                className="resize-handle"
                                onMouseDown={handleMouseDown}
                                title="Drag to resize panels"
                            >
                                <div className="handle-bar"></div>
                            </div>
                            
                            <div className="preview-panel" style={{ width: `${100 - splitRatio}%` }}>
                                <div className="panel-header">
                                    <div className="panel-title">
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
                                            <circle cx="12" cy="12" r="3"/>
                                        </svg>
                                        <span>Preview</span>
                                        {diagramTheme !== 'default' && (
                                            <span className="theme-badge">{diagramTheme}</span>
                                        )}
                                    </div>
                                </div>
                                <Preview 
                                    code={code}
                                    theme={theme}
                                    diagramTheme={diagramTheme}
                                    onError={setError}
                                />
                            </div>
                        </>
                    )}
                </div>
            </main>
            
            <StatusBar 
                error={error}
                charCount={code.length}
                lineCount={code.split('\n').length}
                mode={mode}
            />

            {/* Notification Toast */}
            {notification && (
                <div className={`notification ${notification.type}`} role="status" aria-live="polite">
                    {notification.type === 'success' ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                            <polyline points="22,4 12,14.01 9,11.01"/>
                        </svg>
                    ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <circle cx="12" cy="12" r="10"/>
                            <line x1="12" y1="8" x2="12" y2="12"/>
                            <line x1="12" y1="16" x2="12.01" y2="16"/>
                        </svg>
                    )}
                    <span>{notification.message}</span>
                    {notification.action && (
                        <button type="button" className="notification-action" onClick={notification.action.run}>
                            {notification.action.label}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

export default App;
