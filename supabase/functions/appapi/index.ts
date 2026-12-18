// appapi — Whacka-compatible backend for "ورقة صافية" on Supabase Edge Functions.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const PROJECT = "6d4d1e78-c1b6-440f-abc0-dcc0a8407a50";
const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const SK = Deno.env.get("SERVICE_ROLE_KEY") ?? "";
const ANON = Deno.env.get("ANON_JWT") ?? "";
const BUCKET = "app-files";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
    // x-whacka-keepalive MUST be allowed: docs.* sends it, and a preflight
  // that does not allow a requested header makes the browser kill the
  // request client-side (it surfaces as a network error, never a server one).
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-whacka-uid, x-whacka-device, x-whacka-admin, x-whacka-gate, x-whacka-preview, x-whacka-keepalive",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};

const enc = encodeURIComponent;
const j = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...CORS, ...headers } });

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${URL_}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SK, Authorization: `Bearer ${SK}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
}

function uidFrom(req: Request, body: Record<string, unknown> = {}): string {
  const auth = req.headers.get("authorization") || "";
  const lower = auth.toLowerCase();
  if (lower.startsWith("bearer ey") || (lower.startsWith("bearer ") && auth.slice(7).includes("."))) {
    try {
      const payload = JSON.parse(atob(auth.slice(7).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (typeof payload.sub === "string" && payload.sub) return payload.sub;
    } catch { /* fall through */ }
  }
  const b = body as { uid?: unknown };
  return (typeof b.uid === "string" && b.uid) || req.headers.get("x-whacka-uid") || "anon";
}

function rowOut(r: Record<string, unknown>): Record<string, unknown> {
  const d = (r.data as Record<string, unknown>) || {};
  return { id: r.id as string, createdAt: r.created_at, updatedAt: r.updated_at, ...d };
}

function valClause(expr: string, op: string, v: unknown): string {
  if (op === "in") {
    const arr = Array.isArray(v) ? v : [v];
    return `${expr}=in.(${arr.map((x) => enc(String(x))).join(",")})`;
  }
  if (op === "between") {
    const [a, b] = Array.isArray(v) ? v : [v, v];
    return `${expr}=gte.${enc(String(a))}&${expr}=lte.${enc(String(b))}`;
  }
  const o = op === "ne" ? "neq" : op;
  return `${expr}=${o}.${enc(String(v))}`;
}

function clauseFor(k: string, v: unknown): string {
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    return Object.entries(v as Record<string, unknown>).map(([op, val]) => valClause(k, op, val)).join("&");
  }
  return valClause(k, "eq", v);
}

function buildQuery(p: { collection: string; filters?: Record<string, unknown>; shared?: boolean; owner?: string; order?: string; limit?: number; offset?: number; after?: { createdAt?: string; id?: string } }): string {
  const q = new URLSearchParams();
  const conds: string[] = [`project_id=eq.${PROJECT}`, `deleted_at=is.null`, `collection=eq.${enc(p.collection)}`];
  if (!p.shared && p.owner) conds.push(`owner_id=eq.${enc(p.owner)}`);
  for (const [k, v] of Object.entries(p.filters || {})) {
    if (v === undefined) continue;
    const col = k === "createdAt" ? "created_at" : k === "updatedAt" ? "updated_at" : k === "id" ? "id" : `data->>${k}`;
    conds.push(clauseFor(col, v));
  }
  if (p.after && p.after.createdAt) {
    const t = String(p.after.createdAt), i = String(p.after.id || "");
    conds.push(`or=(and(created_at.eq.${enc(t)},id.gt.${enc(i)}),created_at.gt.${enc(t)}))`);
  }
  q.set("select", "*");
  if (p.after) q.set("order", "created_at.asc,id.asc");
  else if (p.order) {
    const s = String(p.order);
    const desc = s.startsWith("-");
    const f = s.replace(/^[-+]/, "");
    const col = f === "createdAt" ? "created_at" : f === "updatedAt" ? "updated_at" : `data->>${f}`;
    q.set("order", `${col}.${desc ? "desc" : "asc"}.nullslast`);
  }
  if (p.limit) q.set("limit", String(p.limit));
  if (p.offset) q.set("offset", String(p.offset));
  return `${q.toString()}&${conds.join("&")}`;
}

async function getRows(qs: string): Promise<Record<string, unknown>[]> {
  const res = await rest(`app_data?${qs}`);
  if (!res.ok) throw new Error(`db read failed ${res.status}: ${await res.text()}`);
  return await res.json();
}

async function dataRoutes(req: Request): Promise<Response> {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action || "");
  const collection = String(body.collection || "");
  const shared = action.endsWith("Shared");
  const base = action.replace(/Shared$/, "");
  const owner = uidFrom(req, body);
  const ownerCond = shared ? undefined : owner;

  try {
    switch (base) {
      case "liveChannels":
        return j(200, {});
      case "insert": {
        const data = (body.data || {}) as Record<string, unknown>;
        const id = (typeof body.id === "string" && body.id) || crypto.randomUUID();
        const now = new Date().toISOString();
        const res = await rest("app_data", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ id, project_id: PROJECT, collection, owner_id: shared ? null : owner, data, created_at: now, updated_at: now }),
        });
        if (!res.ok) return j(502, { error: `insert failed: ${await res.text()}` });
        const rows = await res.json();
        return j(200, rows.map(rowOut)[0] ?? null);
      }
      case "insertMany": {
        const rows = Array.isArray(body.rows) ? body.rows as Record<string, unknown>[] : [];
        if (!rows.length) return j(200, []);
        if (rows.length > 500) return j(413, { error: "insertMany accepts at most 500 rows" });
        const idField = typeof body.idField === "string" ? body.idField : null;
        const now = new Date().toISOString();
        const payload = rows.map((r) => {
          const id = (idField && typeof r[idField] === "string" && r[idField]) || crypto.randomUUID();
          return { id, project_id: PROJECT, collection, owner_id: shared ? null : owner, data: r, created_at: now, updated_at: now };
        });
        const res = await rest("app_data", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) });
        if (!res.ok) return j(502, { error: `insertMany failed: ${await res.text()}` });
        const out = await res.json();
        return j(200, out.map(rowOut));
      }
      case "select": {
        const qs = buildQuery({
          collection, filters: body.filters as Record<string, unknown>, shared, owner: ownerCond,
          order: body.order as string, limit: Number(body.limit) || 100, offset: Number(body.offset) || 0,
        });
        const rows = await getRows(qs);
        return j(200, rows.map(rowOut));
      }
      case "selectAll": {
        const out: Record<string, unknown>[] = [];
        let after = body.after as { createdAt?: string; id?: string } | undefined;
        for (let guard = 0; guard < 30; guard++) {
          const qs = buildQuery({
            collection, filters: body.filters as Record<string, unknown>, shared, owner: ownerCond,
            limit: 1000, after,
          });
          const rows = await getRows(qs);
          out.push(...rows.map(rowOut));
          if (rows.length < 1000) break;
          const last = rows[rows.length - 1];
          after = { createdAt: String(last.created_at), id: String(last.id) };
        }
        const lastRow = out.length && after ? after : null;
        return j(200, { rows: out, nextCursor: out.length >= 1000 ? lastRow : null });
      }
      case "get": {
        if (!body.id) return j(400, { error: "id required" });
        const qs = buildQuery({ collection, shared, owner: ownerCond, limit: 1 }) + `&id=eq.${enc(String(body.id))}`;
        const rows = await getRows(qs);
        return j(200, rows[0] ? rowOut(rows[0]) : null);
      }
      case "update": {
        if (!body.id) return j(400, { error: "id required" });
        const qs0 = buildQuery({ collection, shared, owner: ownerCond, limit: 1 }) + `&id=eq.${enc(String(body.id))}`;
        const existing = await getRows(qs0);
        if (!existing[0]) return j(404, { error: "row not found" });
        const merged = { ...(existing[0].data as Record<string, unknown>), ...((body.data || {}) as Record<string, unknown>) };
        const upd = await rest(`app_data?id=eq.${enc(String(body.id))}&project_id=eq.${PROJECT}`, {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ data: merged, updated_at: new Date().toISOString() }),
        });
        if (!upd.ok) return j(502, { error: `update failed: ${await upd.text()}` });
        const rows = await upd.json();
        return j(200, rows.map(rowOut)[0] ?? null);
      }
      case "upsert": {
        if (!body.id) return j(400, { error: "id required" });
        const qs0 = buildQuery({ collection, shared, owner: ownerCond, limit: 1 }) + `&id=eq.${enc(String(body.id))}`;
        const existing = await getRows(qs0);
        const data = (body.data || {}) as Record<string, unknown>;
        const now = new Date().toISOString();
        if (existing[0]) {
          const merged = { ...(existing[0].data as Record<string, unknown>), ...data };
          const upd = await rest(`app_data?id=eq.${enc(String(body.id))}&project_id=eq.${PROJECT}`, {
            method: "PATCH", headers: { Prefer: "return=representation" },
            body: JSON.stringify({ data: merged, updated_at: now }),
          });
          if (!upd.ok) return j(502, { error: `upsert failed: ${await upd.text()}` });
          const rows = await upd.json();
          return j(200, rows.map(rowOut)[0] ?? null);
        }
        const res = await rest("app_data", {
          method: "POST", headers: { Prefer: "return=representation" },
          body: JSON.stringify({ id: String(body.id), project_id: PROJECT, collection, owner_id: shared ? null : owner, data, created_at: now, updated_at: now }),
        });
        if (!res.ok) return j(502, { error: `upsert failed: ${await res.text()}` });
        const rows = await res.json();
        return j(200, rows.map(rowOut)[0] ?? null);
      }
      case "delete": {
        if (!body.id) return j(400, { error: "id required" });
        const del = await rest(`app_data?id=eq.${enc(String(body.id))}&project_id=eq.${PROJECT}${ownerCond ? `&owner_id=eq.${enc(ownerCond)}` : ""}`, {
          method: "PATCH", headers: { Prefer: "return=representation" },
          body: JSON.stringify({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
        });
        if (!del.ok) return j(502, { error: `delete failed: ${await del.text()}` });
        const rows = await del.json();
        return j(200, rows.length ? { deleted: true } : { deleted: false });
      }
      case "count": {
        const qs = buildQuery({ collection, filters: body.filters as Record<string, unknown>, shared, owner: ownerCond, limit: 1 });
        const res = await rest(`app_data?${qs}`, { headers: { Prefer: "count=exact" } });
        if (!res.ok) return j(502, { error: `count failed: ${await res.text()}` });
        const cr = res.headers.get("content-range") || "0-0/0";
        const total = Number(cr.split("/")[1] ?? 0);
        return j(200, total);
      }
      default:
        return j(400, { error: `unsupported data action: ${action}` });
    }
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "data error" });
  }
}

async function storeBytes(bytes: Uint8Array, scope: string, filename: string, mime: string): Promise<string> {
  // Storage (S3-backed) rejects non-ASCII object keys with InvalidKey, and
  // Arabic document titles are the norm here. Keep the STORED key pure ASCII
  // (timestamp + random keep it unique); the real name travels only through
  // downloads, where serve's RFC 5987 Content-Disposition carries it.
  const safe = filename.replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 120) || "file.bin";
  const path = `${scope}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`;
  const up = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path.split("/").map(enc).join("/")}`, {
    method: "POST",
    headers: { apikey: SK, Authorization: `Bearer ${SK}`, "Content-Type": mime || "application/octet-stream" },
    body: bytes,
  });
  if (!up.ok) throw new Error(`storage upload failed: ${up.status} ${await up.text()}`);
  return path;
}

