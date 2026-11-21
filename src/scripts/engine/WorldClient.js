/**
 * WorldClient
 *
 * Single persistent WebSocket connection to the save server.
 *
 * Chunks are now 16×640×16 columns addressed by (cx, cz) only — no cy.
 *
 * Text frames (JSON) — chunk load requests:
 *   Send: { type:'loadChunk', worldId, cx, cz }
 *
 * Binary frames — chunk load responses (from server):
 *   [cx:i32][cz:i32][has:u8]([palLen:u16][pal:u16*][idx:u8*CHUNK_VOLUME])
 *
 * Binary frames — batch chunk save (to server, opcode 0xC5), each at most
 * SAVE_BATCH_BYTES (a save of many chunks goes as several):
 *   [0xC5:u8][worldIdLen:u16][worldId:utf8][count:u32]
 *   per chunk: [cx:i32][cz:i32][palLen:u16][pal:u16*][idx:u8*CHUNK_VOLUME]
 *
 * Usage:
 *   const client = new WorldClient('ws://localhost:3000');
 *   await client.connect();
 *   const saved = await client.loadChunk(id, cx, cz);   // null = not saved
 *   client.saveChunks(id, worldState);                   // fire-and-forget batch
 */

import { CHUNK_VOLUME } from './ChunkData.js';

// The most one save message holds (about seventy chunks): well under the
// server's limit on a message (the `ws` default, 100 MiB), and small enough
// that one message is not a long stall of the socket.
export const SAVE_BATCH_BYTES = 8 * 1024 * 1024;

export class WorldClient {
    constructor(wsUrl) {
        this._url             = wsUrl;
        this._ws              = null;
        this._ready           = false;
        this._pending         = new Map(); // "cx,cz" → resolve(chunkEntry|null)
        this._savedChunks     = null;      // Set<string> after manifest fetch
        this._manifestResolve = null;
        this._worldId         = null;      // remembered so we can re-sync on reconnect
        this._closed          = false;     // true once close() is called — stops reconnects
        this._reconnectTimer  = null;
        // Set when an open connection drops: a save batch still in its send
        // buffer may have been lost, so the next full save sends everything.
        this._resendAll       = false;
    }

    /** Returns a Promise that resolves once the connection is open. */
    connect() {
        this._closed = false;
        return new Promise((resolve, reject) => {
            this._open(resolve, () => reject(new Error('WebSocket connection failed')));
        });
    }

