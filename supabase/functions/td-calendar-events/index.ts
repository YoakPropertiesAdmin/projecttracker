import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { db, DEFAULT_LOCATION, ghlFetch } from "../_shared/crm-client.ts";

/**
 * Service calendar appointments for the SyncFlow tab on the Calendar page.
 *
 * Sean's and Kenny's Renew Service calendars are booked in GHL (from SyncFlow's
 * booking panel or GHL itself). This reads those appointments back so they show
 * on the calendar next to the crew bookings. Read-only: nothing is written to GHL.
 *
 * Signed-in users (Supabase session token):
 *   POST { start, end }   ms or ISO; window is capped at 400 days
 * Returns { appointments: [{ id, calendarId, title, startTime, endTime, status,
 *   address, notes, contactId }] } (cancelled appointments are left out).
 *
 * Calendars come from GHL_SERVICE_CALENDARS ("id,id"), defaulting to Sean and Kenny.
 * GHL API: GET /calendars/events (Version 2021-04-15, scope calendars/events.readonly).
 */

const ORIGINS = (Deno.env.get("APP_ORIGINS") ||
  "https://www.renewhomeext.com,https://renewhomeext.com,https://renewprojecttracker.netlify.app,http://localhost:5173")
  .split(",").map((s) => s.trim()).filter(Boolean);
const CALENDARS = (Deno.env.get("GHL_SERVICE_CALENDARS") || "KbS7LzayhI1Eg1JCezV9,hcZcKUwX1LaDSl7OfQTQ")
  .split(",").map((s) => s.trim()).filter(Boolean);
const MAX_WINDOW = 400 * 86400000;

function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  const ok = ORIGINS.includes(o) || /^https:\/\/deploy-preview-\d+--renewprojecttracker\.netlify\.app$/.test(o);
  return {
    "Access-Control-Allow-Origin": ok ? o : ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info",
    "Vary": "Origin",
  };
}

const toMs = (v: unknown) => {
  if (typeof v === "number") return v;
  const n = Date.parse(String(v ?? ""));
  return Number.isFinite(n) ? n : NaN;
};

// deno-lint-ignore no-explicit-any
const trim = (e: any, calendarId: string) => ({
  id: String(e.id),
  calendarId: e.calendarId || calendarId,
  title: e.title || "",
  startTime: e.startTime,
  endTime: e.endTime,
  status: e.appointmentStatus || e.status || "",
  address: e.address || "",
  notes: typeof e.notes === "string" ? e.notes.slice(0, 2000) : "",
  contactId: e.contactId || null,
});

Deno.serve(async (req: Request) => {
  const h = cors(req);
  const json = (s: number, b: unknown) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...h, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const auth = req.headers.get("authorization") || "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!token) return json(401, { error: "sign in first" });
  const { data: u, error: uErr } = await db().auth.getUser(token);
  if (uErr || !u?.user) return json(401, { error: "your session has expired — reload TradeDesk" });

  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch { /* defaults below */ }
  const now = Date.now();
  let start = toMs(body?.start), end = toMs(body?.end);
  if (!Number.isFinite(start)) start = now - 60 * 86400000;
  if (!Number.isFinite(end)) end = now + 120 * 86400000;
  if (end <= start) return json(400, { error: "end must be after start" });
  if (end - start > MAX_WINDOW) end = start + MAX_WINDOW;

  const appointments: ReturnType<typeof trim>[] = [];
  const errors: { calendarId: string; status: number; error: unknown }[] = [];
  await Promise.all(CALENDARS.map(async (calendarId) => {
    const q = new URLSearchParams({
      locationId: DEFAULT_LOCATION, calendarId, startTime: String(start), endTime: String(end),
    });
    const r = await ghlFetch("/calendars/events?" + q.toString(), { headers: { Version: "2021-04-15" } });
    if (!r.ok) { errors.push({ calendarId, status: r.status, error: r.body }); return; }
    // deno-lint-ignore no-explicit-any
    for (const e of (r.body?.events || []) as any[]) {
      if (e.deleted) continue;
      const a = trim(e, calendarId);
      if (/cancel/i.test(a.status)) continue;
      appointments.push(a);
    }
  }));

  if (errors.length && !appointments.length) {
    const scope = errors.some((e) => e.status === 401 || e.status === 403);
    return json(502, {
      error: scope ? "TradeDesk's GHL app can't read these calendars (check its calendar scopes)" : "couldn't read GHL calendars",
      errors,
    });
  }
  appointments.sort((a, b) => toMs(a.startTime) - toMs(b.startTime));
  return json(200, { appointments, errors });
});