async function storageUpload(req: Request): Promise<Response> {
  try {
    const owner = uidFrom(req, {});
    const ct = req.headers.get("content-type") || "";
    let bytes: Uint8Array; let filename: string; let mime: string;
    if (ct.includes("multipart/form-data")) {
      const form = await req.formData();
      const f = form.get("file");
      if (!(f instanceof File)) return j(400, { error: "file field required" });
      bytes = new Uint8Array(await f.arrayBuffer());
      filename = f.name || "file.bin";
      mime = f.type || "application/octet-stream";
    } else {
      const body = await req.json().catch(() => ({})) as Record<string, string>;
      const b64 = body.data ?? body.content ?? body.base64;
      if (!b64) return j(400, { error: "no file payload" });
      bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      filename = body.filename || body.name || "file.bin";
      mime = body.contentType || "application/octet-stream";
    }
    const path = await storeBytes(bytes, owner, filename, mime);
    return j(200, { url: `${URL_}/storage/v1/object/public/${BUCKET}/${path}` });
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "upload error" });
  }
}

async function storageFromUrl(req: Request): Promise<Response> {
  try {
    const owner = uidFrom(req, {});
    const body = await req.json().catch(() => ({})) as Record<string, string>;
    const src = String(body.url || "");
    if (!/^https?:\/\//.test(src)) return j(400, { error: "url required" });
    const r = await fetch(src);
    if (!r.ok) return j(502, { error: `fetch failed ${r.status}` });
    const bytes = new Uint8Array(await r.arrayBuffer());
    const name = String(body.filename || (src.split("?")[0].split("/").pop() || "file.bin"));
    const path = await storeBytes(bytes, owner, name, r.headers.get("content-type") || "application/octet-stream");
    return j(200, { url: `${URL_}/storage/v1/object/public/${BUCKET}/${path}` });
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "from-url error" });
  }
}

