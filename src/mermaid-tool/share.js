// Shareable links: the diagram travels in the URL fragment, so nothing is sent
// to any server. The text is compressed with deflate when the browser has
// CompressionStream, and sent as plain base64url otherwise.
//
//   #d=<base64url of deflate-raw(utf-8)>     compressed
//   #c=<base64url of utf-8>                  uncompressed
//   &t=<mermaid theme>                       optional diagram theme

const MAX_DECODED = 200_000; // characters; a link cannot expand beyond this

const toB64Url = (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromB64Url = (s) => {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

async function pipe(bytes, stream) {
    const out = new Blob([bytes]).stream().pipeThrough(stream);
    const reader = out.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_DECODED * 4) {
            reader.cancel();
            throw new Error('Shared diagram is too large');
        }
        chunks.push(value);
    }
    const all = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
        all.set(c, at);
        at += c.length;
    }
    return all;
}

/** Build the fragment (without the leading #) for a diagram. */
export async function encodeShare(code, diagramTheme = 'default') {
    const bytes = new TextEncoder().encode(code);
    let part;
    if (typeof CompressionStream !== 'undefined') {
        try {
            part = 'd=' + toB64Url(await pipe(bytes, new CompressionStream('deflate-raw')));
        } catch {
            part = null;
        }
    }
    if (!part) part = 'c=' + toB64Url(bytes);
    return diagramTheme && diagramTheme !== 'default' ? `${part}&t=${encodeURIComponent(diagramTheme)}` : part;
}

/** Read a fragment. Returns { code, theme } or null when it holds no diagram. */
export async function decodeShare(hash) {
    const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
    const d = params.get('d');
    const c = params.get('c');
    if (!d && !c) return null;
    let bytes;
    if (d) {
        if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed links');
        bytes = await pipe(fromB64Url(d), new DecompressionStream('deflate-raw'));
    } else {
        bytes = fromB64Url(c);
    }
    const code = new TextDecoder().decode(bytes);
    if (code.length > MAX_DECODED) throw new Error('Shared diagram is too large');
    return { code, theme: params.get('t') };
}
