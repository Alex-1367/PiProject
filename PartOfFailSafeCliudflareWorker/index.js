import readRequestBody from "./readRequestBody";
import { createClient } from "@supabase/supabase-js";
import { handleOptions } from "./handleOptions";
import { underConstruction } from "./underConstruction";
import { getFileId } from "./getFileId";
import { anonFileDownload } from "./anonFileDownload.js";
import { checkCache } from "./cache/checkCache.js"
import { getFileIdFromPi } from "./getFileIdFromPi";

let show = async (env, supabase, path) => {
  let supabaseReturn = await getFileId(supabase, path, env);
  if (supabaseReturn.error) {
    return new Response(underConstruction, {
      headers: {
        "content-type": "text/html;charset=UTF-8",
        "Cache-Control": "public, max-age=604800"
      },
    });
  } else if (supabaseReturn.data.length > 0 && supabaseReturn.data[0].retid.toString().length === 33) {
    //console.log(supabaseReturn.data[0].retid);
    let googleReturn = await anonFileDownload(env.apiKey2, supabaseReturn.data[0].retid);
    //console.log(googleReturn);
    if (!googleReturn.error || (!googleReturn.errors && googleReturn[0] === 200)) {
      return new Response(googleReturn[4], {
        headers: {
          "content-type": googleReturn[2],
          "content-length": googleReturn[2].length,
          "Cache-Control": "public, max-age=604800"
        },
      });
    } else
      return new Response(JSON.stringify(googleReturn, null, 2), {
        headers: {
          "content-type": "application/json",
        },
      });
  } else
    return new Response(JSON.stringify(supabaseReturn, null, 2), {
      headers: {
        "content-type": "application/json",
      },
    });
};

let fileID = async (supabase, path, env) => {
  let supabaseReturn = await getFileId(supabase, path, env);
  if (supabaseReturn.error) {
    //console.log("found error");
    return new Response(JSON.stringify(supabaseReturn, null, 2), {
      headers: {
        "content-type": "application/json",
        "Cache-Control": "public, max-age=604800"
      },
    });
  } else if (supabaseReturn.data.length === 0) {
    //console.log("no data");
    return new Response(JSON.stringify(supabaseReturn, null, 2), {
      headers: {
        "content-type": "application/json",
      },
    });
  } else {
    return new Response(JSON.stringify(supabaseReturn.data[0], null, 2), {
      headers: {
        "content-type": "application/json",
      },
    });
  }
};

let get = async (env, fileId) => {
  let googleReturn = await anonFileDownload(env.apiKey2, fileId);
  //console.log(googleReturn);
  if (googleReturn.error || googleReturn.errors) {
    return new Response(googleReturn, {
      headers: {
        "content-type": "application/json",
      },
    });
  } else if (googleReturn[0] === 200) {
    if (googleReturn[2].toString().startsWith("text/")) {
      return new Response(googleReturn[4], {
        headers: {
          "content-type": googleReturn[2],
          "content-length": googleReturn[2].length,
        },
      });
    } else if (googleReturn[2].toString().startsWith("application/")) {
      return new Response(googleReturn[4], {
        headers: {
          "content-type": googleReturn[2],
          "content-length": googleReturn[2].length,
        },
      });
    } else if (googleReturn[2].toString().startsWith("image/")) {
      return new Response(googleReturn[4], {
        headers: {
          "content-type": googleReturn[2],
          "content-length": googleReturn[2].length,
        },
      });
    } else if (googleReturn[2].toString().startsWith("video/")) {
      return new Response(googleReturn[4], {
        headers: {
          "content-type": googleReturn[2],
          "content-length": googleReturn[2].length,
        },
      });
    } else {
      return new Response(googleReturn[4], {
        headers: {
          "content-type": googleReturn[2],
          "content-length": googleReturn[2].length,
        },
      });
    }
  }
};

// Request filter helpers (added only for filtering, nothing else changed) ---
const parseFilterConfig = (raw) => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const isRequestAllowed = (request, filterConfig) => {
  if (!filterConfig) return true; // fail-open if no config
  const colo = request.cf && request.cf.colo; // e.g. "SIN", "ORD"
  if (!colo) return true; // no geo info, allow
  // Find a filter key whose trailing "(XXX)" matches the colo code
  for (const [label, percentStr] of Object.entries(filterConfig)) {
    const match = label.match(/\(([A-Z]{3})\)\s*$/);
    if (match && match[1] === colo) {
      const percent = parseFloat(percentStr);
      if (isNaN(percent)) return true; // malformed value, allow
      // percent is the percentage of requests to REJECT
      return Math.random() * 100 >= percent; // allowed if random >= reject percentage
    }
  }
  return true; // colo not listed, allow
};

const overloadResponse = () =>
  new Response("site overloading, please wait...", {
    headers: {
      "content-type": "text/plain;charset=UTF-8",
      "Cache-Control": "no-store",
    },
  });

