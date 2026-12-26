// copyfromlocaltoPimirror.js
// Copies new rows from the local PostgreSQL "vbnet.entry" table to the
// Raspberry Pi SQLite mirror via the HTTP wrapper (through Cloudflare Tunnel).
//
// Usage:
//   node copyfromlocaltoPimirror.js 167238
//       → SELECT * FROM vbnet.entry WHERE i > 167238 ORDER BY i
//   node copyfromlocaltoPimirror.js "SELECT * FROM vbnet.entry where i>167238 order by i;"
//       → full SQL from CLI (must return all 11 entry columns by name)
//   node copyfromlocaltoPimirror.js
//       → auto-detect: query Pi for MAX(i), copy rows newer than that from local PG

import {} from "dotenv/config";
import { Connect, disConnect, Select } from "../lib/postgres.js";

// ---------- configuration ----------
const PI_URL = process.env.PI_URL || "https://pi-mirror.vb-net.com";
const PI_AUTH_TOKEN = process.env.PI_AUTH_TOKEN;
if (!PI_AUTH_TOKEN) {
  console.error("PI_AUTH_TOKEN is not set in .env");
  process.exit(1);
}

// Rows per INSERT statement. 11 columns × 40 rows = 440 bind params.
const CHUNK_SIZE = 40;

// The 11 columns we copy — must match the Pi's SQLite entry table exactly.
const COLS = [
  "i", "parent", "id", "kind", "name", "mime",
  "lastrequest", "laststatus", "length", "type", "encoding",
];

// ---------- helpers ----------
function normalize(row, col) {
  const v = row[col];
  if (v === null || v === undefined) return null;
  if (col === "i") return Number(v);                    // bigint → number for SQLite INTEGER PK
  if (v instanceof Date) {                              // PG `date` → YYYY-MM-DD without TZ shift
    const p = (n) => String(n).padStart(2, "0");
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  if (typeof v === "bigint") return v.toString();       // JSON does not accept BigInt
  if (typeof v === "object") return JSON.stringify(v);  // safety for jsonb/array columns
  return v;
}

function chunks(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function piQuery(sql, params) {
  const res = await fetch(`${PI_URL}/query`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-auth-token": PI_AUTH_TOKEN,
    },
    body: JSON.stringify({ sql, params }),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Pi non-JSON response: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  if (!res.ok || !json.ok) {
    throw new Error(`Pi error: HTTP ${res.status} ${json.error || text.slice(0, 200)}`);
  }
  return json;
}

async function insertChunk(rows) {
  const placeholders = rows.map(() => `(${COLS.map(() => "?").join(",")})`).join(",");
  const sql = `INSERT OR REPLACE INTO entry (${COLS.join(",")}) VALUES ${placeholders}`;
  const params = [];
  for (const row of rows) {
    for (const col of COLS) params.push(normalize(row, col));
  }
  return await piQuery(sql, params);
}

// ---------- decide the source query ----------
// CLI arg may be:
//   - a bare number, e.g. "167238" → generates "WHERE i > 167238 ORDER BY i"
//   - a full SQL string
//   - nothing → auto-detect from Pi's current MAX(i)
const CLI_ARG = process.argv[2];
let SOURCE_SQL;

if (CLI_ARG && /^\d+$/.test(CLI_ARG)) {
  SOURCE_SQL = `SELECT * FROM vbnet.entry WHERE i > ${CLI_ARG} ORDER BY i;`;
  console.log(`Using explicit threshold: i > ${CLI_ARG}`);
} else if (CLI_ARG) {
  SOURCE_SQL = CLI_ARG;
  console.log(`Using explicit SQL from CLI`);
} else {
  const maxRes = await piQuery("SELECT MAX(i) AS m FROM entry", []);
  const maxI = Number(maxRes.rows[0].m ?? 0);
  console.log(`Auto-detected max i on Pi: ${maxI} — will copy rows with i > ${maxI}`);
  SOURCE_SQL = `SELECT * FROM vbnet.entry WHERE i > ${maxI} ORDER BY i;`;
}

console.log(`Source SQL: ${SOURCE_SQL}`);

// ---------- read source rows from local PostgreSQL ----------
const db = Connect();
const rows = [];
await Select(db, SOURCE_SQL, async (result) => {
  rows.push(...result);
});
await disConnect(db);

console.log(`Fetched ${rows.length} row(s) from local PostgreSQL`);

if (rows.length === 0) {
  console.log("Nothing to copy.");
  process.exit(0);
}

// sanity check: the row object must expose all expected column names
const missing = COLS.filter((c) => !(c in rows[0]));
if (missing.length > 0) {
  console.error(`Row missing expected columns: ${missing.join(", ")}`);
  console.error(`Available keys: ${Object.keys(rows[0]).join(", ")}`);
  process.exit(1);
}

// ---------- send to Pi in chunks ----------
let inserted = 0;
for (const ch of chunks(rows, CHUNK_SIZE)) {
  try {
    await insertChunk(ch);
    inserted += ch.length;
    const firstI = ch[0].i, lastI = ch[ch.length - 1].i;
    console.log(`  inserted ${inserted} / ${rows.length} (i ${firstI}..${lastI})`);
  } catch (err) {
    const firstI = ch[0].i, lastI = ch[ch.length - 1].i;
    console.error(`Chunk failed (i ${firstI}..${lastI}): ${err.message}`);
    throw err;
  }
}

// ---------- final verification ----------
const totalRes = await piQuery("SELECT COUNT(*) AS n FROM entry", []);
console.log(`Pi entry total now: ${totalRes.rows[0].n} row(s)`);
console.log("Done.");