// ---- PDF builder (JPEG pages; PNG gray/RGB supported) ----
function imageInfo(bytes: Uint8Array): { w: number; h: number; cs: string; bpc: number; filter: string; decodeParms: string; data: Uint8Array } {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let off = 2;
    while (off + 4 < bytes.length) {
      if (bytes[off] !== 0xff) { off++; continue; }
      const marker = bytes[off + 1];
      const len = (bytes[off + 2] << 8) | bytes[off + 3];
      const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSOF) {
        const h = (bytes[off + 5] << 8) | bytes[off + 6];
        const w = (bytes[off + 7] << 8) | bytes[off + 8];
        const comps = bytes[off + 9];
        const cs = comps === 1 ? "DeviceGray" : comps === 4 ? "DeviceCMYK" : "DeviceRGB";
        return { w, h, cs, bpc: bytes[off + 4], filter: "DCTDecode", decodeParms: "", data: bytes };
      }
      off += 2 + len;
    }
    throw new Error("unreadable jpeg");
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    let off = 8;
    let w = 0, h = 0, bpc = 8, colortype = 2;
    const idat: Uint8Array[] = [];
    while (off + 8 <= bytes.length) {
      const len = ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
      const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
      const body = bytes.slice(off + 8, off + 8 + len);
      if (type === "IHDR") {
        w = (body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3];
        h = (body[4] << 24) | (body[5] << 16) | (body[6] << 8) | body[7];
        bpc = body[8]; colortype = body[9];
      } else if (type === "IDAT") idat.push(body);
      else if (type === "IEND") break;
      off += 12 + len;
    }
    const cs = colortype === 0 ? "DeviceGray" : "DeviceRGB";
    const colors = colortype === 0 ? 1 : 3;
    const total = idat.reduce((n, c) => n + c.length, 0);
    const data = new Uint8Array(total);
    let p = 0;
    for (const c of idat) { data.set(c, p); p += c.length; }
    return {
      w, h, cs, bpc, filter: "FlateDecode",
      decodeParms: `/DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent ${bpc} /Columns ${w} >>`,
      data,
    };
  }
  throw new Error("unsupported image format (jpeg or png only)");
}