export default {
  async fetch(request, env, ctx) {
    //console.log(request);
    //console.log(JSON.stringify([...request.headers], null, 2));
    const SURL = env.SUPABASE_URL;
    const SKEY = env.SUPABASE_KEY;
    const supabase = createClient(`${SURL}`, `${SKEY}`);

    const filterConfig = parseFilterConfig(env.RequestFilter);
    if (!isRequestAllowed(request, filterConfig)) {
      return overloadResponse();
    }

    if (request.method === "OPTIONS") {
      return handleOptions(request);
    } else if (request.method === "POST") {
      let reqBody = [];
      let body;
      try {
        reqBody = await readRequestBody(request);
        body = JSON.parse(reqBody);
      } catch (error) {
        return new Response(error, {
          headers: {
            "content-type": "application/json",
          },
        });
      }
      //console.log("POST", request.url, reqBody);
      if (body.fileid && body.fileid.toString().startsWith("/")) {
        //{"fileid":"/2000/Index.htm"}
        return await fileID(supabase, body.fileid, env);
      } else if (body.get && body.get.length === 33) {
        // {"get":"1k1FgoAeMyocD6btJ8_JbEhfjDv2dexH7"} - htm
        //"1V7lvtITKVvMEFSsm9R_yjSR0jk4zRDU3" - image
        return await get(env, body.get);
      } else if (body.show && body.show.toString().startsWith("/")) {
        //{"show":"/2000/Index.htm"}
        return await show(env, supabase, body.show);
      } else if (body.pitest && body.pitest.toString().startsWith("/")) {
        // TEMPORARY test endpoint (step 1) — remove after verification
        const enter = body.enter || "JS-VBNET-1";
        const piRes = await getFileIdFromPi(env, body.pitest, enter);
        return new Response(JSON.stringify(piRes, null, 2), {
          headers: { "content-type": "application/json" },
        });
              } else if (body.pibench && body.pibench.toString().startsWith("/")) {
        // TEMPORARY benchmark (step 1) — remove after comparison
        const enter = body.enter || "JS-VBNET-1";
        const path = body.pibench;

        // --- Pi ---
        const piT0 = Date.now();
        const piRes = await getFileIdFromPi(env, path, enter);
        const piMs = Date.now() - piT0;

        // --- Supabase ---
        const supaT0 = Date.now();
        let supaRes = null;
        let supaError = null;
        let supaTimeout = false;
        try {
          const timeoutPromise = new Promise((_, rej) => setTimeout(() => {
            supaTimeout = true;
            rej(new Error("supabase timeout 15000ms"));
          }, 15000));
          supaRes = await Promise.race([
            supabase.rpc("path1", { enter, request: path }),
            timeoutPromise,
          ]);
          if (supaRes && supaRes.error) supaError = { message: String(supaRes.error.message || supaRes.error) };
        } catch (e) {
          supaError = { message: String(e && e.message ? e.message : e) };
        }
        const supaMs = Date.now() - supaT0;

        return new Response(JSON.stringify({
          pi: {
            ms: piMs,
            rows: piRes && piRes.data ? piRes.data.length : null,
            error: piRes && piRes.error ? { message: String(piRes.error.message || piRes.error) } : null,
          },
          supabase: {
            ms: supaMs,
            rows: supaRes && supaRes.data ? supaRes.data.length : null,
            error: supaError,
            timeout: supaTimeout,
          },
          same: !!(piRes && piRes.data && supaRes && supaRes.data &&
                   JSON.stringify(piRes.data) === JSON.stringify(supaRes.data)),
        }, null, 2), {
          headers: { "content-type": "application/json" },
        });
       } else
        return new Response(`{"fileid":"/2000/Index.htm"} or {"get":"1k1FgoAeMyocD6btJ8_JbEhfjDv2dexH7"} or {"show":"/2000/Index.htm"}`, {
          headers: {
            "content-type": "application/json",
            "Cache-Control": "public, max-age=604800"
          },
        });
    } else if (request.method === "PATCH") {
      return new Response(underConstruction, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "Cache-Control": "public, max-age=604800"
        },
      });
    } else if (request.method === "GET") {
      let host = [...request.headers].filter((x) => (x[0] === 'host'))[0][1]
      const url = new URL(request.url);
      const pathname = url.pathname.slice(1);
      //console.log("GET", request.url, [...request.headers], host, pathname);
      if (host === "localhost:8787" || host === "127.0.0.1:8787" || host === "vb-net.com" || host === "www.vb-net.com" || host === "vbnet.burgas275.workers.dev") {
        let page = request.url.toString().replace("127.0.0.1:8787", "").replace("vbnet.burgas275.workers.dev", "").replace("www.vb-net.com", "").replace("vb-net.com", "").replace("http://", "").replace("https://", "")
        if (page === "" || page === "/") page = "/Index.htm"
        else if(page.slice(-1)==="/") page = page + "Index.htm"
        const key = page.replace(/^\//, '');
        //console.log("KEY", page, key, env.r2_enable, checkCache(key));
        if (env.r2_enable) {
          if (checkCache(key)) {
            try {
              const r2 = await env.MY_BUCKET.get(key);
              //console.log("CACHE", key, JSON.stringify(r2, null,2))
              const headers = new Headers();
              r2.writeHttpMetadata(headers);
              headers.set("etag", r2.httpEtag);
              headers.set("Cache-Control", "public, max-age=604800");
              return new Response(r2.body, {
                headers,
              });
            } catch (error) {
              return new Response(error, null, 2), {
                headers: {
                  "content-type": "application/json",
                },
              };
            }
          } else return await show(env, supabase, page);
        } else
        return await show(env, supabase, page);
      } else {
        //console.log("Redirect", request.url);
        return Response.redirect(request.url, 301);
      }
    } else if (request.method === "PUT" || request.method === "DELETE") {
      return new Response(JSON.stringify([...request.headers], null, 2), {
        headers: {
          "content-type": "application/json",
        },
      });
    }
  },
};
