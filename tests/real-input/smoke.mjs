/**
 * Real-input smoke channel (2026-11-18)
 *
 * 为什么存在：合成 dispatchEvent 的 E2E 绕过浏览器的 pointer→mouse 兼容事件
 * 管线与跨 wasm 实例状态传递，B1（抓手拖拽失效）与 B3（提交后瓦片遮蔽）
 * 两处高严重度缺陷在既有 E2E 全绿的掩皮下存活（见
 * docs/bug-postmortems/2026-11-14-hand-tool-pan-dead-on-real-input.md）。
 * 本通道经 CDP Input 域注入 isTrusted 输入（与物理键鼠等价），覆盖两条
 * 最脆弱的交互：S1 抓手拖拽平移、S2 文本编辑提交重绘。
 *
 * 用法：npm run e2e:real   （先 e2e:build；本脚本自启应用、自选端口、自清理）
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const exePath = path.join(repoRoot, 'target', 'debug', 'pdf-viewer-standalone.exe');
const fixturePath = path.join(repoRoot, 'tests', 'e2e', 'fixtures', 'multipage.pdf');

// ── transport: minimal WebSocket + CDP client (node stdlib only) ──────────

class WsClient {
    constructor(url) {
        const u = new URL(url);
        this.host = u.hostname;
        this.port = u.port;
        this.path = u.pathname + u.search;
        this.onmessage = null;
        this._buf = Buffer.alloc(0);
        this._fragments = [];
        this._fragOpcode = 0;
    }
    connect() {
        return new Promise((ok, fail) => {
            const key = crypto.randomBytes(16).toString('base64');
            const socket = net.connect(this.port, this.host, () => {
                socket.write(
                    `GET ${this.path} HTTP/1.1\r\nHost: ${this.host}:${this.port}\r\n` +
                    `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
                    `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
            });
            let header = Buffer.alloc(0);
            const onHandshake = (chunk) => {
                header = Buffer.concat([header, chunk]);
                const idx = header.indexOf('\r\n\r\n');
                if (idx < 0) return;
                const head = header.slice(0, idx).toString();
                if (!/HTTP\/1\.1 101/.test(head)) { fail(new Error('handshake rejected')); socket.destroy(); return; }
                socket.off('data', onHandshake);
                this.socket = socket;
                socket.on('data', (d) => this._feed(d));
                socket.on('error', () => {});
                ok();
            };
            socket.on('data', onHandshake);
            socket.on('error', fail);
        });
    }
    _feed(chunk) {
        this._buf = Buffer.concat([this._buf, chunk]);
        for (;;) {
            const f = this._readFrame();
            if (!f) break;
            if (f.opcode === 0x9) { this._sendFrame(0xa, f.payload); continue; }
            if (f.opcode === 0x8) { this.socket.end(); continue; }
            if (f.opcode >= 0x1 && f.opcode <= 0x2) { this._fragOpcode = f.opcode; this._fragments = [f.payload]; }
            else if (f.opcode === 0x0) this._fragments.push(f.payload);
            if (f.fin && this._fragments.length && this._fragOpcode === 0x1 && this.onmessage) {
                this.onmessage(Buffer.concat(this._fragments).toString('utf8'));
                this._fragments = [];
            }
        }
    }
    _readFrame() {
        const b = this._buf;
        if (b.length < 2) return null;
        const fin = (b[0] & 0x80) !== 0;
        const opcode = b[0] & 0x0f;
        const masked = (b[1] & 0x80) !== 0;
        let len = b[1] & 0x7f;
        let off = 2;
        if (len === 126) { if (b.length < 4) return null; len = b.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (b.length < 10) return null; len = Number(b.readBigUInt64BE(2)); off = 10; }
        const maskLen = masked ? 4 : 0;
        if (b.length < off + maskLen + len) return null;
        const mask = masked ? b.slice(off, off + 4) : null;
        let payload = b.slice(off + maskLen, off + maskLen + len);
        if (mask) { const un = Buffer.from(payload); for (let i = 0; i < un.length; i++) un[i] ^= mask[i & 3]; payload = un; }
        this._buf = b.slice(off + maskLen + len);
        return { fin, opcode, payload };
    }
    _sendFrame(opcode, payload) {
        const mask = crypto.randomBytes(4);
        const len = payload.length;
        let head;
        if (len < 126) head = Buffer.from([0x80 | opcode, 0x80 | len]);
        else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
        else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
        const masked = Buffer.from(payload);
        for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
        this.socket.write(Buffer.concat([head, mask, masked]));
    }
    sendText(str) { this._sendFrame(0x1, Buffer.from(str, 'utf8')); }
}

function httpGetJson(port, reqPath) {
    return new Promise((ok, fail) => {
        http.get({ host: '127.0.0.1', port, path: reqPath }, (r) => {
            let d = ''; r.on('data', (c) => (d += c));
            r.on('end', () => { try { ok(JSON.parse(d)); } catch (e) { fail(e); } });
        }).on('error', fail);
    });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickFreePort() {
    return new Promise((ok) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => ok(p)); });
    });
}

// ── app session ───────────────────────────────────────────────────────────

function listAppPids() {
    return new Promise((ok) => {
        // tasklist /FI 过滤本应用的镜像名——遗留实例会占用共享的 WebView2
        // user-data-dir，导致新实例附着旧浏览器进程、调试端口失效。
        const child = spawn('tasklist', ['/FI', 'IMAGENAME eq pdf-viewer-standalone.exe', '/FO', 'CSV', '/NH']);
        let out = '';
        child.stdout.on('data', (c) => (out += c));
        child.on('close', () => {
            const pids = [...out.matchAll(/"pdf-viewer-standalone\.exe","(\d+)"/g)].map((m) => m[1]);
            ok(pids);
        });
        child.on('error', () => ok([]));
    });
}

/** Best-effort: bring the spawned window to the foreground (Win32). Occasion
 * failure is fine — the anti-throttling args remain the primary defense. */
