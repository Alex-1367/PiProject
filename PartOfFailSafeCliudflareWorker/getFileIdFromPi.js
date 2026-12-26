// getFileIdFromPi.js
// Calls the SQLite HTTP wrapper on the Raspberry Pi through the Cloudflare Tunnel.
// Uses the recursive CTE that used to live in vbnet.path1() on Postgres, but pruned
// by path segments so it only visits nodes along the matching path
// (the original version walked all ~150k descendants, which is what froze Supabase).

const SQL_PATH1 = `
WITH RECURSIVE segments(seq, seg) AS (
  SELECT "key" + 1, value FROM json_each(?)
),
x(i, parent, id, name, type, path, depth) AS (
  SELECT i, parent, id, name, type, '', 0
  FROM entry
  WHERE name = ? AND kind = 'root'
  UNION ALL
  SELECT e.i, e.parent, e.id, e.name, e.type,
         x.path || '/' || e.name,
         x.depth + 1
  FROM entry e
  JOIN x ON x.id = e.parent
  JOIN segments s ON s.seq = x.depth + 1 AND s.seg = e.name
)
SELECT i AS reti, id AS retid, name AS retname, type AS retmime, path AS retpath
FROM x
WHERE path = ?`;

// Same return shape as the supabase.rpc("path1", ...) response: { data, error, enter }
// - on success: { data: [...], error: null, enter }
// - on failure: { data: null, error: { name, message }, enter }
export let getFileIdFromPi = async (env, path, enter) => {
  const segments = path.split("/").filter(Boolean);
  const url = `${env.PI_URL || "https://pi-mirror.vb-net.com"}/query`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s — Pi may be off

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-auth-token": env.PI_AUTH_TOKEN,
      },
      body: JSON.stringify({
        sql: SQL_PATH1,
        params: [JSON.stringify(segments), enter, path],
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        data: null,
        error: { name: "HttpError", message: `Pi HTTP ${res.status}: ${text}` },
        enter,
      };
    }
    const json = await res.json();
    if (!json.ok) {
      return {
        data: null,
        error: { name: "WrapperError", message: json.error || "Pi wrapper error" },
        enter,
      };
    }
    return { data: json.rows, error: null, enter };
  } catch (err) {
    clearTimeout(timeoutId);
    return {
      data: null,
      error: { name: err.name || "Error", message: err.message || String(err) },
      enter,
    };
  }
};