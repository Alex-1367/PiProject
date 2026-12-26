import { getFileIdFromPi } from "./getFileIdFromPi";

// Per-call timeout for Supabase. Measured normal response: ~600–850 ms.
// On a bad day (free tier paused, project overloaded) the RPC can hang
// indefinitely — this timeout makes it resolve so the Worker can fall back
// to the Pi instead of timing out the whole request.
const SUPABASE_TIMEOUT_MS = 2000;

// Call supabase.rpc("path1", ...) with a timeout.
//
// Returns:
//   { data: [...], error: null, raw, supabaseUnavailable: false }
//       — Supabase answered cleanly (rows or legitimate empty)
//   { data: null, error: {...}, supabaseUnavailable: true }
//       — Supabase errored or timed out
//
// A legitimate "not found" (empty data[]) is NOT unavailable. Callers honour
// it and do not bother the Pi.
const callSupabase = async (supabase, enter, request, ms) => {
  let timerId;
  try {
    const timeout = new Promise((_, reject) => {
      timerId = setTimeout(
        () => reject(new Error(`supabase timeout after ${ms}ms`)),
        ms
      );
    });
    const resp = await Promise.race([
      supabase.rpc("path1", { enter, request }),
      timeout,
    ]);
    // @supabase/supabase-js puts RPC-level errors in resp.error. Non-null
    // error means the RPC did not return a usable result.
    if (resp.error) {
      return { data: null, error: resp.error, raw: resp, supabaseUnavailable: true };
    }
    return { data: resp.data || [], error: null, raw: resp, supabaseUnavailable: false };
  } catch (error) {
    return { data: null, error, supabaseUnavailable: true };
  } finally {
    if (timerId) clearTimeout(timerId);
  }
};

export let getFileId = async (supabase, path, env) => {
  let enter1 = "JS-VBNET-1";
  let enter2 = "JS-VBNET-2";
  console.log(path);

  // --- 1) Supabase (primary). Same enter2 → enter1 order as the original.
  //        If Supabase is unavailable (timeout / error), fall back to Pi.
  //        If Supabase answers with empty result, treat as legitimate
  //        "not found" and do NOT call Pi.
  const s2 = await callSupabase(supabase, enter2, path, SUPABASE_TIMEOUT_MS);
  if (!s2.supabaseUnavailable) {
    console.log(s2.raw);
    if (s2.data.length > 0) {
      s2.raw.enter = enter2;
      return s2.raw;
    }
    // enter2 returned empty (legit) — try enter1, same as original
    const s1 = await callSupabase(supabase, enter1, path, SUPABASE_TIMEOUT_MS);
    if (!s1.supabaseUnavailable) {
      s1.raw.enter = enter1;
      return s1.raw;
    }
    // enter1 failed — fall through to Pi
  }

  // --- 2) Raspberry Pi fallback (via Cloudflare Tunnel). Same order. ---
  //        Returns the same { data, error, enter } shape as supabase.rpc.
  console.log("supabase unavailable, falling back to Pi:", path);
  const pi2 = await getFileIdFromPi(env, path, enter2);
  if (!pi2.error && pi2.data && pi2.data.length > 0) {
    return pi2;
  }
  const pi1 = await getFileIdFromPi(env, path, enter1);
  return pi1;
};