function foregroundByPid(pid) {
    return new Promise((ok) => {
        const ps = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class FG { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n); }'; $p = Get-Process -Id ${pid} -ErrorAction Stop; [FG]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [FG]::SetForegroundWindow($p.MainWindowHandle) | Out-Null`;
        const child = spawn('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
        child.on('close', () => ok());
        child.on('error', () => ok());
    });
}

async function launchApp() {
    if (!fs.existsSync(exePath)) {
        throw new Error(`app binary missing: ${exePath} — run "npm run e2e:build" first`);
    }
    const leftovers = await listAppPids();
    if (leftovers.length > 0) {
        throw new Error(
            `leftover app instance(s) running (pid ${leftovers.join(', ')}) — WebView2 shares the ` +
            `user-data-dir, so a fresh instance would attach to the old browser process and ` +
            `lose its CDP endpoint. Close the running app window (or taskkill //IM ` +
            `pdf-viewer-standalone.exe //F) and rerun.`,
        );
    }
    const port = await pickFreePort();
    const child = spawn(exePath, [], {
        cwd: repoRoot,
        env: {
            ...process.env,
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
                // 远程调试 + anti-throttling：测试宿主无法保证拿到前台（Windows 前台锁
                // 会拒绝连续启动的窗口激活），被遮挡窗口的 rAF/定时器节流会让渐进
                // 渲染管线永久停摆（11-22 实测 canvases=1 停 15s）——开关 + 置前双保险。
                // 勿用 CDP Page.bringToFront 代替（tao event loop panic，见
                // 2026-11-14 postmortem 运维注记）。
                `--remote-debugging-port=${port} --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling`,
        },
        stdio: 'ignore',
    });
    // poll the CDP endpoint for our page target
    let wsUrl = null;
    for (let i = 0; i < 120 && !wsUrl; i++) {
        await sleep(500);
        try {
            const targets = await httpGetJson(port, '/json');
            const page = targets.find((t) => t.type === 'page' && t.url.includes('tauri.localhost'));
            if (page) wsUrl = page.webSocketDebuggerUrl;
        } catch { /* not up yet */ }
    }
    if (!wsUrl) {
        child.kill();
        throw new Error(`CDP endpoint on port ${port} never came up (30s)`);
    }
    const ws = new WsClient(wsUrl);
    await ws.connect();
    // 端点就绪后把窗口带到前台：遮挡节流的第二道防线（第一道 = anti-throttling
    // 参数；Windows 前台锁可能拒绝程序化激活，故 best-effort）。
    await foregroundByPid(child.pid);

    let seq = 0;
    const pending = new Map();
    const console_ = [];
    ws.onmessage = (raw) => {
        const msg = JSON.parse(raw);
        if (msg.id && pending.has(msg.id)) {
            const { ok, fail } = pending.get(msg.id);
            pending.delete(msg.id);
            msg.error ? fail(new Error(msg.method + ': ' + JSON.stringify(msg.error))) : ok(msg.result);
        } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
            console_.push({ type: 'error', text: msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
        } else if (msg.method === 'Runtime.exceptionThrown') {
            const d = msg.params.exceptionDetails;
            console_.push({ type: 'exception', text: (d.text + ' ' + (d.exception?.description ?? '')).slice(0, 300) });
        }
    };
    const send = (method, params = {}) => new Promise((ok, fail) => {
        const id = ++seq;
        pending.set(id, { ok, fail });
        ws.sendText(JSON.stringify({ id, method, params }));
    });
    await send('Runtime.enable');
    return {
        send,
        console_,
        probe: async (expr) => {
            const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
            return r.result?.value;
        },
        close: () => { try { child.kill(); } catch { /* already gone */ } },
    };
}

// ── real-input helpers (CDP Input domain — isTrusted, like physical mouse) ─

function mouseHelpers(send) {
    const press = (x, y, opts = {}) =>
        send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: opts.clickCount ?? 1 });
    const release = (x, y, opts = {}) =>
        send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: opts.clickCount ?? 1 });
    return {
        click: async (x, y) => { await press(x, y); await release(x, y); },
        dblClick: async (x, y) => {
            await press(x, y); await release(x, y);
            await press(x, y, { clickCount: 2 }); await release(x, y, { clickCount: 2 });
        },
        dragUp: async (x, y, distance, steps = 10) => {
            await press(x, y);
            for (let i = 1; i <= steps; i++) {
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: y - Math.round((distance * i) / steps), button: 'left', buttons: 1 });
                await sleep(25); // ≥ OS key/mouse repeat cadence — see B4 attribution
            }
            await release(x, y - distance);
        },
        wheel: (x, y, deltaY) =>
            send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, button: 'none', buttons: 0 }),
    };
}

