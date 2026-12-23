import React, { useRef, useEffect, useState } from 'react';
import Editor from '@monaco-editor/react';
import '../../../assets/js/thinking-orb.js';

// Read a design token (a CSS custom property) as #rrggbb, for Monaco.
function token(name) {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0];
    probe.remove();
    return '#' + rgb.slice(0, 3).map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('');
}

// An editor theme built from the page's tokens, so every palette works.
function applySiteTheme(monaco, isDark) {
    const palette = document.documentElement.getAttribute('data-palette') || 'default';
    const name = `site-${isDark ? 'dark' : 'light'}-${palette}`;
    const c = {
        surface: token('--surface'),
        surface2: token('--surface-2'),
        ink: token('--ink'),
        graphite: token('--graphite'),
        rule: token('--rule'),
        nitrogen: token('--nitrogen'),
        nitrogenStrong: token('--nitrogen-hover'),
        oxygen: token('--oxygen-text'),
    };
    const fg = (hex) => hex.slice(1);
    monaco.editor.defineTheme(name, {
        base: isDark ? 'vs-dark' : 'vs',
        inherit: true,
        rules: [
            { token: 'keyword', foreground: fg(c.nitrogenStrong), fontStyle: 'bold' },
            { token: 'string', foreground: fg(c.oxygen) },
            { token: 'identifier', foreground: fg(c.ink) },
            { token: 'operator', foreground: fg(c.graphite) },
            { token: 'comment', foreground: fg(c.graphite), fontStyle: 'italic' },
            { token: 'bracket', foreground: fg(c.graphite) },
            { token: 'delimiter', foreground: fg(c.graphite) },
            { token: 'number', foreground: fg(c.oxygen) },
        ],
        colors: {
            'editor.background': c.surface,
            'editor.foreground': c.ink,
            'editorLineNumber.foreground': c.graphite,
            'editorLineNumber.activeForeground': c.ink,
            'editor.lineHighlightBackground': c.surface2,
            'editor.lineHighlightBorder': c.surface2,
            'editorCursor.foreground': c.nitrogen,
            'editor.selectionBackground': c.nitrogen + '40',
            'editor.inactiveSelectionBackground': c.nitrogen + '22',
            'editorIndentGuide.background1': c.rule,
            'editorWidget.background': c.surface,
        },
    });
    monaco.editor.setTheme(name);
}

function CodeEditor({ code, onChange, theme, error = null }) {
    const editorRef = useRef(null);
    const monacoRef = useRef(null);
    const [isLoading, setIsLoading] = useState(true);

    const handleEditorDidMount = (editor, monaco) => {
        editorRef.current = editor;

        // Register Mermaid language
        if (!monaco.languages.getLanguages().some(lang => lang.id === 'mermaid')) {
            monaco.languages.register({ id: 'mermaid' });
            
            monaco.languages.setMonarchTokensProvider('mermaid', {
                keywords: [
                    'graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'stateDiagram',
                    'stateDiagram-v2', 'erDiagram', 'gantt', 'pie', 'gitGraph', 'mindmap',
                    'timeline', 'journey', 'quadrantChart', 'requirementDiagram', 'C4Context',
                    'subgraph', 'end', 'participant', 'actor', 'title', 'section', 'loop',
                    'alt', 'else', 'opt', 'par', 'and', 'rect', 'note', 'over', 'class',
                    'click', 'style', 'linkStyle', 'classDef', 'direction', 'TB', 'TD', 'BT',
                    'RL', 'LR'
                ],
                operators: ['-->', '---', '-.->',  '==>', '-->>', '--x', 'o--o', '<-->', '--|', '|--'],
                symbols: /[=><!~?:&|+\-*\/\^%]+/,
                tokenizer: {
                    root: [
                        [/%%.*$/, 'comment'],
                        [/[a-zA-Z_]\w*/, {
                            cases: {
                                '@keywords': 'keyword',
                                '@default': 'identifier'
                            }
                        }],
                        [/\[.*?\]/, 'string'],
                        [/\(.*?\)/, 'string'],
                        [/\{.*?\}/, 'string'],
                        [/".*?"/, 'string'],
                        [/'.*?'/, 'string'],
                        [/\|.*?\|/, 'string'],
                        [/-->|---|-\.->|==>|-->>|--x|o--o|<-->/, 'operator'],
                        [/:::|:::/, 'operator'],
                        [/[{}()\[\]]/, 'bracket'],
                        [/:/, 'delimiter'],
                        [/#[a-fA-F0-9]{3,8}/, 'number'],
                    ]
                }
            });

        }

        monacoRef.current = monaco;
        applySiteTheme(monaco, theme === 'dark');
        setIsLoading(false);
    };

    // Follow the editor's light/dark switch (and the site palette) after mount.
    useEffect(() => {
        if (monacoRef.current) applySiteTheme(monacoRef.current, theme === 'dark');
    }, [theme]);

    // Underline the line Mermaid stopped at.
    useEffect(() => {
        const model = editorRef.current?.getModel();
        if (!model || !monacoRef.current) return;
        const line = error?.line ? Math.min(error.line, model.getLineCount()) : 0;
        monacoRef.current.editor.setModelMarkers(model, 'mermaid', line ? [{
            startLineNumber: line,
            endLineNumber: line,
            startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1,
            endColumn: model.getLineMaxColumn(line),
            message: error.text,
            severity: monacoRef.current.MarkerSeverity.Error,
        }] : []);
    }, [error, isLoading]);

    const editorOptions = {
        minimap: { enabled: false },
        fontSize: 14,
        lineHeight: 22,
        fontFamily: "'Martian Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
        fontLigatures: false,
        tabSize: 4,
        insertSpaces: true,
        wordWrap: 'on',
        lineNumbers: 'on',
        glyphMargin: false,
        folding: true,
        lineDecorationsWidth: 10,
        lineNumbersMinChars: 3,
        renderLineHighlight: 'all',
        scrollBeyondLastLine: false,
        automaticLayout: true,
        padding: { top: 16, bottom: 16 },
        cursorBlinking: 'smooth',
        cursorSmoothCaretAnimation: 'on',
        smoothScrolling: true,
        contextmenu: true,
        quickSuggestions: false,
        parameterHints: { enabled: false },
        suggestOnTriggerCharacters: false,
        acceptSuggestionOnEnter: 'off',
        tabCompletion: 'off',
        wordBasedSuggestions: 'off',
        bracketPairColorization: { enabled: true },
        guides: {
            indentation: true,
            bracketPairs: true,
        },
    };

    return (
        <div className="code-editor">
            {isLoading && (
                <div className="editor-loading">
                    <thinking-orb size="28" label="Loading the editor"></thinking-orb>
                    <span>Loading the editor</span>
                </div>
            )}
            <Editor
                height="100%"
                language="mermaid"
                value={code}
                onChange={(value) => onChange(value || '')}
                onMount={handleEditorDidMount}
                theme={theme === 'dark' ? 'vs-dark' : 'vs'}
                options={editorOptions}
                loading=""
            />
        </div>
    );
}

export default CodeEditor;
