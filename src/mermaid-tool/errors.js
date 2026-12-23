// Where in the source is a Mermaid error? Mermaid takes out comments, the
// front matter and leading blank lines before it parses, so the line number in
// its message counts without them. This counts them back in.

/** The 1-based line of `code` that line `n` of the parsed text came from. */
export function sourceLine(code, n) {
    const lines = String(code).split('\n');
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    if (lines[i]?.trim() === '---') {
        const end = lines.findIndex((l, k) => k > i && l.trim() === '---');
        if (end > 0) i = end + 1;
    }
    const kept = [];
    for (; i < lines.length; i++) {
        if (/^\s*%%(?!\{)[^\n]+/.test(lines[i])) continue;
        // A settings line (%%{init: ...}%%) is emptied; it only counts after the first real line.
        const text = lines[i].replace(/%%\{[\s\S]*?\}%%/g, '');
        if (!kept.length && !text.trim()) continue;
        kept.push(i + 1);
    }
    return kept[n - 1] || kept[kept.length - 1] || 1;
}

/** { line, text } for an error message. `line` is null when Mermaid names none. */
export function describeError(message, code) {
    const msg = String(message || 'The diagram could not be drawn');
    const m = /(?:Parse|Lexical) error on line (\d+)[:.]?\s*/i.exec(msg);
    if (!m) return { line: null, text: msg };
    const line = sourceLine(code, Number(m[1]));
    return { line, text: m.index === 0 ? msg.slice(m[0].length) : msg };
}