// ── shared probes ─────────────────────────────────────────────────────────

const btnCenter = (id) => `JSON.stringify((() => { const e = document.getElementById('${id}'); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })())`;
// A point that ACTUALLY hits the paragraph target box under the live stacking
// order — the rect centre can be covered by the toolbar after a downward pan.
const paraHitPoint = `(() => { const p = document.querySelector('[data-paragraph-id]'); if (!p) return 'null'; const r = p.getBoundingClientRect(); for (const fy of [0.5, 0.3, 0.7]) { const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height * fy); const el = document.elementFromPoint(x, y); if (el && (el === p || p.contains(el) || el.closest('[data-paragraph-id]') === p)) return JSON.stringify([x, y]); } return 'null'; })()`;
const canvasHash = (id) => `(() => { const c = document.getElementById('${id}'); if (!c) return null; return c.toDataURL('image/png').length + ':' + c.toDataURL('image/png').slice(-64); })()`;

async function clickButton(app, id) {
    const c = JSON.parse(await app.probe(btnCenter(id)));
    if (!c) throw new Error(`button #${id} not found`);
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c[0], y: c[1], button: 'left', buttons: 1, clickCount: 1 });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c[0], y: c[1], button: 'left', buttons: 0, clickCount: 1 });
    await sleep(500);
}

/** Real double-click on a verified paragraph hit point (throws if none). */
async function dblClickParagraph(app, wheel) {
    // return to the document top so the target cannot hide under the toolbar
    await wheel(800, 400, -600);
    await wheel(800, 400, -600);
    await sleep(400);
    const pt = JSON.parse(await app.probe(paraHitPoint));
    if (!pt || pt === 'null') throw new Error('no reachable paragraph interaction target (covered or missing)');
    const [x, y] = pt;
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 2 });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 2 });
    await sleep(1100);
}

// ── scenarios ─────────────────────────────────────────────────────────────

/** S1: hand-tool pan under REAL input — the exact path B1 killed. */
async function s1_hand_pan(app) {
    await clickButton(app, 'pdf-hand-mode-btn');
    const cursor = await app.probe(`document.getElementById('pdf-scroll-container').style.cursor`);
    if (cursor !== 'grab') throw new Error(`hand mode cursor expected 'grab', got '${cursor}'`);

    const before = Number(await app.probe(`Math.round(document.getElementById('pdf-scroll-container').scrollTop)`));
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 800, y: 400, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(150);
    const pressedCursor = await app.probe(`document.getElementById('pdf-scroll-container').style.cursor`);
    if (pressedCursor !== 'grabbing') throw new Error(`mousedown did not reach the scroller (cursor '${pressedCursor}', expected 'grabbing') — B1 regression`);
    for (let i = 1; i <= 8; i++) {
        await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 800, y: 400 - i * 20, button: 'left', buttons: 1 });
        await sleep(25);
    }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 800, y: 240, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400);
    const after = Number(await app.probe(`Math.round(document.getElementById('pdf-scroll-container').scrollTop)`));
    if (after - before < 50) throw new Error(`pan did not move the viewport (scrollTop ${before} → ${after})`);

    await clickButton(app, 'pdf-select-mode-btn'); // reset mode
    return `scrollTop ${before} → ${after}`;
}

