#!/usr/bin/env node
// Minimal SQLite HTTP wrapper. Built-in modules only (node:http + node:sqlite).

import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const DB_PATH    = process.env.DB_PATH    || '/mnt/ssd/mirror.db';
const PORT       = Number(process.env.PORT || 8787);
const HOST       = process.env.HOST       || '127.0.0.1';
const AUTH_TOKEN = process.env.AUTH_TOKEN || '';
const READ_ONLY  = process.env.READ_ONLY === '1';
const MAX_BODY   = 1 * 1024 * 1024; // 1 MiB

const db = new DatabaseSync(DB_PATH, { readOnly: READ_ONLY });

if (!READ_ONLY) db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA cache_size = -2000');   // ~2 MiB page cache
db.exec('PRAGMA temp_store = FILE');    // keep temp data on disk
db.exec('PRAGMA mmap_size = 0');        // avoid mmap quirks on ARM

function isReadStatement(sql) {
  const cleaned = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
  const m = cleaned.match(/^([A-Za-z]+)/);
  if (!m) return false;
  return ['SELECT', 'WITH', 'PRAGMA', 'EXPLAIN', 'VALUES'].includes(m[1].toUpperCase());
}

function send(res, status, obj) {
  const body = JSON.stringify(obj, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
  try {

   const t0 = Date.now();
   res.on("finish", () => {
      console.log(`${new Date().toISOString()} ${req.method} ${req.url} ${res.statusCode} ${Date.now() - t0}ms`);
   });

    if (req.method === 'GET' && req.url === '/health') {
      return send(res, 200, { ok: true, db: DB_PATH, readOnly: READ_ONLY });
    }
    if (req.method !== 'POST' || req.url !== '/query') {
      return send(res, 404, { ok: false, error: 'not found' });
    }
    if (AUTH_TOKEN && req.headers['x-auth-token'] !== AUTH_TOKEN) {
      return send(res, 401, { ok: false, error: 'unauthorized' });
    }

    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch (e) {
      return send(res, 400, { ok: false, error: `bad request: ${e.message}` });
    }

    const sql    = payload?.sql;
    const params = payload?.params ?? [];
    if (typeof sql !== 'string' || !sql.trim()) {
      return send(res, 400, { ok: false, error: 'missing sql' });
    }

    const read = isReadStatement(sql);
    if (READ_ONLY && !read) {
      return send(res, 403, { ok: false, error: 'write statements disabled (READ_ONLY=1)' });
    }

    const stmt = db.prepare(sql);

    if (read) {
      const rows = Array.isArray(params) ? stmt.all(...params) : stmt.all(params);
      return send(res, 200, { ok: true, rows });
    }
    const r = Array.isArray(params) ? stmt.run(...params) : stmt.run(params);
    return send(res, 200, {
      ok: true,
      changes: Number(r.changes),
      lastInsertRowid: String(r.lastInsertRowid),
    });
  } catch (err) {
    return send(res, 500, { ok: false, error: err?.message ?? String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`sqlite-wrapper listening on http://${HOST}:${PORT}`);
  console.log(`db=${DB_PATH} readOnly=${READ_ONLY} auth=${AUTH_TOKEN ? 'on' : 'off'}`);
});

function shutdown() {
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
