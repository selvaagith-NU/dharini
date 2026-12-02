// A BAD NETWORK between the app and the ISOLATED test backend (FC-5).
//
// The emulator's own network shaping ("network speed gsm / delay") has no
// effect on this emulator (API 37) - measured 1 Dec: 0.6 s per request with
// and without "2G + 2 s delay". So the bad network is made on the Mac:
//
//   app (10.0.2.2:4100) --> this relay (127.0.0.1:4100) --> backend (127.0.0.1:4102)
//
// startBadNetwork() moves the test backend's published port to 4102 (docker
// compose override, existing image - NO rebuild, same trick as session.js)
// and listens on 4100 itself. Until a mode is set it just passes everything
// through, so the tests' own API checks keep working. stopBadNetwork() puts
// the backend back on 4100.
//
// Modes (setMode):
//   'pass'                          normal
//   { delayMs, bytesPerSec }        slow line: every chunk waits delayMs, and
//                                   traffic is limited to bytesPerSec each way
//   { holdResponseMs }              the request reaches the server, but its
//                                   ANSWER is held back (the app gives up after
//                                   30 s - hooks/api.dart receiveTimeout)
//   { cutAfterBytes }               the connection is cut after this many
//                                   bytes of the request were forwarded
// Only requests whose first line matches `only` (a RegExp, e.g. /submit-visit/)
// are affected; everything else passes.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { clearTokens } from './api.js';

const DIR = path.resolve('e2e-backend');
const OVERRIDE = path.join(DIR, 'docker-compose.bad-network.yml');
const UPSTREAM = 4102;
const LISTEN = 4100;

let server;
const sockets = new Set();
let mode = 'pass';
let only = null;
let timesLeft = Infinity; // affected requests left before going back to 'pass'
export const requests = []; // EVERY request: { at, line } - e.g. to count how often a visit was sent
export const seen = []; // first lines of the affected requests, for the logs

function compose(...args) {
  execFileSync('docker', ['compose', '-p', 'dharini-e2e', '-f', path.join(DIR, 'docker-compose.yml'), ...args], {
    cwd: DIR, stdio: 'pipe', encoding: 'utf8', timeout: 180000,
  });
}
async function waitFor(port, timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const s = await fetch(`http://127.0.0.1:${port}/projects`).then((r) => r.status, () => 0);
    if (s === 401) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Test backend not answering on ${port}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// write `buf` to `out`, slowed down when the mode says so
async function slowWrite(out, buf, slow) {
  if (!slow?.bytesPerSec) { out.write(buf); return; }
  for (let i = 0; i < buf.length; i += 512) {
    if (out.destroyed) return;
    out.write(buf.subarray(i, i + 512));
    await sleep(Math.ceil((Math.min(512, buf.length - i) / slow.bytesPerSec) * 1000));
  }
}

// Each HTTP REQUEST is judged on its own (the app keeps one connection open
// for many requests, so judging connections would miss most of them).
async function handle(req, res) {
  const line = `${req.method} ${req.url}`;
  requests.push({ at: Date.now(), line });
  let m = only && !only.test(line) ? 'pass' : mode;
  if (m !== 'pass') {
    if (timesLeft <= 0) m = 'pass';
    else if (--timesLeft <= 0) { mode = 'pass'; only = null; }
  }
  if (m !== 'pass') seen.push(`${new Date().toISOString().slice(11, 19)} ${line} -> ${JSON.stringify(m)}`);
  const body = [];
  for await (const c of req) body.push(c);
  const buf = Buffer.concat(body);
  if (m !== 'pass' && m.delayMs) await sleep(m.delayMs);
  const up = http.request({ host: '127.0.0.1', port: UPSTREAM, method: req.method, path: req.url, headers: { ...req.headers, connection: 'close' } });
  up.on('error', () => { if (!res.headersSent) { res.socket?.destroy(); } });
  if (m !== 'pass' && m.cutAfterBytes != null) {
    // the line drops in the middle of the upload
    up.write(buf.subarray(0, m.cutAfterBytes));
    await sleep(500);
    up.destroy();
    req.socket.destroy();
    return;
  }
  const slow = m !== 'pass' ? m : null;
  await slowWrite(up, buf, slow);
  up.end();
  up.on('response', async (ur) => {
    const chunks = [];
    for await (const c of ur) chunks.push(c);
    const out = Buffer.concat(chunks);
    if (slow?.holdResponseMs) await sleep(slow.holdResponseMs);
    if (slow?.delayMs) await sleep(slow.delayMs);
    if (req.socket.destroyed) return; // the app already gave up
    const headers = { ...ur.headers };
    delete headers['transfer-encoding'];
    headers['content-length'] = out.length;
    res.writeHead(ur.statusCode, headers);
    await slowWrite(res, out, slow);
    res.end();
  });
}

export async function startBadNetwork() {
  fs.writeFileSync(OVERRIDE, `services:\n  backend:\n    ports: !override\n      - "127.0.0.1:${UPSTREAM}:4000"\n`);
  compose('-f', OVERRIDE, 'up', '-d', '--no-deps', '--no-build', 'backend');
  await waitFor(UPSTREAM);
  server = http.createServer((req, res) => { handle(req, res).catch(() => req.socket.destroy()); });
  server.on('connection', (sock) => { sockets.add(sock); sock.on('close', () => sockets.delete(sock)); });
  await new Promise((res, rej) => server.once('error', rej).listen(LISTEN, '127.0.0.1', res));
  clearTokens();
  await waitFor(LISTEN);
  console.log(`[bad-network] relay on ${LISTEN} -> backend ${UPSTREAM}`);
}

// times: how many matching requests are affected (then back to 'pass')
export function setMode(m, { match, times = Infinity } = {}) {
  mode = m;
  only = match ?? null;
  timesLeft = times;
  console.log(`[bad-network] mode ${JSON.stringify(m)}${match ? ` for ${match}` : ''}${times !== Infinity ? ` (${times}x)` : ''}`);
}

export async function stopBadNetwork() {
  mode = 'pass';
  for (const s of sockets) s.destroy(); // keep-alive connections of the app
  if (server) await new Promise((r) => server.close(() => r()));
  server = undefined;
  compose('up', '-d', '--no-deps', '--no-build', 'backend');
  if (fs.existsSync(OVERRIDE)) fs.unlinkSync(OVERRIDE);
  clearTokens();
  await waitFor(LISTEN);
  console.log('[bad-network] backend back on 4100');
}