/** S2: text-edit commit repaints the document — the exact path B3 killed. */
async function s2_commit_repaint(app, M) {
    const before = await app.probe(canvasHash('pdf-vector-main-canvas'));

    await clickButton(app, 'pdf-add-text-btn');
    await dblClickParagraph(app, M.wheel);
    const shellOpen = await app.probe(`document.getElementById('pdf-editor-shell-vector')?.style.display !== 'none'`);
    if (!shellOpen) throw new Error('editor shell did not open on paragraph double-click');

    await app.send('Input.insertText', { text: 'Smoke S2 marker' });
    await sleep(700);
    const duringEdit = await app.probe(canvasHash('pdf-vector-main-canvas'));

    // commit via outside click (Bug 7 contract: shell closes, text mode stays)
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 560, y: 700, button: 'left', buttons: 1, clickCount: 1 });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 560, y: 700, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(2500); // mutation frame + tile wake + worker tile re-render
    const afterCommit = await app.probe(canvasHash('pdf-vector-main-canvas'));

    if (duringEdit === before) throw new Error('live draft never reached the page canvas while editing');
    if (afterCommit === before) throw new Error('document canvas did not repaint after commit (B3 regression)');

    // state round-trip: re-enter and read the draft
    await dblClickParagraph(app, M.wheel);
    const ta = String(await app.probe(`document.getElementById('pdf-editor-textarea-vector')?.value ?? ''`));
    if (!ta.includes('Smoke S2 marker')) throw new Error(`committed draft lost on re-entry (value: '${ta.slice(0, 40)}…')`);

    // leave clean: commit and reset mode
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 560, y: 700, button: 'left', buttons: 1, clickCount: 1 });
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 560, y: 700, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(1200);
    await clickButton(app, 'pdf-select-mode-btn');
    return 'draft painted live, repaint after commit, draft survives re-entry';
}

// ── runner ────────────────────────────────────────────────────────────────

async function main() {
    const app = await launchApp();
    const watchdog = setTimeout(() => {
        console.error('FAIL watchdog: smoke exceeded 180s — killing app');
        app.close();
        process.exit(1);
    }, 180_000);

    let failures = 0;
    try {
        await app.probe(`window.openPdfFile(${JSON.stringify(fixturePath)})`);
        // poll for render readiness instead of a fixed sleep — cold-start wasm
        // init + first paint can exceed any fixed budget on a loaded machine
        let loaded = 0;
        for (let i = 0; i < 30; i++) {
            loaded = Number(await app.probe(`document.querySelectorAll('canvas').length`));
            const pageBox = await app.probe(`(() => { const r = document.getElementById('pdf-page-container')?.getBoundingClientRect(); return r ? Math.round(r.width) : 0; })()`);
            if (loaded >= 5 && pageBox > 100) break;
            await sleep(500);
        }
        if (loaded < 5) {
            const diag = await app.probe(`JSON.stringify({ hasOpen: typeof window.openPdfFile, filePath: document.getElementById('file-path')?.textContent ?? null })`);
            const tail = app.console_.slice(-6).map((e) => `${e.type}: ${e.text.slice(0, 120)}`).join(' | ');
            throw new Error(`fixture did not render (canvases=${loaded}, diag=${diag}, console=[${tail}])`);
        }

        const M = mouseHelpers(app.send);
        const scenarios = [
            ['S1 hand-tool real-input pan', s1_hand_pan],
            ['S2 text-edit commit repaint', s2_commit_repaint],
        ];
        for (const [name, fn] of scenarios) {
            try {
                const detail = await fn(app, M);
                console.log(`PASS ${name} — ${detail}`);
            } catch (err) {
                failures += 1;
                console.error(`FAIL ${name} — ${err.message}`);
            }
        }

        const exceptions = app.console_.filter((e) => e.type === 'exception');
        const errors = app.console_.filter((e) => e.type === 'error');
        if (exceptions.length > 0) {
            failures += 1;
            console.error(`FAIL uncaught exceptions — ${exceptions.length}:\n  ${exceptions.map((e) => e.text).join('\n  ')}`);
        }
        if (errors.length > 0) {
            failures += 1;
            console.error(`FAIL console errors — ${errors.length}:\n  ${errors.map((e) => e.text).join('\n  ')}`);
        }
    } catch (err) {
        failures += 1;
        console.error(`FAIL setup — ${err.message}`);
    } finally {
        clearTimeout(watchdog);
        app.close();
        await sleep(500);
    }

    if (failures > 0) {
        console.error(`real-input smoke: ${failures} failure(s)`);
        process.exit(1);
    }
    console.log('real-input smoke: all green');
}

main();
