import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const PROJECT_ID = "6d4d1e78-c1b6-440f-abc0-dcc0a8407a50";
const TABLE = "app_data";
const URL0 = Deno.env.get("SUPABASE_URL") ?? "https://ugubqozfhyfghcmrkpnj.supabase.co";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ADMIN = createClient(URL0, SERVICE, { auth: { persistSession: false } });
const HEAD: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-whacka-device, x-whacka-uid, x-whacka-admin, x-whacka-token, x-whacka-project, x-whacka-user",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};
const j = (code: number, body: unknown) => new Response(JSON.stringify(body), { status: code, headers: { ...HEAD, "Content-Type": "application/json" } });
const now = () => new Date().toISOString();
function base64url(b: ArrayBuffer | Uint8Array): string {
  const a = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (const c of a) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function hmacSign(secret: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64url(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data)));
}
async function guestToken(uid: string): Promise<string> {
  const t = Math.floor(Date.now() / 1000);
  const payload = { role: "anon", guest: true, uid, sub: uid, iat: t, exp: t + 60 * 60 * 24 * 30 };
  const h = base64url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const p = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(SERVICE, h + "." + p);
  return h + "." + p + "." + sig;
}
async function who(req: Request): Promise<{ owner: string; admin: boolean }> {
  const tk = req.headers.get("authorization")?.replace(/^Bearer /i, "");
  let owner = "device:anonymous";
  if (tk && tk.split(".").length === 3) {
    try {
      const r = await fetch(URL0 + "/auth/v1/user", { headers: { apikey: SERVICE, Authorization: "Bearer " + tk } });
      if (r.ok) { const u = await r.json(); if (u?.id) owner = "user:" + u.id; }
    } catch { /* device fallback */ }
  }
  if (owner === "device:anonymous") {
    const uid = req.headers.get("x-whacka-uid");
    if (uid) owner = "device:" + uid;
  }
  return { owner, admin: req.headers.get("x-whacka-admin") === "true" };
}
function scoped(admin: boolean, owner: string) {
  const q = ADMIN.from(TABLE).select("*");
  if (admin) return q;
  const parts = owner.split(",");
  const own = parts.length === 1 ? parts[0] : "(" + parts.join(",") + ")";
  return q.filter("owner_id", "in", own);
}
function buildFilter(q: any, f: Record<string, unknown>) {
  for (const [field, value] of Object.entries(f ?? {})) {
    q = q.filter("data->>" + field, "eq", typeof value === "number" ? String(value) : value);
  }
  return q;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: HEAD });
  const url = new URL(req.url);
  const act = url.pathname.replace(/^\/functions\/v1\/[^/]+\/?/, "").replace(/^\/+/, "") || "data";
  let body: any = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const { owner, admin } = await who(req);
  const head = act.split("/")[0];
  const rest = act.split("/")[1] ?? "";
  try {
    if (head === "data") {
      switch (body.action) {
        case "select": case "selectShared": case "selectAll": {
          let q = buildFilter(scoped(admin, owner), body.filters ?? {});
          q = q.eq("project_id", PROJECT_ID).eq("collection", body.collection).filter("deleted_at", "is", null).or("expires_at.is.null,expires_at.gt.now()");
          if (body.order) { const desc = String(body.order).startsWith("-"); q = q.order(String(body.order).replace(/^-/, ""), { ascending: !desc, nullsFirst: false }); }
          if (body.limit) q = q.limit(body.limit);
          if (body.offset) q = q.range(body.offset, body.offset + (body.limit || 1000) - 1);
          const { data, error } = await q;
          if (error) return j(400, { error: error.message });
          const rows = (data ?? []).map((r: any) => ({ id: r.id, ...r.data }));
          return j(200, body.single ? (rows[0] ?? null) : rows);
        }
        case "get": case "getShared": {
          const { data, error } = await scoped(admin, owner).eq("project_id", PROJECT_ID).eq("collection", body.collection ?? "").eq("id", body.id).maybeSingle();
          if (error) return j(400, { error: error.message });
          return j(200, data ? { id: data.id, ...data.data } : null);
        }
        case "insert": case "insertShared": {
          const row = { project_id: PROJECT_ID, collection: body.collection, owner_id: owner, data: body.data ?? {} };
          const { data, error } = await ADMIN.from(TABLE).insert(row).select().single();
          if (error) return j(400, { error: error.message });
          return j(200, { id: data.id, ...data.data });
        }
        case "upsert": {
          const row = { project_id: PROJECT_ID, collection: body.collection, owner_id: owner, data: body.data ?? {} };
          const { data, error } = await ADMIN.from(TABLE).upsert(row, { onConflict: "id" }).select().single();
          if (error) return j(400, { error: error.message });
          return j(200, { id: data.id, ...data.data });
        }
        case "insertMany": {
          const rows = (body.items ?? []).map((d: any) => ({ project_id: PROJECT_ID, collection: body.collection, owner_id: owner, data: d?.data ?? d ?? {} }));
          if (!rows.length) return j(200, []);
          const { data, error } = await ADMIN.from(TABLE).insert(rows).select();
          if (error) return j(400, { error: error.message });
          return j(200, (data ?? []).map((r: any) => ({ id: r.id, ...r.data })));
        }
        case "update": {
          const cur = await ADMIN.from(TABLE).select("id,data").eq("id", body.id).eq("project_id", PROJECT_ID).maybeSingle();
          if (!cur.data) return j(404, { error: "not found" });
          const merged = { ...(cur.data.data ?? {}), ...(body.data ?? {}) };
          const { error } = await ADMIN.from(TABLE).update({ data: merged, updated_at: now() }).eq("id", body.id);
          return error ? j(400, { error: error.message }) : j(200, { ok: true, id: body.id });
        }
        case "delete": {
          const { error } = await ADMIN.from(TABLE).update({ deleted_at: now() }).eq("id", body.id).eq("project_id", PROJECT_ID);
          return error ? j(400, { error: error.message }) : j(200, { ok: true });
        }
        case "count": {
          const { count, error } = await buildFilter(scoped(admin, owner), body.filters ?? {}).eq("project_id", PROJECT_ID).eq("collection", body.collection).filter("deleted_at", "is", null).select("*", { count: "exact", head: true });
          return error ? j(400, { error: error.message }) : j(200, count ?? 0);
        }
        case "liveChannels": {
          return j(200, { channels: [PROJECT_ID + ":app_data"], table: TABLE });
        }
        default:
          return j(400, { error: "unknown data action: " + (body.action ?? "") });
      }
    }
    if (head === "auth") {
      const AH = { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" };
      switch (rest) {
        case "signin": {
          const r = await fetch(URL0 + "/auth/v1/token?grant_type=password", { method: "POST", headers: AH, body: JSON.stringify({ email: body.email, password: body.password }) });
          const u = await r.json();
          if (!r.ok) return j(r.status === 400 ? 400 : 401, { error: u.error_description || u.error || u.msg || "signin failed" });
          return j(200, { token: u.access_token, user: u.user });
        }
        case "signup": {
          const r = await fetch(URL0 + "/auth/v1/signup", { method: "POST", headers: AH, body: JSON.stringify({ email: body.email, password: body.password, data: { display_name: body.display_name ?? "" } }) });
          const u = await r.json();
          if (!r.ok) return j(400, { error: u.error_description || u.msg || "signup failed" });
          if (u.access_token) return j(200, { token: u.access_token, user: u.user });
          return j(200, { sent: true, message: "Check your email to confirm the account", user: u.user ?? null });
        }
        case "reset-password": {
          const r = await fetch(URL0 + "/auth/v1/recover", { method: "POST", headers: AH, body: JSON.stringify({ email: body.email }) });
          return r.ok ? j(200, { sent: true }) : j(400, { error: "could not send reset email" });
        }
        case "guest-token": {
          const uid = body.uid || crypto.randomUUID();
          return j(200, { token: await guestToken(uid), uid });
        }
        default:
          return j(400, { error: "unknown auth action" });
      }
    }
    if (head === "storage") {
      const B = "app-files";
      if (rest === "upload") {
        const bytes = Uint8Array.from(atob(body.base64 ?? ""), (c) => c.charCodeAt(0));
        const path = body.path || (owner + "/" + Date.now() + ".bin");
        const { error } = await ADMIN.storage.from(B).upload(path, bytes, { contentType: body.contentType ?? "application/octet-stream", upsert: true });
        if (error) return j(400, { error: error.message });
        return j(200, { url: URL0 + "/storage/v1/object/public/" + B + "/" + path, path });
      }
      if (rest === "from-url") {
        return j(200, { url: URL0 + "/storage/v1/object/public/" + B + "/" + String(body.path ?? "").replace(/^\/+/, "") });
      }
      return j(400, { error: "unknown storage action" });
    }
    const stubs: Record<string, unknown> = {
      "gate/status": { gated: false },
      "gate/unlock": { ok: true },
      "visitor-check": { ok: true, allowed: true },
      "client-error": { ok: true },
      "files": { files: [] },
      "session": { ok: true },
      "badge": { ok: true },
      "analytics": { ok: true },
    };
    if (stubs[act] !== undefined) return j(200, stubs[act]);
    return j(404, { error: "no route: " + act });
  } catch (e: any) {
    return j(500, { error: e?.message ?? "internal error" });
  }
});