function buildImagesPdf(images: Uint8Array[]): Uint8Array {
  const infos = images.map(imageInfo);
  const chunks: (string | Uint8Array)[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (part: string | Uint8Array) => { chunks.push(part); pos += typeof part === "string" ? new TextEncoder().encode(part).length : part.length; };
  const pushObj = (num: number, body: (string | Uint8Array)[]) => {
    offsets[num] = pos;
    push(`${num} 0 obj\n`);
    for (const b of body) push(b);
    push(`\nendobj\n`);
  };
  const kids = infos.map((_, i) => 5 + i * 3);
  // The %PDF- header is mandatory: without it readers treat the file as
  // damaged (Adobe Reader refuses it outright). The binary-marker comment
  // follows the spec so transfers treat the file as binary.
  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  pushObj(1, [`<< /Type /Catalog /Pages 2 0 R >>`]);
  pushObj(2, [`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`]);
  infos.forEach((info, i) => {
    const imgN = 3 + i * 3, contentN = 4 + i * 3, pageN = 5 + i * 3;
    const enc_ = new TextEncoder();
    const head = `<< /Type /XObject /Subtype /Image /Width ${info.w} /Height ${info.h} /ColorSpace /${info.cs} /BitsPerComponent ${info.bpc} /Filter /${info.filter} ${info.decodeParms} /Length ${info.data.length} >>\nstream\n`;
    const headBytes = enc_.encode(head);
    const tailBytes = enc_.encode(`\nendstream`);
    offsets[imgN] = pos;
    push(`${imgN} 0 obj\n`); push(headBytes); push(info.data); push(tailBytes); push(`\nendobj\n`);
    pushObj(contentN, [`<< /Length ${`q ${info.w} 0 0 ${info.h} 0 0 cm /Im${i} Do Q`.length} >>\nstream\nq ${info.w} 0 0 ${info.h} 0 0 cm /Im${i} Do Q\nendstream`]);
    pushObj(pageN, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${info.w} ${info.h}] /Resources << /XObject << /Im${i} ${imgN} 0 R >> >> /Contents ${contentN} 0 R >>`]);
  });
  const maxObj = 2 + infos.length * 3;
  const xrefStart = pos; // startxref must point at the xref keyword itself
  push(`xref\n0 ${maxObj + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= maxObj; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${maxObj + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);
  const total = chunks.reduce((n, c) => n + (typeof c === "string" ? new TextEncoder().encode(c).length : c.length), 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    const b = typeof c === "string" ? new TextEncoder().encode(c) : c;
    out.set(b, o); o += b.length;
  }
  return out;
}

async function docsPdf(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as { spec?: { pages?: { sections?: { type?: string; url?: string }[] }[] }, filename?: string };
    const pages = Array.isArray(body.spec?.pages) ? body.spec!.pages! : [];
    const imgs: Uint8Array[] = [];
    for (const p of pages) {
      for (const s of Array.isArray(p.sections) ? p.sections : []) {
        if (s.type !== "image" || !s.url) continue;
        const u = String(s.url);
        if (u.startsWith("data:")) {
          imgs.push(Uint8Array.from(atob(u.split(",")[1]), (c) => c.charCodeAt(0)));
        } else {
          const r = await fetch(u);
          if (!r.ok) return j(502, { error: `image fetch failed ${r.status}` });
          imgs.push(new Uint8Array(await r.arrayBuffer()));
        }
      }
    }
    if (!imgs.length) return j(400, { error: "no image pages in spec" });
    const pdf = buildImagesPdf(imgs);
    const owner = uidFrom(req, {});
    const path = await storeBytes(pdf, owner, String(body.filename || "document.pdf"), "application/pdf");
    // docs.* returns the SDK file ref the client expects; keep url as a
    // convenience for anything that wants a direct link.
    return j(200, { bucket: BUCKET, path, filename: String(body.filename || "document.pdf"), sizeBytes: pdf.length, url: `${URL_}/storage/v1/object/public/${BUCKET}/${path}` });
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "pdf error" });
  }
}

// Card PDF ("بطاقة: وش وضهر"): both card sides on ONE page at the card's true
// ISO ID-1 size (85.6 x 54 mm), stacked vertically with a small gap, so a print
// at 100% comes out at the card's real dimensions. The original JPEG/PNG bytes
// are embedded untouched (no recompression) and each side is "cover"-fitted
// into its slot behind a clip, so small crop differences between the two
// captures disappear at the edges instead of showing white bars.
function buildCardPdf(front: Uint8Array, back: Uint8Array, gapMm: number): Uint8Array {
  const mm = (v: number) => (v / 25.4) * 72;
  const CARD_W = mm(85.6);
  const CARD_H = mm(54);
  const GAP = Math.max(0, mm(gapMm || 10));
  // A4 sheet with the card drawn at its true physical size (prints 1:1 at 100% scale).
  const PAGE_W = mm(210);
  const PAGE_H = mm(297);
  const TOP_MM = 20;
  const fmtN = (v: number) => {
    const s = (Math.round(v * 10000) / 10000).toString();
    return s.includes("e") ? v.toFixed(4) : s;
  };
  const infos = [imageInfo(front), imageInfo(back)];
  const chunks: (string | Uint8Array)[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (part: string | Uint8Array) => { chunks.push(part); pos += typeof part === "string" ? new TextEncoder().encode(part).length : part.length; };
  const pushObj = (num: number, body: (string | Uint8Array)[]) => {
    offsets[num] = pos;
    push(`${num} 0 obj\n`);
    for (const b of body) push(b);
    push(`\nendobj\n`);
  };
  push("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  pushObj(1, [`<< /Type /Catalog /Pages 2 0 R >>`]);
  pushObj(2, [`<< /Type /Pages /Kids [6 0 R] /Count 1 >>`]);
  const enc_ = new TextEncoder();
  infos.forEach((info, i) => {
    const imgN = 3 + i;
    const head = `<< /Type /XObject /Subtype /Image /Width ${info.w} /Height ${info.h} /ColorSpace /${info.cs} /BitsPerComponent ${info.bpc} /Filter /${info.filter} ${info.decodeParms} /Length ${info.data.length} >>\nstream\n`;
    offsets[imgN] = pos;
    push(`${imgN} 0 obj\n`);
    push(enc_.encode(head));
    push(info.data);
    push(enc_.encode(`\nendstream`));
    push(`\nendobj\n`);
  });
  const slotY = (i: number) =>
    i === 0 ? PAGE_H - mm(TOP_MM) - CARD_H : PAGE_H - mm(TOP_MM) - CARD_H - GAP - CARD_H; // PDF y runs up: front on top, back below
  const draws = infos.map((info, i) => {
    // An image XObject fills a 1x1 unit square scaled by cm, so the cm factors
    // must be the drawn size in POINTS, not points-per-pixel.
    const s = Math.max(CARD_W / info.w, CARD_H / info.h);
    const drawW = info.w * s;
    const drawH = info.h * s;
    const dx = (PAGE_W - drawW) / 2;
    const dy = slotY(i) + (CARD_H - drawH) / 2;
    const cx = (PAGE_W - CARD_W) / 2;
    const y = slotY(i);
    return `q ${fmtN(cx)} ${fmtN(y)} ${fmtN(CARD_W)} ${fmtN(CARD_H)} re W n ${fmtN(drawW)} 0 0 ${fmtN(drawH)} ${fmtN(dx)} ${fmtN(dy)} cm /Im${i} Do Q\nq 0.4 w 0.78 0.78 0.78 RG ${fmtN(cx)} ${fmtN(y)} ${fmtN(CARD_W)} ${fmtN(CARD_H)} re S Q`;
  });
  const content = draws.join("\n") + "\n";
  const clen = enc_.encode(content).length;
  pushObj(5, [`<< /Length ${clen} >>\nstream\n`, enc_.encode(content), `endstream`]);
  pushObj(6, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmtN(PAGE_W)} ${fmtN(PAGE_H)}] /Resources << /XObject << /Im0 3 0 R /Im1 4 0 R >> >> /Contents 5 0 R >>`]);
  const maxObj = 6;
  const xrefStart = pos; // startxref must point at the xref keyword itself
  push(`xref\n0 ${maxObj + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= maxObj; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${maxObj + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);
  const total = chunks.reduce((n, c) => n + (typeof c === "string" ? new TextEncoder().encode(c).length : c.length), 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    const b = typeof c === "string" ? new TextEncoder().encode(c) : c;
    out.set(b, o); o += b.length;
  }
  return out;
}

async function docsCard(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as { spec?: { front?: string; back?: string; gapMm?: number; filename?: string }; front?: string; back?: string; gapMm?: number; filename?: string };
    // The SDK wraps every docs.* payload in { spec: {...} }; accept both shapes.
    const b = (body.spec && typeof body.spec === "object") ? body.spec : body;
    if (!b.front || !b.back) return j(400, { error: "front and back image urls required" });
    const fetchImg = async (u: string): Promise<Uint8Array> => {
      if (u.startsWith("data:")) return Uint8Array.from(atob(u.split(",")[1]), (c) => c.charCodeAt(0));
      const r = await fetch(u);
      if (!r.ok) throw new Error(`image fetch failed ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    };
    const [front, back] = await Promise.all([fetchImg(String(b.front)), fetchImg(String(b.back))]);
    const gap = Math.min(20, Math.max(0, Number(b.gapMm) || 4));
    const pdf = buildCardPdf(front, back, gap);
    const owner = uidFrom(req, {});
    const name = String(b.filename || body.filename || "card.pdf");
    const path = await storeBytes(pdf, owner, name, "application/pdf");
    return j(200, { bucket: BUCKET, path, filename: name, sizeBytes: pdf.length, url: `${URL_}/storage/v1/object/public/${BUCKET}/${path}` });
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "card pdf error" });
  }
}

async function fileToken(req: Request): Promise<Response> {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, string>;
    const u = String(body.url || "");
    const m = u.match(/\/storage\/v1\/object\/(?:public|authenticated)\/([^/]+)\/(.+)$/);
    let path: string | null = m && m[1] === BUCKET ? decodeURIComponent(m[2]) : null;
    // A file ref from docs.* carries { bucket, path } instead of a URL.
    if (!path && body.bucket === BUCKET && typeof body.path === "string" && body.path) path = body.path;
    if (!path) {
      if (!/^https?:\/\//.test(u)) return j(400, { error: "url required" });
      const r = await fetch(u);
      if (!r.ok) return j(502, { error: `fetch failed ${r.status}` });
      const bytes = new Uint8Array(await r.arrayBuffer());
      const name = (u.split("?")[0].split("/").pop() || "file.bin").slice(0, 80);
      path = await storeBytes(bytes, uidFrom(req, {}), name, r.headers.get("content-type") || "application/octet-stream");
    }
    const origin = new URL(req.url).origin.replace(/^http:\/\//, "https://");
    const name = String(body.filename || path.split("/").pop() || "file");
    return j(200, { proxyPath: `${origin}/functions/v1/appapi/serve?path=${enc(path)}&name=${enc(name)}` });
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "file-token error" });
  }
}

async function serveFile(req: Request, url: URL): Promise<Response> {
  const p = url.searchParams.get("path") || "";
  if (!/^[\w\-./:@ ]+$/.test(p) || p.includes("..")) return j(400, { error: "bad path" });
  const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${p}`, {
    headers: { apikey: SK, Authorization: `Bearer ${SK}` },
  });
  if (!r.ok) return j(404, { error: "not found" });
  // HTTP headers are ByteStrings: any non-ASCII byte in a filename (Arabic
  // document titles are the norm here) throws "Value is not a valid
  // ByteString" and 500s the whole download. Keep an ASCII fallback plus the
  // RFC 5987 filename* form, which carries real Unicode names.
  const rawName = (url.searchParams.get("name") || p.split("/").pop() || "file").replace(/["\\\u0000-\u001F]/g, "");
  const asciiName = (rawName.replace(/[^\x20-\x7E]/g, "").trim() || "file").slice(0, 120);
  return new Response(r.body, {
    status: 200,
    headers: { ...CORS, "Content-Type": r.headers.get("content-type") || "application/octet-stream", "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(rawName)}` },
  });
}

async function authSignIn(_req: Request, body: Record<string, string>): Promise<Response> {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: SK, "Content-Type": "application/json" },
    body: JSON.stringify({ email: body.email, password: body.password }),
  });
  const d = await r.json().catch(() => ({})) as Record<string, unknown>;
  if (!r.ok) return j(401, { error: String(d.error_description || d.msg || "wrong email or password"), code: "BAD_CREDENTIALS" });
  const user = (d.user || {}) as Record<string, unknown>;
  const meta = (user.user_metadata || {}) as Record<string, string>;
  const email = String(user.email || body.email || "");
  return j(200, { ok: true, token: d.access_token, supabaseToken: d.access_token, user: { id: user.id, email, displayName: meta.displayName || email.split("@")[0], avatarUrl: meta.avatarUrl || null } });
}

async function authSignUp(req: Request, body: Record<string, string>): Promise<Response> {
  const cu = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SK, Authorization: `Bearer ${SK}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email: body.email, password: body.password, email_confirm: true, user_metadata: body.displayName ? { displayName: body.displayName } : undefined }),
  });
  const d = await cu.json().catch(() => ({})) as Record<string, unknown>;
  if (!cu.ok) {
    const msg = String(d.msg || d.error_description || d.message || "");
    if (/already|registered|exists/i.test(msg)) return j(409, { error: "This email already has an account", code: "email_taken" });
    return j(400, { error: msg || "signup failed" });
  }
  return authSignIn(req, body);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "Access-Control-Max-Age": "86400" } });
  const url = new URL(req.url);
  try {
    let act = url.pathname.replace(/^\/+/, "");
    act = act.replace(/^functions\/v1\/[^/]+\//, "").replace(/^appapi\//, "");
    const appRoute = act.match(/^api\/app\/[^/]+\/(.+)$/);
    if (appRoute) act = appRoute[1];
    act = act.replace(/\/+$/, "");
    const mApi = act.match(/^api\/(.+)$/);
    if (mApi) act = mApi[1];

    if (act === "serve" && req.method === "GET") return await serveFile(req, url);

    const head = act.split("/")[0];

    switch (head) {
      case "data":
        if (req.method !== "POST") return j(404, { error: `no route: ${act}` });
        return await dataRoutes(req);
      case "storage":
        if (act.endsWith("/upload")) return await storageUpload(req);
        if (act.endsWith("/from-url")) return await storageFromUrl(req);
        return j(404, { error: `no route: ${act}` });
      case "docs":
        if (act === "docs/pdf" || act === "docs/DOCX" || act === "docs/PDF") return await docsPdf(req);
        if (act === "docs/card") return await docsCard(req);
        return j(400, { error: `docs format not supported: ${act}` });
      case "file-token":
        return await fileToken(req);
      case "auth": {
        const sub = act.slice("auth/".length);
        const body = await req.json().catch(() => ({})) as Record<string, string>;
        if (sub === "guest-token") return j(200, { supabaseToken: ANON || null, deviceToken: null });
        if (sub === "signin") return await authSignIn(req, body);
        if (sub === "signup") return await authSignUp(req, body);
        if (sub === "reset-password") {
          const r = await fetch(`${URL_}/auth/v1/recover`, { method: "POST", headers: { apikey: SK, "Content-Type": "application/json" }, body: JSON.stringify({ email: body.email }) });
          return j(200, { sent: r.ok });
        }
        if (sub === "delete-account") {
          const auth = req.headers.get("authorization") || "";
          if (!auth.toLowerCase().startsWith("bearer ey")) return j(401, { error: "sign in required" });
          const sub2 = uidFrom(req, {});
          const del = await fetch(`${URL_}/auth/v1/admin/users/${sub2}`, { method: "DELETE", headers: { apikey: SK, Authorization: `Bearer ${SK}` } });
          return j(del.ok ? 200 : 500, del.ok ? { ok: true } : { error: "delete failed" });
        }
        if (sub.startsWith("app-google") || sub.startsWith("app-apple")) return j(404, { error: "Sign-in with Google/Apple is not available in this build. Use email and password." });
        return j(404, { error: `no route: ${act}` });
      }
      case "team": {
        const body = await req.json().catch(() => ({})) as Record<string, unknown>;
        if (body.action === "config") return j(200, { selfSignup: false });
        return j(403, { error: "Team mode is off in this build", code: "TEAM_DISABLED" });
      }
      case "gate":
        if (act.endsWith("/status")) return j(200, { gated: false });
        return j(200, { ok: true });
      case "visitor-check":
        return j(200, { allowed: true });
      case "client-error":
      case "session":
      case "badge":
      case "files":
      case "analytics":
        return j(200, { ok: true });
      case "health":
        return j(200, { ok: true, project: PROJECT });
      default:
        return j(404, { error: `no route: ${act}` });
    }
  } catch (e) {
    return j(500, { error: e instanceof Error ? e.message : "internal error" });
  }
});