    // Open (or re-open) the socket. resolve/reject are only used for the first connect().
    _open(resolve, reject) {
        const ws = new WebSocket(this._url);
        ws.binaryType = 'arraybuffer';

        ws.onopen = () => {
            this._ws    = ws;
            this._ready = true;
            resolve?.();
            resolve = reject = null;
        };

        ws.onerror = () => {
            if (!this._ready) reject?.();
        };

        ws.onclose = () => {
            if (this._ready) this._resendAll = true;
            this._ready = false;
            // Any in-flight loadChunk promises will never resolve via the socket —
            // fail them so generation can fall through instead of hanging forever.
            for (const r of this._pending.values()) r(null);
            this._pending.clear();
            if (!this._closed) this._scheduleReconnect();
        };

        ws.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
                this._handleBinary(event.data);
            } else if (typeof event.data === 'string') {
                this._handleText(JSON.parse(event.data));
            }
        };
    }

    // Reconnect with a short fixed backoff. On success, re-fetch the manifest so
    // saving/loading resume seamlessly (e.g. after the dev server restarts).
    _scheduleReconnect() {
        if (this._closed || this._reconnectTimer) return;
        this._reconnectTimer = setTimeout(() => {
            this._reconnectTimer = null;
            if (this._closed) return;
            this._open(
                () => { if (this._worldId != null) this.fetchManifest(this._worldId); },
                () => { /* onclose will schedule the next retry */ },
            );
        }, 1500);
    }

    /** Stop reconnecting and close the socket (called when leaving a world). */
    close() {
        this._closed = true;
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = null;
        try { this._ws?.close(); } catch { /* already closing */ }
        this._ready = false;
    }

    get connected() { return this._ready; }

    /** Bytes still queued in the WebSocket send buffer (0 once fully flushed). */
    get bufferedAmount() { return this._ws?.bufferedAmount ?? 0; }

    /**
     * Keys of the chunks the server holds, or null when that is not known for
     * sure — no manifest yet, or the connection dropped since the last full
     * save — and a save should send every loaded chunk.
     */
    get savedKeys() { return this._resendAll ? null : this._savedChunks; }

    // ── Chunk I/O ─────────────────────────────────────────────────────────────

    /**
     * Fetch the list of saved chunk keys for a world.
     * Must be called once after connect() before any loadChunk calls.
     */
    fetchManifest(worldId) {
        this._worldId = worldId;   // remember for reconnects
        if (!this._ready) return Promise.resolve();
        return new Promise((resolve) => {
            this._manifestResolve = resolve;
            this._ws.send(JSON.stringify({ type: 'getManifest', worldId }));
        });
    }

    /**
     * Request a single chunk column from the server.
     * Returns { palette: number[], data: Uint8Array } or null if not saved.
     */
    loadChunk(worldId, cx, cz) {
        if (!this._ready) return Promise.resolve(null);
        const key = `${cx},${cz}`;
        if (this._savedChunks && !this._savedChunks.has(key)) {
            return Promise.resolve(null);
        }
        return new Promise((resolve) => {
            this._pending.set(key, resolve);
            this._ws.send(JSON.stringify({ type: 'loadChunk', worldId, cx, cz }));
        });
    }

    /**
     * Send all generated chunks in worldState to the server in one binary message.
     * Fire-and-forget — no acknowledgement is awaited. `full`: these are every
     * loaded chunk, which makes up for anything a dropped connection lost.
     */
    saveChunks(worldId, worldState, full = false) {
        if (!this._ready) return;
        if (full) this._resendAll = false;

        const encoder    = new TextEncoder();
        const worldIdBuf = encoder.encode(worldId);
        const wl         = worldIdBuf.length;

        const chunks = [];
        for (const chunk of worldState.chunks.values()) {
            if (chunk.generated) chunks.push(chunk);
        }
        if (chunks.length === 0) return;

        // In batches of at most SAVE_BATCH_BYTES, each a whole message of its
        // own. One message of everything was over the server's limit (100 MiB,
        // the `ws` default) whenever more than ~900 chunks went at once — the
        // first save of a world at render distance 16, where a Flat world,
        // which generates in no time, has all 1,089 loaded by then: the server
        // dropped the connection, nothing was saved, and every later save sent
        // everything again.
        const per = (chunk) => 4 + 4 + 2 + chunk._palette.length * 2 + CHUNK_VOLUME;
        let start = 0;
        while (start < chunks.length) {
            let end = start, size = 1 + 2 + wl + 4;
            do { size += per(chunks[end]); end++; }
            while (end < chunks.length && size + per(chunks[end]) <= SAVE_BATCH_BYTES);
            this._sendBatch(worldIdBuf, chunks, start, end, size);
            start = end;
        }

        if (this._savedChunks) {
            for (const { cx, cz } of chunks) {
                this._savedChunks.add(`${cx},${cz}`);
            }
        }
    }

    /**
     * One batch-save message: chunks[start … end), `size` bytes.
     *   header: opcode(1) + worldIdLen(2) + worldId + count(4)
     *   per chunk: cx(4) + cz(4) + palLen(2) + pal(palLen·2) + indices(CHUNK_VOLUME)
     */
    _sendBatch(worldIdBuf, chunks, start, end, size) {
        const wl   = worldIdBuf.length;
        const buf  = new ArrayBuffer(size);
        const dv   = new DataView(buf);
        const u8   = new Uint8Array(buf);
        let offset = 0;

        dv.setUint8(offset, 0xC5);                  offset += 1;
        dv.setUint16(offset, wl, true);              offset += 2;
        u8.set(worldIdBuf, offset);                  offset += wl;
        dv.setUint32(offset, end - start, true);     offset += 4;

        for (let i = start; i < end; i++) {
            const chunk = chunks[i], pal = chunk._palette;
            dv.setInt32(offset, chunk.cx, true);     offset += 4;
            dv.setInt32(offset, chunk.cz, true);     offset += 4;
            dv.setUint16(offset, pal.length, true);  offset += 2;
            for (const id of pal) {
                dv.setUint16(offset, id, true);      offset += 2;
            }
            // The chunk stores only its filled rows; the save format is the whole column.
            chunk.writeIndices(u8, offset);          offset += CHUNK_VOLUME;
        }
        this._ws.send(buf);
    }

    // ── Internal ──────────────────────────────────────────────────────────────

    _handleText(msg) {
        if (msg.type === 'manifest' && this._manifestResolve) {
            this._savedChunks = new Set(msg.chunks);
            this._manifestResolve();
            this._manifestResolve = null;
        }
    }

    _handleBinary(buf) {
        const dv  = new DataView(buf);
        const cx  = dv.getInt32(0, true);
        const cz  = dv.getInt32(4, true);
        const has = dv.getUint8(8);
        const key = `${cx},${cz}`;

        const resolve = this._pending.get(key);
        if (!resolve) return;
        this._pending.delete(key);

        if (!has) { resolve(null); return; }

        // Guard: if the buffer is too small to hold a valid palette header, the
        // response is from an old/mismatched server — fall back to generation.
        if (buf.byteLength < 11) { resolve(null); return; }

        const palLen  = dv.getUint16(9, true);
        const palette = [];
        for (let i = 0; i < palLen; i++) {
            palette.push(dv.getUint16(11 + i * 2, true));
        }
        const indexOffset = 11 + palLen * 2;

        // Guard: ensure the index block fits inside the received buffer. A mismatch
        // means the response is malformed (e.g. stale server format). Resolving null
        // lets _requestGenerate fall through to terrain generation rather than hanging
        // in _pendingGen forever.
        if (indexOffset + CHUNK_VOLUME > buf.byteLength) {
            console.warn(`[WorldClient] chunk ${key}: response too small (got ${buf.byteLength} bytes, need ${indexOffset + CHUNK_VOLUME}) — regenerating from terrain`);
            resolve(null);
            return;
        }

        // A view, not a copy: ChunkData.deserialize keeps only the filled rows of it.
        const data = new Uint8Array(buf, indexOffset, CHUNK_VOLUME);

        resolve({ palette, data });
    }
}
