import React, { useState, useEffect, useMemo, useRef } from "react";
import { repo, vendorDocPath, VENDOR_DOC_MAX_BYTES, VENDOR_DOC_TYPES } from "./data/repository.js";
import { supabase, isSupabaseConfigured } from "./data/supabaseClient.js";
import {
  LayoutDashboard, LayoutGrid, List, Truck, TrendingUp,
  Home, Layers, AppWindow, DoorOpen,
  Plus, Minus, X, Search, Phone, Mail, MapPin, DollarSign, Check,
  ChevronDown, ChevronRight, ChevronLeft, Trash2, Pencil, Users, UserPlus,
  AlertTriangle, Tag, Building2, Menu, ClipboardList, RefreshCw,
  Wallet, HandCoins, Percent, Calendar as CalendarIcon, LogOut,
  Hammer, Wrench, PaintBucket, Droplets, Thermometer, PackageCheck, ShoppingCart,
  Download, FileSpreadsheet, SlidersHorizontal, ArrowDownUp, ShieldCheck, Link2, Lock, Send, CalendarCheck, ExternalLink, Paperclip, FileText,
  Gauge
} from "lucide-react";

/* =========================================================================
   CONSTANTS & CONFIG
   ========================================================================= */

// Home-exterior trades only. If this company also does gutters, decking,
// painting, etc. just say so and this list grows — nothing else changes.
// Icons are stored in the database by name; this is the resolver. An
// unrecognised name falls back to a generic tag rather than crashing a render.
const TRADE_ICONS = {
  home: Home, layers: Layers, appwindow: AppWindow, dooropen: DoorOpen,
  hammer: Hammer, wrench: Wrench, paintbucket: PaintBucket,
  droplets: Droplets, thermometer: Thermometer, tag: Tag,
};

/**
 * Project types live in the `trades` table — adding gutters or decking is one
 * row, not a code change and a redeploy.
 *
 * This object is the in-memory view of it, seeded with the four the app
 * shipped with so a cold start (and the localStorage dev fallback) still
 * renders. It is rewritten in place rather than held in React state because
 * TradeBadge and the report builders read it from module scope in a dozen
 * places; threading it through as a prop would be a much larger change for no
 * behavioural gain. applyTrades() runs immediately before the setState that
 * triggers a render, so no render sees a half-updated registry.
 */
const TRADES = {
  roofing: { label: "Roofing", icon: Home, color: "#C1440E" },
  siding: { label: "Siding", icon: Layers, color: "#5B7B9A" },
  windows: { label: "Windows", icon: AppWindow, color: "#3F8EA6" },
  doors: { label: "Doors", icon: DoorOpen, color: "#8A6D3B" },
};

function applyTrades(rows) {
  if (!rows || !rows.length) return;
  Object.keys(TRADES).forEach((k) => delete TRADES[k]);
  rows.forEach((r) => {
    TRADES[r.key] = {
      label: r.label,
      color: r.color || "#8A8478",
      icon: TRADE_ICONS[String(r.icon || "tag").toLowerCase()] || Tag,
    };
  });
}

// Assignable types: what the registry offers.
const tradeKeys = () => Object.keys(TRADES);

// Everything worth filtering by: the registry, plus any trade actually sitting
// on a job. A project type GHL sent that nobody has mapped yet stays visible
// and filterable instead of quietly disappearing from the board controls.
const tradeKeysFor = (jobs) => {
  const keys = Object.keys(TRADES);
  (jobs || []).forEach((j) => { if (j.trade && !keys.includes(j.trade)) keys.push(j.trade); });
  return keys;
};

// A trade on a job with no registry entry — surfaced in the UI so it gets fixed.
const isUnknownTrade = (trade) => Boolean(trade) && !TRADES[trade];

/**
 * Corner markers. A job sits in a stage and may additionally carry one marker:
 * on hold, materials in, needs ordered. They come from the `job_flags` table
 * and are set either by the GHL stage on arrival or by hand in the job detail.
 *
 * Only a marker with a `tint` washes the whole card — that is reserved for
 * states that should stop the eye. The rest are a corner icon and nothing more,
 * or the board turns into a colour riot.
 */
const FLAG_ICONS = {
  alerttriangle: AlertTriangle, packagecheck: PackageCheck, shoppingcart: ShoppingCart,
  wrench: Wrench, clipboardlist: ClipboardList, tag: Tag,
};

const JOB_FLAGS = {
  on_hold:       { label: "On hold",       icon: AlertTriangle, color: "#B07D12", tint: "#FDF7EA", demote: true },
  materials_in:  { label: "Materials in",  icon: PackageCheck,  color: "#3E6B3A", tint: null, demote: false },
  needs_ordered: { label: "Needs ordered", icon: ShoppingCart,  color: "#4A5480", tint: null, demote: false },
};

function applyJobFlags(rows) {
  if (!rows || !rows.length) return;
  Object.keys(JOB_FLAGS).forEach((k) => delete JOB_FLAGS[k]);
  rows.forEach((r) => {
    JOB_FLAGS[r.key] = {
      label: r.label,
      icon: FLAG_ICONS[String(r.icon || "tag").toLowerCase()] || Tag,
      color: r.color || "#8A8478",
      tint: r.tint || null,
      demote: Boolean(r.demote),
    };
  });
}

const flagKeys = () => Object.keys(JOB_FLAGS);
const jobFlag = (job) => (job && job.flag ? JOB_FLAGS[job.flag] : null);

/**
 * Job types — Renew, Rehab, Yoak PM — from the `job_types` registry. Same
 * mutable-module pattern as trades and markers.
 *
 *   expectsProjectId  a live job of this type with no GHL project # is flagged
 *                     "Needs Project ID" here and on the 6:30 AM email. The
 *                     project # is what lets an incoming GHL contract attach
 *                     to the job instead of creating a second one.
 *   namePattern       a name matching it always means that type ("Yoak PM").
 *                     The database enforces the same rule on every save.
 *
 * Every type counts in Booked; the scorecard only splits Booked by type.
 */
const JOB_TYPES = {
  renew:   { label: "Renew",   expectsProjectId: false, namePattern: null },
  rehab:   { label: "Rehab",   expectsProjectId: true,  namePattern: null },
  yoak_pm: { label: "Yoak PM", expectsProjectId: false, namePattern: /yoak\s*pm/i },
};

function applyJobTypes(rows) {
  if (!rows || !rows.length) return;
  Object.keys(JOB_TYPES).forEach((k) => delete JOB_TYPES[k]);
  rows.forEach((r) => {
    let re = null;
    try { re = r.name_pattern ? new RegExp(r.name_pattern, "i") : null; } catch { re = null; }
    JOB_TYPES[r.key] = { label: r.label, expectsProjectId: Boolean(r.expects_project_id), namePattern: re };
  });
}

const jobTypeKeys = () => Object.keys(JOB_TYPES);
const jobTypeLabel = (key) => (JOB_TYPES[key] ? JOB_TYPES[key].label : key || "Renew");

// The type a name forces, if any: "Yoak PM – 313 5th NW" is always Yoak PM.
const typeForcedByName = (name) =>
  jobTypeKeys().find((k) => JOB_TYPES[k].namePattern && JOB_TYPES[k].namePattern.test(name || "")) || null;

// Choosing a name-pattern type puts the type's label in front of the name, so
// the name and the type can't disagree ("1240 Oxford NW" → "Yoak PM – 1240 Oxford NW").
const nameForType = (type, name) => {
  const t = JOB_TYPES[type];
  const n = (name || "").trim();
  if (!t || !t.namePattern || t.namePattern.test(n)) return n;
  return t.label + " – " + n;
};

// A live job whose type expects a GHL project #, without one.
const needsProjectId = (job) =>
  Boolean(job && JOB_TYPES[job.jobType] && JOB_TYPES[job.jobType].expectsProjectId)
  && !job.ghlProjectDisplayId && !deadStatus(job);

/**
 * Client payment classifications, from the `payment_types` registry. Same
 * mutable-module pattern as the trade and flag registries: rewritten from the
 * database immediately before the state update that renders it.
 *
 * These exist because "how much did we take in deposits last week" cannot be
 * answered from a payment method — Check, Financing and Cash say how the money
 * arrived, not what it was for.
 */
const PAYMENT_TYPES = {
  initial_deposit: { label: "Initial deposit", sort: 10 },
  second_deposit: { label: "Second deposit", sort: 20 },
  progress: { label: "Progress payment", sort: 30 },
  final_payment: { label: "Final payment", sort: 40 },
  other: { label: "Other", sort: 90 },
};

function applyPaymentTypes(rows) {
  if (!rows || !rows.length) return;
  Object.keys(PAYMENT_TYPES).forEach((k) => delete PAYMENT_TYPES[k]);
  rows.forEach((r) => { PAYMENT_TYPES[r.key] = { label: r.label, sort: r.sort_order ?? 100 }; });
}

const paymentTypeKeys = () =>
  Object.keys(PAYMENT_TYPES).sort((a, b) => PAYMENT_TYPES[a].sort - PAYMENT_TYPES[b].sort);

const paymentTypeLabel = (key) =>
  (key && PAYMENT_TYPES[key] ? PAYMENT_TYPES[key].label : "Unclassified");

/**
 * What a new payment on this job most likely is. The office can override it,
 * but defaulting to blank would mean most rows never get classified — and an
 * unclassified ledger is exactly what made deposit reporting impossible.
 */
function suggestPaymentType(job, amount) {
  const existing = (job && job.clientPayments) || [];
  const already = existing.reduce((s, p) => s + Number(p.amount || 0), 0);
  const contract = Number((job && job.contractAmount) || 0);
  const amt = Number(amount || 0);
  if (contract > 0 && amt > 0 && already + amt >= contract - 0.01) return "final_payment";
  if (existing.length === 0) return "initial_deposit";
  if (existing.length === 1) return "second_deposit";
  return "progress";
}

// Statuses that mean the job is no longer live. Kept on the board rather than
// hidden — the history and any money already collected still matter — but they
// stop competing for attention with work in progress.
const DEAD_STATUSES = { lost: "Lost", abandoned: "Abandoned" };
const deadStatus = (job) => (job && DEAD_STATUSES[job.ghlStatus]) || null;
const LIVE_STATUSES = { open: "Open", won: "Won" };

/**
 * Ageing rules, from the `job_age_rules` registry.
 *
 * A job trips a rule when its milestone date is older than the threshold AND it
 * has not yet reached the stage the clock stops at. That second half is the
 * point: a job that took fourteen weeks to reach Scheduled is not stalled, it
 * is scheduled. Only work that has not moved is worth shouting about.
 */
const AGE_RULES = {
  signed_stale: {
    label: "Signed over 10 weeks ago", field: "contractSignedDate", weeks: 10,
    emoji: "🚩", stopsAt: "scheduled", sort: 10,
    prompt: "No contract signed date — set it so this job is tracked for ageing.",
  },
  materials_stale: {
    label: "Materials ordered over 16 weeks ago", field: "materialsOrderedDate", weeks: 16,
    emoji: "🟡", stopsAt: "scheduled", sort: 20,
    prompt: "No materials ordered date — set it once materials go on order.",
  },
};

const AGE_FIELD_BY_COLUMN = {
  contract_signed_date: "contractSignedDate",
  materials_ordered_date: "materialsOrderedDate",
};

function applyAgeRules(rows) {
  if (!rows || !rows.length) return;
  Object.keys(AGE_RULES).forEach((k) => delete AGE_RULES[k]);
  rows.forEach((r) => {
    AGE_RULES[r.key] = {
      label: r.label,
      field: AGE_FIELD_BY_COLUMN[r.date_field] || r.date_field,
      weeks: Number(r.weeks) || 0,
      emoji: r.emoji || "🚩",
      stopsAt: r.stops_at_stage || "scheduled",
      prompt: r.missing_date_prompt || "",
      sort: r.sort_order ?? 100,
    };
  });
}

const ageRuleKeys = () => Object.keys(AGE_RULES).sort((a, b) => AGE_RULES[a].sort - AGE_RULES[b].sort);

/** Position in the board order, so "has it reached Scheduled yet" is a comparison. */
const stageIndex = (key) => {
  const i = STAGES.findIndex((s) => s.key === key);
  return i === -1 ? 0 : i;
};

/** Whole weeks since a date. null when there is no usable date to count from. */
const weeksSince = (v) => {
  const d = parseDate(v);
  if (!d) return null;
  const ms = Date.now() - d.getTime();
  if (ms < 0) return 0;
  return Math.floor(ms / 604800000);
};

/** Which rules this job is currently in breach of. */
function ageFlags(job) {
  if (!job || deadStatus(job)) return [];
  const here = stageIndex(job.stage);
  const out = [];
  ageRuleKeys().forEach((k) => {
    const r = AGE_RULES[k];
    if (here >= stageIndex(r.stopsAt)) return;
    const w = weeksSince(job[r.field]);
    if (w === null || w < r.weeks) return;
    out.push({ key: k, weeksElapsed: w, ...r });
  });
  return out;
}

/**
 * Rules that cannot be evaluated because the date is missing, while the job is
 * still at a stage where the rule would apply. This is what makes the gap
 * visible rather than letting an undated job quietly pass as "not late".
 */
function ageDateGaps(job) {
  if (!job || deadStatus(job)) return [];
  const here = stageIndex(job.stage);
  return ageRuleKeys()
    .map((k) => ({ key: k, ...AGE_RULES[k] }))
    .filter((r) => here < stageIndex(r.stopsAt) && !r.field.startsWith("__") && !job[r.field]);
}

/**
 * Who can be put on a job, from the `assignee_roles` registry. Same mutable-
 * module pattern as the other registries.
 *
 * `scheduled` is the whole distinction: an installer and a service crew occupy
 * days, so they carry a date range and show on the calendar. A project manager
 * owns the job from signing to close — that is not a booking, and pretending it
 * is would fill the calendar with month-long bars that tell nobody anything.
 */
const ASSIGNEE_ROLES = {
  project_manager: { label: "Project manager", scheduled: false, sort: 10 },
  installer: { label: "Installer", scheduled: true, sort: 20 },
  service: { label: "Service", scheduled: true, sort: 30 },
};

function applyAssigneeRoles(rows) {
  if (!rows || !rows.length) return;
  Object.keys(ASSIGNEE_ROLES).forEach((k) => delete ASSIGNEE_ROLES[k]);
  rows.forEach((r) => {
    ASSIGNEE_ROLES[r.key] = {
      label: r.label,
      scheduled: r.scheduled !== false,
      sort: r.sort_order ?? 100,
    };
  });
}

const assigneeRoleKeys = () =>
  Object.keys(ASSIGNEE_ROLES).sort((a, b) => ASSIGNEE_ROLES[a].sort - ASSIGNEE_ROLES[b].sort);

const assigneeRole = (key) => ASSIGNEE_ROLES[key] || { label: key, scheduled: true, sort: 100 };

const scheduledRoleKeys = () => assigneeRoleKeys().filter((k) => assigneeRole(k).scheduled);

/** mm/dd/yy. The office writes dates this way, so the card reads them back the same. */
const fmtDateNum = (v) => {
  const d = parseDate(v);
  if (!d) return "";
  const p = (n) => String(n).padStart(2, "0");
  return p(d.getMonth() + 1) + "/" + p(d.getDate()) + "/" + String(d.getFullYear()).slice(-2);
};

/** "10/12/26 – 10/14/26", collapsed to one date when the range is a single day. */
const fmtDateRange = (start, end) => {
  const a = fmtDateNum(start);
  const b = fmtDateNum(end);
  if (!a && !b) return "";
  if (!b || a === b) return a;
  if (!a) return "until " + b;
  return a + " – " + b;
};

/**
 * Black or white text on a coloured block. The sixteen palette colours are all
 * dark enough for white, but a colour set by hand in the database is not bound
 * by that, and unreadable labels on someone's own calendar is a poor way to
 * find out. Relative luminance per WCAG.
 */
const textOn = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "#FFFFFF";
  const n = parseInt(m[1], 16);
  const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.45 ? "#1B2027" : "#FFFFFF";
};

/**
 * Column ordering. A held contract is still a contract, so it keeps its column
 * — but it is not work in motion, and leaving it interleaved with live jobs
 * makes a column of five look busier than it is. Markers whose registry row
 * sets `demote` sink to the bottom; everything else holds its existing order.
 */
/**
 * How far down its column a job sits. Everything that still needs someone to do
 * something floats to the top; anything settled sinks.
 *
 *   0  live work
 *   1  held (flagged demote in the registry)
 *   2  lost or abandoned in the CRM
 *   3  marked Paid in Full / Completed — nothing left to chase, so it goes last
 *
 * The practical effect in Project Complete: jobs still owing money stay at the
 * top where the office is looking, and paid-in-full drops to the bottom.
 */
const settledRank = (job) => {
  if (isPaidCompleted(job)) return 3;
  if (deadStatus(job)) return 2;
  const f = jobFlag(job);
  if (f && f.demote) return 1;
  return 0;
};

const byColumnOrder = (a, b) => {
  const ra = settledRank(a), rb = settledRank(b);
  if (ra !== rb) return ra - rb;
  return (b.number || 0) - (a.number || 0);
};

// Job progress stages, start to finish. Rename/reorder these freely.
const STAGES = [
  { key: "signed", label: "Contract Signed" },
  { key: "permitting", label: "Permitting & Measure" },
  { key: "materials_ordered", label: "Materials Ordered" },
  { key: "scheduled", label: "Scheduled" },
  { key: "in_progress", label: "In Progress" },
  { key: "punch_list", label: "Punch List" },
  { key: "completed", label: "Completed" },
  { key: "closed", label: "Closed / Paid" },
];
// The stages job_stages marks is_complete. A job in one of these needs a
// Completed date entered by hand; nothing sets it automatically.
const DONE_STAGE_KEYS = new Set(["completed", "closed"]);
const needsCompletedDate = (job) => Boolean(job) && DONE_STAGE_KEYS.has(job.stage) && !job.completedDate;

const PAYMENT_METHODS = ["Check", "ACH / Bank Transfer", "Credit Card", "Cash", "Financing"];
const VENDOR_CATEGORIES = ["Materials", "Subcontractor Labor", "Permit / Fees", "Equipment / Dumpster", "Digital Measurements", "Hand Measurements", "Other"];

const STORAGE_KEY = "tradedesk-job-tracker-v1";

/* =========================================================================
   UTILITIES
   ========================================================================= */

const uid = (prefix) => (prefix ? prefix + "-" : "") + Math.random().toString(36).slice(2, 9);

const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("en-US");

const moneyDec = (n) => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const pct = (n) => Math.round((Number(n) || 0) * 100) + "%";

const fmtDate = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

// A calendar event is an instant, not a day, so the review queue needs the
// time as well. Rendered in the browser's own zone, which is the crew's.
const fmtDateTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return d.toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  });
};

const fmtDateShort = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

const timeAgo = (iso) => {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : mins + "m ago";
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + "h ago";
  const days = Math.floor(hrs / 24);
  if (days < 30) return days + "d ago";
  const months = Math.floor(days / 30);
  return months + "mo ago";
};

const daysBetween = (a, b) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);

const addDays = (iso, n) => {
  const d = iso ? new Date(iso) : new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString();
};

const isPast = (iso) => iso && new Date(iso).getTime() < Date.now();

const cls = (...parts) => parts.filter(Boolean).join(" ");
const urlParams = () => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);

const jobNo = (n) => "JOB-" + String(n).padStart(4, "0");

/**
 * The GoHighLevel project number. This is the identifier the two systems
 * share, so it leads wherever a job is identified — JOB-nnnn is TradeDesk's
 * own sequence and means nothing to anyone looking at the CRM.
 *
 * Null for a job created by hand in TradeDesk, which never had one.
 */
const projectRef = (job) => (job && job.ghlProjectDisplayId ? "#" + job.ghlProjectDisplayId : null);
const jobRef = (job) => projectRef(job) || jobNo(job.number);

/* ---------------- job financial derivations ---------------- */

const clientReceived = (job) => (job.clientPayments || []).reduce((s, p) => s + Number(p.amount || 0), 0);
// Client credits (2026-11-12): money taken off what the client owes after
// signing. Never part of Received, never a refund. The contract amount stays
// the signed figure; the credit lowers the balance due, and margin is figured
// on net revenue (contract - credits), the same as job_financials and the
// reports in the database.
const clientCredited = (job) => (job.clientCredits || []).reduce((s, c) => s + Number(c.amount || 0), 0);
const netContract = (job) => Number(job.contractAmount || 0) - clientCredited(job);
// Rounded to the cent. Float subtraction leaves crumbs — 13867.92 - 13215.75
// - 652.17 is 1.1e-13, not 0 — and a crumb above zero kept job #1101 from
// reading as paid in full, hiding the In Progress / Completed choice.
const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const clientBalance = (job) => toCents(Number(job.contractAmount || 0) - clientReceived(job) - clientCredited(job));
const vendorPaid = (job) => (job.vendorPayments || []).filter((p) => p.status === "paid").reduce((s, p) => s + Number(p.amount || 0), 0);
const vendorPending = (job) => (job.vendorPayments || []).filter((p) => p.status === "pending").reduce((s, p) => s + Number(p.amount || 0), 0);
// Vendor credits (2026-11-24): money a vendor takes back off this job's cost
// (credit memo, returned materials). Own table, stored positive, shown as
// −$. Not cash. vendorTotal is NET of them — the same as job_financials, so
// margin, GP finalization and the Scorecard agree with the job card.
const vendorCredited = (job) => (job.vendorCredits || []).reduce((s, c) => s + Number(c.amount || 0), 0);
const vendorGross = (job) => vendorPaid(job) + vendorPending(job);
const vendorTotal = (job) => toCents(vendorGross(job) - vendorCredited(job));
// How each vendor credit comes back to us. All three are reported as credits,
// never as cash (Joshua, 2026-11-24).
const VENDOR_CREDIT_SETTLEMENTS = {
  open_bill: { label: "Open bill", long: "Lowers an unpaid bill" },
  on_account: { label: "On account", long: "Credit with the vendor for a future invoice" },
  refund: { label: "Refund check", long: "Vendor is sending a check" },
};
// Vendor bill documents: what can be attached, and why a file was refused.
// Windows often gives HEIC (and sometimes PDF) files no type, so the
// extension decides when the browser doesn't say.
const DOC_EXT_TYPES = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif" };
const docTypeOf = (file) => file.type || DOC_EXT_TYPES[(String(file.name).split(".").pop() || "").toLowerCase()] || "";
const DOC_ACCEPT = Object.keys(DOC_EXT_TYPES).map((e) => "." + e).join(",") + "," + VENDOR_DOC_TYPES.join(",");
const docProblem = (file) => {
  if (!VENDOR_DOC_TYPES.includes(docTypeOf(file))) return file.name + " isn't a PDF or photo (PDF, JPG, PNG, WEBP or HEIC)";
  if (file.size > VENDOR_DOC_MAX_BYTES) return file.name + " is " + (file.size / 1048576).toFixed(1) + " MB; the limit is 20 MB";
  if (file.size === 0) return file.name + " is empty";
  return null;
};
const fileSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

// "a, b and c" for hint text.
const listJoin = (xs) => (xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]);
const settlementLabel = (k) => (VENDOR_CREDIT_SETTLEMENTS[k] || VENDOR_CREDIT_SETTLEMENTS.on_account).label;
// Open-bill credits tied to a bill, so the bill (and "owed") can show net.
const creditsAgainstBill = (job, billId) => (job.vendorCredits || [])
  .filter((c) => c.settlement === "open_bill" && c.vendorPaymentId === billId)
  .reduce((s, c) => s + Number(c.amount || 0), 0);
// What we still owe vendors on this job: pending bills less the open-bill
// credits taken against them (never below zero per bill).
const vendorOwed = (job) => toCents((job.vendorPayments || []).filter((p) => p.status === "pending")
  .reduce((s, p) => s + Math.max(0, Number(p.amount || 0) - creditsAgainstBill(job, p.id)), 0));
const jobMargin = (job) => netContract(job) - vendorTotal(job);
const jobMarginPct = (job) => (netContract(job) ? jobMargin(job) / netContract(job) : 0);
// Credits count toward "covered" here, so a job settled by payment + credit
// fills the bar the same as one paid in cash.
const paidPct = (job) => (job.contractAmount ? Math.min(1, (clientReceived(job) + clientCredited(job)) / job.contractAmount) : 0);
// A credit amount, always shown with a true minus sign: "−$1,700.00".
const creditMoney = (n) => "\u2212" + moneyDec(Math.abs(Number(n) || 0));
// A balance that may go below zero, signed the same way: "−$15.00".
const signedMoneyDec = (n) => (Number(n) < 0 ? creditMoney(n) : moneyDec(n));
// Collected in full. Guarded on a non-zero contract so a $0 placeholder job
// doesn't read as paid the moment it is created.
const isPaidInFull = (job) => Number(job.contractAmount || 0) > 0 && clientBalance(job) <= 0;
// Being paid in full no longer finishes a job by itself (2026-11-12): someone
// says which it is. "Paid in Full / Completed" is the old behaviour — green
// card, sinks to the bottom. "Paid in Full / In Progress" is a tag only, the
// card stays where the work is. Either choice only counts while the balance
// is still covered; if it reopens, the card shows the balance due again.
const PAID_STATUSES = {
  in_progress: { label: "Paid in Full / In Progress", short: "Paid in full \u00b7 In progress" },
  completed: { label: "Paid in Full / Completed", short: "Paid in full" },
};
const paidStatusOf = (job) => (isPaidInFull(job) ? (job.paidStatus || "unset") : null);
const isPaidCompleted = (job) => paidStatusOf(job) === "completed";

/* =========================================================================
   SEED DATA
   ========================================================================= */

function buildSeedData() {
  const now = new Date();
  const iso = (daysOffset) => {
    const d = new Date(now);
    d.setDate(d.getDate() + daysOffset);
    return d.toISOString();
  };

  const vendors = [
    { id: "v1", name: "Ridgeline Roofing Supply", category: "Materials", phone: "412-555-0301", email: "orders@ridgelinesupply.example", notes: "Primary shingle + underlayment distributor.", createdAt: iso(-200) },
    { id: "v2", name: "Ace Siding Distributors", category: "Materials", phone: "412-555-0322", email: "sales@acesiding.example", notes: "", createdAt: iso(-180) },
    { id: "v3", name: "Coastal Window Mfg.", category: "Materials", phone: "412-555-0345", email: "orders@coastalwindow.example", notes: "6-8 week lead time on custom sizes.", createdAt: iso(-160) },
    { id: "v4", name: "Delgado Roofing Crew", category: "Subcontractor Labor", phone: "412-555-0177", email: "", notes: "Tear-off + install crew, roofing only.", createdAt: iso(-150) },
    { id: "v5", name: "Novak Installation Crew", category: "Subcontractor Labor", phone: "412-555-0198", email: "", notes: "Doors + windows install specialists.", createdAt: iso(-140) },
    { id: "v6", name: "City Permit Office", category: "Permit / Fees", phone: "412-555-0100", email: "", notes: "", createdAt: iso(-140) },
    { id: "v7", name: "Bin There Dumpster Rental", category: "Equipment / Dumpster", phone: "412-555-0288", email: "", notes: "", createdAt: iso(-130) },
  ];

  const jobs = [
    {
      id: "j1", number: 1001, customerName: "Denise Marlow", customerPhone: "412-555-0148", customerEmail: "denise.marlow@example.com",
      customerAddress: "118 Cedar Ridge Rd, Sharonville", trade: "roofing", stage: "in_progress",
      contractAmount: 14200, startDate: iso(-14), targetDate: iso(3), notes: "Insurance claim, hail damage. Adjuster already approved scope.",
      createdAt: iso(-14),
      clientPayments: [
        { id: uid("cp"), amount: 4260, date: iso(-13), method: "Check", note: "Deposit (30%)" },
        { id: uid("cp"), amount: 4970, date: iso(-2), method: "ACH / Bank Transfer", note: "Materials draw" },
      ],
      vendorPayments: [
        { id: uid("vp"), vendorName: "Ridgeline Roofing Supply", category: "Materials", amount: 5200, date: iso(-6), status: "paid", note: "Shingles, underlayment, ice & water shield" },
        { id: uid("vp"), vendorName: "Delgado Roofing Crew", category: "Subcontractor Labor", amount: 3800, date: iso(-1), status: "pending", note: "Tear-off + install, due on completion" },
        { id: uid("vp"), vendorName: "Bin There Dumpster Rental", category: "Equipment / Dumpster", amount: 450, date: iso(-6), status: "paid", note: "" },
      ],
    },
    {
      id: "j2", number: 1002, customerName: "Ray & Anna Kowalski", customerPhone: "412-555-0172", customerEmail: "kowalski.home@example.com",
      customerAddress: "42 Birchwood Ct, Millbrook", trade: "siding", stage: "materials_ordered",
      contractAmount: 18500, startDate: iso(-9), targetDate: iso(18), notes: "Full exterior, vinyl, color: Coastal Gray.",
      createdAt: iso(-9),
      clientPayments: [
        { id: uid("cp"), amount: 5550, date: iso(-8), method: "Check", note: "Deposit (30%)" },
      ],
      vendorPayments: [
        { id: uid("vp"), vendorName: "Ace Siding Distributors", category: "Materials", amount: 8100, date: iso(-3), status: "pending", note: "Full material order, awaiting delivery" },
      ],
    },
    {
      id: "j3", number: 1003, customerName: "Marcus Feld", customerPhone: "412-555-0193", customerEmail: "mfeld@example.com",
      customerAddress: "875 Overlook Ave, Fenton Heights", trade: "windows", stage: "permitting",
      contractAmount: 9600, startDate: iso(-6), targetDate: iso(24), notes: "8 double-hung replacement windows.",
      createdAt: iso(-6),
      clientPayments: [
        { id: uid("cp"), amount: 2880, date: iso(-5), method: "Credit Card", note: "Deposit (30%)" },
      ],
      vendorPayments: [],
    },
    {
      id: "j4", number: 1004, customerName: "Priya Anand", customerPhone: "412-555-0206", customerEmail: "priya.anand@example.com",
      customerAddress: "22 Thistle Ln, Sharonville", trade: "doors", stage: "punch_list",
      contractAmount: 5400, startDate: iso(-38), targetDate: iso(-2), notes: "Front + patio door replacement. Final trim touch-up scheduled.",
      createdAt: iso(-38),
      clientPayments: [
        { id: uid("cp"), amount: 1620, date: iso(-37), method: "Check", note: "Deposit (30%)" },
        { id: uid("cp"), amount: 3240, date: iso(-10), method: "ACH / Bank Transfer", note: "Progress draw" },
      ],
      vendorPayments: [
        { id: uid("vp"), vendorName: "Novak Installation Crew", category: "Subcontractor Labor", amount: 1800, date: iso(-9), status: "paid", note: "" },
      ],
    },
    {
      id: "j5", number: 1005, customerName: "Sandra Buell", customerPhone: "412-555-0184", customerEmail: "sbuell@example.com",
      customerAddress: "540 Quarry Rd, Millbrook", trade: "roofing", stage: "completed",
      contractAmount: 16800, startDate: iso(-60), targetDate: iso(-5), notes: "Roof + gutter storm claim. Passed final inspection.",
      createdAt: iso(-60),
      clientPayments: [
        { id: uid("cp"), amount: 5040, date: iso(-59), method: "Check", note: "Deposit (30%)" },
        { id: uid("cp"), amount: 8400, date: iso(-30), method: "ACH / Bank Transfer", note: "Materials + labor draw" },
        { id: uid("cp"), amount: 3360, date: iso(-4), method: "Check", note: "Final payment" },
      ],
      vendorPayments: [
        { id: uid("vp"), vendorName: "Ridgeline Roofing Supply", category: "Materials", amount: 6900, date: iso(-32), status: "paid", note: "" },
        { id: uid("vp"), vendorName: "Delgado Roofing Crew", category: "Subcontractor Labor", amount: 4200, date: iso(-6), status: "paid", note: "" },
        { id: uid("vp"), vendorName: "Bin There Dumpster Rental", category: "Equipment / Dumpster", amount: 480, date: iso(-32), status: "paid", note: "" },
      ],
    },
    {
      id: "j6", number: 1006, customerName: "Charlotte Beam", customerPhone: "412-555-0198", customerEmail: "cbeam@example.com",
      customerAddress: "9 Fairhaven Ct, Fenton Heights", trade: "siding", stage: "signed",
      contractAmount: 21000, startDate: iso(-1), targetDate: iso(35), notes: "Fiber cement siding, full exterior.",
      createdAt: iso(-1),
      clientPayments: [
        { id: uid("cp"), amount: 6300, date: iso(-1), method: "Check", note: "Deposit (30%)" },
      ],
      vendorPayments: [],
    },
    {
      id: "j7", number: 1007, customerName: "Wendy Okafor", customerPhone: "412-555-0165", customerEmail: "wokafor@example.com",
      customerAddress: "12 Grandview Ter, Sharonville", trade: "windows", stage: "scheduled",
      contractAmount: 11200, startDate: iso(-5), targetDate: iso(15), notes: "Bay window + 4 double-hungs.",
      createdAt: iso(-5),
      clientPayments: [
        { id: uid("cp"), amount: 3360, date: iso(-4), method: "Credit Card", note: "Deposit (30%)" },
      ],
      vendorPayments: [
        { id: uid("vp"), vendorName: "Coastal Window Mfg.", category: "Materials", amount: 6100, date: iso(-4), status: "pending", note: "On order, 6-8 wk lead time" },
      ],
    },
    {
      id: "j8", number: 1008, customerName: "Gene Hartwell", customerPhone: "412-555-0159", customerEmail: "ghartwell@example.com",
      customerAddress: "19 Poplar St, Sharonville", trade: "doors", stage: "closed",
      contractAmount: 4200, startDate: iso(-90), targetDate: iso(-70), notes: "Storm door + garage service door replacement.",
      createdAt: iso(-90),
      clientPayments: [
        { id: uid("cp"), amount: 4200, date: iso(-71), method: "Check", note: "Paid in full" },
      ],
      vendorPayments: [
        { id: uid("vp"), vendorName: "Novak Installation Crew", category: "Subcontractor Labor", amount: 1400, date: iso(-72), status: "paid", note: "" },
      ],
    },
  ];

  return { jobs, vendors, counters: { job: 1008 }, role: "admin" };
}

/* =========================================================================
   DATA HOOK
   ========================================================================= */

function useJobTrackerData() {
  const [data, setDataState] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | ready
  const [loadError, setLoadError] = useState("");
  // The ageing counters are derived from the clock, not from state, so a board
  // left open overnight would keep showing yesterday's week count and could sit
  // one day short of a flag indefinitely. One timer for the whole app rather
  // than one per card.
  const [, setAgeTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setAgeTick((n) => n + 1), 30 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  // One read of the four tables, assembled by the repository into the nested
  // shape the views already expect. Also used to re-sync after a failed write.
  const load = React.useCallback(async () => {
    try {
      const loaded = await repo.loadAll();
      if (loaded) {
        // Rewrite the trade registry before the state update that renders it,
        // so no render observes a half-applied list.
        applyTrades(loaded.trades);
        applyJobFlags(loaded.jobFlags);
        applyPaymentTypes(loaded.paymentTypes);
        applyAgeRules(loaded.ageRules);
        applyAssigneeRoles(loaded.assigneeRoles);
        applyJobTypes(loaded.jobTypes);
        setDataState(loaded);
      } else {
        // Nothing stored at all. Only reachable in the localStorage dev
        // fallback (a fresh browser) — Supabase always returns a shape, empty
        // or not, so sample data is never written to the real database here.
        const seed = buildSeedData();
        await repo.replaceAll(seed);
        setDataState(seed);
      }
      setLoadError("");
    } catch (err) {
      setLoadError(err && err.message ? err.message : "Could not reach the database.");
      setDataState((prev) => prev || { jobs: [], vendors: [] });
    } finally {
      setStatus("ready");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const setData = (updater) => {
    setDataState((prev) => (typeof updater === "function" ? updater(prev) : updater));
  };

  return { data, setData, status, reload: load, loadError };
}

/* =========================================================================
   SMALL UI ATOMS
   ========================================================================= */

function TradeBadge({ trade, size }) {
  const t = TRADES[trade] || { label: trade, icon: Tag, color: "#8A8478" };
  const Icon = t.icon;
  const small = size === "sm";
  return (
    <span className={cls("td-trade-badge", small && "td-trade-badge-sm")} style={{ "--tc": t.color }}>
      <Icon size={small ? 11 : 13} strokeWidth={2.4} />
      {t.label}
    </span>
  );
}

function StatusPill({ children, tone }) {
  return <span className={cls("td-pill", "td-pill-" + (tone || "neutral"))}>{children}</span>;
}

function IconBtn({ icon: Icon, onClick, title, danger }) {
  return (
    <button type="button" className={cls("td-iconbtn", danger && "td-iconbtn-danger")} onClick={onClick} title={title} aria-label={title}>
      <Icon size={15} strokeWidth={2.2} />
    </button>
  );
}

function EmptyState({ icon: Icon, title, sub }) {
  return (
    <div className="td-empty">
      <Icon size={28} strokeWidth={1.6} />
      <div className="td-empty-title">{title}</div>
      {sub && <div className="td-empty-sub">{sub}</div>}
    </div>
  );
}

function Modal({ title, onClose, children, footer, wide }) {
  return (
    <div className="td-modal-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={cls("td-modal", wide && "td-modal-wide")}>
        <div className="td-modal-head">
          <span>{title}</span>
          <button type="button" className="td-modal-close" onClick={onClose} aria-label="Close"><X size={17} /></button>
        </div>
        <div className="td-modal-body">{children}</div>
        {footer && <div className="td-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="td-field">
      <span className="td-field-label">{label}</span>
      {children}
    </label>
  );
}

function TicketStat({ label, value, icon: Icon, accent, footnote }) {
  return (
    <div className="td-ticket-stat" style={{ "--tc": accent }}>
      <div className="td-ticket-stat-top">
        <span className="td-ticket-stat-label">{label}</span>
        <Icon size={16} strokeWidth={2.2} />
      </div>
      <div className="td-ticket-stat-value">{value}</div>
      {footnote && <div className="td-ticket-stat-foot">{footnote}</div>}
    </div>
  );
}

function ProgressBar({ value, tone }) {
  return (
    <div className="td-progress-track">
      <div className={cls("td-progress-fill", tone && "td-progress-" + tone)} style={{ width: Math.round(Math.max(0, Math.min(1, value)) * 100) + "%" }} />
    </div>
  );
}

/* =========================================================================
   CHARTS (hand-rolled SVG, no external chart lib)
   ========================================================================= */

function BarChart({ data, formatValue }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="td-barchart">
      {data.map((d) => (
        <div className="td-barrow" key={d.label}>
          <div className="td-barrow-label">{d.label}</div>
          <div className="td-barrow-track">
            <div className="td-barrow-fill" style={{ width: (d.value / max) * 100 + "%", background: d.color || "var(--td-accent)" }} />
          </div>
          <div className="td-barrow-value">{formatValue ? formatValue(d.value) : d.value}</div>
        </div>
      ))}
    </div>
  );
}

function DonutChart({ data, size }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const r = 15.9155;
  let acc = 0;
  const s = size || 128;
  return (
    <div className="td-donut-wrap" style={{ width: s, height: s }}>
      <svg viewBox="0 0 42 42" width={s} height={s}>
        <circle cx="21" cy="21" r={r} fill="transparent" stroke="var(--td-track)" strokeWidth="6" />
        {data.map((d) => {
          const pctVal = (d.value / total) * 100;
          const dash = pctVal + " " + (100 - pctVal);
          const offset = 25 - acc;
          acc += pctVal;
          return (
            <circle key={d.label} cx="21" cy="21" r={r} fill="transparent" stroke={d.color} strokeWidth="6"
              strokeDasharray={dash} strokeDashoffset={offset} strokeLinecap="butt" />
          );
        })}
      </svg>
      <div className="td-donut-center">
        <div className="td-donut-total">{total}</div>
        <div className="td-donut-total-label">total</div>
      </div>
    </div>
  );
}

/* =========================================================================
   APP SHELL
   ========================================================================= */

export default function App() {
  const { data, setData, status, reload, loadError } = useJobTrackerData();
  const [persistError, setPersistError] = useState("");
  // The page, the open report and its period live in the URL (?view=reports&report=owed&period=ytd)
  // so a view can be bookmarked, shared, and survives a reload.
  const [view, setView] = useState(() => urlParams().get("view") || "dashboard");
  const [rptRoute, setRptRoute] = useState(() => {
    const p = urlParams(), on = p.get("view") === "reports";
    return { report: (on && p.get("report")) || "", period: (on && p.get("period")) || "ytd",
      from: (on && p.get("from")) || "", to: (on && p.get("to")) || "" };
  });
  const [snapRoute, setSnapRoute] = useState(() => {
    const p = urlParams(), on = p.get("view") === "snapshot";
    return { period: (on && p.get("period")) || "this_month", cmp: (on && p.get("cmp")) || "",
      from: (on && p.get("from")) || "", to: (on && p.get("to")) || "" };
  });
  useEffect(() => {
    const p = urlParams();
    ["view", "report", "period", "from", "to", "cmp"].forEach((k) => p.delete(k));
    if (view !== "dashboard") p.set("view", view);
    const route = view === "reports" ? rptRoute : view === "snapshot" ? snapRoute : null;
    if (route) {
      if (route.report) p.set("report", route.report);
      if (route.period) p.set("period", route.period);
      if (route.period === "custom") { if (route.from) p.set("from", route.from); if (route.to) p.set("to", route.to); }
      if (route.cmp) p.set("cmp", route.cmp);
    }
    const qs = p.toString();
    const next = window.location.pathname + (qs ? "?" + qs : "") + window.location.hash;
    if (next !== window.location.pathname + window.location.search + window.location.hash) window.history.replaceState(window.history.state, "", next);
  }, [view, rptRoute, snapRoute]);
  // A Snapshot figure opens its report with the same period.
  const openReport = (key, fromRoute) => {
    setRptRoute({ report: key, period: fromRoute.period, from: fromRoute.from || "", to: fromRoute.to || "" });
    setView("reports");
  };
  const [search, setSearch] = useState("");
  const [selectedJobId, setSelectedJobId] = useState(null);
  const [showAddJob, setShowAddJob] = useState(false);
  const [showVendorForm, setShowVendorForm] = useState(null); // null | true | vendor obj
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Hooks must run unconditionally every render; fall back to an empty shape
  // while data is still loading and branch only at the return (Rules of Hooks).
  const safeData = data || { jobs: [], vendors: [], counters: {} };

  const jobs = safeData.jobs;
  const vendors = safeData.vendors;
  const assignees = safeData.assignees || [];

  // What this login is allowed to see, as resolved by the database. This is
  // presentation only — RLS has already decided what rows arrive, and these
  // flags exist so a project manager sees no panel at all rather than a panel
  // reading $0. Anything gated on them must also be gated in Postgres.
  // The review queue is read on its own rather than through loadAll: the
  // scheduled task writes to it between page loads, so it has to be
  // refreshable without re-reading every job in the business.
  const [reviewRows, setReviewRows] = useState([]);
  const [reviewRecent, setReviewRecent] = useState([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");

  const role = safeData.role || "project_manager";
  const isAdmin = role === "admin" || role === "super_admin";
  const isSuperAdmin = role === "super_admin";

  const vendorNames = useMemo(() => vendors.map((v) => v.name), [vendors]);

  // Every assignment on the board needs its person's name and colour, and the
  // calendar asks for them once per block. A map beats a find() per render.
  const assigneeById = useMemo(() => new Map(assignees.map((a) => [a.id, a])), [assignees]);

  // Who is signed in, so a project manager can be recognised on their own jobs.
  const [authUserId, setAuthUserId] = useState(null);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase.auth.getUser().then(({ data }) => setAuthUserId((data && data.user && data.user.id) || null));
  }, []);

  /**
   * May this user put crews on, and take them off, this job? The office always
   * may; a project manager may on the jobs they are PM of. Same rule as the
   * database's pm_can_assign / is_job_pm, so the screen never offers a save
   * the database would refuse.
   */
  const canBookCrew = React.useCallback((job) => {
    if (isAdmin) return true;
    if (!job || !authUserId) return false;
    return (job.assignments || []).some((a) =>
      a.role === "project_manager" && (assigneeById.get(a.assigneeId) || {}).userId === authUserId);
  }, [isAdmin, authUserId, assigneeById]);

  // Per vendor: paid, pending (gross bills), credits, and owed = pending less
  // the open-bill credits taken against those bills. onAccount is credit the
  // vendor still holds for us; refund is credit coming back as a check.
  const vendorSpend = useMemo(() => {
    const map = {};
    const blank = () => ({ paid: 0, pending: 0, owed: 0, credits: 0, onAccount: 0, refund: 0, jobCount: 0, jobIds: new Set() });
    vendors.forEach((v) => { map[v.name] = blank(); });
    jobs.forEach((j) => {
      (j.vendorPayments || []).forEach((p) => {
        if (!map[p.vendorName]) map[p.vendorName] = blank();
        const e = map[p.vendorName];
        e[p.status === "paid" ? "paid" : "pending"] += Number(p.amount || 0);
        if (p.status === "pending") e.owed += Math.max(0, Number(p.amount || 0) - creditsAgainstBill(j, p.id));
        e.jobIds.add(j.id);
      });
      (j.vendorCredits || []).forEach((c) => {
        if (!map[c.vendorName]) map[c.vendorName] = blank();
        const e = map[c.vendorName];
        e.credits += Number(c.amount || 0);
        if (c.settlement === "on_account") e.onAccount += Number(c.amount || 0);
        if (c.settlement === "refund") e.refund += Number(c.amount || 0);
        e.jobIds.add(j.id);
      });
    });
    Object.values(map).forEach((v) => { v.jobCount = v.jobIds.size; });
    return map;
  }, [jobs, vendors]);

  /* ---------------- mutators ---------------- */

  const nextJobNo = () => safeData.jobs.reduce((m, j) => Math.max(m, Number(j.number) || 0), 1000) + 1;

  const newId = () =>
    (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : uid());

  /**
   * Every mutator below updates React state first so the UI stays instant,
   * then writes only the row that actually changed. That is what makes this
   * safe for two people working at once — nobody re-saves the whole dataset.
   *
   * If a write fails, the optimistic change is not left sitting on screen
   * pretending to be saved: the banner says what happened and we re-read from
   * the database so what you see is what is stored.
   */
  const persist = (work, label) => {
    return Promise.resolve()
      .then(work)
      .then(() => setPersistError(""))
      .catch((err) => {
        setPersistError(
          (label || "That change") + " could not be saved — " +
          ((err && err.message) || "connection problem") + ". Showing the latest saved data."
        );
        reload();
      });
  };

  const addJob = (input) => {
    // A note typed in the New job form becomes the job's first note (job
    // notes live in GHL / the note log now, not in jobs.notes).
    const { firstNote, ...job } = input;
    const j = {
      id: newId(), number: nextJobNo(), stage: "signed", notes: "", createdAt: new Date().toISOString(),
      clientPayments: [], clientCredits: [], vendorPayments: [], ...job,
    };
    setData((prev) => ({ ...prev, jobs: [j, ...prev.jobs] }));
    persist(async () => {
      // The database owns job numbering (a sequence), so fold the authoritative
      // number back in once the insert returns.
      const saved = await repo.createJob(j);
      setData((prev) => ({
        ...prev,
        // The database may also settle the type (a "Yoak PM" name forces it).
        jobs: prev.jobs.map((x) => (x.id === j.id ? { ...x, number: saved.number, jobType: saved.jobType } : x)),
      }));
      if (firstNote && firstNote.trim()) await repo.addJobNote(j.id, firstNote.trim());
    }, "The new job");
    return j;
  };
  const updateJob = (id, patch) => {
    setData((prev) => ({ ...prev, jobs: prev.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));
    persist(() => repo.updateJob(id, patch), "The job update");
  };
  const deleteJob = (id) => {
    setData((prev) => ({ ...prev, jobs: prev.jobs.filter((j) => j.id !== id) }));
    setSelectedJobId(null);
    persist(() => repo.deleteJob(id), "Deleting the job");
  };

  /* ---- Money rows: success message + Undo (2026-11-24) ----------------
     Logging or deleting a payment, cost or credit happens at once and says so
     in a message with Undo (12 s, paused while hovered or focused) instead
     of asking "Are you sure?" first. Undo replays the exact row (same id),
     so it is reliable. The one exception is a client payment that came from
     GoHighLevel: re-creating it here would lose its link to the CRM field,
     so that delete still asks first and offers no Undo.
     Writes are tracked per row id so an Undo never races the write it is
     undoing (an insert still in flight is awaited before its delete). */
  const inflight = useRef(new Map());
  const track = (rowId, promise) => {
    inflight.current.set(rowId, promise);
    promise.finally(() => { if (inflight.current.get(rowId) === promise) inflight.current.delete(rowId); });
    return promise;
  };
  const after = (rowId) => inflight.current.get(rowId) || Promise.resolve();
  const writeRow = (rowId, work, label) => { const prior = after(rowId); return track(rowId, persist(() => prior.then(work), label)); };
  const jobLabelOf = (jobId) => { const j = safeData.jobs.find((x) => x.id === jobId); return j ? jobNo(j.number) : "the job"; };
  const rowOf = (jobId, key, rowId) => ((safeData.jobs.find((x) => x.id === jobId) || {})[key] || []).find((r) => r.id === rowId);
  const putRow = (jobId, key, row) => setData((prev) => ({ ...prev, jobs: prev.jobs.map((j) => (j.id === jobId ? { ...j, [key]: [row, ...(j[key] || []).filter((r) => r.id !== row.id)] } : j)) }));
  const dropRow = (jobId, key, rowId) => setData((prev) => ({ ...prev, jobs: prev.jobs.map((j) => (j.id === jobId ? { ...j, [key]: (j[key] || []).filter((r) => r.id !== rowId) } : j)) }));
  const [toast, setToast] = useState(null);
  const showToast = (message, undo) => setToast({ id: newId(), message, undo: undo || null });

  const addClientPayment = (jobId, payment) => {
    const p = { id: newId(), date: new Date().toISOString(), ...payment };
    putRow(jobId, "clientPayments", p);
    writeRow(p.id, () => repo.createClientPayment(jobId, p), "The client payment");
    const what = moneyDec(p.amount) + " client payment";
    showToast("Logged " + what + " on " + jobLabelOf(jobId) + ".", () => {
      dropRow(jobId, "clientPayments", p.id);
      writeRow(p.id, () => repo.deleteClientPayment(jobId, p.id), "Undoing the client payment");
      showToast("Removed the " + what + ".");
    });
  };
  const deleteClientPayment = (jobId, paymentId) => {
    const p = rowOf(jobId, "clientPayments", paymentId);
    dropRow(jobId, "clientPayments", paymentId);
    writeRow(paymentId, () => repo.deleteClientPayment(jobId, paymentId), "Deleting the client payment");
    if (!p) return;
    const what = moneyDec(p.amount) + " client payment";
    showToast("Deleted the " + what + " from " + jobLabelOf(jobId) + ".", p.sourceRef ? null : () => {
      putRow(jobId, "clientPayments", p);
      writeRow(p.id, () => repo.createClientPayment(jobId, p), "Restoring the client payment");
      showToast("Restored the " + what + ".");
    });
  };

  const addClientCredit = (jobId, credit) => {
    const c = { id: newId(), date: new Date().toISOString(), reason: "", ...credit };
    putRow(jobId, "clientCredits", c);
    writeRow(c.id, () => repo.createClientCredit(jobId, c), "The client credit");
    const what = moneyDec(c.amount) + " client credit";
    showToast("Applied a " + what + " on " + jobLabelOf(jobId) + ".", () => {
      dropRow(jobId, "clientCredits", c.id);
      writeRow(c.id, () => repo.deleteClientCredit(jobId, c.id), "Undoing the client credit");
      showToast("Removed the " + what + ".");
    });
  };
  const deleteClientCredit = (jobId, creditId) => {
    const c = rowOf(jobId, "clientCredits", creditId);
    dropRow(jobId, "clientCredits", creditId);
    writeRow(creditId, () => repo.deleteClientCredit(jobId, creditId), "Deleting the client credit");
    if (!c) return;
    const what = moneyDec(c.amount) + " client credit";
    showToast("Deleted the " + what + " from " + jobLabelOf(jobId) + ". The balance due went back up.", () => {
      putRow(jobId, "clientCredits", c);
      writeRow(c.id, () => repo.createClientCredit(jobId, c), "Restoring the client credit");
      showToast("Restored the " + what + ".");
    });
  };

  const addVendorCredit = (jobId, credit) => {
    const c = { id: newId(), date: new Date().toISOString(), reason: "", settlement: "on_account", vendorPaymentId: null, ...credit };
    putRow(jobId, "vendorCredits", c);
    writeRow(c.id, () => repo.createVendorCredit(jobId, c), "The vendor credit");
    const what = moneyDec(c.amount) + " credit from " + c.vendorName;
    showToast("Applied a " + what + " on " + jobLabelOf(jobId) + ".", () => {
      dropRow(jobId, "vendorCredits", c.id);
      writeRow(c.id, () => repo.deleteVendorCredit(jobId, c.id), "Undoing the vendor credit");
      showToast("Removed the " + what + ".");
    });
  };
  const deleteVendorCredit = (jobId, creditId) => {
    const c = rowOf(jobId, "vendorCredits", creditId);
    dropRow(jobId, "vendorCredits", creditId);
    writeRow(creditId, () => repo.deleteVendorCredit(jobId, creditId), "Deleting the vendor credit");
    if (!c) return;
    const what = moneyDec(c.amount) + " credit from " + c.vendorName;
    showToast("Deleted the " + what + " on " + jobLabelOf(jobId) + ". The job's vendor cost went back up.", () => {
      putRow(jobId, "vendorCredits", c);
      writeRow(c.id, () => repo.createVendorCredit(jobId, c), "Restoring the vendor credit");
      showToast("Restored the " + what + ".");
    });
  };

  /* ---- Bill documents (2026-11-24) ----
     Optional invoices / receipts on a vendor bill. Upload waits for the bill's
     own insert (same per-row queue as Undo), shows "Uploading…" on the row
     until it lands, and a remove is a row delete with Undo — the file stays
     in the bucket, so putting it back is exact. */
  const setBillDocs = (jobId, paymentId, fn) => setData((prev) => ({ ...prev, jobs: prev.jobs.map((j) => (j.id === jobId ? {
    ...j, vendorPayments: (j.vendorPayments || []).map((b) => (b.id === paymentId ? { ...b, documents: fn(b.documents || []) } : b)),
  } : j)) }));
  const attachVendorDocument = (jobId, paymentId, file, { quiet } = {}) => {
    const problem = docProblem(file);
    if (problem) { showToast(problem + ". Nothing was attached."); return; }
    const id = newId();
    const doc = { id, vendorPaymentId: paymentId, jobId, path: vendorDocPath(jobId, paymentId, id, file.name),
                  fileName: file.name, contentType: docTypeOf(file), size: file.size, uploadedAt: new Date().toISOString(), uploading: true };
    setBillDocs(jobId, paymentId, (ds) => [...ds, doc]);
    const prior = after(paymentId);
    const upload = new File([file], file.name, { type: doc.contentType });
    track(id, persist(() => prior
      .then(() => repo.uploadVendorDocument(jobId, doc, upload))
      .then(() => {
        setBillDocs(jobId, paymentId, (ds) => ds.map((d) => (d.id === id ? { ...d, uploading: false } : d)));
        if (!quiet) {
          const b = rowOf(jobId, "vendorPayments", paymentId);
          showToast("Attached " + file.name + (b ? " to the " + moneyDec(b.amount) + " bill from " + b.vendorName : "") + ".");
        }
      }), "Uploading " + file.name));
  };
  const removeVendorDocument = (jobId, paymentId, docId) => {
    const b = rowOf(jobId, "vendorPayments", paymentId);
    const doc = ((b && b.documents) || []).find((d) => d.id === docId);
    setBillDocs(jobId, paymentId, (ds) => ds.filter((d) => d.id !== docId));
    writeRow(docId, () => repo.deleteVendorDocument(jobId, docId), "Removing the document");
    if (!doc) return;
    showToast("Removed " + doc.fileName + " from the " + moneyDec(b.amount) + " bill from " + b.vendorName + ".", () => {
      setBillDocs(jobId, paymentId, (ds) => [...ds.filter((d) => d.id !== docId), { ...doc, uploading: false }]);
      writeRow(docId, () => repo.restoreVendorDocument(jobId, doc), "Putting the document back");
      showToast("Put back " + doc.fileName + ".");
    });
  };

  const addVendorPayment = (jobId, payment, files = []) => {
    const p = { id: newId(), date: new Date().toISOString(), status: "pending", ...payment, documents: [] };
    putRow(jobId, "vendorPayments", p);
    writeRow(p.id, () => repo.createVendorPayment(jobId, p), "The vendor payment");
    files.forEach((f) => attachVendorDocument(jobId, p.id, f, { quiet: true }));
    const what = moneyDec(p.amount) + " " + (p.status === "paid" ? "paid" : "pending") + " bill from " + p.vendorName;
    const attached = files.length ? " with " + (files.length === 1 ? files[0].name : files.length + " documents") : "";
    showToast("Logged a " + what + attached + " on " + jobLabelOf(jobId) + ".", () => {
      dropRow(jobId, "vendorPayments", p.id);
      writeRow(p.id, () => repo.deleteVendorPayment(jobId, p.id), "Undoing the vendor payment");
      showToast("Removed the " + what + ".");
    });
  };
  const updateVendorPayment = (jobId, paymentId, patch) => {
    setData((prev) => ({
      ...prev,
      jobs: prev.jobs.map((j) => (j.id === jobId
        ? { ...j, vendorPayments: (j.vendorPayments || []).map((p) => (p.id === paymentId ? { ...p, ...patch } : p)) }
        : j)),
    }));
    persist(() => repo.updateVendorPayment(jobId, paymentId, patch), "The vendor payment update");
  };
  const deleteVendorPayment = (jobId, paymentId) => {
    const p = rowOf(jobId, "vendorPayments", paymentId);
    // Open-bill credits taken against this bill stay on the job; the database
    // clears their link (ON DELETE SET NULL), so clear it here too — and
    // remember which ones, so Undo can put the link back.
    const linked = ((safeData.jobs.find((x) => x.id === jobId) || {}).vendorCredits || [])
      .filter((c) => c.vendorPaymentId === paymentId).map((c) => c.id);
    setData((prev) => ({ ...prev, jobs: prev.jobs.map((j) => (j.id === jobId ? {
      ...j,
      vendorPayments: (j.vendorPayments || []).filter((x) => x.id !== paymentId),
      vendorCredits: (j.vendorCredits || []).map((c) => (c.vendorPaymentId === paymentId ? { ...c, vendorPaymentId: null } : c)),
    } : j)) }));
    writeRow(paymentId, () => repo.deleteVendorPayment(jobId, paymentId), "Deleting the vendor payment");
    if (!p) return;
    const what = moneyDec(p.amount) + " bill from " + p.vendorName;
    showToast("Deleted the " + what + " on " + jobLabelOf(jobId) + "." +
      (linked.length ? " The credit taken against it stays on the job." : ""), () => {
      setData((prev) => ({ ...prev, jobs: prev.jobs.map((j) => (j.id === jobId ? {
        ...j,
        vendorPayments: [p, ...(j.vendorPayments || []).filter((x) => x.id !== p.id)],
        vendorCredits: (j.vendorCredits || []).map((c) => (linked.includes(c.id) ? { ...c, vendorPaymentId: p.id } : c)),
      } : j)) }));
      writeRow(p.id, async () => {
        await repo.createVendorPayment(jobId, p);
        for (const id of linked) await repo.updateVendorCredit(jobId, id, { vendorPaymentId: p.id });
        // Its documents' rows went with it (cascade); the files did not.
        for (const d of (p.documents || [])) if (!d.uploading) await repo.restoreVendorDocument(jobId, d);
      }, "Restoring the vendor payment");
      showToast("Restored the " + what + ".");
    });
  };

  const addVendor = (vendor) => {
    const v = { id: newId(), createdAt: new Date().toISOString(), notes: "", ...vendor };
    setData((prev) => ({ ...prev, vendors: [v, ...prev.vendors] }));
    persist(() => repo.createVendor(v), "The new vendor");
    return v;
  };
  const updateVendor = (id, patch) => {
    const previousName = (safeData.vendors.find((v) => v.id === id) || {}).name;
    const renamed = patch.name !== undefined && patch.name !== previousName;
    setData((prev) => ({
      ...prev,
      vendors: prev.vendors.map((v) => (v.id === id ? { ...v, ...patch } : v)),
      // Vendor spend is rolled up by name, so a rename has to carry the
      // payments with it or this vendor's history splits in two on screen.
      jobs: renamed
        ? prev.jobs.map((j) => ({
            ...j,
            vendorPayments: (j.vendorPayments || []).map((p) =>
              p.vendorName === previousName ? { ...p, vendorName: patch.name } : p),
            vendorCredits: (j.vendorCredits || []).map((c) =>
              c.vendorName === previousName ? { ...c, vendorName: patch.name } : c),
          }))
        : prev.jobs,
    }));
    persist(() => repo.updateVendor(id, patch), "The vendor update");
  };
  const deleteVendor = (id) => {
    setData((prev) => ({ ...prev, vendors: prev.vendors.filter((v) => v.id !== id) }));
    persist(() => repo.deleteVendor(id), "Deleting the vendor");
  };

  /**
   * Put someone on a job.
   *
   * `name` is a write-in; `assigneeId` is a pick from the dropdown. The two
   * paths differ in one way that matters: a write-in has to reach the database
   * and come back before anything can be drawn, because the id and the colour
   * are both allocated there. Guessing a colour locally and reconciling later
   * would mean two people adding the same installer at the same moment watch
   * his colour change under them.
   */
  const addAssignment = async ({ jobId, role, assigneeId, name, startDate, endDate, note }) => {
    let person = assigneeId ? assigneeById.get(assigneeId) : null;

    if (!person) {
      try {
        person = await repo.ensureAssignee(role, name);
      } catch (err) {
        setPersistError(
          "Could not add " + (String(name || "").trim() || "that person") + " — " +
          ((err && err.message) || "connection problem") + "."
        );
        return;
      }
      // Already present means another tab or another person got there first;
      // either way the row we just resolved is the one to keep.
      setData((prev) => ({
        ...prev,
        assignees: (prev.assignees || []).some((a) => a.id === person.id)
          ? (prev.assignees || []).map((a) => (a.id === person.id ? person : a))
          : [...(prev.assignees || []), person],
      }));
    }

    const a = {
      id: newId(), jobId, role, assigneeId: person.id,
      startDate: startDate || null, endDate: endDate || null, note: note || "",
    };
    setData((prev) => ({
      ...prev,
      jobs: prev.jobs.map((j) => (j.id === jobId ? { ...j, assignments: [...(j.assignments || []), a] } : j)),
    }));
    persist(() => repo.createAssignment(jobId, a), "The assignment");
  };

  const updateAssignment = (jobId, assignmentId, patch) => {
    setData((prev) => ({
      ...prev,
      jobs: prev.jobs.map((j) => (j.id === jobId
        ? { ...j, assignments: (j.assignments || []).map((a) => (a.id === assignmentId ? { ...a, ...patch } : a)) }
        : j)),
    }));
    persist(() => repo.updateAssignment(assignmentId, patch), "The assignment update");
  };

  const removeAssignment = (jobId, assignmentId) => {
    setData((prev) => ({
      ...prev,
      jobs: prev.jobs.map((j) => (j.id === jobId
        ? { ...j, assignments: (j.assignments || []).filter((a) => a.id !== assignmentId) }
        : j)),
    }));
    persist(() => repo.deleteAssignment(assignmentId), "Removing the assignment");
  };

  const loadReview = React.useCallback(async () => {
    if (!isAdmin) { setReviewRows([]); setReviewRecent([]); return; }
    setReviewLoading(true);
    try {
      const [pending, recent] = await Promise.all([
        repo.loadScheduleReview(), repo.loadScheduleReviewRecent()]);
      setReviewRows(pending);
      setReviewRecent(recent);
      setReviewError("");
    } catch (e) {
      setReviewError(e && e.message ? e.message : "Could not read the review queue.");
    } finally {
      setReviewLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => { loadReview(); }, [loadReview]);

  const signOut = () => { if (isSupabaseConfigured) supabase.auth.signOut(); };

  const ctx = {
    data: safeData, jobs, vendors, vendorNames, vendorSpend,
    assignees, assigneeById, canBookCrew,
    role, isAdmin, isSuperAdmin, reload,
    reviewRows, reviewRecent, reviewLoading, reviewError, loadReview,
    addJob, updateJob, deleteJob,
    addClientPayment, deleteClientPayment, addClientCredit, deleteClientCredit,
    addVendorPayment, updateVendorPayment, deleteVendorPayment, addVendorCredit, deleteVendorCredit,
    attachVendorDocument, removeVendorDocument,
    showToast,
    addVendor, updateVendor, deleteVendor,
    addAssignment, updateAssignment, removeAssignment,
    selectedJobId, setSelectedJobId, showAddJob, setShowAddJob, showVendorForm, setShowVendorForm,
    search, setSearch,
  };

  const NAV = [
    { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { key: "jobs", label: "Jobs", icon: LayoutGrid },
    { key: "calendar", label: "Calendar", icon: CalendarIcon },
    // The vendor directory and the reports are both whole-company money, so
    // they are not offered to a project manager. The tables behind them are
    // closed to that role too; this only stops the empty screen.
    ...(isAdmin ? [
      { key: "vendors", label: "Vendors", icon: Truck },
      // Snapshot: the headline figures, each opening the report behind it.
      // Reports: a list of plain questions, one simple report each.
      { key: "snapshot", label: "Snapshot", icon: Gauge },
      { key: "reports", label: "Reports", icon: TrendingUp },
      // The query tool over every payment and cost; the reports above are what
      // most people read, this is what the office digs with.
      { key: "ledger", label: "Ledger", icon: List },
      // The badge is the whole point of the nav entry: nobody opens a queue
      // page speculatively, so the count has to come to them.
      { key: "schedule", label: "Schedule review", icon: CalendarCheck, badge: reviewRows.length },
    ] : []),
    ...(isSuperAdmin ? [{ key: "access", label: "Access", icon: ShieldCheck }] : []),
  ];

  // A role change mid-session (or a stale tab) could leave the view pointing
  // at a screen this login no longer has.
  const safeView = NAV.some((n) => n.key === view) ? view : "dashboard";

  // All hooks above run unconditionally on every render; only the returned
  // JSX branches on load state, which keeps hook order stable (Rules of Hooks).
  if (status === "loading" || !data) {
    return (
      <div className="td-root td-loading-screen">
        <GlobalStyle />
        <RefreshCw size={22} className="td-spin" />
        <div>Loading TradeDesk…</div>
      </div>
    );
  }

  return (
    <div className="td-root">
      <GlobalStyle />
      <style>{`
        .td-overage-hint{display:flex;align-items:center;gap:7px;margin:8px 0 2px;padding:7px 10px;
          border-radius:7px;background:#FDF3E3;color:#8A5A12;font-size:12px;line-height:1.35;}
        .td-overage-hint-loss{background:#FBEDE9;color:#9B3A20;}
        .td-sync-banner{display:flex;align-items:center;gap:9px;margin:0 20px;padding:10px 13px;border-radius:9px;
          background:#FBEDE9;color:#9B3A20;font-size:12.5px;line-height:1.4;}
        .td-sync-banner span{flex:1;}
        .td-sync-banner button{border:1px solid rgba(155,58,32,.35);background:transparent;color:inherit;
          border-radius:6px;padding:4px 10px;font:inherit;font-size:12px;font-weight:600;cursor:pointer;}
        .td-signout{display:flex;align-items:center;gap:8px;width:100%;margin-bottom:14px;padding:7px 9px;
          border:1px solid rgba(245,242,236,.18);background:transparent;color:inherit;border-radius:7px;
          font:inherit;font-size:12.5px;cursor:pointer;opacity:.75;}
        .td-signout:hover{opacity:1;}
      `}</style>
      <div className={cls("td-shell", sidebarOpen && "td-sidebar-open")}>
        <aside className="td-sidebar">
          <div className="td-brand">
            <div className="td-brand-mark"><ClipboardList size={17} strokeWidth={2.4} /></div>
            <div>
              <div className="td-brand-name">TradeDesk</div>
              <div className="td-brand-tag">Job & payment tracker</div>
            </div>
          </div>
          <nav className="td-nav">
            {NAV.map((n) => (
              <button key={n.key} type="button"
                className={cls("td-nav-item", safeView === n.key && "active")}
                onClick={() => {
                  // Clicking Reports again goes back to the list of questions.
                  if (n.key === "reports" && safeView === "reports") setRptRoute((r) => ({ ...r, report: "" }));
                  setView(n.key); setSidebarOpen(false);
                }}>
                <n.icon size={16} strokeWidth={2.2} />
                <span>{n.label}</span>
                {n.badge > 0 && <span className="td-nav-badge">{n.badge}</span>}
              </button>
            ))}
          </nav>
          <div className="td-sidebar-foot">
            {isSupabaseConfigured && (
              <button type="button" className="td-signout" onClick={signOut}>
                <LogOut size={14} /> <span>Sign out</span>
              </button>
            )}
            <div className="td-trade-legend-title">Trades served</div>
            <div className="td-trade-legend">
              {tradeKeys().map((k) => {
                const t = TRADES[k];
                const Icon = t.icon;
                return <span key={k} className="td-legend-chip" title={t.label} style={{ "--tc": t.color }}><Icon size={12} /></span>;
              })}
            </div>
          </div>
        </aside>

        <div className="td-main">
          <header className="td-topbar">
            <button className="td-hamburger" onClick={() => setSidebarOpen((v) => !v)} aria-label="Menu"><Menu size={18} /></button>
            <div className="td-topbar-title">{NAV.find((n) => n.key === safeView)?.label}</div>
            <div className="td-topbar-search">
              <Search size={14} />
              <input placeholder="Search by customer, address, project # or job #…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {isAdmin && (
              <button className="td-btn td-btn-primary" onClick={() => setShowAddJob(true)}>
                <Plus size={15} /> New job
              </button>
            )}
          </header>

          {(loadError || persistError) && (
            <div className="td-sync-banner">
              <AlertTriangle size={15} />
              <span>{loadError || persistError}</span>
              <button type="button" onClick={() => { setPersistError(""); reload(); }}>Retry</button>
            </div>
          )}

          <main className="td-content">
            {safeView === "dashboard" && <DashboardView ctx={ctx} setView={setView} />}
            {safeView === "jobs" && <JobsView ctx={ctx} />}
            {safeView === "calendar" && <CalendarView ctx={ctx} />}
            {safeView === "vendors" && isAdmin && <VendorsView ctx={ctx} />}
            {safeView === "snapshot" && isAdmin && <SnapshotView ctx={ctx} route={snapRoute} setRoute={setSnapRoute} openReport={openReport} />}
            {safeView === "reports" && isAdmin && <ReportsView ctx={ctx} route={rptRoute} setRoute={setRptRoute} />}
            {safeView === "ledger" && isAdmin && <LedgerView ctx={ctx} />}
            {safeView === "schedule" && isAdmin && <ScheduleReviewView ctx={ctx} />}
            {safeView === "access" && isSuperAdmin && <AccessView ctx={ctx} />}
          </main>
        </div>
      </div>

      {selectedJobId && (
        <JobDetailModal ctx={ctx} job={jobs.find((j) => j.id === selectedJobId)} onClose={() => setSelectedJobId(null)} />
      )}
      <UndoToast toast={toast} onClose={() => setToast(null)} />
      {showAddJob && (
        <JobFormModal jobs={jobs} onClose={() => setShowAddJob(false)}
          onSave={(j) => { const created = addJob(j); setShowAddJob(false); setSelectedJobId(created.id); }} />
      )}
      {showVendorForm && (
        <VendorFormModal initial={showVendorForm === true ? null : showVendorForm} onClose={() => setShowVendorForm(null)}
          onSave={(v) => {
            if (showVendorForm === true) addVendor(v);
            else updateVendor(showVendorForm.id, v);
            setShowVendorForm(null);
          }} />
      )}
    </div>
  );
}

/* =========================================================================
   DASHBOARD
   ========================================================================= */

function DashboardView({ ctx, setView }) {
  const { jobs } = ctx;
  const activeJobs = jobs.filter((j) => j.stage !== "closed");
  const activeContractValue = activeJobs.reduce((s, j) => s + Number(j.contractAmount || 0), 0);
  const arOutstanding = jobs.reduce((s, j) => s + Math.max(0, clientBalance(j)), 0);
  const apOutstanding = jobs.reduce((s, j) => s + vendorOwed(j), 0);

  const jobsByStage = STAGES.map((s) => ({
    label: s.label,
    value: jobs.filter((j) => j.stage === s.key).length,
    color: s.key === "closed" ? "#3F7D58" : "#3F8EA6",
  }));

  const atRisk = activeJobs
    .filter((j) => j.targetDate && isPast(j.targetDate) && j.stage !== "completed")
    .sort((a, b) => new Date(a.targetDate) - new Date(b.targetDate))
    .slice(0, 5);

  const activity = [];
  jobs.forEach((j) => {
    (j.clientPayments || []).forEach((p) => activity.push({ kind: "client", jobId: j.id, jobLabel: jobNo(j.number) + " · " + j.customerName, amount: p.amount, date: p.date, note: p.note }));
    (j.vendorPayments || []).forEach((p) => activity.push({ kind: "vendor", jobId: j.id, jobLabel: jobNo(j.number) + " · " + j.customerName, amount: p.amount, date: p.date, note: p.vendorName, status: p.status }));
    (j.vendorCredits || []).forEach((c) => activity.push({ kind: "vcredit", jobId: j.id, jobLabel: jobNo(j.number) + " · " + j.customerName, amount: c.amount, date: c.date, note: c.vendorName, status: c.settlement }));
  });
  activity.sort((a, b) => new Date(b.date) - new Date(a.date));
  const recentActivity = activity.slice(0, 6);

  return (
    <div className="td-view">
      <div className="td-stat-row">
        <TicketStat label="Active jobs" value={activeJobs.length} icon={LayoutGrid} accent="#3F8EA6" footnote={jobs.length + " total"} />
        <TicketStat label="Active contract value" value={money(activeContractValue)} icon={DollarSign} accent="#B8860B" />
        {ctx.isAdmin && (
          <>
            <TicketStat label="Client balance outstanding" value={money(arOutstanding)} icon={Wallet} accent="#C1440E" footnote="Owed to you" />
            <TicketStat label="Vendor balance outstanding" value={money(apOutstanding)} icon={HandCoins} accent="#B23A2E" footnote="You owe" />
          </>
        )}
      </div>

      <div className="td-dash-grid">
        <div className="td-panel">
          <div className="td-panel-head">
            <span>Jobs by stage</span>
            <button className="td-link-btn" onClick={() => setView("jobs")}>View board <ChevronRight size={13} /></button>
          </div>
          <BarChart data={jobsByStage} formatValue={(v) => v} />
        </div>

        <div className="td-panel">
          <div className="td-panel-head"><span>Behind schedule</span></div>
          {atRisk.length === 0 ? (
            <EmptyState icon={CalendarIcon} title="Nothing behind schedule" sub="Jobs past their target date will show up here." />
          ) : (
            <div className="td-list">
              {atRisk.map((j) => (
                <button key={j.id} className="td-list-row" onClick={() => ctx.setSelectedJobId(j.id)}>
                  <TradeBadge trade={j.trade} size="sm" />
                  <div className="td-list-row-main">
                    <div className="td-list-row-title">{j.customerName}</div>
                    <div className="td-list-row-sub">{jobNo(j.number)} · target was {fmtDateShort(j.targetDate)}</div>
                  </div>
                  <StatusPill tone="red">{Math.abs(daysBetween(j.targetDate, new Date())) + "d late"}</StatusPill>
                </button>
              ))}
            </div>
          )}
        </div>

        {ctx.isAdmin && (
        <div className="td-panel" style={{ gridColumn: "1 / -1" }}>
          <div className="td-panel-head"><span>Recent payment activity</span></div>
          {recentActivity.length === 0 ? (
            <EmptyState icon={Wallet} title="No payments logged yet" />
          ) : (
            <div className="td-list">
              {recentActivity.map((a, i) => (
                <button key={i} className="td-list-row" onClick={() => ctx.setSelectedJobId(a.jobId)}>
                  <div className="td-comm-icon">{a.kind === "client" ? <Wallet size={13} /> : <HandCoins size={13} />}</div>
                  <div className="td-list-row-main">
                    <div className="td-list-row-title">
                      {a.kind === "client" ? "Received " + money(a.amount) + " from client"
                        : a.kind === "vcredit" ? "Vendor credit: " + money(a.amount) + " from " + a.note + " (" + settlementLabel(a.status) + ")"
                        : (a.status === "paid" ? "Paid " : "Bill logged: ") + money(a.amount) + " to " + a.note}
                    </div>
                    <div className="td-list-row-sub">{a.jobLabel}{a.kind === "client" && a.note ? " · " + a.note : ""}</div>
                  </div>
                  <div className="td-list-row-end">{timeAgo(a.date)}</div>
                </button>
              ))}
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
}

/* =========================================================================
   JOBS (BOARD + LIST)
   ========================================================================= */

function JobsView({ ctx }) {
  const { jobs, search, setSelectedJobId, updateJob } = ctx;
  const [mode, setMode] = useState("board");
  const [tradeFilter, setTradeFilter] = useState("all");
  const [repairsOnly, setRepairsOnly] = useState(false);
  // "all", a job_types key, or "needs_id" (live jobs still missing a GHL project #).
  const [typeFilter, setTypeFilter] = useState("all");
  const [flagFilter, setFlagFilter] = useState("all");
  const [dragOverStage, setDragOverStage] = useState(null);
  const [draggingId, setDraggingId] = useState(null);

  const matches = (j) => {
    // Combo jobs answer to each of their component trades, so filtering by
    // Roofing includes a roof-and-siding job rather than hiding it under Combo.
    if (tradeFilter !== "all" && j.trade !== tradeFilter &&
        !(j.trades || []).includes(tradeFilter)) return false;
    if (repairsOnly && !j.isRepair) return false;
    if (typeFilter === "needs_id" && !needsProjectId(j)) return false;
    if (typeFilter !== "all" && typeFilter !== "needs_id" && j.jobType !== typeFilter) return false;
    // "none" is a real answer here — showing only the jobs carrying no marker
    // is how you see what is actually moving.
    if (flagFilter === "none" && j.flag) return false;
    if (flagFilter !== "all" && flagFilter !== "none" && j.flag !== flagFilter) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return j.customerName.toLowerCase().includes(q)
      || j.customerAddress.toLowerCase().includes(q)
      || jobNo(j.number).toLowerCase().includes(q)
      // Searchable by GHL project number, with or without the leading '#'.
      || String(j.ghlProjectDisplayId || "").toLowerCase().includes(q.replace(/^#/, ""));
  };

  const visible = jobs.filter(matches);

  const onDrop = (stageKey) => (e) => {
    e.preventDefault();
    // The stage is the board position, and a project manager does not move
    // jobs across the board. The trigger on `jobs` refuses it anyway.
    if (!ctx.isAdmin) { setDragOverStage(null); setDraggingId(null); return; }
    const id = e.dataTransfer.getData("text/plain");
    if (id) updateJob(id, { stage: stageKey });
    setDragOverStage(null);
    setDraggingId(null);
  };

  return (
    <div className={cls("td-view", mode === "board" && "td-view-flush")}>
      <div className="td-toolbar">
        <div className="td-filter-group">
          <div className="td-segment">
            <button className={cls("td-segment-btn", mode === "board" && "active")} onClick={() => setMode("board")}>Board</button>
            <button className={cls("td-segment-btn", mode === "list" && "active")} onClick={() => setMode("list")}>List</button>
          </div>
          <select value={tradeFilter} onChange={(e) => setTradeFilter(e.target.value)} className="td-select">
            <option value="all">All trades</option>
            {tradeKeysFor(jobs).map((k) => (
              <option key={k} value={k}>{TRADES[k] ? TRADES[k].label : k + " (unmapped)"}</option>
            ))}
          </select>
          <select value={flagFilter} onChange={(e) => setFlagFilter(e.target.value)}
            className={cls("td-select", flagFilter !== "all" && "td-select-on")}>
            <option value="all">All markers</option>
            <option value="none">No marker</option>
            {flagKeys().map((k) => <option key={k} value={k}>{JOB_FLAGS[k].label}</option>)}
          </select>
          <button type="button"
            className={cls("td-repair-filter", repairsOnly && "active")}
            onClick={() => setRepairsOnly((v) => !v)}
            title="Show only repair work">
            <Wrench size={13} /> Repairs
          </button>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}
            className={cls("td-select", typeFilter !== "all" && "td-select-on")} aria-label="Job type">
            <option value="all">All job types</option>
            {jobTypeKeys().map((k) => <option key={k} value={k}>{JOB_TYPES[k].label}</option>)}
            <option value="needs_id">Needs Project ID ({jobs.filter(needsProjectId).length})</option>
          </select>
        </div>
      </div>

      {mode === "board" ? (
        visible.length === 0 ? <EmptyState icon={LayoutGrid} title="No jobs match" sub="Try clearing filters, or start a new job." /> : (
          <div className="td-kanban">
            {STAGES.map((stage) => {
              const stageJobs = visible.filter((j) => j.stage === stage.key);
              const total = stageJobs.reduce((s, j) => s + Number(j.contractAmount || 0), 0);
              return (
                <div key={stage.key}
                  className={cls("td-kanban-col", dragOverStage === stage.key && "td-kanban-col-over")}
                  onDragOver={(e) => { e.preventDefault(); setDragOverStage(stage.key); }}
                  onDragLeave={() => setDragOverStage((s) => (s === stage.key ? null : s))}
                  onDrop={onDrop(stage.key)}>
                  <div className="td-kanban-col-head">
                    <span>{stage.label}</span>
                    <span className="td-kanban-count">{stageJobs.length}</span>
                  </div>
                  <div className="td-kanban-col-total">{money(total)}</div>
                  <div className="td-kanban-col-body">
                    {[...stageJobs].sort(byColumnOrder).map((j) => (
                      <JobTicket key={j.id} job={j} ctx={ctx} dragging={draggingId === j.id}
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", j.id); setDraggingId(j.id); }}
                        onDragEnd={() => setDraggingId(null)} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        visible.length === 0 ? <EmptyState icon={LayoutGrid} title="No jobs match" sub="Try clearing filters, or start a new job." /> : (
          <div className="td-table-wrap">
            <table className="td-table">
              <thead><tr><th>Project #</th><th>Customer</th><th>Trade</th><th>Stage</th><th>Contract</th><th>Balance due</th><th>Vendor owed</th><th>Target</th></tr></thead>
              <tbody>
                {[...visible].sort(byColumnOrder).map((j) => {
                  const bal = clientBalance(j);
                  const owed = vendorOwed(j);
                  return (
                    <tr key={j.id} className="td-table-row" onClick={() => setSelectedJobId(j.id)}>
                      <td className="td-mono">
                        {jobRef(j)}
                        {projectRef(j) && <div className="td-cell-sub td-mono">{jobNo(j.number)}</div>}
                      </td>
                      <td>
                        <div className="td-cell-name">
                          {jobFlag(j) && React.createElement(jobFlag(j).icon, {
                            size: 12, className: "td-flag-icon",
                            style: { color: jobFlag(j).color }, "aria-label": jobFlag(j).label })}
                          {j.isRepair && <Wrench size={12} className="td-repair-icon" aria-label="Repair" />}
                          {j.customerName}
                        </div>
                        <div className="td-cell-sub"><MapPin size={11} /> {j.customerAddress}</div>
                        {(j.jobType !== "renew" || needsProjectId(j)) && (
                          <div className="td-cell-sub">
                            {j.jobType !== "renew" && jobTypeLabel(j.jobType)}
                            {needsProjectId(j) && <span className="td-needs-id td-needs-id-inline"><AlertTriangle size={10} /> Needs Project ID</span>}
                          </div>
                        )}
                      </td>
                      <td><TradeBadge trade={j.trade} size="sm" /></td>
                      <td>
                        <StatusPill tone={deadStatus(j) ? "red" : j.flag === "on_hold" ? "amber" : j.stage === "closed" ? "green" : "neutral"}>
                          {deadStatus(j) || (jobFlag(j) ? jobFlag(j).label : STAGES.find((s) => s.key === j.stage)?.label)}
                        </StatusPill>
                        {j.substage && <div className="td-cell-sub">{j.substage}</div>}
                      </td>
                      <td>{money(j.contractAmount)}</td>
                      <td className={bal > 0 ? "td-text-red" : "td-text-green"}>
                        {isPaidInFull(j)
                          ? (PAID_STATUSES[j.paidStatus] ? PAID_STATUSES[j.paidStatus].short : "Paid in full")
                          : money(bal)}
                      </td>
                      <td className={owed > 0 ? "td-text-red" : "td-cell-sub"}>{owed > 0 ? money(owed) : "—"}</td>
                      <td className="td-mono">{fmtDateShort(j.targetDate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

function JobTicket({ job, ctx, dragging, onDragStart, onDragEnd }) {
  const t = TRADES[job.trade];
  // A project manager gets no payment rows at all, so these would read as a
  // full balance due on every card. The contract amount stays — that is the
  // job's worth, which they are meant to see.
  const bal = ctx.isAdmin ? clientBalance(job) : 0;
  const owed = ctx.isAdmin ? vendorOwed(job) : 0;
  // null (not paid in full), "unset", "in_progress" or "completed". Only
  // "completed" turns the card green.
  const paidState = ctx.isAdmin ? paidStatusOf(job) : null;
  const paid = paidState === "completed";
  // Stalled past a threshold and still short of Scheduled. Overrides the hold
  // tint below: a held job that has also gone quiet for ten weeks is the more
  // urgent fact, and two pale washes fighting each other says neither.
  const overdue = ageFlags(job);
  const isOverdue = overdue.length > 0;
  // A held job keeps its column and gets a marker — a hold is a fact about the
  // job, not a step backwards, so it must not read as a fresh contract.
  return (
    <div className={cls("td-ticket", dragging && "td-ticket-dragging",
                        paid && "td-ticket-paid", deadStatus(job) && "td-ticket-dead",
                        isOverdue && "td-ticket-overdue")}
      style={{ "--tc": t ? t.color : "#8A8478",
               ...(jobFlag(job) && jobFlag(job).tint ? { background: jobFlag(job).tint, borderColor: "#E6D3A6" } : {}),
               ...(isOverdue ? { background: "#FBE0DA", borderColor: "#C25B47" } : {}) }}
      draggable={ctx.isAdmin} onDragStart={onDragStart} onDragEnd={onDragEnd}
      onClick={() => ctx.setSelectedJobId(job.id)}>
      {(jobFlag(job) || isOverdue) && (
        <span className="td-ticket-flagmark">
          {overdue.map((r) => (
            <span key={r.key} className="td-age-emoji"
              title={r.label + " — " + r.weeksElapsed + " weeks, still not scheduled"}>{r.emoji}</span>
          ))}
          {jobFlag(job) && (
            <span style={{ color: jobFlag(job).color, display: "inline-flex" }} title={jobFlag(job).label}>
              {React.createElement(jobFlag(job).icon, { size: 13, strokeWidth: 2.6 })}
            </span>
          )}
        </span>
      )}
      <div className="td-ticket-head">
        <span className="td-ticket-no">{jobRef(job)}</span>
        <TradeBadge trade={job.trade} size="sm" />
      </div>
      {/* Both numbers, because the office reconciles against GHL by project
          number while vendor payments and reports still cite JOB-nnnn. */}
      {projectRef(job) && <div className="td-ticket-jobno">{jobNo(job.number)}</div>}
      <div className="td-ticket-title">{job.customerName}</div>
      <div className="td-ticket-contact">{job.customerAddress}</div>
      {/* The GHL stage as sent. The board column is coarse on purpose; this is
          where "Ordered" stops looking identical to "Materials In". */}
      {(job.substage || (job.trades && job.trades.length > 1)) && (
        <div className="td-ticket-substage">
          {job.trades && job.trades.length > 1 && (
            <span className="td-combo-parts">
              {job.trades.map((k) => (TRADES[k] ? TRADES[k].label : k)).join(" + ")}
            </span>
          )}
          {job.substage && <span>{job.substage}</span>}
        </div>
      )}
      <div className="td-ticket-foot">
        <span className="td-ticket-value">{money(job.contractAmount)}
          {job.groupId && (() => {
            const n = ctx.jobs.filter((j) => j.groupId === job.groupId).length;
            return n > 1 ? <span className="td-linked-badge" title={"Linked to " + (n - 1) + " other job" + (n > 2 ? "s" : "") + " in this project"}><Link2 size={10} /> {n}</span> : null;
          })()}
        </span>
        <span className="td-ticket-date">{fmtDateShort(job.targetDate)}</span>
      </div>
      {(paidState || bal > 0 || owed > 0 || job.isRepair || deadStatus(job) || isOverdue
        || job.jobType !== "renew" || needsProjectId(job)) && (
        <div className="td-ticket-flags">
          {/* The counter, not just the flag: "14w since signed" tells you how
              bad it is, where a red card only tells you that it is bad. */}
          {overdue.map((r) => (
            <span key={r.key} className="td-ticket-flag td-ticket-flag-overdue" title={r.label}>
              {r.emoji} {r.weeksElapsed}w since {r.field === "materialsOrderedDate" ? "ordered" : "signed"}
            </span>
          ))}
          {deadStatus(job) && <span className="td-ticket-flag td-ticket-flag-red"><X size={10} /> {deadStatus(job)}</span>}
          {job.isRepair && <span className="td-ticket-flag td-ticket-flag-repair"><Wrench size={10} /> Repair</span>}
          {/* Renew is most of the board, so only the other types get a chip. */}
          {job.jobType !== "renew" && <span className="td-ticket-flag td-ticket-flag-neutral">{jobTypeLabel(job.jobType)}</span>}
          {needsProjectId(job) && (
            <span className="td-ticket-flag td-ticket-flag-amber" title="Add the GHL project # in the job so a GHL contract can be matched to it">
              <AlertTriangle size={10} /> Needs Project ID
            </span>
          )}
          {paidState
            ? <span className={cls("td-ticket-flag", paidState === "unset" ? "td-ticket-flag-neutral" : "td-ticket-flag-green")}
                title={paidState === "unset" ? "Paid in full — open the job to mark it In Progress or Completed" : undefined}>
                <Check size={10} /> {PAID_STATUSES[paidState] ? PAID_STATUSES[paidState].short : "Paid in full"}
              </span>
            : bal > 0 && <span className="td-ticket-flag td-ticket-flag-red"><Wallet size={10} /> {money(bal)} due</span>}
          {owed > 0 && <span className="td-ticket-flag td-ticket-flag-amber"><HandCoins size={10} /> {money(owed)} owed</span>}
        </div>
      )}
    </div>
  );
}

function JobFormModal({ jobs, onClose, onSave }) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({
    jobType: "", customerName: "", customerPhone: "", customerEmail: "", customerAddress: "",
    trade: "roofing", contractAmount: "", contractSignedDate: today, projectNo: "",
    startDate: today, targetDate: addDays(null, 21).slice(0, 10), stage: "signed", notes: "",
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // A "Yoak PM" name decides the type on its own (the database enforces it),
  // so the dropdown follows the name rather than letting the two disagree.
  const forced = typeForcedByName(form.customerName);
  const jobType = forced || form.jobType;
  const type = JOB_TYPES[jobType];
  const projectNo = form.projectNo.replace(/\D/g, "");
  // Sharing a project # is how phases and add-ons are linked, so it's allowed;
  // the form just says which job it will be linked to.
  const sameProject = projectNo ? (jobs || []).filter((j) => String(j.ghlProjectDisplayId || "") === projectNo) : [];
  const finalName = nameForType(jobType, form.customerName);

  // Contract signed is required because Booked counts jobs by that date: a job
  // without one never reaches the scorecard.
  const valid = jobType && form.customerName.trim() && form.customerAddress.trim()
    && form.contractAmount !== "" && form.contractSignedDate;

  return (
    <Modal title="New job" onClose={onClose}
      footer={<>
        <button className="td-btn" onClick={onClose}>Cancel</button>
        <button className="td-btn td-btn-primary" disabled={!valid} onClick={() => valid && onSave({
          jobType,
          customerName: finalName,
          customerPhone: form.customerPhone, customerEmail: form.customerEmail,
          customerAddress: form.customerAddress, trade: form.trade, stage: form.stage, firstNote: form.notes,
          contractAmount: Number(form.contractAmount),
          contractSignedDate: form.contractSignedDate,
          ghlProjectDisplayId: projectNo || null,
          startDate: new Date(form.startDate).toISOString(), targetDate: new Date(form.targetDate).toISOString(),
        })}>Create job</button>
      </>}>
      <div className="td-form-grid">
        <Field label="Job type">
          <select className="td-select td-select-full" value={jobType} onChange={set("jobType")} disabled={Boolean(forced)}>
            {!jobType && <option value="">Choose a type</option>}
            {jobTypeKeys().map((k) => <option key={k} value={k}>{JOB_TYPES[k].label}</option>)}
          </select>
        </Field>
        <Field label={jobType === "renew" ? "Customer name" : "Customer or property"}>
          <input className="td-input" value={form.customerName} onChange={set("customerName")}
            placeholder={jobType === "renew" ? "Jane Homeowner" : "1240 Oxford NW"} />
        </Field>
        {(forced || (type && type.namePattern)) && finalName && (
          <p className="td-form-note" style={{ gridColumn: "1 / -1" }}>
            {forced ? "The name includes “" + type.label + "”, so this is a " + type.label + " job. " : ""}
            Saved as “{finalName}”.
          </p>
        )}
        <Field label="Phone"><input className="td-input" value={form.customerPhone} onChange={set("customerPhone")} placeholder="412-555-0100" /></Field>
        <Field label="Email"><input className="td-input" value={form.customerEmail} onChange={set("customerEmail")} placeholder="jane@example.com" /></Field>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="Job address"><input className="td-input" value={form.customerAddress} onChange={set("customerAddress")} placeholder="123 Main St, Sharonville" /></Field>
        </div>
        <Field label="Trade">
          <select className="td-select td-select-full" value={form.trade} onChange={set("trade")}>
            {tradeKeys().map((k) => <option key={k} value={k}>{TRADES[k].label}</option>)}
          </select>
        </Field>
        <Field label="Contract amount ($)"><input className="td-input td-input-num" type="number" value={form.contractAmount} onChange={set("contractAmount")} placeholder="14200" /></Field>
        <Field label="Contract signed"><input className="td-input" type="date" value={form.contractSignedDate} onChange={set("contractSignedDate")} /></Field>
        <Field label={type && type.expectsProjectId ? "GHL project #" : "GHL project # (if it has one)"}>
          <input className="td-input td-input-num" inputMode="numeric" value={form.projectNo} onChange={set("projectNo")} placeholder="223398" />
        </Field>
        {(type && type.expectsProjectId && !projectNo) && (
          <p className="td-form-note td-form-note-warn" style={{ gridColumn: "1 / -1" }}>
            {type.label} jobs need their GHL project # so a contract arriving from GHL attaches to this job instead of creating a second one.
            You can save without it; the job is flagged until it's added.
          </p>
        )}
        {sameProject.length > 0 && (
          <p className="td-form-note" style={{ gridColumn: "1 / -1" }}>
            {jobNo(sameProject[0].number)} {sameProject[0].customerName}{sameProject.length > 1 ? " and " + (sameProject.length - 1) + " more" : ""} already
            {sameProject.length > 1 ? " use" : " uses"} project #{projectNo}. This job will be linked to {sameProject.length > 1 ? "them" : "it"} as part of the same project.
          </p>
        )}
        <Field label="Starting stage">
          <select className="td-select td-select-full" value={form.stage} onChange={set("stage")}>
            {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Start date"><input className="td-input" type="date" value={form.startDate} onChange={set("startDate")} /></Field>
        <Field label="Target completion"><input className="td-input" type="date" value={form.targetDate} onChange={set("targetDate")} /></Field>
      </div>
    </Modal>
  );
}

/* =========================================================================
   JOB DETAIL (stage, client payments, vendor payments, profitability)
   ========================================================================= */

/* =========================================================================
   LINKED JOBS — one customer project, several jobs
   =========================================================================
   A second phase, an add-on or a re-sell after a cancellation is its own job
   (own contract, payments, stage) but belongs with the first. The database
   groups jobs that share a GHL project # automatically (jobs_auto_group), so
   a new opportunity on an existing project arrives as a linked job instead of
   overwriting or being rejected; the office can also link any two by hand. */
function LinkedJobs({ ctx, job }) {
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const siblings = job.groupId ? ctx.jobs.filter((j) => j.groupId === job.groupId) : [job];
  const others = siblings.filter((j) => j.id !== job.id).sort((a, b) => a.number - b.number);
  if (!others.length && !ctx.isAdmin) return null;

  const live = siblings.filter((j) => !["lost", "abandoned"].includes(j.ghlStatus));
  const total = live.reduce((s, j) => s + Number(j.contractAmount || 0), 0);
  const received = live.reduce((s, j) => s + clientReceived(j), 0);
  const credited = live.reduce((s, j) => s + clientCredited(j), 0);

  const run = async (fn) => {
    setBusy(true); setErr("");
    try { await fn(); await ctx.reload(); setTarget(""); }
    catch (e) { setErr(e.message || String(e)); }
    finally { setBusy(false); }
  };
  const link = () => {
    const n = Number(String(target).replace(/\D/g, ""));
    const other = ctx.jobs.find((j) => Number(j.number) === n);
    if (!other) { setErr("No job " + jobNo(n || target)); return; }
    if (other.id === job.id) { setErr("That is this job"); return; }
    run(() => repo.linkJobs(job.id, other.id));
  };

  return (
    <div className="td-linked">
      <div className="td-linked-head">
        <span><Link2 size={13} style={{ verticalAlign: -2, marginRight: 6 }} />
          {others.length ? "Linked jobs — " + siblings.length + " in this project" : "Linked jobs"}</span>
        {others.length > 0 && ctx.isAdmin && (
          <span className="td-linked-total">{money(total)} contract · {money(received)} received{credited > 0 ? " \u00b7 \u2212" + money(credited) + " credited" : ""} · {money(total - received - credited)} balance</span>
        )}
      </div>
      {others.length > 0 && (
        <ul className="td-linked-list">
          {others.map((j) => (
            <li key={j.id}>
              <button className="td-link-btn" onClick={() => ctx.setSelectedJobId(j.id)}>{jobNo(j.number)}</button>
              <span>{TRADES[j.trade] ? TRADES[j.trade].label : j.trade}</span>
              <span className="td-cell-sub">{j.contractSignedDate ? fmtDate(j.contractSignedDate + "T00:00:00") : "—"}</span>
              <span>{(STAGES.find((s) => s.key === j.stage) || {}).label || j.stage}</span>
              {["lost", "abandoned"].includes(j.ghlStatus) && <span className="td-linked-lost">{j.ghlStatus}</span>}
              {ctx.isAdmin && <span className="td-num">{money(j.contractAmount)}</span>}
              {ctx.isAdmin && (
                <button className="td-iconbtn" title="Unlink this job from the project" disabled={busy}
                  onClick={() => run(() => repo.unlinkJob(j.id))}><X size={12} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {ctx.isAdmin && (
        <div className="td-linked-add">
          <input className="td-input" placeholder="Job # to link, e.g. 1447" value={target}
            onChange={(e) => setTarget(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") link(); }} />
          <button className="td-btn" disabled={busy || !target.trim()} onClick={link}><Link2 size={13} /> Link</button>
        </div>
      )}
      {err && <div className="td-linked-err">{err}</div>}
    </div>
  );
}

/**
 * One message at a time, bottom of the screen, above any open card. The live
 * region is always in the page so screen readers announce each new message;
 * the message never takes focus. Stays 12 s, paused while the pointer or
 * keyboard focus is on it, and can be closed. Undo runs the action's own
 * undo, which replaces this message with what it put back.
 */
function UndoToast({ toast, onClose }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!toast || paused) return undefined;
    const t = setTimeout(onClose, 12000);
    return () => clearTimeout(t);
  }, [toast && toast.id, paused]);
  useEffect(() => { setPaused(false); }, [toast && toast.id]);
  return (
    <div className="td-toast-region" role="status" aria-live="polite">
      {toast && (
        <div className="td-toast" key={toast.id}
          onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
          <Check size={14} aria-hidden="true" className="td-toast-icon" />
          <span className="td-toast-msg">{toast.message}</span>
          {toast.undo && <button type="button" className="td-toast-undo" onClick={() => toast.undo()}>Undo</button>}
          <button type="button" className="td-toast-close" aria-label="Close message" onClick={onClose}><X size={14} /></button>
        </div>
      )}
    </div>
  );
}

/**
 * Job notes (2026-11-25). GHL owns notes: they live on the customer's GHL
 * contact (Notes tab), and this is a read-only log of them, newest first,
 * re-read from GHL each time the card opens. "Add note" writes to GHL (tagged
 * JOB-####) and the log refreshes. Only contacts on a monitored-pipeline job
 * are mirrored. A job with no GHL contact keeps its notes in TradeDesk.
 * The old notes box was moved over as each job's first entry, so it sorts last.
 */
const NOTE_CLAMP = 420;
const noteText = (body) => {
  const html = String(body || "");
  if (!/[<&]/.test(html)) return html.trim();
  const withBreaks = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<li[^>]*>/gi, "• ");
  let text = withBreaks.replace(/<[^>]+>/g, "");
  try { text = new DOMParser().parseFromString(text, "text/html").documentElement.textContent || text; } catch { /* keep as is */ }
  return text.replace(/\n{3,}/g, "\n\n").trim();
};
const noteWhen = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
};
const NOTE_SOURCE = {
  tradedesk: "Added in TradeDesk",
  migration: "Old TradeDesk notes",
  local: "TradeDesk only",
};

function JobNotes({ job, showToast }) {
  const [st, setSt] = useState({ loading: true, notes: [], stale: false, inGhl: Boolean(job.ghlContactId && job.ghlOpportunityId), error: "" });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const [expanded, setExpanded] = useState({});
  const box = useRef(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const apply = (r) => live.current && setSt((s) => ({ loading: false, notes: r.notes, stale: r.stale,
    inGhl: r.inGhl === null ? s.inGhl : r.inGhl, error: "" }));
  const load = () => {
    setSt((s) => ({ ...s, loading: true, error: "" }));
    repo.jobNotes(job.id).then(apply).catch((e) => live.current && setSt((s) => ({ ...s, loading: false, error: e.message || "Couldn't load notes." })));
  };
  useEffect(load, [job.id]);
  useEffect(() => { if (open && box.current) box.current.focus(); }, [open]);

  const where = st.inGhl ? "the customer's Notes tab in GHL" : "TradeDesk (this job has no GHL contact)";
  const save = async () => {
    const text = draft.trim();
    if (!text || saving) return;
    setSaving(true); setSaveErr("");
    try {
      apply(await repo.addJobNote(job.id, text));
      setDraft(""); setOpen(false);
      if (showToast) showToast(st.inGhl ? "Note saved to GHL." : "Note saved.");
    } catch (e) {
      setSaveErr(e.message || "The note didn't save.");
    } finally {
      if (live.current) setSaving(false);
    }
  };

  return (
    <section className="td-notes" aria-labelledby={"notes-title-" + job.id}>
      <div className="td-notes-head">
        <div className="td-drawer-section-title td-notes-title" id={"notes-title-" + job.id} tabIndex={-1}>Notes</div>
        <span className="td-cell-sub td-notes-where">{st.inGhl ? "From the customer's GHL contact" : "Kept in TradeDesk"}</span>
        <div style={{ flex: 1 }} />
        <button type="button" className="td-iconbtn" onClick={load} disabled={st.loading} aria-label="Reload notes" title="Reload notes">
          <RefreshCw size={13} className={st.loading ? "td-spin" : undefined} />
        </button>
        {!open && (
          <button type="button" className="td-btn td-btn-sm" onClick={() => { setOpen(true); setSaveErr(""); }}>
            <Plus size={13} /> Add note
          </button>
        )}
      </div>

      {open && (
        <div className="td-note-form">
          <textarea ref={box} className="td-textarea" rows={3} value={draft} maxLength={5000}
            aria-label={"New note for " + job.customerName}
            placeholder="Site access, material changes, punch list items…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }} />
          <div className="td-cell-sub">Saves to {where}{st.inGhl ? ", marked JOB-" + String(job.number).padStart(4, "0") : ""}. Ctrl+Enter to save.</div>
          {saveErr && (
            <div className="td-overage-hint" role="alert"><AlertTriangle size={13} aria-hidden="true" /><span>{saveErr}</span></div>
          )}
          <div className="td-payment-btns">
            <button type="button" className="td-btn td-btn-sm td-btn-primary" onClick={save} disabled={!draft.trim() || saving}>
              <Check size={13} /> {saving ? "Saving…" : "Save note"}
            </button>
            <button type="button" className="td-btn td-btn-sm" disabled={saving} onClick={() => { setOpen(false); setDraft(""); setSaveErr(""); }}>Cancel</button>
          </div>
        </div>
      )}

      {st.stale && !st.loading && <div className="td-cell-sub td-notes-warn" role="status"><AlertTriangle size={12} aria-hidden="true" /> Couldn't reach GHL just now — showing the last copy.</div>}
      {st.error && <div className="td-overage-hint" role="alert"><AlertTriangle size={13} aria-hidden="true" /><span>{st.error}</span></div>}

      {st.loading && st.notes.length === 0 ? (
        <div className="td-muted-line" role="status">Loading notes…</div>
      ) : st.notes.length === 0 && !st.error ? (
        <div className="td-muted-line">{st.inGhl ? "No notes on this customer in GHL yet." : "No notes yet."}</div>
      ) : (
        <ol className="td-note-list">
          {st.notes.map((n) => {
            const text = noteText(n.body);
            const long = text.length > NOTE_CLAMP;
            const shown = long && !expanded[n.id] ? text.slice(0, NOTE_CLAMP).replace(/\s+\S*$/, "") + "…" : text;
            const otherJob = n.job_number && Number(n.job_number) !== Number(job.number);
            return (
              <li key={n.id} className={"td-note" + (n.source === "migration" ? " td-note-legacy" : "")}>
                <div className="td-note-meta">
                  <span className="td-note-author">{n.author === "GHL automation" ? "GHL" : n.author}</span>
                  {n.source === "migration" ? null : <span>{noteWhen(n.date_added)}</span>}
                  {NOTE_SOURCE[n.source] && <span className="td-paytype-chip">{NOTE_SOURCE[n.source]}</span>}
                  {otherJob && <span className="td-paytype-chip">JOB-{String(n.job_number).padStart(4, "0")}</span>}
                </div>
                <div className="td-note-body">{shown}</div>
                {long && (
                  <button type="button" className="td-link-btn" aria-expanded={Boolean(expanded[n.id])}
                    onClick={() => setExpanded((x) => ({ ...x, [n.id]: !x[n.id] }))}>
                    {expanded[n.id] ? "Show less" : "Show more"}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function JobDetailModal({ ctx, job, onClose }) {
  const { updateJob, deleteJob, addClientPayment, deleteClientPayment, addClientCredit, deleteClientCredit, addVendorPayment, updateVendorPayment, deleteVendorPayment, addVendorCredit, deleteVendorCredit, vendorNames, showToast, attachVendorDocument, removeVendorDocument } = ctx;
  const [name, setName] = useState(job?.customerName || "");
  const [phone, setPhone] = useState(job?.customerPhone || "");
  const [email, setEmail] = useState(job?.customerEmail || "");
  const [addr, setAddr] = useState(job?.customerAddress || "");
  const [projNo, setProjNo] = useState(job?.ghlProjectDisplayId || "");
  const [cpForm, setCpForm] = useState({ amount: "", date: new Date().toISOString().slice(0, 10), method: PAYMENT_METHODS[0], note: "", paymentType: "" });
  // The Apply credit form. Closed by default so the payment form stays the
  // obvious thing to use; credits are the exception.
  const [ccOpen, setCcOpen] = useState(false);
  const [ccForm, setCcForm] = useState({ amount: "", date: new Date().toISOString().slice(0, 10), reason: "" });
  const [vpForm, setVpForm] = useState({ vendorName: "", category: VENDOR_CATEGORIES[0], amount: "", date: new Date().toISOString().slice(0, 10), status: "pending", note: "" });
  // The Vendor credit form — closed by default, like Apply credit.
  const blankVc = () => ({ vendorName: "", amount: "", date: new Date().toISOString().slice(0, 10), reason: "", settlement: "on_account", vendorPaymentId: "" });
  // Files picked in the Log vendor cost form (optional), and why any were refused.
  const [vpFiles, setVpFiles] = useState([]);
  const [vpFileNote, setVpFileNote] = useState("");
  const vpFileInput = useRef(null);
  // One hidden picker for "attach to this bill" buttons; billPick says which bill.
  const billFileInput = useRef(null);
  const [billPick, setBillPick] = useState(null);
  // Signed links (1 hour) for this job's bill documents, fetched when the card
  // opens and again whenever a document finishes uploading.
  const [docUrls, setDocUrls] = useState({});
  const docPaths = job ? (job.vendorPayments || []).flatMap((b) => (b.documents || []).filter((d) => !d.uploading).map((d) => d.path)) : [];
  const docKey = docPaths.join("|");
  useEffect(() => {
    if (!docPaths.length) return undefined;
    let live = true;
    repo.vendorDocumentUrls(docPaths).then((m) => { if (live) setDocUrls(m); }).catch(() => {});
    return () => { live = false; };
  }, [docKey]);
  const [vcOpen, setVcOpen] = useState(false);
  // Set when Apply is pressed with something missing: the form then says what
  // is missing instead of the button sitting disabled with a tooltip.
  const [vcTried, setVcTried] = useState(false);
  const [ccTried, setCcTried] = useState(false);
  const [vcForm, setVcForm] = useState(blankVc);

  if (!job) return null;

  // After a row is deleted its button is gone; put focus on the list heading
  // rather than letting it fall to the page.
  const focusList = (which) => requestAnimationFrame(() => {
    const el = document.getElementById(which + "-title-" + job.id);
    if (el) el.focus();
  });

  // A project manager can add notes to a job (JobNotes) and change the dates of
  // their own assignment, and nothing else. Both guard triggers in the database enforce
  // that; this keeps the controls off the screen rather than letting someone
  // type into a field whose save will be refused.
  const canManage = ctx.isAdmin;

  // The customer name identifies nothing — a job is keyed by its number and
  // matched to the CRM on the opportunity id — so a name the sync got wrong,
  // or sent as the site address, is just text to correct. Committed on blur
  // rather than onChange, which would be one write per keystroke, and an empty
  // box snaps back: the column is NOT NULL and a nameless card is unusable.
  const commitName = () => {
    const next = name.trim();
    if (!next) { setName(job.customerName); return; }
    if (next !== job.customerName) updateJob(job.id, { customerName: next });
  };

  // Phone and email are the same deal minus the empty-value rule: clearing a
  // wrong number is a real edit, and both columns default to ''. Compared
  // against the stored value so tabbing through a field writes nothing.
  const commitContact = (key, value, current) => {
    const next = value.trim();
    if (next !== (current || "")) updateJob(job.id, { [key]: next });
  };

  // The job address is TradeDesk's once the job exists (2026-11-30): GHL only
  // fills it while it is blank, so a correction made here sticks. An edit
  // also goes out to the GHL Jobs/Projects records (jobs_ghl_object_upd).
  // An empty box snaps back, like the name: every job needs a site address.
  const commitAddress = () => {
    const next = addr.replace(/\s+/g, " ").trim();
    if (!next) { setAddr(job.customerAddress || ""); return; }
    if (next !== addr) setAddr(next);
    if (next !== (job.customerAddress || "")) updateJob(job.id, { customerAddress: next });
  };

  // The GHL project # is what lets a contract arriving from GHL attach to this
  // job rather than create a second one, and jobs sharing one are linked as a
  // project (jobs_auto_group). Digits only; clearing it asks first because it
  // unlinks the job from GHL matching.
  const commitProjectNo = () => {
    const next = projNo.replace(/\D/g, "");
    const current = job.ghlProjectDisplayId || "";
    if (next === current) { setProjNo(current); return; }
    if (!next && !confirm("Remove project #" + current + " from " + jobNo(job.number) + "?\n\n" +
        "Without it, a contract arriving from GHL can't be matched to this job.")) { setProjNo(current); return; }
    const others = next ? ctx.jobs.filter((j) => j.id !== job.id && String(j.ghlProjectDisplayId || "") === next) : [];
    if (others.length && !confirm("Project #" + next + " is already on " +
        others.map((j) => jobNo(j.number) + " " + j.customerName).join(", ") + ".\n\n" +
        "This job will be linked to " + (others.length > 1 ? "them" : "it") + " as part of the same project. Continue?")) {
      setProjNo(current); return;
    }
    setProjNo(next);
    updateJob(job.id, { ghlProjectDisplayId: next || null });
    // The database links jobs that share a project # (jobs_auto_group); re-read
    // shortly after so the Linked jobs panel shows the new grouping.
    if (ctx.reload) setTimeout(() => ctx.reload(), 1500);
  };

  // A "Yoak PM" name always means a Yoak PM job (the database enforces it), so
  // switching away asks for a rename first, and switching to it adds the label
  // to the front of the name.
  const changeType = (next) => {
    if (next === job.jobType) return;
    const forced = typeForcedByName(job.customerName);
    if (forced && forced !== next) {
      alert("\u201c" + job.customerName + "\u201d has \u201c" + jobTypeLabel(forced) + "\u201d in its name, which always makes it a " +
        jobTypeLabel(forced) + " job.\n\nChange the customer name first.");
      return;
    }
    const nextName = nameForType(next, job.customerName);
    const patch = { jobType: next };
    if (nextName !== job.customerName) { patch.customerName = nextName; setName(nextName); }
    updateJob(job.id, patch);
  };

  const received = clientReceived(job);
  const credited = clientCredited(job);
  const balance = clientBalance(job);
  const vPaid = vendorPaid(job);
  const vPending = vendorPending(job);
  const vOwed = vendorOwed(job);
  const vCredited = vendorCredited(job);
  const margin = jobMargin(job);
  const marginPercent = jobMarginPct(job);
  const fin = job.finalization || null;
  // Half a cent of float noise is not drift worth showing.
  const gpDrift = Boolean(fin) && Math.abs(fin.margin - margin) >= 0.01;

  // Overpayment is allowed on purpose — a change order raises what the client
  // owes without the contract amount having been updated yet. So this warns
  // and lets you through rather than refusing the entry.
  const cpAmount = Number(cpForm.amount) || 0;
  const cpOverage = cpAmount - clientBalance(job);

  // Over-crediting warns but does not block (Joshua, 2026-11-12): there can be
  // a real reason to post the credit before a payment is corrected.
  const ccAmount = Number(ccForm.amount) || 0;
  const ccBalanceAfter = balance - ccAmount;
  const ccValid = ccAmount > 0 && ccForm.reason.trim() !== "" && Boolean(ccForm.date);
  const ccMissing = [
    ccAmount > 0 ? null : ["an amount above $0", "cc-amount-"],
    ccForm.date ? null : ["a date", "cc-date-"],
    ccForm.reason.trim() ? null : ["a reason", "cc-reason-"],
  ].filter(Boolean);

  const submitClientCredit = () => {
    if (!ccValid) {
      setCcTried(true);
      const el = document.getElementById(ccMissing[0][1] + job.id);
      if (el) el.focus();
      return;
    }
    setCcTried(false);
    addClientCredit(job.id, {
      amount: ccAmount,
      // Noon local time so the stored instant lands on the chosen day in any
      // US timezone, rather than midnight UTC sliding back to the day before.
      date: new Date(ccForm.date + "T12:00:00").toISOString(),
      reason: ccForm.reason.trim(),
    });
    setCcForm({ amount: "", date: new Date().toISOString().slice(0, 10), reason: "" });
    setCcOpen(false);
  };

  const submitClientPayment = () => {
    if (!cpForm.amount || cpAmount <= 0) return;
    if (cpOverage > 0 && !confirm(
      "This payment puts " + job.customerName + " " + money(cpOverage) +
      " over the " + money(job.contractAmount) + " contract.\n\n" +
      "That's normal after a change order — but if the contract amount should be higher, " +
      "update it first so the margin numbers stay right.\n\nLog the payment anyway?"
    )) return;
    addClientPayment(job.id, {
      amount: cpAmount,
      date: new Date(cpForm.date).toISOString(),
      method: cpForm.method,
      note: cpForm.note.trim(),
      // Blank means the office never touched the dropdown, so fall back to the
      // suggestion rather than filing an unclassified row.
      paymentType: cpForm.paymentType || suggestPaymentType(job, cpAmount),
    });
    setCpForm({ amount: "", date: new Date().toISOString().slice(0, 10), method: cpForm.method, note: "", paymentType: "" });
  };

  // Mirror of the client-payment guard, on the cost side. Margin counts paid
  // and pending together, so this is what the job would actually earn once
  // this cost is booked — pending or not.
  const vpAmount = Number(vpForm.amount) || 0;
  const vpMarginAfter = netContract(job) - (vendorTotal(job) + vpAmount);

  // Keep good files, say which were refused and why (never silently drop).
  const pickVpFiles = (list) => {
    const files = Array.from(list || []);
    const bad = files.map(docProblem).filter(Boolean);
    const good = files.filter((f) => !docProblem(f));
    setVpFiles((cur) => [...cur, ...good.filter((g) => !cur.some((c) => c.name === g.name && c.size === g.size))]);
    setVpFileNote(bad.length ? bad.join("; ") + "." : "");
  };
  const submitVendorPayment = () => {
    if (!vpForm.vendorName.trim() || !vpForm.amount || vpAmount <= 0) return;
    if (vpMarginAfter < 0 && !confirm(
      "This cost puts " + jobNo(job.number) + " " + money(-vpMarginAfter) +
      " underwater — total costs of " + money(vendorTotal(job) + vpAmount) +
      " against a " + money(job.contractAmount) + " contract.\n\n" +
      "If a change order raised the price, update the contract amount first so " +
      "the margin reports stay honest.\n\nLog the cost anyway?"
    )) return;
    addVendorPayment(job.id, { vendorName: vpForm.vendorName.trim(), category: vpForm.category, amount: vpAmount, date: new Date(vpForm.date).toISOString(), status: vpForm.status, note: vpForm.note.trim() }, vpFiles);
    setVpForm({ vendorName: "", category: vpForm.category, amount: "", date: new Date().toISOString().slice(0, 10), status: "pending", note: "" });
    setVpFiles([]); setVpFileNote("");
  };

  // ---- Vendor credit (2026-11-24) ----
  // Vendors already on this job come first in the picker; any vendor is allowed.
  const jobVendorNames = [...new Set((job.vendorPayments || []).map((p) => p.vendorName).filter(Boolean))];
  const vcVendorOptions = [...jobVendorNames, ...vendorNames.filter((n) => !jobVendorNames.includes(n))];
  const vcVendor = vcForm.vendorName.trim();
  const vcAmount = Number(vcForm.amount) || 0;
  // Net already booked with this vendor on this job, before this credit.
  const vcVendorBills = (job.vendorPayments || []).filter((p) => p.vendorName === vcVendor);
  const vcVendorNet = toCents(vcVendorBills.reduce((s, p) => s + Number(p.amount || 0), 0) -
    (job.vendorCredits || []).filter((c) => c.vendorName === vcVendor).reduce((s, c) => s + Number(c.amount || 0), 0));
  // Open bill: only this vendor's unpaid bills on this job can be picked.
  const vcOpenBills = vcVendorBills.filter((p) => p.status === "pending");
  const vcBill = vcForm.settlement === "open_bill" ? vcOpenBills.find((p) => p.id === vcForm.vendorPaymentId) : null;
  const vcBillLeft = vcBill ? toCents(Number(vcBill.amount || 0) - creditsAgainstBill(job, vcBill.id)) : 0;
  const vcMarginAfter = margin + vcAmount;
  const vcValid = vcVendor !== "" && vcAmount > 0 && vcForm.reason.trim() !== "" && Boolean(vcForm.date) &&
    (vcForm.settlement !== "open_bill" || Boolean(vcBill));

  const vcMissing = [
    vcVendor ? null : ["the vendor", "vc-vendor-"],
    vcAmount > 0 ? null : ["an amount above $0", "vc-amount-"],
    vcForm.date ? null : ["a date", "vc-date-"],
    vcForm.settlement !== "open_bill" || vcBill ? null : ["the unpaid bill it's against", "vc-bill-"],
    vcForm.reason.trim() ? null : ["a reason", "vc-reason-"],
  ].filter(Boolean);
  const submitVendorCredit = () => {
    if (!vcValid) {
      setVcTried(true);
      const el = document.getElementById(vcMissing[0][1] + job.id);
      if (el) el.focus();
      return;
    }
    setVcTried(false);
    addVendorCredit(job.id, {
      vendorName: vcVendor,
      amount: vcAmount,
      // Noon local so the day doesn't slide back in UTC (same as client credits).
      date: new Date(vcForm.date + "T12:00:00").toISOString(),
      reason: vcForm.reason.trim(),
      settlement: vcForm.settlement,
      vendorPaymentId: vcForm.settlement === "open_bill" && vcBill ? vcBill.id : null,
    });
    setVcForm(blankVc());
    setVcOpen(false);
  };

  return (
    <Modal title={jobRef(job) + " · " + job.customerName} onClose={onClose} wide
      footer={<>
        {canManage && (
          <button className="td-btn td-btn-danger" onClick={() => {
            // Deleting a job erases its money rows with it (cascade), and that
            // cannot be undone. With no money on it, one plain question. With
            // money, the count and totals are named, Mark lost is offered as
            // the way that keeps history, and the job number must be typed.
            const who = jobNo(job.number) + " \u00b7 " + job.customerName;
            const nIn = (job.clientPayments || []).length, nOut = (job.vendorPayments || []).length;
            const nCr = (job.clientCredits || []).length + (job.vendorCredits || []).length;
            if (nIn + nOut + nCr === 0) {
              if (!confirm("Delete " + who + "? It has no payments, costs or credits. This can't be undone.")) return;
            } else {
              const parts = [
                nIn ? nIn + " client payment" + (nIn === 1 ? "" : "s") + " (" + moneyDec(received) + ")" : null,
                nOut ? nOut + " vendor bill" + (nOut === 1 ? "" : "s") + " (" + moneyDec(vendorGross(job)) + ")" : null,
                nCr ? nCr + " credit" + (nCr === 1 ? "" : "s") : null,
              ].filter(Boolean);
              const typed = prompt("Delete " + who + " for good?\n\n" +
                "This also erases " + listJoin(parts) + ". The Ledger and reports lose these records, and it can't be undone.\n\n" +
                "If this job just didn't happen, cancel and use Mark lost instead \u2014 it keeps the money history.\n\n" +
                "To delete anyway, type the job number (" + job.number + "):");
              if (typed === null) return;
              if (typed.trim().replace(/^JOB-0*/i, "") !== String(job.number)) {
                alert("That wasn't " + job.number + ", so nothing was deleted.");
                return;
              }
            }
            deleteJob(job.id);
            if (showToast) showToast("Deleted " + who + ".");
          }}><Trash2 size={13} /> Delete job</button>
        )}
        <div style={{ flex: 1 }} />
        <button className="td-btn td-btn-primary" onClick={() => {
          const next = name.trim();
          const patch = {};
          if (next && next !== job.customerName) patch.customerName = next;
          if (phone.trim() !== (job.customerPhone || "")) patch.customerPhone = phone.trim();
          if (email.trim() !== (job.customerEmail || "")) patch.customerEmail = email.trim();
          if (Object.keys(patch).length) updateJob(job.id, patch);
          onClose();
        }}>Save & close</button>
      </>}>
      <div className="td-job-detail">

        <div className="td-idline">
          {canManage ? (
            <label className="td-idline-item td-idline-edit">
              <strong>Project #</strong>
              <input className="td-input td-input-num td-projno-input" inputMode="numeric" value={projNo}
                placeholder="none" aria-label="GHL project number"
                onChange={(e) => setProjNo(e.target.value)}
                onBlur={commitProjectNo}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            </label>
          ) : (
            <span className="td-idline-item"><strong>Project #</strong> {job.ghlProjectDisplayId || "— not from GoHighLevel"}</span>
          )}
          {needsProjectId(job) && (
            <span className="td-needs-id" title={jobTypeLabel(job.jobType) + " jobs need their GHL project # so a GHL contract can be matched to them"}>
              <AlertTriangle size={11} /> Needs Project ID
            </span>
          )}
          <span className="td-idline-item"><strong>TradeDesk</strong> {jobNo(job.number)}</span>
        </div>
        {/* Two tiers rather than one row: what the job IS on top as chips, what
            you can CHANGE below as labelled fields. Seven controls in a single
            flex row left every select truncated ("Permitting &", "Needs
            ordere") and wrapped the repair button onto three lines. */}
        <div className="td-deal-head">
          <div className="td-deal-meta">
            <TradeBadge trade={job.trade} />
            {job.substage && <span className="td-substage-chip" title="Stage name from GoHighLevel">{job.substage}</span>}
            {canManage ? (
              <select className="td-type-select" value={job.jobType}
                onChange={(e) => changeType(e.target.value)}
                aria-label="Job type" title="Job type: Renew, Rehab or Yoak PM">
                {jobTypeKeys().map((k) => <option key={k} value={k}>{JOB_TYPES[k].label}</option>)}
                {!JOB_TYPES[job.jobType] && <option value={job.jobType}>{job.jobType}</option>}
              </select>
            ) : (
              <span className="td-substage-chip">{jobTypeLabel(job.jobType)}</span>
            )}
            {canManage ? (
              <button type="button"
                className={cls("td-hold-toggle", job.isRepair && "active")}
                onClick={() => updateJob(job.id, { isRepair: !job.isRepair })}
                title="Repair work rather than a full replacement">
                <Wrench size={13} /> {job.isRepair ? "Repair" : "Mark as repair"}
              </button>
            ) : (job.isRepair && <span className="td-substage-chip"><Wrench size={12} /> Repair</span>)}
            <JobLostControl ctx={ctx} job={job} />
          </div>
          {canManage ? (
          <div className="td-deal-fields">
            <label className="td-deal-field td-deal-field-name">
              <span className="td-field-label">Customer</span>
              <input className="td-input" value={name} placeholder="Customer or site"
                onChange={(e) => setName(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Stage</span>
              <select className="td-select" value={job.stage} onChange={(e) => updateJob(job.id, { stage: e.target.value })}>
                {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Project type</span>
              <select className="td-select" value={job.trade}
                onChange={(e) => updateJob(job.id, { trade: e.target.value })}
                title={isUnknownTrade(job.trade) ? "This project type came from GoHighLevel and isn't in your list yet" : "Project type"}>
                {tradeKeysFor([job]).map((k) => (
                  <option key={k} value={k}>{TRADES[k] ? TRADES[k].label : k + " (unmapped)"}</option>
                ))}
              </select>
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Marker</span>
              <select className={cls("td-select", "td-flag-select", job.flag && "active")}
                value={job.flag || ""}
                onChange={(e) => updateJob(job.id, { flag: e.target.value || null })}
                title="A marker sits alongside the stage and shows in the card corner">
                <option value="">No marker</option>
                {flagKeys().map((k) => <option key={k} value={k}>{JOB_FLAGS[k].label}</option>)}
              </select>
            </label>
            <label className="td-deal-field td-deal-field-amount">
              <span className="td-field-label">Contract amount</span>
              <input className="td-input td-input-num" type="number"
                value={job.contractAmount} onChange={(e) => updateJob(job.id, { contractAmount: Number(e.target.value) })} />
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Contract signed</span>
              {/* Bare YYYY-MM-DD both ways. A date input speaks that natively and
                  the column is a DATE, so nothing converts and nothing shifts. */}
              <input className="td-input" type="date" value={job.contractSignedDate || ""}
                onChange={(e) => updateJob(job.id, { contractSignedDate: e.target.value || null })} />
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Materials ordered</span>
              <input className="td-input" type="date" value={job.materialsOrderedDate || ""}
                onChange={(e) => updateJob(job.id, { materialsOrderedDate: e.target.value || null })} />
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Completed</span>
              {/* Entered by hand, never set by a stage move. The reports date
                  completed work and gross profit by this field alone. */}
              <input className={cls("td-input", needsCompletedDate(job) && "td-input-missing")} type="date"
                value={job.completedDate || ""} aria-invalid={needsCompletedDate(job) || undefined}
                onChange={(e) => updateJob(job.id, { completedDate: e.target.value || null })} />
              {needsCompletedDate(job) && <span className="td-field-missing">Required: this job is done</span>}
            </label>
          </div>
          ) : (
            <ReadOnlyDealFields job={job} />
          )}

          <JobAgeStatus job={job} />
        </div>

        {canManage ? (
          <div className="td-info-row td-contact-edit">
            <Building2 size={14} />
            <input className="td-input td-input-addr" value={addr} placeholder="Job address"
              aria-label="Job address" autoComplete="off"
              onChange={(e) => setAddr(e.target.value)}
              onBlur={commitAddress}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") { e.stopPropagation(); setAddr(job.customerAddress || ""); }
              }} />
          </div>
        ) : (
          <div className="td-info-row"><Building2 size={14} /> {job.customerAddress || "\u2014"}</div>
        )}
        {canManage ? (
          <div className="td-info-row td-contact-edit">
            <Phone size={14} />
            <input className="td-input" type="tel" value={phone} placeholder="Phone"
              onChange={(e) => setPhone(e.target.value)}
              onBlur={() => commitContact("customerPhone", phone, job.customerPhone)}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
            <Mail size={14} />
            <input className="td-input" type="email" value={email} placeholder="Email"
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => commitContact("customerEmail", email, job.customerEmail)}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          </div>
        ) : (
          <div className="td-info-row"><Phone size={14} /> {job.customerPhone || "—"}<Mail size={14} style={{ marginLeft: 14 }} /> {job.customerEmail || "—"}</div>
        )}

        <JobAssignments ctx={ctx} job={job} />

        <LinkedJobs ctx={ctx} job={job} />

        {canManage && (<>
        {/* Money summary (2026-11-24): client side and vendor side as two
            matching columns, read top to bottom — what it's worth, what has
            been paid, what credits came off, what is still owed. Margin spans
            the bottom. A credits row shows on both sides when either side has
            one, so the Balance due / Owed rows stay level.
            Built as heading + <dl> per side so a screen reader hears each
            figure with its label and its side ("Vendors, Vendor costs owed,
            $3,800.00"), not a run of loose numbers. */}
        {(() => {
          const showCredits = credited > 0 || vCredited > 0;
          const shownMargin = fin ? fin.margin : margin;
          // No bills and no credits yet: the margin is just the contract, so
          // "100%" would read as a result. Say why instead (empty state).
          const noCosts = (job.vendorPayments || []).length === 0 && vCredited === 0;
          const none = <span className="td-money-val td-money-zero"><span aria-hidden="true">{"\u2014"}</span><span className="td-sr-only">None</span></span>;
          return (
            <div className="td-money">
              <section className="td-money-col" aria-labelledby={"money-client-" + job.id}>
                <h3 className="td-money-head" id={"money-client-" + job.id}>Client</h3>
                <dl className="td-money-list">
                  <div className="td-money-row td-money-row-top">
                    <dt className="td-field-label">Contract</dt>
                    <dd className="td-money-val-wrap"><span className="td-money-val">{moneyDec(job.contractAmount)}</span></dd>
                  </div>
                  <div className="td-money-row">
                    <dt className="td-field-label">Received</dt>
                    <dd className="td-money-val-wrap"><span className={cls("td-money-val", received > 0 ? "td-text-green" : "td-money-zero")}>{moneyDec(received)}</span></dd>
                  </div>
                  {showCredits && (
                    <div className="td-money-row">
                      <dt className="td-field-label">Client credits</dt>
                      <dd className="td-money-val-wrap">{credited > 0 ? <span className="td-money-val td-credit-text">{creditMoney(credited)}</span> : none}</dd>
                    </div>
                  )}
                  <div className="td-money-row td-money-row-end">
                    <dt className="td-field-label">Balance due</dt>
                    <dd className="td-money-val-wrap">
                      <span className={cls("td-money-val", balance > 0.005 ? "td-text-red" : "td-money-zero")}>{signedMoneyDec(balance)}</span>
                      {isPaidInFull(job) && balance > -0.005 && <span className="td-cell-sub td-text-green"><Check size={11} style={{ verticalAlign: -1 }} aria-hidden="true" /> Paid in full</span>}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="td-money-col" aria-labelledby={"money-vendors-" + job.id}>
                <h3 className="td-money-head" id={"money-vendors-" + job.id}>Vendors</h3>
                <dl className="td-money-list">
                  <div className="td-money-row td-money-row-top">
                    <dt className="td-field-label">Total vendor cost</dt>
                    <dd className="td-money-val-wrap"><span className="td-money-val">{signedMoneyDec(vendorTotal(job))}</span></dd>
                  </div>
                  <div className="td-money-row">
                    <dt className="td-field-label">Vendor costs paid</dt>
                    <dd className="td-money-val-wrap"><span className={cls("td-money-val", vPaid > 0 ? "td-text-green" : "td-money-zero")}>{moneyDec(vPaid)}</span></dd>
                  </div>
                  {showCredits && (
                    <div className="td-money-row">
                      <dt className="td-field-label">Vendor credits</dt>
                      <dd className="td-money-val-wrap">{vCredited > 0 ? <span className="td-money-val td-credit-text">{creditMoney(vCredited)}</span> : none}</dd>
                    </div>
                  )}
                  <div className="td-money-row td-money-row-end">
                    <dt className="td-field-label">Vendor costs owed</dt>
                    <dd className="td-money-val-wrap">
                      <span className={cls("td-money-val", vOwed > 0.005 ? "td-text-red" : "td-money-zero")}>{moneyDec(vOwed)}</span>
                      {vOwed < vPending - 0.005 && <span className="td-cell-sub">{money(vPending - vOwed)} credited on unpaid bills</span>}
                    </dd>
                  </div>
                </dl>
              </section>

              <dl className="td-money-foot">
                <dt className="td-field-label">{fin ? "Final GP" : "Margin"}</dt>
                <dd className="td-money-val-wrap">
                  <span className={cls("td-money-val", shownMargin < 0 && "td-text-red")}>
                    {moneyDec(shownMargin)} <span className="td-cell-sub">({pct(fin ? fin.marginPct : marginPercent)})</span>
                  </span>
                  {noCosts && !fin && <span className="td-cell-sub">No vendor costs logged yet</span>}
                  {/* The frozen number is the one of record. When later costs have
                      moved the live figure the two are shown together, because a
                      silent gap between what was reported and what the job now says
                      is the thing finalizing was meant to prevent. */}
                  {gpDrift && <span className="td-gp-drift" title="Costs have changed since this was finalized">Live figure {moneyDec(margin)}</span>}
                </dd>
              </dl>
            </div>
          );
        })()}
        <ProgressBar value={paidPct(job)} tone={balance <= 0 ? "green" : undefined} />

        {isPaidInFull(job) && (
          <div className="td-paidstatus">
            <span className="td-field-label">Paid in full — this job is</span>
            <div className="td-paidstatus-opts" role="radiogroup" aria-label="Paid in full status">
              {Object.entries(PAID_STATUSES).map(([key, s]) => (
                <button key={key} type="button" role="radio" aria-checked={job.paidStatus === key}
                  className={cls("td-hold-toggle", job.paidStatus === key && "td-paidstatus-on")}
                  onClick={() => updateJob(job.id, { paidStatus: job.paidStatus === key ? "" : key })}>
                  <Check size={13} /> {s.label}
                </button>
              ))}
            </div>
            {!job.paidStatus && <span className="td-cell-sub">Not chosen yet — the card shows a plain "Paid in full" tag until you pick one.</span>}
          </div>
        )}

        <JobGpFinalize ctx={ctx} job={job} liveMargin={margin} drifted={gpDrift} />

        <div className="td-job-detail-cols">
          <div className="td-job-detail-col">
            <div className="td-drawer-section-title" id={"cp-title-" + job.id} tabIndex={-1} style={{ borderTop: "none", paddingTop: 0 }}>Client payments</div>
            {(job.clientPayments || []).length === 0 && (job.clientCredits || []).length === 0 ? <div className="td-muted-line">No payments logged yet.</div> : (
              <div className="td-payment-list">
                {[...(job.clientPayments || []).map((p) => ({ ...p, _kind: "payment" })),
                  ...(job.clientCredits || []).map((c) => ({ ...c, _kind: "credit" }))]
                  .sort((a, b) => new Date(b.date) - new Date(a.date)).map((p) => p._kind === "credit" ? (
                  <div key={"cc-" + p.id} className="td-payment-row td-credit-row">
                    <div className="td-payment-row-main">
                      <div className="td-payment-row-top">
                        <span className="td-payment-amount td-credit-text">{creditMoney(p.amount)}</span>
                        <span className="td-paytype-chip td-credit-chip">Client credit</span>
                      </div>
                      <div className="td-cell-sub">{fmtDate(p.date)}{p.reason ? " \u00b7 \u201c" + p.reason + "\u201d" : ""}</div>
                    </div>
                    <button className="td-iconbtn td-iconbtn-danger" onClick={() => { deleteClientCredit(job.id, p.id); focusList("cp"); }}
                      aria-label={"Delete " + creditMoney(p.amount) + " client credit of " + fmtDate(p.date)} title="Delete this credit (you can undo)"><Trash2 size={12} /></button>
                  </div>
                ) : (
                  <div key={p.id} className="td-payment-row">
                    <div className="td-payment-row-main">
                      <div className="td-payment-row-top">
                        <span className="td-payment-amount td-text-green">{moneyDec(p.amount)}</span>
                        <span className="td-paytype-chip">{paymentTypeLabel(p.paymentType)}</span>
                        <span className="td-cell-sub">{p.method}</span>
                        {p.sourceRef && <span className="td-ghl-badge" title="Kept in step with the CRM — editing it here will be overwritten on the next update">ADDED BY GHL</span>}
                      </div>
                      <div className="td-cell-sub">
                        {fmtDate(p.date)}
                        {/* The badge already says it came from GHL, so the
                            prefix the mapper writes into the note is redundant here. */}
                        {(() => { const n = (p.note || "").replace(/^ADDED BY GHL — ?/, ""); return n ? " · " + n : ""; })()}
                      </div>
                    </div>
                    <button className="td-iconbtn td-iconbtn-danger" onClick={() => {
                      // A GHL payment can't be reliably undone (re-creating it here
                      // would lose its CRM link), so it still asks first.
                      if (p.sourceRef && !confirm("Delete this " + money(p.amount) + " payment? It came from GoHighLevel, so the next update for this job will put it back \u2014 clear the field in the CRM instead if it shouldn't be there.")) return;
                      deleteClientPayment(job.id, p.id); focusList("cp");
                    }} aria-label={"Delete " + moneyDec(p.amount) + " client payment of " + fmtDate(p.date)}
                      title={p.sourceRef ? "Delete this payment" : "Delete this payment (you can undo)"}><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
            )}
            <div className="td-payment-form">
              <div className="td-payment-form-row">
                <input className="td-input td-input-num" type="number" placeholder="Amount" value={cpForm.amount} onChange={(e) => setCpForm((f) => ({ ...f, amount: e.target.value }))} />
                <input className="td-input" type="date" value={cpForm.date} onChange={(e) => setCpForm((f) => ({ ...f, date: e.target.value }))} />
              </div>
              <div className="td-payment-form-row">
                {/* What the money WAS (deposit, final) as well as how it arrived
                    (check, financing). The reports group by the first. */}
                <select className="td-select" value={cpForm.paymentType || suggestPaymentType(job, cpAmount)}
                  onChange={(e) => setCpForm((f) => ({ ...f, paymentType: e.target.value }))}
                  title="What this payment is. Suggested from the job's history — change it if that's wrong.">
                  {paymentTypeKeys().map((k) => <option key={k} value={k}>{PAYMENT_TYPES[k].label}</option>)}
                </select>
                <select className="td-select" value={cpForm.method} onChange={(e) => setCpForm((f) => ({ ...f, method: e.target.value }))}>
                  {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div className="td-payment-form-row">
                <input className="td-input" placeholder="Note (optional)" value={cpForm.note} onChange={(e) => setCpForm((f) => ({ ...f, note: e.target.value }))} />
              </div>
              {cpOverage > 0 && (
                <div className="td-overage-hint">
                  <AlertTriangle size={13} />
                  <span>{money(cpOverage)} more than the balance due — the job would show a {money(cpOverage)} overpayment.</span>
                </div>
              )}
              <div className="td-payment-btns">
                <button className="td-btn td-btn-primary td-btn-sm" onClick={submitClientPayment}><Plus size={13} /> Log client payment</button>
                {!ccOpen && (
                  <button className="td-btn td-btn-sm td-credit-btn" onClick={() => setCcOpen(true)}
                    title="Take money off what the client owes. The contract amount stays as signed.">
                    <Minus size={13} /> Apply credit
                  </button>
                )}
              </div>
            </div>
            {ccOpen && (
              <div className="td-payment-form td-credit-form">
                <div className="td-credit-form-title">Apply client credit</div>
                <div className="td-payment-form-row">
                  <input className="td-input td-input-num" id={"cc-amount-" + job.id} aria-label="Credit amount" type="number" min="0" step="0.01" placeholder="Credit amount" autoFocus
                    value={ccForm.amount} onChange={(e) => setCcForm((f) => ({ ...f, amount: e.target.value }))} />
                  <input className="td-input" id={"cc-date-" + job.id} aria-label="Credit date" type="date" value={ccForm.date} onChange={(e) => setCcForm((f) => ({ ...f, date: e.target.value }))} />
                </div>
                <input className="td-input" id={"cc-reason-" + job.id} aria-label="Reason (required)" placeholder="Reason (required) — e.g. Gutter color change" value={ccForm.reason}
                  onChange={(e) => setCcForm((f) => ({ ...f, reason: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") submitClientCredit(); }} />
                {ccAmount > 0 && (
                  <div className="td-cell-sub">Balance will go from <strong>{signedMoneyDec(balance)}</strong> to <strong>{signedMoneyDec(ccBalanceAfter)}</strong>.</div>
                )}
                {ccAmount > 0 && ccBalanceAfter <= -0.005 && (
                  <div className="td-overage-hint">
                    <AlertTriangle size={13} />
                    <span>This leaves a {signedMoneyDec(ccBalanceAfter)} balance. Credits aren't refunds — check the amount.</span>
                  </div>
                )}
                {ccTried && !ccValid && (
                  <div className="td-overage-hint" id={"cc-missing-" + job.id} role="alert">
                    <AlertTriangle size={13} aria-hidden="true" />
                    <span>To apply this credit, add {listJoin(ccMissing.map((m) => m[0]))}.</span>
                  </div>
                )}
                <div className="td-payment-btns">
                  <button className="td-btn td-btn-sm td-credit-btn td-credit-btn-solid" onClick={submitClientCredit}
                    aria-describedby={ccTried && !ccValid ? "cc-missing-" + job.id : undefined}>
                    <Check size={13} /> Apply credit
                  </button>
                  <button className="td-btn td-btn-sm" onClick={() => { setCcOpen(false); setCcTried(false); setCcForm({ amount: "", date: new Date().toISOString().slice(0, 10), reason: "" }); }}>Cancel</button>
                </div>
              </div>
            )}
          </div>

          <div className="td-job-detail-col">
            <div className="td-drawer-section-title" id={"vp-title-" + job.id} tabIndex={-1} style={{ borderTop: "none", paddingTop: 0 }}>Vendor payments</div>
            <input ref={billFileInput} type="file" multiple accept={DOC_ACCEPT} hidden
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = "";
                if (billPick) files.forEach((f) => attachVendorDocument(job.id, billPick, f));
                setBillPick(null);
              }} />
            {vCredited > 0 && (
              <div className="td-cell-sub td-vendor-net-strip">
                Vendor bills <strong>{moneyDec(vendorGross(job))}</strong> · Credits <strong className="td-credit-text">{creditMoney(vCredited)}</strong> · Net cost <strong>{signedMoneyDec(vendorTotal(job))}</strong>
              </div>
            )}
            {(job.vendorPayments || []).length === 0 && (job.vendorCredits || []).length === 0 ? <div className="td-muted-line">No vendor costs logged yet.</div> : (
              <div className="td-payment-list">
                {[...(job.vendorPayments || []).map((p) => ({ ...p, _kind: "bill" })),
                  ...(job.vendorCredits || []).map((c) => ({ ...c, _kind: "vcredit" }))]
                  .sort((a, b) => new Date(b.date) - new Date(a.date)).map((p) => p._kind === "vcredit" ? (
                  <div key={"vc-" + p.id} className="td-payment-row td-credit-row">
                    <div className="td-payment-row-main">
                      <div className="td-payment-row-top">
                        <span className="td-payment-amount td-credit-text">{creditMoney(p.amount)}</span>
                        <span className="td-cell-sub">{p.vendorName}</span>
                      </div>
                      <div className="td-cell-sub">
                        <span className="td-paytype-chip td-credit-chip" style={{ marginRight: 6 }} title={(VENDOR_CREDIT_SETTLEMENTS[p.settlement] || {}).long}>Vendor credit · {settlementLabel(p.settlement)}</span>
                        {fmtDate(p.date)}{p.reason ? " \u00b7 \u201c" + p.reason + "\u201d" : ""}
                        {(() => {
                          if (p.settlement !== "open_bill") return "";
                          const b = (job.vendorPayments || []).find((x) => x.id === p.vendorPaymentId);
                          return b ? " \u00b7 against the " + moneyDec(b.amount) + " bill of " + fmtDate(b.date) : " \u00b7 bill no longer on the job";
                        })()}
                      </div>
                    </div>
                    <button className="td-iconbtn td-iconbtn-danger" onClick={() => { deleteVendorCredit(job.id, p.id); focusList("vp"); }}
                      aria-label={"Delete " + creditMoney(p.amount) + " credit from " + p.vendorName} title="Delete this credit (you can undo)"><Trash2 size={12} /></button>
                  </div>
                ) : (
                  <div key={p.id} className="td-payment-row">
                    <div className="td-payment-row-main">
                      <div className="td-payment-row-top">
                        <span className="td-payment-amount">{moneyDec(p.amount)}</span>
                        <span className="td-cell-sub">{p.vendorName}</span>
                      </div>
                      <div className="td-cell-sub">{p.category} · {fmtDate(p.date)}{p.note ? " · " + p.note : ""}
                        {creditsAgainstBill(job, p.id) > 0 && <> · <span className="td-credit-text">{creditMoney(creditsAgainstBill(job, p.id))} credited</span></>}
                      </div>
                      {(p.documents || []).length > 0 && (
                        <ul className="td-doc-list" aria-label={"Documents on the " + moneyDec(p.amount) + " bill from " + p.vendorName}>
                          {p.documents.map((d) => (
                            <li key={d.id} className="td-doc-chip">
                              <FileText size={12} aria-hidden="true" />
                              {d.uploading ? (
                                <span className="td-doc-name td-cell-sub">Uploading {d.fileName}…</span>
                              ) : docUrls[d.path] ? (
                                <a className="td-doc-name" href={docUrls[d.path]} target="_blank" rel="noopener noreferrer"
                                  title={"Open " + d.fileName + " (" + fileSize(d.size) + ") in a new tab"}>{d.fileName}</a>
                              ) : (
                                <span className="td-doc-name td-cell-sub" title="Getting a link to open this file">{d.fileName}</span>
                              )}
                              {!d.uploading && (
                                <button type="button" className="td-doc-x" aria-label={"Remove " + d.fileName + " from this bill"}
                                  title="Remove from this bill (you can undo)"
                                  onClick={() => removeVendorDocument(job.id, p.id, d.id)}><X size={12} /></button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <button type="button" className="td-iconbtn" onClick={() => { setBillPick(p.id); if (billFileInput.current) billFileInput.current.click(); }}
                      aria-label={"Attach a document to the " + moneyDec(p.amount) + " bill from " + p.vendorName}
                      title="Attach an invoice or receipt (PDF or photo, up to 20 MB)"><Paperclip size={12} /></button>
                    <button className={cls("td-toggle-chip", p.status === "paid" && "active")} style={{ padding: "4px 8px", fontSize: 11 }}
                      aria-pressed={p.status === "paid"}
                      aria-label={moneyDec(p.amount) + " bill from " + p.vendorName + ": " + (p.status === "paid" ? "paid" : "pending") + ". Press to mark " + (p.status === "paid" ? "pending" : "paid")}
                      onClick={() => updateVendorPayment(job.id, p.id, { status: p.status === "paid" ? "pending" : "paid" })}>
                      {p.status === "paid" ? <><Check size={11} /> Paid</> : "Pending"}
                    </button>
                    <button className="td-iconbtn td-iconbtn-danger" onClick={() => { deleteVendorPayment(job.id, p.id); focusList("vp"); }}
                      aria-label={"Delete " + moneyDec(p.amount) + " bill from " + p.vendorName} title="Delete this bill (you can undo)"><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
            )}
            <div className="td-payment-form">
              <div className="td-payment-form-row">
                <input className="td-input" aria-label="Vendor name" list="vendor-name-options" placeholder="Vendor name" value={vpForm.vendorName} onChange={(e) => setVpForm((f) => ({ ...f, vendorName: e.target.value }))} />
                <input className="td-input td-input-num" aria-label="Bill amount" type="number" placeholder="Amount" value={vpForm.amount} onChange={(e) => setVpForm((f) => ({ ...f, amount: e.target.value }))} />
              </div>
              <datalist id="vendor-name-options">
                {vendorNames.map((n) => <option key={n} value={n} />)}
              </datalist>
              <div className="td-payment-form-row">
                <select className="td-select" aria-label="Cost category" value={vpForm.category} onChange={(e) => setVpForm((f) => ({ ...f, category: e.target.value }))}>
                  {VENDOR_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <input className="td-input" aria-label="Bill date" type="date" value={vpForm.date} onChange={(e) => setVpForm((f) => ({ ...f, date: e.target.value }))} />
              </div>
              <div className="td-payment-form-row">
                <select className="td-select" aria-label="Paid or pending" value={vpForm.status} onChange={(e) => setVpForm((f) => ({ ...f, status: e.target.value }))}>
                  <option value="pending">Pending (owed)</option>
                  <option value="paid">Paid</option>
                </select>
                <input className="td-input" aria-label="Note (optional)" placeholder="Note (optional)" value={vpForm.note} onChange={(e) => setVpForm((f) => ({ ...f, note: e.target.value }))} />
              </div>
              <div className="td-doc-pick">
                <button type="button" className="td-btn td-btn-sm" onClick={() => vpFileInput.current && vpFileInput.current.click()}
                  aria-describedby={"vp-doc-help-" + job.id}>
                  <Paperclip size={13} aria-hidden="true" /> Attach invoice or receipt
                </button>
                <span className="td-cell-sub" id={"vp-doc-help-" + job.id}>Optional · PDF or photo, up to 20 MB</span>
                <input ref={vpFileInput} type="file" multiple accept={DOC_ACCEPT} hidden
                  onChange={(e) => { pickVpFiles(e.target.files); e.target.value = ""; }} />
              </div>
              {vpFiles.length > 0 && (
                <ul className="td-doc-list" aria-label="Documents to attach">
                  {vpFiles.map((f, i) => (
                    <li key={f.name + f.size} className="td-doc-chip">
                      <FileText size={12} aria-hidden="true" />
                      <span className="td-doc-name">{f.name}</span>
                      <span className="td-cell-sub">{fileSize(f.size)}</span>
                      <button type="button" className="td-doc-x" aria-label={"Don't attach " + f.name}
                        onClick={() => setVpFiles((cur) => cur.filter((_, k) => k !== i))}><X size={12} /></button>
                    </li>
                  ))}
                </ul>
              )}
              {vpFileNote && (
                <div className="td-overage-hint" role="alert">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span>Not added: {vpFileNote}</span>
                </div>
              )}
              {vpAmount > 0 && vpMarginAfter < 0 && (
                <div className="td-overage-hint td-overage-hint-loss">
                  <AlertTriangle size={13} />
                  <span>Costs would reach {money(vendorTotal(job) + vpAmount)} against a {money(job.contractAmount)} contract — a {money(-vpMarginAfter)} loss.</span>
                </div>
              )}
              <div className="td-payment-btns">
                <button className="td-btn td-btn-primary td-btn-sm" onClick={submitVendorPayment}><Plus size={13} /> Log vendor cost</button>
                {!vcOpen && (
                  <button className="td-btn td-btn-sm td-credit-btn" onClick={() => setVcOpen(true)}
                    title="A vendor took money back off this job's cost — credit memo, returned materials, price correction.">
                    <Minus size={13} /> Vendor credit
                  </button>
                )}
              </div>
            </div>
            {vcOpen && (
              <div className="td-payment-form td-credit-form">
                <div className="td-credit-form-title">Vendor credit</div>
                <div className="td-payment-form-row">
                  <input className="td-input" id={"vc-vendor-" + job.id} aria-label="Vendor" list="vendor-credit-options" placeholder="Vendor" autoFocus value={vcForm.vendorName}
                    onChange={(e) => setVcForm((f) => ({ ...f, vendorName: e.target.value, vendorPaymentId: "" }))} />
                  <input className="td-input td-input-num" id={"vc-amount-" + job.id} aria-label="Credit amount" type="number" min="0" step="0.01" placeholder="Credit amount"
                    value={vcForm.amount} onChange={(e) => setVcForm((f) => ({ ...f, amount: e.target.value }))} />
                </div>
                <datalist id="vendor-credit-options">
                  {vcVendorOptions.map((n) => <option key={n} value={n} />)}
                </datalist>
                <div className="td-payment-form-row">
                  <select className="td-select" aria-label="How the credit comes back" value={vcForm.settlement} title={VENDOR_CREDIT_SETTLEMENTS[vcForm.settlement].long}
                    onChange={(e) => setVcForm((f) => ({ ...f, settlement: e.target.value, vendorPaymentId: "" }))}>
                    {Object.entries(VENDOR_CREDIT_SETTLEMENTS).map(([k, v]) => <option key={k} value={k}>{v.label} — {v.long.toLowerCase()}</option>)}
                  </select>
                  <input className="td-input" id={"vc-date-" + job.id} aria-label="Credit date" type="date" value={vcForm.date} onChange={(e) => setVcForm((f) => ({ ...f, date: e.target.value }))} />
                </div>
                {vcForm.settlement === "open_bill" && (
                  vcVendor && vcOpenBills.length === 0 ? (
                    <div className="td-overage-hint">
                      <AlertTriangle size={13} />
                      <span>No unpaid bills from {vcVendor} on this job. If the bill is already paid, use On account or Refund check.</span>
                    </div>
                  ) : (
                    <div className="td-payment-form-row">
                      <select className="td-select" id={"vc-bill-" + job.id} aria-label="Unpaid bill this credit is against" value={vcForm.vendorPaymentId} disabled={!vcVendor}
                        onChange={(e) => setVcForm((f) => ({ ...f, vendorPaymentId: e.target.value }))}>
                        <option value="">{vcVendor ? "Which unpaid bill?" : "Pick the vendor first"}</option>
                        {vcOpenBills.map((b) => <option key={b.id} value={b.id}>{moneyDec(b.amount)} · {b.category} · {fmtDate(b.date)}{b.note ? " · " + b.note : ""}</option>)}
                      </select>
                    </div>
                  )
                )}
                <input className="td-input" id={"vc-reason-" + job.id} aria-label="Reason (required)" placeholder="Reason (required) — e.g. Returned 4 squares of siding, credit memo #1234" value={vcForm.reason}
                  onChange={(e) => setVcForm((f) => ({ ...f, reason: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === "Enter") submitVendorCredit(); }} />
                {vcAmount > 0 && vcVendor && (
                  <div className="td-cell-sub">
                    {vcVendor} on this job: <strong>{signedMoneyDec(vcVendorNet)}</strong> → <strong>{signedMoneyDec(toCents(vcVendorNet - vcAmount))}</strong> · Margin <strong>{money(margin)}</strong> → <strong>{money(vcMarginAfter)}</strong>
                  </div>
                )}
                {vcAmount > 0 && vcVendor && vcAmount > vcVendorNet + 0.005 && (
                  <div className="td-overage-hint">
                    <AlertTriangle size={13} />
                    <span>That's more than the {moneyDec(vcVendorNet)} booked with {vcVendor} on this job. Check the amount and the job.</span>
                  </div>
                )}
                {vcBill && vcAmount > vcBillLeft + 0.005 && (
                  <div className="td-overage-hint">
                    <AlertTriangle size={13} />
                    <span>That's more than the {moneyDec(vcBillLeft)} left on that bill.</span>
                  </div>
                )}
                {vcForm.settlement === "on_account" && (
                  <div className="td-cell-sub">When {vcVendor || "the vendor"} applies this credit to a later invoice, log that bill at its full amount — logging it net counts the credit twice.</div>
                )}
                {vcTried && !vcValid && (
                  <div className="td-overage-hint" id={"vc-missing-" + job.id} role="alert">
                    <AlertTriangle size={13} aria-hidden="true" />
                    <span>To apply this credit, add {listJoin(vcMissing.map((m) => m[0]))}.</span>
                  </div>
                )}
                <div className="td-payment-btns">
                  <button className="td-btn td-btn-sm td-credit-btn td-credit-btn-solid" onClick={submitVendorCredit}
                    aria-describedby={vcTried && !vcValid ? "vc-missing-" + job.id : undefined}>
                    <Check size={13} /> Apply vendor credit
                  </button>
                  <button className="td-btn td-btn-sm" onClick={() => { setVcOpen(false); setVcTried(false); setVcForm(blankVc()); }}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        </div>
        </>)}

        <JobNotes job={job} showToast={showToast} />
      </div>
    </Modal>
  );
}

/**
 * Finalize GP — the moment the office declares a job's gross profit final.
 *
 * Finalizing always records the snapshot. Whether it also emails is a separate
 * question answered in the database, and it goes out in two cases: the gross
 * profit came in under the threshold in email_config, or the figure moved
 * since the last finalization. A healthy job is finalized silently, but once a
 * number has been stated, any correction to it is stated too.
 *
 * Margin is otherwise a live calculation that moves every time a vendor bill
 * is entered, so there is no natural instant at which it is "the" number.
 * This button creates one: it freezes the figure, records who froze it and
 * when, and emails it out. A bill that arrives afterwards does not rewrite
 * history — it shows up as drift against the frozen figure, and re-finalizing
 * sends a clearly marked revision rather than quietly replacing the first.
 *
 * Office-only, like every other money control on this card. finalize_job_gp()
 * checks is_admin() in Postgres; this only decides what gets drawn.
 */
/* ---- Mark lost / Reopen ---------------------------------------------------
   Lost lives in ghl_status. Admins change it here through job_set_lost, which
   locks the status (so the GHL sweep/webhook leave it alone), logs the change,
   and queues the same status onto the GHL opportunity. Before asking, it pulls
   what is at stake: money on the job, and whether the 2026 Sales Log agrees. */
function JobLostControl({ ctx, job }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const dead = deadStatus(job);

  if (!ctx.isAdmin) return dead ? <span className="td-linked-lost td-lost-chip">{dead}</span> : null;

  const run = async (lost) => {
    setBusy(true); setErr(""); setMsg("");
    try {
      const pv = await repo.jobStatusPreview(job.id);
      const ref = jobRef(job) + " · " + job.customerName;
      const lines = [];
      if (lost) {
        lines.push("Mark " + ref + " as LOST?");
        lines.push("It drops out of Booked, the Monthly scorecard and Balances owed.");
        const money_ = [];
        if (Number(pv.collected)) money_.push("  • " + money(pv.collected) + " collected (" + pv.payment_count + " payment" + (pv.payment_count === 1 ? "" : "s") + ")");
        if (Number(pv.vendor_total)) money_.push("  • " + money(pv.vendor_total) + " in vendor costs (" + pv.vendor_count + ")");
        if (Number(pv.credit_total)) money_.push("  • " + money(pv.credit_total) + " in client credits (" + pv.credit_count + ")");
        if (Number(pv.vendor_credit_total)) money_.push("  • " + money(pv.vendor_credit_total) + " in vendor credits (" + pv.vendor_credit_count + ")");
        if (money_.length) {
          lines.push("⚠ This job has money recorded:\n" + money_.join("\n") +
            "\nThat money stays in Ledger › Payment reports (tagged Lost) but will not be in Balances owed. " +
            "If a deposit was refunded or moved to another job, record that too.");
        }
        if (pv.sales_live) lines.push("The 2026 Sales Log still lists this sale as active. Mark it cancelled on the Sales tab so the two agree.");
      } else {
        const back = LIVE_STATUSES[pv.restore_status] || pv.restore_status;
        lines.push("Reopen " + ref + "?");
        lines.push("It goes back to " + back + " and counts again in Booked, the Monthly scorecard and Balances owed.");
        if (pv.sales_cancelled) {
          lines.push("⚠ The 2026 Sales Log marks this sale CANCELLED. The next sheet sync will mark the job lost again unless the Sales tab is changed first.");
        }
      }
      lines.push(pv.has_opportunity
        ? "GoHighLevel's opportunity will be set to " + (lost ? "Lost" : (LIVE_STATUSES[pv.restore_status] || pv.restore_status)) + " as well."
        : "No GHL opportunity is linked, so nothing is sent to GoHighLevel.");
      if (!confirm(lines.join("\n\n"))) return;

      const res = await repo.setJobLost(job.id, lost);
      await ctx.reload();
      if (res && res.changed === false) setMsg("Already " + (DEAD_STATUSES[res.ghl_status] || LIVE_STATUSES[res.ghl_status] || res.ghl_status) + " — nothing changed.");
      else if (res && res.ghl_queued && !res.ghl_kicked) setMsg("Saved. The GHL update is queued and will go out on the next send.");
      else setMsg("");
    } catch (e) {
      setErr(e && e.message ? e.message : "That change was refused.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {dead && <span className="td-linked-lost td-lost-chip">{dead}</span>}
      <button type="button" className={cls("td-hold-toggle", dead ? "td-reopen-toggle" : "td-lost-toggle")}
        disabled={busy} onClick={() => run(!dead)}
        title={dead ? "Put this job back in play" : "The sale fell through: take it out of Booked, the Scorecard and Balances owed"}>
        {dead ? <><RefreshCw size={13} /> {busy ? "Reopening…" : "Reopen"}</> : <><X size={13} /> {busy ? "Saving…" : "Mark lost"}</>}
      </button>
      {msg && <span className="td-cell-sub">{msg}</span>}
      {err && <span className="td-text-red td-cell-sub">{err}</span>}
    </>
  );
}

function JobGpFinalize({ ctx, job, liveMargin, drifted }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState("");
  const fin = job.finalization || null;

  const run = async () => {
    if (busy) return;
    const again = Boolean(fin);
    if (!confirm(
      again
        ? "Re-finalize " + jobRef(job) + " at " + money(liveMargin) + "?\n\n" +
          "The gross profit on record becomes " + money(liveMargin) + ", was " + money(fin.margin) + "."
        : "Finalize " + jobRef(job) + " at a gross profit of " + money(liveMargin) + "?\n\n" +
          "This freezes the figure. Costs entered later will show as drift against it rather " +
          "than changing it."
    )) return;

    setBusy(true); setErr(""); setSent("");
    try {
      const res = await repo.finalizeGp(job.id);
      const to = (res && res.recipients) || [];
      if (res && res.queued) {
        const why = res.reason === "gp_changed"
          ? "the figure changed"
          : "gross profit is under " + Math.round(Number(res.threshold_margin_pct || 0) * 100) + "%";
        setSent("Finalized. Emailed to " + to.join(", ") + " — " + why + ".");
      } else if (res && !res.reason) {
        // Not a failure, and worth saying out loud: silence here is the
        // feature, not a send that went missing.
        const t = Math.round(Number(res.threshold_margin_pct || 0) * 100);
        setSent("Finalized. No email — gross profit is at or above " + t + "% and nothing changed.");
      } else {
        setSent("Finalized, but no active recipient is configured — nothing was emailed.");
      }
      await ctx.reload();
    } catch (e) {
      setErr(e && e.message ? e.message : "The finalization was refused.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="td-gp-final">
      <div className="td-gp-final-main">
        {fin ? (
          <>
            <span className="td-gp-badge"><Lock size={11} /> Final GP {money(fin.margin)}</span>
            <span className="td-gp-when">
              finalized {fmtDate(fin.finalizedAt)}{fin.seq > 1 ? " · revision " + fin.seq : ""}
            </span>
          </>
        ) : (
          <span className="td-gp-when">
            Gross profit is still live — it moves with every cost entered. Finalizing freezes
            it, and emails ownership if it comes in thin or if a frozen figure later changes.
          </span>
        )}
        {drifted && (
          <span className="td-gp-drift-note">
            <AlertTriangle size={11} /> costs have changed since — now {money(liveMargin)}
          </span>
        )}
      </div>
      <button type="button" className={cls("td-btn", "td-btn-sm", !fin && "td-btn-primary")}
        onClick={run} disabled={busy}>
        {busy ? <RefreshCw size={13} className="td-spin" /> : <Send size={13} />}
        {fin ? " Re-finalize GP" : " Finalize GP"}
      </button>
      {(err || sent) && (
        <div className={cls("td-gp-msg", err && "td-gp-msg-err")}>{err || sent}</div>
      )}
    </div>
  );
}

/**
 * What a project manager sees where the editable fields sit for everyone else.
 *
 * The contract amount is here on purpose — knowing what the job is worth is
 * part of running it. Everything else on this card that is money (what has
 * been received, what the vendors are owed, the margin) is not shown to them
 * at all, and is not sent to the browser in the first place.
 */
function ReadOnlyDealFields({ job }) {
  const stage = STAGES.find((s) => s.key === job.stage);
  const trade = TRADES[job.trade];
  return (
    <div className="td-deal-fields td-deal-ro">
      <div className="td-deal-field">
        <span className="td-field-label">Stage</span>
        <span className="td-deal-ro-value">{stage ? stage.label : job.stage}</span>
      </div>
      <div className="td-deal-field">
        <span className="td-field-label">Project type</span>
        <span className="td-deal-ro-value">{trade ? trade.label : job.trade}</span>
      </div>
      <div className="td-deal-field td-deal-field-amount">
        <span className="td-field-label">Contract amount</span>
        <span className="td-deal-ro-value">{money(job.contractAmount)}</span>
      </div>
      <div className="td-deal-field">
        <span className="td-field-label">Contract signed</span>
        <span className="td-deal-ro-value">{job.contractSignedDate ? fmtDateNum(job.contractSignedDate) : "—"}</span>
      </div>
      <div className="td-deal-field">
        <span className="td-field-label">Materials ordered</span>
        <span className="td-deal-ro-value">{job.materialsOrderedDate ? fmtDateNum(job.materialsOrderedDate) : "—"}</span>
      </div>
      <div className="td-deal-field">
        <span className="td-field-label">Completed</span>
        <span className="td-deal-ro-value">{job.completedDate ? fmtDateNum(job.completedDate) : "—"}</span>
      </div>
    </div>
  );
}

/* =========================================================================
   ASSIGNMENTS — who is on this job, and when
   -------------------------------------------------------------------------
   One section per role from the registry. Each is a list rather than a single
   value: two installers in different weeks, or a second trade back for a punch
   list, is ordinary rather than exceptional.

   Roles the registry marks `scheduled` carry a date range and reach the
   calendar. The project manager does not — owning a job is not a booking.
   ========================================================================= */

function JobAssignments({ ctx, job }) {
  return (
    <div className="td-assign">
      {assigneeRoleKeys().map((roleKey) => (
        <AssignmentRole key={roleKey} ctx={ctx} job={job} roleKey={roleKey} />
      ))}
    </div>
  );
}

function AssignmentRole({ ctx, job, roleKey }) {
  const { assignees, assigneeById, addAssignment, updateAssignment, removeAssignment } = ctx;
  // The office puts anyone on a job. A project manager books and removes crews
  // (installers, service) on the jobs they manage, but not the PM role itself,
  // and can always move the dates of a crew already booked.
  const canManage = ctx.isAdmin || (roleKey !== "project_manager" && ctx.canBookCrew(job));
  const role = assigneeRole(roleKey);
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);

  const rows = (job.assignments || []).filter((a) => a.role === roleKey);
  // Retired people stay resolvable for rows they are already on, but they are
  // not offered for new ones.
  const options = assignees.filter((a) => a.role === roleKey && a.active);

  const writingIn = pick === "__new";
  const canAdd = writingIn ? Boolean(newName.trim()) : Boolean(pick);

  const submit = async () => {
    if (!canAdd || busy) return;
    setBusy(true);
    await addAssignment({
      jobId: job.id,
      role: roleKey,
      assigneeId: writingIn ? null : pick,
      name: writingIn ? newName : "",
      startDate: role.scheduled ? (start || null) : null,
      endDate: role.scheduled ? (end || null) : null,
    });
    setBusy(false);
    setPick("");
    setNewName("");
    setStart("");
    setEnd("");
  };

  return (
    <div className="td-assign-role">
      <div className="td-assign-role-head">
        <span className="td-field-label">{role.label}</span>
        {!role.scheduled && <span className="td-assign-note">no dates — not on the calendar</span>}
      </div>

      {rows.length === 0 ? (
        <div className="td-muted-line">Nobody assigned.</div>
      ) : (
        rows.map((a) => (
          <AssignmentRow key={a.id} a={a} person={assigneeById.get(a.assigneeId)}
            scheduled={role.scheduled} canManage={canManage}
            onChange={(patch) => updateAssignment(job.id, a.id, patch)}
            onRemove={() => {
              const who = (assigneeById.get(a.assigneeId) || {}).name || "this person";
              if (confirm("Take " + who + " off " + jobRef(job) + "?")) removeAssignment(job.id, a.id);
            }} />
        ))
      )}

      {canManage && (
      <div className="td-assign-add">
        <select className="td-select" value={pick}
          onChange={(e) => { setPick(e.target.value); if (e.target.value !== "__new") setNewName(""); }}>
          <option value="">Assign {role.label.toLowerCase()}…</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          {/* A write-in is saved as a person, so it is in this list next time —
              which is the only way a dropdown stays useful without someone
              having to maintain it. */}
          <option value="__new">+ Add a new name…</option>
        </select>
        {writingIn && (
          <input className="td-input" placeholder="Name" value={newName} autoFocus
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
        )}
        {role.scheduled && (
          <>
            <input className="td-input td-assign-date" type="date" value={start} title="Start"
              onChange={(e) => setStart(e.target.value)} />
            <span className="td-assign-dash">–</span>
            <input className="td-input td-assign-date" type="date" value={end} title="End"
              min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
          </>
        )}
        <button className="td-btn td-btn-sm" onClick={submit} disabled={!canAdd || busy}>
          {busy ? <RefreshCw size={13} className="td-spin" /> : <UserPlus size={13} />} Add
        </button>
      </div>
      )}
    </div>
  );
}

/**
 * One assigned person. The dates read as mm/dd/yy and only turn into pickers
 * when clicked — two date inputs sitting open on every row turned a job with
 * four people on it into a wall of grey boxes.
 */
function AssignmentRow({ a, person, scheduled, canManage, onChange, onRemove }) {
  const [editing, setEditing] = useState(false);
  const label = fmtDateRange(a.startDate, a.endDate);
  const color = (person && person.color) || "#4A6070";

  return (
    <div className="td-assign-row">
      <span className="td-assign-chip" style={{ background: color, color: textOn(color) }}>
        {person ? person.name : "Unknown person"}
        {person && person.active === false && <span className="td-assign-retired" title="No longer on the list">·</span>}
      </span>

      {scheduled && (editing ? (
        <>
          <input className="td-input td-assign-date" type="date" value={a.startDate || ""} autoFocus
            onChange={(e) => onChange({ startDate: e.target.value || null })} />
          <span className="td-assign-dash">–</span>
          <input className="td-input td-assign-date" type="date" value={a.endDate || ""}
            min={a.startDate || undefined}
            onChange={(e) => onChange({ endDate: e.target.value || null })} />
          <button className="td-btn td-btn-sm td-btn-ghost" onClick={() => setEditing(false)}>Done</button>
        </>
      ) : (
        <button className={cls("td-assign-dates", !label && "td-assign-dates-empty")}
          onClick={() => setEditing(true)}
          title="Click to set the date range">
          <CalendarIcon size={12} /> {label || "Set dates"}
        </button>
      ))}

      <div style={{ flex: 1 }} />
      {canManage && <IconBtn icon={Trash2} danger title="Remove from this job" onClick={onRemove} />}
    </div>
  );
}

/* =========================================================================
   VENDORS
   ========================================================================= */

function VendorsView({ ctx }) {
  const { vendors, vendorSpend, setShowVendorForm, deleteVendor, search } = ctx;
  const filtered = vendors.filter((v) => !search || v.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="td-view">
      <div className="td-toolbar">
        <div />
        <button className="td-btn td-btn-primary" onClick={() => setShowVendorForm(true)}><Plus size={15} /> Add vendor</button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={Truck} title="No vendors yet" sub="Add the material suppliers and subcontractors you pay on jobs." />
      ) : (
        <div className="td-table-wrap">
          <table className="td-table">
            <thead><tr><th>Vendor</th><th>Category</th><th># of Contracts</th><th>Total Paid</th><th>Total Owed</th><th>Credits</th><th>Net cost</th><th></th></tr></thead>
            <tbody>
              {filtered.map((v) => {
                const spend = vendorSpend[v.name] || { paid: 0, pending: 0, owed: 0, credits: 0, onAccount: 0, refund: 0, jobCount: 0 };
                return (
                  <tr key={v.id} className="td-table-row" onClick={() => setShowVendorForm(v)}>
                    <td className="td-cell-name">{v.name}</td>
                    <td className="td-cell-sub">{v.category}</td>
                    {/* Jobs this vendor has a logged payment on — a vendor in the
                        directory with nothing booked against them yet reads 0. */}
                    <td>{spend.jobCount}</td>
                    <td>{money(spend.paid)}</td>
                    {/* Owed is unpaid bills less the open-bill credits taken against them. */}
                    <td className={spend.owed > 0.005 ? "td-text-red" : "td-cell-sub"}>{spend.owed > 0.005 ? money(spend.owed) : "—"}</td>
                    <td>
                      {spend.credits > 0 ? <span className="td-credit-text">{creditMoney(spend.credits)}</span> : <span className="td-cell-sub">—</span>}
                      {(spend.onAccount > 0 || spend.refund > 0) && (
                        <div className="td-cell-sub">
                          {[spend.onAccount > 0 ? money(spend.onAccount) + " on account" : null,
                            spend.refund > 0 ? money(spend.refund) + " refund" : null].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    {/* Bills (paid + pending) less every credit from this vendor. */}
                    <td>{money(spend.paid + spend.pending - spend.credits)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button className="td-iconbtn td-iconbtn-danger" onClick={() => { if (confirm("Remove " + v.name + " from your vendor directory? Past payments logged on jobs stay untouched.")) deleteVendor(v.id); }} aria-label="Delete vendor"><Trash2 size={13} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function VendorFormModal({ initial, onClose, onSave }) {
  const [form, setForm] = useState(initial || { name: "", category: VENDOR_CATEGORIES[0], phone: "", email: "", notes: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const valid = form.name.trim();

  return (
    <Modal title={initial ? "Edit vendor" : "New vendor"} onClose={onClose}
      footer={<>
        <button className="td-btn" onClick={onClose}>Cancel</button>
        <button className="td-btn td-btn-primary" disabled={!valid} onClick={() => valid && onSave(form)}>Save vendor</button>
      </>}>
      <div className="td-form-grid">
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="Vendor / company name"><input className="td-input" value={form.name} onChange={set("name")} placeholder="Ridgeline Roofing Supply" /></Field>
        </div>
        <Field label="Category">
          <select className="td-select td-select-full" value={form.category} onChange={set("category")}>
            {VENDOR_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Phone"><input className="td-input" value={form.phone} onChange={set("phone")} placeholder="412-555-0100" /></Field>
        <Field label="Email"><input className="td-input" value={form.email} onChange={set("email")} placeholder="orders@vendor.example" /></Field>
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="Notes"><textarea className="td-textarea" rows={2} value={form.notes} onChange={set("notes")} placeholder="Lead times, account number, terms…" /></Field>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Ageing status for one job: how long each clock has been running, which rules
 * have tripped, and — the part the office actually needs — a prompt for any
 * date that is missing while its rule could still apply. An undated job is not
 * a job that is on time; it is a job nobody is measuring.
 */
function JobAgeStatus({ job }) {
  const tripped = ageFlags(job);
  const gaps = ageDateGaps(job);
  const scheduled = stageIndex(job.stage) >= stageIndex("scheduled");
  const counters = ageRuleKeys()
    .map((k) => ({ key: k, ...AGE_RULES[k] }))
    .map((r) => ({ ...r, weeksElapsed: weeksSince(job[r.field]) }))
    .filter((r) => r.weeksElapsed !== null);

  if (!counters.length && !gaps.length) return null;

  return (
    <div className={cls("td-age-panel", tripped.length && "td-age-panel-hot")}>
      {counters.map((r) => {
        const hit = tripped.find((t) => t.key === r.key);
        return (
          <div key={r.key} className="td-age-item">
            <span className="td-field-label">
              {r.field === "materialsOrderedDate" ? "Since materials ordered" : "Since contract signed"}
            </span>
            <strong className={hit ? "td-text-red" : undefined}>
              {hit && <span className="td-age-emoji">{r.emoji} </span>}
              {r.weeksElapsed}w
            </strong>
            <span className="td-cell-sub">
              {hit ? "past the " + r.weeks + "w mark"
                   : scheduled ? "clock stopped at Scheduled"
                   : r.weeks - r.weeksElapsed + "w before it flags"}
            </span>
          </div>
        );
      })}
      {gaps.map((r) => (
        <div key={r.key} className="td-age-gap">
          <AlertTriangle size={13} /> <span>{r.prompt}</span>
        </div>
      ))}
    </div>
  );
}

/* =========================================================================
   REPORTS — transaction reporting
   -------------------------------------------------------------------------
   The dashboard below answers "where do we stand right now". This part answers
   "what happened between these two dates", which is a different question and
   needs a different shape: every payment row is a fact with a date, and the
   report is a filter plus a grouping over those facts.

   Both ledgers are folded into one row type so a single filter, a single
   grouping and a single export can serve client money in and vendor money out.
   ========================================================================= */

/**
 * One parser for every date the reports touch, because they arrive in two
 * shapes and the difference is not cosmetic:
 *
 *   "2026-09-07"                 a date input. Parsed bare it is read as UTC,
 *                                which in every US timezone lands on the 6th —
 *                                so a payment on the 1st would fall into the
 *                                previous month's report. Pinned to LOCAL
 *                                midnight instead.
 *   "2026-09-07T14:23:00.000Z"   a stored payment timestamp. Already absolute;
 *                                hand it to Date untouched.
 *
 * Returns null rather than an Invalid Date, so a bad value is something callers
 * must handle instead of a RangeError thrown deep inside a render.
 */
const parseDate = (v) => {
  if (v === null || v === undefined || v === "") return null;
  let d;
  if (v instanceof Date) d = new Date(v.getTime());
  else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) d = new Date(v + "T00:00:00");
  else d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

const dayStart = (v) => { const d = parseDate(v); if (!d) return null; d.setHours(0, 0, 0, 0); return d; };
const dayEnd = (v) => { const d = dayStart(v); if (!d) return null; d.setHours(23, 59, 59, 999); return d; };
const isoDay = (v) => {
  const d = parseDate(v);
  if (!d) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const addDaysTo = (v, n) => { const d = parseDate(v); if (!d) return null; d.setDate(d.getDate() + n); return d; };

/** Monday-start weeks: the office thinks in work weeks, not Sunday weeks. */
const startOfWeek = (v) => {
  const d = dayStart(v);
  if (!d) return null;
  return addDaysTo(d, -((d.getDay() + 6) % 7));
};
const startOfMonth = (v) => { const d = dayStart(v); if (!d) return null; d.setDate(1); return d; };
const startOfQuarter = (v) => {
  const d = startOfMonth(v);
  if (!d) return null;
  d.setMonth(Math.floor(d.getMonth() / 3) * 3);
  return d;
};
const startOfYear = (v) => { const d = startOfMonth(v); if (!d) return null; d.setMonth(0); return d; };

/** Named ranges. Each returns [from, to] as date-only strings. */
const DATE_PRESETS = {
  this_week:    { label: "This week",     range: () => [startOfWeek(new Date()), new Date()] },
  last_week:    { label: "Last week",     range: () => { const s = addDaysTo(startOfWeek(new Date()), -7); return [s, addDaysTo(s, 6)]; } },
  this_month:   { label: "This month",    range: () => [startOfMonth(new Date()), new Date()] },
  last_month:   { label: "Last month",    range: () => { const s = startOfMonth(new Date()); s.setMonth(s.getMonth() - 1); const e = startOfMonth(new Date()); return [s, addDaysTo(e, -1)]; } },
  last_30:      { label: "Last 30 days",  range: () => [addDaysTo(new Date(), -29), new Date()] },
  last_90:      { label: "Last 90 days",  range: () => [addDaysTo(new Date(), -89), new Date()] },
  this_quarter: { label: "This quarter",  range: () => [startOfQuarter(new Date()), new Date()] },
  ytd:          { label: "Year to date",  range: () => [startOfYear(new Date()), new Date()] },
  last_year:    { label: "Last year",     range: () => { const s = startOfYear(new Date()); s.setFullYear(s.getFullYear() - 1); const e = startOfYear(new Date()); return [s, addDaysTo(e, -1)]; } },
  all:          { label: "All time",      range: () => [new Date(2000, 0, 1), new Date()] },
  custom:       { label: "Custom range…", range: null },
};

/**
 * Every key function receives the row's already-parsed Date as `when`, so the
 * grouping pass never re-parses and never meets a bad value — rows without a
 * usable date are dropped when the ledger is flattened, not here.
 */
const GROUPINGS = {
  none:    { label: "No grouping", key: () => "All" },
  day:     { label: "By day",      key: (when) => isoDay(dayStart(when)) },
  week:    { label: "By week",     key: (when) => isoDay(startOfWeek(when)) },
  month:   { label: "By month",    key: (when) => isoDay(startOfMonth(when)) },
  quarter: { label: "By quarter",  key: (when) => isoDay(startOfQuarter(when)) },
  year:    { label: "By year",     key: (when) => isoDay(startOfYear(when)) },
  type:    { label: "By payment type", key: (when, r) => r.typeLabel },
  method:  { label: "By method",   key: (when, r) => r.method || "—" },
  trade:   { label: "By trade",    key: (when, r) => r.tradeLabel },
  customer:{ label: "By customer", key: (when, r) => r.customer || "—" },
  vendor:  { label: "By vendor",   key: (when, r) => r.vendor || "—" },
};

/** How a group key reads once grouped — "2026-09-07" means little on its own. */
function groupLabel(groupBy, key) {
  const d = dayStart(key);
  if (!d) return key || "—";
  if (groupBy === "week") return "Week of " + d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  if (groupBy === "month") return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  if (groupBy === "quarter") return "Q" + (Math.floor(d.getMonth() / 3) + 1) + " " + d.getFullYear();
  if (groupBy === "year") return String(d.getFullYear());
  if (groupBy === "day") return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return key;
}

/**
 * Flatten the ledgers into one list of comparable rows. Direction is what
 * keeps them straight: client payments are money in, vendor costs money out,
 * and client credits are "credit" — money taken off what a client owes. A
 * credit is not cash, so it never feeds Money in, Money out or Net; it is
 * totalled on its own as Credits applied.
 *
 * The date is parsed ONCE here, into `when`. A payment whose date will not
 * parse is counted and left out rather than carried forward — a date-less row
 * cannot belong to any period, and letting one reach the grouping pass is what
 * turned this whole page blank on 2026-09-23.
 */
function buildLedgerRows(jobs) {
  const rows = [];
  let undated = 0;
  const push = (row) => {
    const when = parseDate(row.date);
    if (!when) { undated += 1; return; }
    rows.push({ ...row, when });
  };
  jobs.forEach((j) => {
    // Read from the job as it is now, so a Reopen clears the tag by itself.
    const dead = deadStatus(j);
    const jobStatusKey = dead ? j.ghlStatus : "live";
    const jobStatusLabel = dead || "Live";
    const tradeLabel = TRADES[j.trade] ? TRADES[j.trade].label : (j.trade || "—");
    const stageLabel = (STAGES.find((s) => s.key === j.stage) || {}).label || j.stage;
    (j.clientPayments || []).forEach((p) => push({
      id: p.id, direction: "in", ledger: "Client payment",
      date: p.date, amount: Number(p.amount || 0),
      typeKey: p.paymentType || null, typeLabel: paymentTypeLabel(p.paymentType),
      method: p.method || "", vendor: "", category: "", status: "received",
      jobNumber: j.number, projectRef: j.ghlProjectDisplayId || "",
      customer: j.customerName, address: j.customerAddress || "",
      tradeKey: j.trade, tradeLabel, stageKey: j.stage, stageLabel, jobStatusKey, jobStatusLabel,
      fromCrm: Boolean(p.sourceRef), note: (p.note || "").replace(/^ADDED BY GHL — ?/, ""),
    }));
    (j.vendorPayments || []).forEach((p) => push({
      id: p.id, direction: "out", ledger: "Vendor cost",
      date: p.date, amount: Number(p.amount || 0),
      typeKey: null, typeLabel: p.category || "—",
      method: "", vendor: p.vendorName || "", category: p.category || "",
      status: p.status || "pending",
      jobNumber: j.number, projectRef: j.ghlProjectDisplayId || "",
      customer: j.customerName, address: j.customerAddress || "",
      tradeKey: j.trade, tradeLabel, stageKey: j.stage, stageLabel, jobStatusKey, jobStatusLabel,
      fromCrm: false, note: p.note || "",
    }));
    // Vendor credits: money a vendor took back off this job's cost. Not cash
    // (refund checks included, by decision) — totalled on their own line.
    (j.vendorCredits || []).forEach((c) => push({
      id: c.id, direction: "vcredit", ledger: "Vendor credit",
      date: c.date, amount: Number(c.amount || 0),
      typeKey: null, typeLabel: "Vendor credit",
      method: "", vendor: c.vendorName || "", category: "", status: settlementLabel(c.settlement),
      jobNumber: j.number, projectRef: j.ghlProjectDisplayId || "",
      customer: j.customerName, address: j.customerAddress || "",
      tradeKey: j.trade, tradeLabel, stageKey: j.stage, stageLabel, jobStatusKey, jobStatusLabel,
      fromCrm: false, note: c.reason || "",
    }));
    (j.clientCredits || []).forEach((c) => push({
      id: c.id, direction: "credit", ledger: "Client credit",
      date: c.date, amount: Number(c.amount || 0),
      typeKey: null, typeLabel: "Client credit",
      method: "", vendor: "", category: "", status: "applied",
      jobNumber: j.number, projectRef: j.ghlProjectDisplayId || "",
      customer: j.customerName, address: j.customerAddress || "",
      tradeKey: j.trade, tradeLabel, stageKey: j.stage, stageLabel, jobStatusKey, jobStatusLabel,
      fromCrm: false, note: c.reason || "",
    }));
  });
  return { rows, undated };
}

/* ---- export ---------------------------------------------------------- */

const EXPORT_COLUMNS = [
  { key: "date",       header: "Date",          money: false },
  { key: "ledger",     header: "Ledger",        money: false },
  { key: "typeLabel",  header: "Type",          money: false },
  { key: "amount",     header: "Amount",        money: true },
  { key: "method",     header: "Method",        money: false },
  { key: "vendor",     header: "Vendor",        money: false },
  { key: "status",     header: "Status",        money: false },
  { key: "jobNumber",  header: "Job #",         money: false },
  { key: "projectRef", header: "Project #",     money: false },
  { key: "customer",   header: "Customer",      money: false },
  { key: "address",    header: "Address",       money: false },
  { key: "tradeLabel", header: "Trade",         money: false },
  { key: "stageLabel", header: "Stage",         money: false },
  { key: "jobStatusLabel", header: "Job status", money: false },
  { key: "note",       header: "Note",          money: false },
];

const exportValue = (r, col) => (col.key === "date" ? isoDay(r.date) : (r[col.key] ?? ""));

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  // Revoked on the next tick: Safari cancels the download if the URL dies first.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv(rows, filename) {
  // Excel reads a leading = + - @ as a formula, so a note starting with one is
  // an injection risk in someone else's spreadsheet. Prefix with a quote.
  const cell = (v) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [EXPORT_COLUMNS.map((c) => cell(c.header)).join(",")];
  rows.forEach((r) => lines.push(EXPORT_COLUMNS.map((c) => cell(exportValue(r, c))).join(",")));
  // BOM so Excel opens UTF-8 correctly on Windows.
  downloadBlob(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" }), filename);
}

/**
 * Loaded on demand. The sheet writer is far larger than the rest of the app,
 * and most sessions never export — so it stays out of the main bundle.
 */
async function exportXlsx(rows, filename, summary) {
  const XLSX = await import("xlsx");
  const aoa = [EXPORT_COLUMNS.map((c) => c.header)];
  rows.forEach((r) => aoa.push(EXPORT_COLUMNS.map((c) => {
    const v = exportValue(r, c);
    return c.money ? Number(v || 0) : v;
  })));
  // Totals per ledger, so each figure in the sheet matches one on screen.
  // Adding payments, costs and credits into a single sum would mean nothing.
  const sumOf = (dir) => rows.filter((r) => r.direction === dir).reduce((s, r) => s + Number(r.amount || 0), 0);
  aoa.push([]);
  if (rows.some((r) => r.direction === "in")) aoa.push(["TOTAL MONEY IN", "", "", sumOf("in")]);
  if (rows.some((r) => r.direction === "out")) aoa.push(["TOTAL MONEY OUT", "", "", sumOf("out")]);
  if (rows.some((r) => r.direction === "credit")) aoa.push(["TOTAL CLIENT CREDITS APPLIED", "", "", sumOf("credit")]);
  if (rows.some((r) => r.direction === "vcredit")) aoa.push(["TOTAL VENDOR CREDITS", "", "", sumOf("vcredit")]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const amountCol = EXPORT_COLUMNS.findIndex((c) => c.money);
  for (let i = 1; i < aoa.length; i++) {
    const ref = XLSX.utils.encode_cell({ r: i, c: amountCol });
    if (ws[ref] && typeof ws[ref].v === "number") ws[ref].z = '"$"#,##0.00';
  }
  ws["!cols"] = EXPORT_COLUMNS.map((c) => ({ wch: c.key === "address" || c.key === "note" ? 28 : c.key === "customer" ? 22 : 13 }));
  ws["!freeze"] = { xSplit: 0, ySplit: 1 };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Transactions");

  if (summary && summary.length) {
    const sAoa = [["Group", "Count", "Money in", "Money out", "Net (cash)", "Client credits", "Vendor credits"]];
    summary.forEach((g) => sAoa.push([g.label, g.count, g.moneyIn, g.moneyOut, g.net, g.credits, g.vcredits]));
    const sws = XLSX.utils.aoa_to_sheet(sAoa);
    for (let i = 1; i < sAoa.length; i++) {
      [2, 3, 4, 5, 6].forEach((c) => {
        const ref = XLSX.utils.encode_cell({ r: i, c });
        if (sws[ref] && typeof sws[ref].v === "number") sws[ref].z = '"$"#,##0.00';
      });
    }
    sws["!cols"] = [{ wch: 26 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 15 }, { wch: 15 }];
    XLSX.utils.book_append_sheet(wb, sws, "Summary");
  }

  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

/* =========================================================================
   REPORTS — named reports for ownership
   =========================================================================
   Each named report answers one question the same way every time. The query
   tool (TransactionReport) lives on the Ledger page instead. Every figure is
   computed in the database by an admin-only function, so the definitions sit
   in one place (see the comment on each function) and the browser never sees
   the underlying money tables in bulk. */

/* =========================================================================
   SNAPSHOT + REPORTS — TradeDesk records only
   =========================================================================
   Every figure on these two pages comes from what is entered in TradeDesk:
   jobs (contract, signed date, Completed date, stage, marker), client payments
   and credits, vendor payments and credits. The Sales Log and Completion Log
   sheets are not read here; they are only used to correct TradeDesk records.

   Snapshot = the headline figures, each a button into the report behind it.
   Reports  = a short list of plain questions; each opens one simple report.
   Ledger   = the payment query tool for digging (unchanged). */

const RP_PERIODS = [
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "this_quarter", label: "This quarter" },
  { key: "ytd", label: "This year" },
  { key: "last_year", label: "Last year" },
  { key: "last12", label: "Last 12 months" },
  { key: "custom", label: "Custom dates" },
];
const RP_COMPARE = [
  { key: "", label: "No comparison" },
  { key: "prev", label: "Previous period" },
  { key: "year", label: "Same period last year" },
];

const rpYmd = (d) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
};
const rpDate = (ymd) => { const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
const rpFmt = (ymd) => (ymd ? rpDate(ymd).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const rpRangeText = (r) => rpFmt(r.from) + " – " + rpFmt(r.to);
const rpAsOf = (iso) => (iso ? "as of " + new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

/** A period key (plus custom dates) as an inclusive YYYY-MM-DD range. */
function rpRange(period, from, to) {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const today = rpYmd(now);
  switch (period) {
    case "this_month": return { from: rpYmd(new Date(y, m, 1)), to: today };
    case "last_month": return { from: rpYmd(new Date(y, m - 1, 1)), to: rpYmd(new Date(y, m, 0)) };
    case "this_quarter": return { from: rpYmd(new Date(y, Math.floor(m / 3) * 3, 1)), to: today };
    case "last_year": return { from: (y - 1) + "-01-01", to: (y - 1) + "-12-31" };
    case "last12": return { from: rpYmd(new Date(y, m - 11, 1)), to: today };
    case "custom": {
      const f = from || rpYmd(new Date(y, m, 1)), t = to || today;
      return f <= t ? { from: f, to: t } : { from: t, to: f };
    }
    default: return { from: y + "-01-01", to: today };
  }
}

/** The range to compare against: the same length just before, or a year back. */
function rpCompareRange(r, mode, period) {
  if (!mode) return null;
  const f = rpDate(r.from), t = rpDate(r.to);
  // "Previous period" for a calendar year means the year before.
  if (mode === "year" || period === "ytd" || period === "last_year") {
    const back = (d) => { const x = new Date(d); x.setFullYear(x.getFullYear() - 1); return x; };
    return { from: rpYmd(back(f)), to: rpYmd(back(t)) };
  }
  // Month-aligned ranges step back whole months (Oct 1–25 before Nov 1–25);
  // anything else steps back the same number of days.
  if (f.getDate() === 1) {
    const months = (t.getFullYear() - f.getFullYear()) * 12 + t.getMonth() - f.getMonth() + 1;
    const pf = new Date(f.getFullYear(), f.getMonth() - months, 1);
    const lastOfMonth = new Date(t.getFullYear(), t.getMonth() - months + 1, 0);
    const pt = new Date(t.getFullYear(), t.getMonth() - months, Math.min(t.getDate(), lastOfMonth.getDate()));
    return { from: rpYmd(pf), to: rpYmd(pt) };
  }
  const days = Math.round((t - f) / 86400000) + 1;
  const pt = new Date(f); pt.setDate(pt.getDate() - 1);
  const pf = new Date(pt); pf.setDate(pf.getDate() - (days - 1));
  return { from: rpYmd(pf), to: rpYmd(pt) };
}

const rpInRange = (ymd, r) => Boolean(ymd) && ymd >= r.from && ymd <= r.to;
// Payments and credits are stored as instants; the office reads them as local days.
const rpDay = (iso) => (iso ? rpYmd(new Date(iso)) : null);
const rpIsLost = (j) => ["lost", "abandoned"].includes(j.ghlStatus);
const rpTypeLabel = (k) => (JOB_TYPES[k] ? JOB_TYPES[k].label : k || "—");
const rpTradeLabel = (k) => (TRADES[k] ? TRADES[k].label : k || "—");
const rpSum = (rows, f) => rows.reduce((s, r) => s + (Number(typeof f === "function" ? f(r) : r[f]) || 0), 0);
const rpPlural = (n, one, many) => n + " " + (n === 1 ? one : (many || one + "s"));

/* ---------- Figures computed from the jobs already loaded in the app ---------- */

/** Sold = contract amounts signed in the range on live jobs that are not on hold. */
function rpSales(jobs, r) {
  const rows = [], held = [];
  jobs.forEach((j) => {
    if (rpIsLost(j) || !rpInRange(j.contractSignedDate, r)) return;
    (j.flag === "on_hold" ? held : rows).push(j);
  });
  return { rows, held, total: rpSum(rows, "contractAmount") };
}

/** Cash collected = client payments dated in the range, on any job. */
function rpCash(jobs, r) {
  const rows = [];
  jobs.forEach((j) => (j.clientPayments || []).forEach((p) => {
    const day = rpDay(p.date);
    if (!rpInRange(day, r)) return;
    rows.push({ id: p.id, day, job_id: j.id, number: j.number, customer: j.customerName, job_type: j.jobType,
      method: p.method || "—", type: p.paymentType ? (PAYMENT_TYPES[p.paymentType] || {}).label || p.paymentType : "—",
      amount: Number(p.amount || 0), lost: rpIsLost(j) });
  }));
  rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return { rows, total: rpSum(rows, "amount") };
}

/** Client and vendor credits dated in the range. */
function rpCredits(jobs, r) {
  const rows = [];
  jobs.forEach((j) => {
    (j.clientCredits || []).forEach((c) => {
      const day = rpDay(c.date);
      if (rpInRange(day, r)) rows.push({ id: c.id, day, kind: "client", job_id: j.id, number: j.number, customer: j.customerName,
        party: "Client", settlement: "Off the balance due", reason: c.reason, amount: Number(c.amount || 0) });
    });
    (j.vendorCredits || []).forEach((c) => {
      const day = rpDay(c.date);
      if (rpInRange(day, r)) rows.push({ id: c.id, day, kind: "vendor", job_id: j.id, number: j.number, customer: j.customerName,
        party: c.vendorName || "Vendor", settlement: settlementLabel(c.settlement), reason: c.reason, amount: Number(c.amount || 0) });
    });
  });
  rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return {
    rows,
    client: rpSum(rows.filter((x) => x.kind === "client"), "amount"),
    vendor: rpSum(rows.filter((x) => x.kind === "vendor"), "amount"),
  };
}

/** Finished jobs with no Completed date: left out of Completed and gross profit until one is entered. */
const rpMissingCompleted = (jobs) => jobs.filter((j) => !rpIsLost(j) && needsCompletedDate(j));

/* ---------- Shared pieces ---------- */

/** Loads one report RPC; reloads when `deps` change or when refresh() is called. */
function useRpData(load, deps) {
  const [state, setState] = useState({ data: null, error: "", loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: "" }));
    Promise.resolve().then(load)
      .then((d) => { if (live) setState({ data: d, error: "", loading: false }); })
      .catch((e) => { if (live) setState({ data: null, error: e.message || String(e), loading: false }); });
    return () => { live = false; };
  }, [...deps, tick]);
  return { ...state, refresh: () => setTick((t) => t + 1) };
}

/** A headline figure that opens the report behind it. */
function RpStat({ label, value, foot, delta, accent, icon: Icon, onClick, title }) {
  const body = (
    <>
      <div className="td-ticket-stat-top">
        <span className="td-ticket-stat-label">{label}</span>
        {Icon && <Icon size={16} strokeWidth={2.2} />}
      </div>
      <div className="td-ticket-stat-value">{value}</div>
      {delta && <div className={cls("td-rp-delta", delta.tone && "td-rp-delta-" + delta.tone)}>{delta.text}</div>}
      {foot && <div className="td-ticket-stat-foot">{foot}</div>}
      {onClick && <div className="td-rp-open">See the list <ChevronRight size={12} /></div>}
    </>
  );
  return onClick ? (
    <button type="button" className="td-ticket-stat td-rp-stat" style={{ "--tc": accent }} onClick={onClick} title={title}>{body}</button>
  ) : (
    <div className="td-ticket-stat" style={{ "--tc": accent }}>{body}</div>
  );
}

/** "+12% vs Oct 1 – Oct 25 ($40,120)" — or nothing when not comparing. */
function rpDelta(cur, prev, cmpRange) {
  if (!cmpRange || prev === null || prev === undefined) return null;
  const diff = cur - prev;
  const tail = " vs " + rpRangeText(cmpRange) + " (" + money(prev) + ")";
  if (Math.abs(prev) < 0.5) return { text: (Math.abs(cur) < 0.5 ? "No change" : "Up from $0") + tail, tone: cur > 0.5 ? "up" : "" };
  const p = diff / Math.abs(prev);
  const arrow = diff > 0 ? "▲ " : diff < 0 ? "▼ " : "";
  return { text: arrow + (diff >= 0 ? "+" : "−") + Math.round(Math.abs(p) * 100) + "%" + tail, tone: diff > 0 ? "up" : diff < 0 ? "down" : "" };
}

/** Period picker shared by Snapshot and the dated reports. */
function RpPeriodControl({ route, setRoute, withCompare, asOf }) {
  const r = rpRange(route.period, route.from, route.to);
  const set = (patch) => setRoute({ ...route, ...patch });
  return (
    <div className="td-report-controls td-rp-controls">
      <label className="td-deal-field">
        <span className="td-field-label">Period</span>
        <select className="td-select" value={route.period}
          onChange={(e) => set(e.target.value === "custom" ? { period: "custom", from: r.from, to: r.to } : { period: e.target.value })}>
          {RP_PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
      </label>
      {route.period === "custom" && (
        <>
          <label className="td-deal-field">
            <span className="td-field-label">From</span>
            <input className="td-input" type="date" value={r.from} onChange={(e) => e.target.value && set({ from: e.target.value })} />
          </label>
          <label className="td-deal-field">
            <span className="td-field-label">To</span>
            <input className="td-input" type="date" value={r.to} onChange={(e) => e.target.value && set({ to: e.target.value })} />
          </label>
        </>
      )}
      {withCompare && (
        <label className="td-deal-field">
          <span className="td-field-label">Compare to</span>
          <select className="td-select" value={route.cmp || ""} onChange={(e) => set({ cmp: e.target.value })}>
            {RP_COMPARE.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
      )}
      <span className="td-report-range">{rpRangeText(r)}{asOf ? " · " + asOf : ""}</span>
    </div>
  );
}

/** One report: question heading, one-sentence answer, actions, states. */
function RpShell({ question, answer, asOf, loading, error, onRefresh, onExport, children, controls }) {
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const doExport = async () => {
    setBusy(true); setExportError("");
    try { await onExport(); } catch (e) { setExportError(e.message || String(e)); } finally { setBusy(false); }
  };
  return (
    <div className="td-panel td-report td-rp">
      <div className="td-panel-head">
        <h2 className="td-rp-question">{question}</h2>
        <div className="td-report-actions">
          {onRefresh && (
            <button className="td-btn" disabled={loading} onClick={onRefresh} title="Load the latest figures">
              <RefreshCw size={13} /> Refresh
            </button>
          )}
          {onExport && (
            <button className="td-btn" disabled={loading || busy} onClick={doExport}>
              <FileSpreadsheet size={13} /> {busy ? "Building…" : "Excel"}
            </button>
          )}
        </div>
      </div>
      {controls}
      {exportError && <div className="td-sync-banner"><AlertTriangle size={15} /><span>Export failed: {exportError}</span></div>}
      {error && (
        <div className="td-sync-banner"><AlertTriangle size={15} /><span>Couldn't load this report: {error}</span>
          {onRefresh && <button type="button" onClick={onRefresh}>Reload</button>}</div>
      )}
      {loading && !error && <div className="td-rp-skeleton" aria-busy="true"><span /><span /><span /></div>}
      {!loading && !error && (
        <>
          {answer && <p className="td-rp-answer">{answer}{asOf ? <span className="td-rp-asof"> {asOf}</span> : null}</p>}
          {children}
        </>
      )}
    </div>
  );
}

/**
 * A plain table. columns: { key, header, num, money, render(row), get(row) }.
 * Rows with a job_id open that job. `foot` is an optional totals row.
 */
function RpTable({ columns, rows, onOpenJob, foot, rowClass, empty }) {
  if (!rows.length) return <EmptyState icon={FileText} title={empty || "Nothing in this period"} sub="Try a longer period." />;
  return (
    <div className="td-table-wrap">
      <table className="td-table td-rp-table">
        <thead><tr>{columns.map((c) => <th key={c.key} className={c.num || c.money ? "td-num" : undefined}>{c.header}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || r.job_id || r.payment_id || i}
              className={cls(r.job_id && onOpenJob && "td-bal-row", rowClass && rowClass(r))}
              onClick={r.job_id && onOpenJob ? () => onOpenJob(r.job_id) : undefined}
              title={r.job_id && onOpenJob ? "Open this job" : undefined}>
              {columns.map((c) => (
                <td key={c.key} className={c.num || c.money ? "td-num" : undefined}>
                  {c.render ? c.render(r) : c.money ? money(c.get ? c.get(r) : r[c.key]) : (c.get ? c.get(r) : r[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot><tr>{columns.map((c, i) => (
            <td key={c.key} className={c.num || c.money ? "td-num" : undefined}>
              {i === 0 ? <strong>Total</strong> : foot[c.key] === undefined ? "" : <strong>{c.money ? money(foot[c.key]) : foot[c.key]}</strong>}
            </td>
          ))}</tr></tfoot>
        )}
      </table>
    </div>
  );
}

/** Excel export of what is on screen: one sheet per section. */
async function rpExport(filename, sheets) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const fmt = '"$"#,##0.00;[Red]-"$"#,##0.00';
  sheets.forEach(({ name, columns, rows, note }) => {
    const cols = columns.filter((c) => c.get || c.key);
    const val = (c, r) => {
      const v = c.get ? c.get(r) : r[c.key];
      return c.money ? Number(v || 0) : v === null || v === undefined ? "" : typeof v === "object" ? "" : v;
    };
    const aoa = [cols.map((c) => c.header), ...rows.map((r) => cols.map((c) => val(c, r)))];
    if (note) aoa.push([], [note]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    cols.forEach((c, ci) => {
      if (!c.money) return;
      for (let i = 1; i <= rows.length; i++) {
        const ref = XLSX.utils.encode_cell({ r: i, c: ci });
        if (ws[ref] && typeof ws[ref].v === "number") ws[ref].z = fmt;
      }
    });
    ws["!cols"] = cols.map((c) => ({ wch: c.money ? 14 : c.key === "customer" || c.key === "vendor" ? 24 : 13 }));
    XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
  });
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

const rpJobCol = { key: "job", header: "Job", get: (r) => jobNo(r.number), render: (r) => <span className="td-bal-job">{jobNo(r.number)}</span> };
const rpCustCol = { key: "customer", header: "Customer", get: (r) => r.customer || "" };
const rpTypeCol = { key: "job_type", header: "Type", get: (r) => rpTypeLabel(r.job_type) };

/* =========================================================================
   SNAPSHOT
   ========================================================================= */

function SnapshotView({ ctx, route, setRoute, openReport }) {
  const jobs = ctx.jobs;
  const r = rpRange(route.period, route.from, route.to);
  const cr = rpCompareRange(r, route.cmp, route.period);
  const prof = useRpData(() => repo.reportJobProfitability(r.from, r.to), [r.from, r.to]);
  const profCmp = useRpData(() => (cr ? repo.reportJobProfitability(cr.from, cr.to) : null), [cr && cr.from, cr && cr.to]);
  const owed = useRpData(() => repo.reportBalancesOwed(), []);
  const backlog = useRpData(() => repo.reportBacklog(), []);
  const vend = useRpData(() => repo.reportVendorOwed(), []);

  const sales = rpSales(jobs, r), cash = rpCash(jobs, r);
  const salesCmp = cr ? rpSales(jobs, cr) : null, cashCmp = cr ? rpCash(jobs, cr) : null;
  const profit = (d) => {
    const rows = (d && d.rows) || [];
    const costed = rows.filter((x) => x.has_costs);
    const rev = rpSum(costed, "revenue"), gp = rpSum(costed, "gp");
    return { jobs: rows.length, completed: rpSum(rows, "revenue"), costed: costed.length, rev, gp, pct: rev > 0 ? gp / rev : null };
  };
  const p = profit(prof.data), pc = cr ? profit(profCmp.data) : null;

  const owedRows = (owed.data && owed.data.rows) || [];
  const fin = owedRows.filter((x) => x.finished && x.balance >= 1);
  const open = owedRows.filter((x) => !x.finished && x.balance >= 1);
  const over90 = fin.filter((x) => x.days_since_complete > 90);
  const bl = (backlog.data && backlog.data.rows) || [];
  const blLive = bl.filter((x) => !x.on_hold);
  const vRows = (vend.data && vend.data.rows) || [];
  const vOver60 = vRows.filter((x) => x.days_old > 60);
  const missing = rpMissingCompleted(jobs);
  const asOf = rpAsOf((owed.data && owed.data.generated_at) || (prof.data && prof.data.generated_at) || new Date().toISOString());
  const loadingAny = prof.loading || owed.loading || backlog.loading || vend.loading;
  const errors = [prof.error, owed.error, backlog.error, vend.error].filter(Boolean);
  const refresh = () => { prof.refresh(); profCmp.refresh(); owed.refresh(); backlog.refresh(); vend.refresh(); ctx.reload && ctx.reload(); };
  // A figure that is loading or failed shows a placeholder, never a false $0.
  const ph = (st, v) => (st.loading ? "…" : st.error ? "—" : v);
  const period = (RP_PERIODS.find((x) => x.key === route.period) || {}).label || "";

  return (
    <div className="td-view td-rp-page">
      <div className="td-panel td-report">
        <div className="td-panel-head">
          <h2 className="td-rp-question">Where the business stands</h2>
          <div className="td-report-actions">
            <button className="td-btn" disabled={loadingAny} onClick={refresh}><RefreshCw size={13} /> Refresh</button>
          </div>
        </div>
        <RpPeriodControl route={route} setRoute={setRoute} withCompare asOf={asOf} />
        {errors.length > 0 && (
          <div className="td-sync-banner"><AlertTriangle size={15} /><span>Some figures didn't load: {errors[0]}</span>
            <button type="button" onClick={refresh}>Reload</button></div>
        )}

        <h3 className="td-rp-group">{period === "Custom dates" ? "In this period" : period} <span>{rpRangeText(r)}</span></h3>
        <div className="td-stat-row td-rp-stats">
          <RpStat label="Sold (contracts signed)" value={money(sales.total)} icon={ClipboardList} accent="#B8860B"
            delta={salesCmp && rpDelta(sales.total, salesCmp.total, cr)}
            foot={rpPlural(sales.rows.length, "contract") + (sales.held.length ? " · " + sales.held.length + " on hold not counted" : "")}
            onClick={() => openReport("sales", route)} />
          <RpStat label="Cash collected" value={money(cash.total)} icon={Wallet} accent="#3F8EA6"
            delta={cashCmp && rpDelta(cash.total, cashCmp.total, cr)}
            foot={rpPlural(cash.rows.length, "client payment")}
            onClick={() => openReport("cash", route)} />
          <RpStat label="Jobs completed" value={ph(prof, money(p.completed))} icon={Check} accent="#6B5B95"
            delta={pc && !profCmp.loading && !prof.error && rpDelta(p.completed, pc.completed, cr)}
            foot={prof.loading || prof.error ? "" : rpPlural(p.jobs, "job") + " with a Completed date in the period"}
            onClick={() => openReport("profit", route)} />
          <RpStat label="Gross profit" value={ph(prof, money(p.gp))} icon={Percent} accent="#3F7D58"
            delta={pc && !profCmp.loading && !prof.error && rpDelta(p.gp, pc.gp, cr)}
            foot={prof.loading || prof.error ? "" : (p.pct === null ? "—" : pct(p.pct)) + " margin on " + rpPlural(p.costed, "job") + " with vendor costs" +
              (p.jobs - p.costed > 0 ? " · " + (p.jobs - p.costed) + " without costs left out" : "")}
            onClick={() => openReport("profit", route)} />
        </div>

        <h3 className="td-rp-group">Right now <span>{asOf}</span></h3>
        <div className="td-stat-row td-rp-stats">
          <RpStat label="Owed on finished jobs" value={ph(owed, money(rpSum(fin, "balance")))} icon={AlertTriangle} accent="#C1440E"
            foot={owed.loading || owed.error ? "" : rpPlural(fin.length, "job") + " · " + money(rpSum(over90, "balance")) + " over 90 days"}
            onClick={() => openReport("owed", route)} />
          <RpStat label="Left to collect on open jobs" value={ph(owed, money(rpSum(open, "balance")))} icon={HandCoins} accent="#B8860B"
            foot={owed.loading || owed.error ? "" : rpPlural(open.length, "job") + " not finished yet"}
            onClick={() => openReport("owed", route)} />
          <RpStat label="Signed, not finished" value={ph(backlog, money(rpSum(blLive, "contract")))} icon={Hammer} accent="#6B5B95"
            foot={backlog.loading || backlog.error ? "" : rpPlural(blLive.length, "job") + (bl.length > blLive.length ? " · " + (bl.length - blLive.length) + " on hold not counted" : "")}
            onClick={() => openReport("backlog", route)} />
          <RpStat label="Owed to vendors" value={ph(vend, money(rpSum(vRows, "owed")))} icon={Truck} accent="#B23A2E"
            foot={vend.loading || vend.error ? "" : rpPlural(vRows.length, "unpaid bill") + " · " + money(rpSum(vOver60, "owed")) + " over 60 days"}
            onClick={() => openReport("vendors", route)} />
        </div>

        {missing.length > 0 && (
          <div className="td-rp-notice">
            <AlertTriangle size={14} />
            <span>
              {rpPlural(missing.length, "finished job")} {missing.length === 1 ? "has" : "have"} no Completed date, so{" "}
              {missing.length === 1 ? "it is" : "they are"} left out of Jobs completed and Gross profit. Enter it on the job card:
            </span>
            <span className="td-rp-chips">
              {missing.slice(0, 12).map((j) => (
                <button key={j.id} type="button" className="td-rp-chip" onClick={() => ctx.setSelectedJobId(j.id)}>
                  {jobNo(j.number)} · {j.customerName}
                </button>
              ))}
              {missing.length > 12 && <span className="td-rp-more">and {missing.length - 12} more</span>}
            </span>
          </div>
        )}
        <p className="td-rp-source">Everything here comes from what is entered in TradeDesk. Click any figure to see the jobs behind it.</p>
      </div>
    </div>
  );
}

/* =========================================================================
   REPORTS — a list of questions, each opening one report
   ========================================================================= */

const RP_REPORTS = [
  { group: "Sales", key: "sales", q: "How much did we sell?", blurb: "Contracts signed in a period, by job type." },
  { group: "Sales", key: "backlog", q: "What's signed but not finished?", blurb: "Open jobs: contract, collected so far, left to collect, vendor costs so far." },
  { group: "Money in", key: "cash", q: "How much cash came in?", blurb: "Client payments received in a period." },
  { group: "Money in", key: "owed", q: "Who still owes us?", blurb: "Balance on every job: finished jobs by age, then open jobs." },
  { group: "Profit", key: "profit", q: "Which jobs made money?", blurb: "Gross profit on each job completed in a period, lowest margin first." },
  { group: "Profit", key: "scorecard", q: "How are we doing month by month?", blurb: "Sold, collected, completed and gross profit for each month." },
  { group: "Vendors", key: "vendors", q: "What do we owe vendors?", blurb: "Unpaid vendor bills by vendor and job, with how old each one is." },
  { group: "Credits", key: "credits", q: "What credits were given or received?", blurb: "Client credits and vendor credits in a period." },
];
const RP_DATED = new Set(["sales", "cash", "profit", "credits"]);

function ReportsView({ ctx, route, setRoute }) {
  const report = RP_REPORTS.find((x) => x.key === route.report);
  const openJob = ctx.setSelectedJobId;
  if (!report) {
    const groups = [...new Set(RP_REPORTS.map((x) => x.group))];
    return (
      <div className="td-view td-rp-page">
        <p className="td-rp-intro">Pick a question. Every report uses only what is entered in TradeDesk; click a row to open the job.</p>
        <div className="td-rp-list">
          {groups.map((g) => (
            <section key={g} className="td-rp-list-group">
              <h3>{g}</h3>
              {RP_REPORTS.filter((x) => x.group === g).map((x) => (
                <button key={x.key} type="button" className="td-rp-list-item" onClick={() => setRoute({ ...route, report: x.key })}>
                  <span className="td-rp-list-q">{x.q}</span>
                  <span className="td-rp-list-blurb">{x.blurb}</span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </section>
          ))}
        </div>
      </div>
    );
  }
  const r = rpRange(route.period, route.from, route.to);
  const controls = RP_DATED.has(report.key) ? <RpPeriodControl route={route} setRoute={setRoute} /> : null;
  const common = { ctx, r, controls, question: report.q, openJob };
  return (
    <div className="td-view td-rp-page">
      <button type="button" className="td-rp-back" onClick={() => setRoute({ ...route, report: "" })}>
        <ChevronLeft size={14} /> All reports
      </button>
      {report.key === "sales" && <RpSalesReport {...common} />}
      {report.key === "backlog" && <RpBacklogReport {...common} />}
      {report.key === "cash" && <RpCashReport {...common} />}
      {report.key === "owed" && <RpOwedReport {...common} />}
      {report.key === "profit" && <RpProfitReport {...common} />}
      {report.key === "scorecard" && <ScorecardReport onOpen={(key) => setRoute({ ...route, report: key })} />}
      {report.key === "vendors" && <RpVendorReport {...common} />}
      {report.key === "credits" && <RpCreditsReport {...common} />}
    </div>
  );
}

function RpSalesReport({ ctx, r, controls, question, openJob }) {
  const s = rpSales(ctx.jobs, r);
  const rows = s.rows.map((j) => ({ id: j.id, job_id: j.id, number: j.number, customer: j.customerName, job_type: j.jobType,
    trade: j.trade, signed: j.contractSignedDate, contract: Number(j.contractAmount || 0), stage: j.stage }))
    .sort((a, b) => (a.signed < b.signed ? 1 : a.signed > b.signed ? -1 : 0));
  const types = [...new Set(rows.map((x) => x.job_type))].map((k) => {
    const t = rows.filter((x) => x.job_type === k);
    return { key: k, label: rpTypeLabel(k), total: rpSum(t, "contract"), n: t.length };
  }).sort((a, b) => b.total - a.total);
  const columns = [
    { key: "signed", header: "Signed", get: (x) => x.signed, render: (x) => rpFmt(x.signed) },
    rpJobCol, rpCustCol, rpTypeCol,
    { key: "trade", header: "Trade", get: (x) => rpTradeLabel(x.trade) },
    { key: "contract", header: "Contract", money: true },
  ];
  const heldTotal = rpSum(s.held, "contractAmount");
  return (
    <RpShell question={question} controls={controls}
      answer={money(s.total) + " sold on " + rpPlural(rows.length, "contract") + ", " + rpRangeText(r) + "."}
      onExport={() => rpExport("sold_" + r.from + "_to_" + r.to + ".xlsx", [{ name: "Sold", columns, rows }])}>
      {types.length > 0 && (
        <div className="td-report-totals">
          {types.map((t) => (
            <div key={t.key}><span className="td-field-label">{t.label}</span><strong>{money(t.total)}</strong>
              <span className="td-cell-sub">{rpPlural(t.n, "contract")}{s.total ? ", " + pct(t.total / s.total) : ""}</span></div>
          ))}
        </div>
      )}
      <RpTable columns={columns} rows={rows} onOpenJob={openJob} foot={{ contract: s.total }} empty="No contracts signed in this period" />
      {s.held.length > 0 && (
        <p className="td-sc-key">Not counted: {rpPlural(s.held.length, "job")} on hold ({money(heldTotal)}) signed in this period. They count again when the hold is lifted.</p>
      )}
    </RpShell>
  );
}

function RpCashReport({ ctx, r, controls, question, openJob }) {
  const c = rpCash(ctx.jobs, r);
  const byType = [...new Set(c.rows.map((x) => x.type))].map((k) => ({ k, total: rpSum(c.rows.filter((x) => x.type === k), "amount") }))
    .sort((a, b) => b.total - a.total);
  const columns = [
    { key: "day", header: "Date", get: (x) => x.day, render: (x) => rpFmt(x.day) },
    rpJobCol, rpCustCol,
    { key: "type", header: "Payment", get: (x) => x.type },
    { key: "method", header: "Method", get: (x) => x.method },
    { key: "amount", header: "Amount", money: true },
  ];
  const withLost = columns.map((col) => col.key === "customer"
    ? { ...col, render: (x) => <>{x.customer}{x.lost && <span className="td-bal-src">Lost</span>}</> } : col);
  return (
    <RpShell question={question} controls={controls}
      answer={money(c.total) + " collected in " + rpPlural(c.rows.length, "client payment") + ", " + rpRangeText(r) + "."}
      onExport={() => rpExport("cash_collected_" + r.from + "_to_" + r.to + ".xlsx", [{ name: "Cash collected", columns, rows: c.rows }])}>
      {byType.length > 1 && (
        <div className="td-report-totals">
          {byType.map((t) => <div key={t.k}><span className="td-field-label">{t.k}</span><strong>{money(t.total)}</strong></div>)}
        </div>
      )}
      <RpTable columns={withLost} rows={c.rows} onOpenJob={openJob} foot={{ amount: c.total }} empty="No client payments in this period" />
    </RpShell>
  );
}

const RP_AGE = [
  { key: "a0", label: "0–30 days", max: 30 },
  { key: "a1", label: "31–60 days", max: 60 },
  { key: "a2", label: "61–90 days", max: 90 },
  { key: "a3", label: "Over 90 days", max: Infinity },
];
const rpAgeLabel = (days) => (days === null || days === undefined ? "No Completed date" : (RP_AGE.find((b) => days <= b.max) || RP_AGE[3]).label);

function RpOwedReport({ question, openJob }) {
  const d = useRpData(() => repo.reportBalancesOwed(), []);
  const [search, setSearch] = useState("");
  const all = (d.data && d.data.rows) || [];
  const q = search.trim().toLowerCase();
  const match = (x) => !q || [x.customer, x.address, x.project_ref, jobNo(x.number)].some((v) => String(v || "").toLowerCase().includes(q));
  const fin = all.filter((x) => x.finished && x.balance >= 1 && match(x))
    .sort((a, b) => (b.days_since_complete ?? 99999) - (a.days_since_complete ?? 99999));
  const open = all.filter((x) => !x.finished && x.balance >= 1 && match(x)).sort((a, b) => b.balance - a.balance);
  const over = all.filter((x) => x.balance <= -1 && match(x)).sort((a, b) => a.balance - b.balance);
  const ages = RP_AGE.map((b) => ({ ...b, rows: fin.filter((x) => x.days_since_complete !== null && x.days_since_complete !== undefined && rpAgeLabel(x.days_since_complete) === b.label) }));
  const noDate = fin.filter((x) => x.days_since_complete === null || x.days_since_complete === undefined);
  const money3 = [
    { key: "contract", header: "Contract", money: true },
    { key: "client_credited", header: "Credits", money: true },
    { key: "collected", header: "Collected", money: true },
  ];
  const finCols = [rpJobCol, rpCustCol, rpTypeCol,
    { key: "completed_date", header: "Completed", get: (x) => x.completed_date || "", render: (x) => (x.completed_date ? rpFmt(x.completed_date) : <span className="td-text-red">No date</span>) },
    { key: "days_since_complete", header: "Days", num: true, get: (x) => x.days_since_complete ?? "" },
    ...money3, { key: "balance", header: "Owed", money: true }];
  const openCols = [rpJobCol, rpCustCol, rpTypeCol, { key: "stage_label", header: "Stage", get: (x) => x.stage_label + (x.on_hold ? " (on hold)" : "") },
    ...money3, { key: "balance", header: "Left to collect", money: true }];
  const overCols = [rpJobCol, rpCustCol, rpTypeCol, ...money3, { key: "balance", header: "Overpaid", money: true, get: (x) => -x.balance }];
  const totals = (rows) => ({ contract: rpSum(rows, "contract"), client_credited: rpSum(rows, "client_credited"), collected: rpSum(rows, "collected"), balance: rpSum(rows, "balance") });
  return (
    <RpShell question={question} loading={d.loading} error={d.error} onRefresh={d.refresh} asOf={rpAsOf(d.data && d.data.generated_at)}
      answer={money(rpSum(fin, "balance")) + " owed on " + rpPlural(fin.length, "finished job") + "; " + money(rpSum(open, "balance")) +
        " left to collect on " + rpPlural(open.length, "open job") + "."}
      controls={
        <div className="td-report-controls td-rp-controls">
          <label className="td-deal-field td-report-search">
            <span className="td-field-label">Find a job</span>
            <input className="td-input" placeholder="Customer, address, job #, project #" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
      }
      onExport={() => rpExport("who_owes_us.xlsx", [
        { name: "Finished jobs owing", columns: finCols, rows: fin },
        { name: "Open jobs", columns: openCols, rows: open },
        { name: "Overpaid", columns: overCols, rows: over },
      ])}>
      <div className="td-report-totals">
        {ages.map((b) => <div key={b.key}><span className="td-field-label">{b.label}</span><strong>{money(rpSum(b.rows, "balance"))}</strong><span className="td-cell-sub">{rpPlural(b.rows.length, "job")}</span></div>)}
        {noDate.length > 0 && <div><span className="td-field-label">No Completed date</span><strong>{money(rpSum(noDate, "balance"))}</strong><span className="td-cell-sub">{rpPlural(noDate.length, "job")}</span></div>}
        {d.data && Number(d.data.client_credited_total) > 0 && <div><span className="td-field-label">Client credits given</span><strong>{money(d.data.client_credited_total)}</strong><span className="td-cell-sub">already off these balances</span></div>}
      </div>
      <h3 className="td-rp-section">Finished jobs still owing <span>oldest first</span></h3>
      <RpTable columns={finCols} rows={fin} onOpenJob={openJob} foot={totals(fin)} empty="No finished job owes anything" />
      <h3 className="td-rp-section">Open jobs: left to collect <span>largest first</span></h3>
      <RpTable columns={openCols} rows={open} onOpenJob={openJob} foot={totals(open)} empty="Nothing left to collect on open jobs" />
      {over.length > 0 && (
        <>
          <h3 className="td-rp-section">Overpaid <span>collected more than the contract</span></h3>
          <RpTable columns={overCols} rows={over} onOpenJob={openJob} />
        </>
      )}
    </RpShell>
  );
}

function RpProfitReport({ r, controls, question, openJob }) {
  const d = useRpData(() => repo.reportJobProfitability(r.from, r.to), [r.from, r.to]);
  const rows = (d.data && d.data.rows) || [];
  const costed = rows.filter((x) => x.has_costs);
  const noCost = rows.filter((x) => !x.has_costs);
  const rev = rpSum(costed, "revenue"), gp = rpSum(costed, "gp");
  const columns = [
    { key: "completed_date", header: "Completed", get: (x) => x.completed_date, render: (x) => rpFmt(x.completed_date) },
    rpJobCol, rpCustCol, rpTypeCol,
    { key: "revenue", header: "Revenue", money: true },
    { key: "vendor_cost", header: "Vendor costs", money: true },
    { key: "gp", header: "Gross profit", money: true },
    { key: "gp_pct", header: "Margin", num: true, get: (x) => (x.gp_pct === null ? "" : Number(x.gp_pct)),
      render: (x) => <span className={x.gp_pct < 0 ? "td-text-red" : undefined}>{x.gp_pct === null ? "—" : pct(x.gp_pct)}</span> },
    { key: "finalized", header: "GP", get: (x) => (x.finalized ? "Finalized" : "Provisional"),
      render: (x) => (x.finalized ? "Finalized" : <span className="td-sc-prov">Provisional</span>) },
  ];
  const noCostCols = [columns[0], rpJobCol, rpCustCol, rpTypeCol, { key: "revenue", header: "Revenue", money: true }];
  return (
    <RpShell question={question} controls={controls} loading={d.loading} error={d.error} onRefresh={d.refresh} asOf={rpAsOf(d.data && d.data.generated_at)}
      answer={rows.length ? money(gp) + " gross profit (" + (rev > 0 ? pct(gp / rev) : "—") + " margin) on " + rpPlural(costed.length, "completed job") +
        " with vendor costs." + (noCost.length ? " " + rpPlural(noCost.length, "job") + " without vendor costs " + (noCost.length === 1 ? "is" : "are") + " listed separately." : "") : ""}
      onExport={() => rpExport("job_profit_" + r.from + "_to_" + r.to + ".xlsx", [
        { name: "Jobs with costs", columns, rows: costed },
        { name: "No vendor costs", columns: noCostCols, rows: noCost },
      ])}>
      <RpTable columns={columns} rows={costed} onOpenJob={openJob} foot={{ revenue: rev, vendor_cost: rpSum(costed, "vendor_cost"), gp, gp_pct: rev > 0 ? pct(gp / rev) : "—" }}
        empty="No completed jobs with vendor costs in this period" />
      <p className="td-sc-key">Lowest margin first. Provisional GP is the live margin and moves as vendor bills land; Finalized is locked on the job card.</p>
      {noCost.length > 0 && (
        <>
          <h3 className="td-rp-section">Completed, no vendor costs entered <span>left out of the totals, since their margin would read 100%</span></h3>
          <RpTable columns={noCostCols} rows={noCost} onOpenJob={openJob} foot={{ revenue: rpSum(noCost, "revenue") }} />
        </>
      )}
    </RpShell>
  );
}

function RpBacklogReport({ question, openJob }) {
  const d = useRpData(() => repo.reportBacklog(), []);
  const rows = (d.data && d.data.rows) || [];
  const live = rows.filter((x) => !x.on_hold), held = rows.filter((x) => x.on_hold);
  const columns = [
    { key: "contract_signed_date", header: "Signed", get: (x) => x.contract_signed_date || "", render: (x) => rpFmt(x.contract_signed_date) },
    { key: "days_since_signed", header: "Days", num: true, get: (x) => x.days_since_signed ?? "" },
    rpJobCol, rpCustCol, rpTypeCol,
    { key: "stage_label", header: "Stage", get: (x) => x.stage_label },
    { key: "contract", header: "Contract", money: true },
    { key: "collected", header: "Collected", money: true },
    { key: "left_to_collect", header: "Left to collect", money: true },
    { key: "vendor_cost", header: "Vendor costs so far", money: true },
  ];
  const foot = (rs) => ({ contract: rpSum(rs, "contract"), collected: rpSum(rs, "collected"), left_to_collect: rpSum(rs, "left_to_collect"), vendor_cost: rpSum(rs, "vendor_cost") });
  return (
    <RpShell question={question} loading={d.loading} error={d.error} onRefresh={d.refresh} asOf={rpAsOf(d.data && d.data.generated_at)}
      answer={rpPlural(live.length, "job") + " signed and not finished: " + money(rpSum(live, "contract")) + " in contracts, " +
        money(rpSum(live, "left_to_collect")) + " still to collect."}
      onExport={() => rpExport("signed_not_finished.xlsx", [{ name: "Open jobs", columns, rows: live }, { name: "On hold", columns, rows: held }])}>
      <RpTable columns={columns} rows={live} onOpenJob={openJob} foot={foot(live)} empty="No open jobs" />
      <p className="td-sc-key">Oldest signed first. Whether a job is over- or under-billed needs a cost budget per job, which TradeDesk doesn't hold yet.</p>
      {held.length > 0 && (
        <>
          <h3 className="td-rp-section">On hold <span>not counted above</span></h3>
          <RpTable columns={columns} rows={held} onOpenJob={openJob} foot={foot(held)} />
        </>
      )}
    </RpShell>
  );
}

function RpVendorReport({ question, openJob }) {
  const d = useRpData(() => repo.reportVendorOwed(), []);
  const rows = (d.data && d.data.rows) || [];
  const vendors = [...new Set(rows.map((x) => x.vendor))].map((v) => {
    const rs = rows.filter((x) => x.vendor === v);
    return { vendor: v, rows: rs, owed: rpSum(rs, "owed"), oldest: Math.max(0, ...rs.map((x) => x.days_old || 0)) };
  }).sort((a, b) => b.owed - a.owed);
  const columns = [
    { key: "bill_date", header: "Bill date", get: (x) => x.bill_date || "", render: (x) => rpFmt(x.bill_date) },
    { key: "days_old", header: "Days", num: true, get: (x) => x.days_old ?? "" },
    rpJobCol,
    { key: "customer", header: "Customer", get: (x) => x.customer || "", render: (x) => <>{x.customer}{x.job_lost && <span className="td-bal-src">Lost</span>}</> },
    { key: "category", header: "Category", get: (x) => x.category || "—" },
    { key: "amount", header: "Bill", money: true },
    { key: "credited", header: "Credits", money: true },
    { key: "owed", header: "Owed", money: true },
  ];
  const exportCols = [{ key: "vendor", header: "Vendor", get: (x) => x.vendor }, ...columns];
  const total = rpSum(rows, "owed");
  return (
    <RpShell question={question} loading={d.loading} error={d.error} onRefresh={d.refresh} asOf={rpAsOf(d.data && d.data.generated_at)}
      answer={money(total) + " owed to " + rpPlural(vendors.length, "vendor") + " on " + rpPlural(rows.length, "unpaid bill") + "."}
      onExport={() => rpExport("owed_to_vendors.xlsx", [{ name: "Unpaid bills", columns: exportCols, rows: vendors.flatMap((v) => v.rows) }])}>
      <div className="td-report-totals">
        {[{ l: "0–30 days", f: (x) => (x.days_old ?? 0) <= 30 }, { l: "31–60 days", f: (x) => x.days_old > 30 && x.days_old <= 60 },
          { l: "Over 60 days", f: (x) => x.days_old > 60 }].map((b) => (
          <div key={b.l}><span className="td-field-label">{b.l}</span><strong>{money(rpSum(rows.filter(b.f), "owed"))}</strong></div>
        ))}
      </div>
      {vendors.length === 0 ? <EmptyState icon={Truck} title="No unpaid vendor bills" sub="Pending vendor payments on jobs show up here." /> : vendors.map((v) => (
        <div key={v.vendor} className="td-rp-vendor">
          <h3 className="td-rp-section">{v.vendor} <span>{money(v.owed)} · {rpPlural(v.rows.length, "bill")} · oldest {v.oldest} days</span></h3>
          <RpTable columns={columns} rows={v.rows} onOpenJob={openJob} foot={{ amount: rpSum(v.rows, "amount"), credited: rpSum(v.rows, "credited"), owed: v.owed }} />
        </div>
      ))}
    </RpShell>
  );
}

function RpCreditsReport({ ctx, r, controls, question, openJob }) {
  const c = rpCredits(ctx.jobs, r);
  const columns = [
    { key: "day", header: "Date", get: (x) => x.day, render: (x) => rpFmt(x.day) },
    { key: "kind", header: "Kind", get: (x) => (x.kind === "client" ? "Client credit" : "Vendor credit") },
    rpJobCol, rpCustCol,
    { key: "party", header: "From / to", get: (x) => x.party },
    { key: "settlement", header: "How applied", get: (x) => x.settlement },
    { key: "reason", header: "Reason", get: (x) => x.reason || "" },
    { key: "amount", header: "Amount", money: true },
  ];
  return (
    <RpShell question={question} controls={controls}
      answer={money(c.client) + " credited to clients and " + money(c.vendor) + " credited by vendors, " + rpRangeText(r) + "."}
      onExport={() => rpExport("credits_" + r.from + "_to_" + r.to + ".xlsx", [{ name: "Credits", columns, rows: c.rows }])}>
      <div className="td-report-totals">
        <div><span className="td-field-label">Client credits</span><strong>{money(c.client)}</strong><span className="td-cell-sub">off what clients owe</span></div>
        <div><span className="td-field-label">Vendor credits</span><strong>{money(c.vendor)}</strong><span className="td-cell-sub">off vendor costs</span></div>
      </div>
      <RpTable columns={columns} rows={c.rows} onOpenJob={openJob} foot={{ amount: c.client + c.vendor }} empty="No credits in this period" />
    </RpShell>
  );
}

function LedgerView({ ctx }) {
  // Balances owed moved to Reports ("Who still owes us?"); the Ledger is the
  // payment query tool for digging.
  return (
    <div className="td-view">
      <TransactionReport jobs={ctx.jobs} />
    </div>
  );
}

const SC_PERIODS = [
  { key: "last12", label: "Last 12 months" },
  { key: "ytd", label: "This year" },
  { key: "last_year", label: "Last year" },
  { key: "custom", label: "Custom" },
];

const monthInput = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");

function scorecardRange(period, customFrom, customTo) {
  const now = new Date();
  const y = now.getFullYear();
  if (period === "ytd") return { from: y + "-01-01", to: isoDay(now) };
  if (period === "last_year") return { from: (y - 1) + "-01-01", to: (y - 1) + "-12-31" };
  if (period === "custom") {
    const [ty, tm] = (customTo || monthInput(now)).split("-").map(Number);
    const last = new Date(ty, tm, 0); // day 0 of next month = last day of this one
    return { from: (customFrom || monthInput(now)) + "-01", to: isoDay(last > now ? now : last) };
  }
  const start = new Date(y, now.getMonth() - 11, 1);
  return { from: isoDay(start), to: isoDay(now) };
}

const scMonthLabel = (m) => new Date(m + "T00:00:00").toLocaleString("en-US", { month: "short", year: "numeric" });

// One definition per column, shared by the table and both exports so the
// spreadsheet always says what the screen says.
const SC_COLUMNS = [
  { key: "booked", header: "Sold (contracts signed)", money: true },
  { key: "booked_jobs", header: "Jobs signed" },
  { key: "collected", header: "Collected (cash)", money: true },
  { key: "completed", header: "Completed", money: true },
  { key: "completed_jobs", header: "Jobs completed" },
  { key: "finalized_revenue", header: "Finalized revenue", money: true },
  { key: "gp_finalized", header: "GP finalized", money: true },
  { key: "gp_provisional", header: "GP provisional", money: true },
  { key: "provisional_jobs", header: "Provisional jobs" },
  { key: "gp_total", header: "GP total", money: true },
];

function scTotals(months) {
  const t = {};
  SC_COLUMNS.forEach((c) => { t[c.key] = months.reduce((s, m) => s + Number(m[c.key] || 0), 0); });
  const rev = months.reduce((s, m) => s + Number(m.finalized_revenue || 0) + Number(m.provisional_revenue || 0), 0);
  t.gp_pct = rev > 0 ? t.gp_total / rev : null;
  // What the GP figure actually covers: only jobs with vendor costs entered.
  t.gp_revenue = rev;
  t.gp_jobs = months.reduce((s, m) => s + Number(m.provisional_jobs || 0) + Number(m.finalized_jobs || 0), 0);
  t.completed_jobs_n = months.reduce((s, m) => s + Number(m.completed_jobs || 0), 0);
  return t;
}

function scCoverageLines(c) {
  if (!c) return [];
  return [
    ["Sold", c.jobs_with_signed_date + " of " + c.jobs_live + " live jobs have a contract signed date. Jobs without one are not in any month."],
    ["Completed", c.complete_with_completion_date + " jobs have a Completed date entered in TradeDesk; " + c.complete_stage_jobs +
      " jobs are in a done stage. A finished job with no Completed date is left out until one is entered on the job card."],
    ["GP finalized", c.finalized_jobs + " job" + (c.finalized_jobs === 1 ? "" : "s") + " finalized. Each finalization counts in the month it was made, so past months do not move."],
    ["GP provisional", "Live margin on completed jobs not yet finalized: " + c.provisional_by_completion + " dated by completion, " +
      c.provisional_by_signed + " by signed date. " + c.provisional_undated + " more (" + money(c.provisional_undated_revenue) +
      " revenue) have no date and are not shown."],
    ["Left out of GP", c.complete_no_costs + " completed jobs (" + money(c.complete_no_costs_revenue) +
      " revenue) have no vendor costs recorded, so their margin would read as 100%."],
  ];
}

async function exportScorecard(data, kind) {
  const months = data.months || [];
  const t = scTotals(months);
  const header = ["Month", ...SC_COLUMNS.map((c) => c.header), "GP %"];
  const body = months.map((m) => [scMonthLabel(m.m), ...SC_COLUMNS.map((c) => Number(m[c.key] || 0)),
    m.gp_pct === null || m.gp_pct === undefined ? "" : Number(m.gp_pct)]);
  const total = ["TOTAL", ...SC_COLUMNS.map((c) => t[c.key]), t.gp_pct === null ? "" : t.gp_pct];
  const notes = scCoverageLines(data.coverage);
  const base = "scorecard_" + data.from + "_to_" + data.to;

  if (kind === "csv") {
    const cell = (v) => {
      let s = v === null || v === undefined ? "" : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [header, ...body, total, [], ["Coverage"], ...notes].map((r) => r.map(cell).join(","));
    downloadBlob(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" }), base + ".csv");
    return;
  }

  const XLSX = await import("xlsx");
  const aoa = [header, ...body, total];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for (let r = 1; r < aoa.length; r++) {
    SC_COLUMNS.forEach((c, i) => {
      const ref = XLSX.utils.encode_cell({ r, c: i + 1 });
      if (c.money && ws[ref]) ws[ref].z = '"$"#,##0';
    });
    const pref = XLSX.utils.encode_cell({ r, c: SC_COLUMNS.length + 1 });
    if (ws[pref] && typeof ws[pref].v === "number") ws[pref].z = "0.0%";
  }
  ws["!cols"] = [{ wch: 11 }, ...SC_COLUMNS.map(() => ({ wch: 15 })), { wch: 8 }];
  ws["!freeze"] = { xSplit: 1, ySplit: 1 };
  const cws = XLSX.utils.aoa_to_sheet([["Line", "Coverage"], ...notes, [],
    ["Generated", new Date(data.generated_at).toLocaleString("en-US")], ["Period", data.from + " to " + data.to]]);
  cws["!cols"] = [{ wch: 16 }, { wch: 110 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Scorecard");
  XLSX.utils.book_append_sheet(wb, cws, "Coverage");
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), base + ".xlsx");
}

function ScorecardReport({ onOpen }) {
  const [period, setPeriod] = useState("last12");
  const now = new Date();
  const [customFrom, setCustomFrom] = useState(monthInput(new Date(now.getFullYear(), now.getMonth() - 11, 1)));
  const [customTo, setCustomTo] = useState(monthInput(now));
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  // Booked split by job type. Fetched on its own so a failure here hides the
  // split and nothing else on the scorecard.
  const [byType, setByType] = useState(null);
  const range = scorecardRange(period, customFrom, customTo);

  useEffect(() => {
    let live = true;
    setLoading(true); setError("");
    repo.reportMonthlyScorecard(range.from, range.to)
      .then((d) => { if (live) setData(d); })
      .catch((e) => { if (live) { setData(null); setError(e.message || String(e)); } })
      .finally(() => { if (live) setLoading(false); });
    repo.reportBookedByType(range.from, range.to)
      .then((d) => { if (live) setByType(d); })
      .catch(() => { if (live) setByType(null); });
    return () => { live = false; };
  }, [range.from, range.to]);

  const months = (data && data.months) || [];
  const t = scTotals(months);
  // Per-month split for the Booked cell's tooltip, keyed like the scorecard rows.
  const typeMonth = new Map(((byType && byType.months) || []).map((m) => [String(m.month).slice(0, 10), m]));
  const typeSplit = (m) => {
    const row = typeMonth.get(String(m).slice(0, 10));
    if (!row || !byType) return "";
    return (byType.types || []).map((tp) => tp.label + " " + money((row.by_type[tp.key] || {}).booked || 0)).join("\n");
  };
  const doExport = async (kind) => {
    setBusy(kind);
    try { await exportScorecard(data, kind); } catch (e) { setError("Export failed: " + (e.message || e)); }
    finally { setBusy(""); }
  };

  return (
    <div className="td-sc">
      <div className="td-panel td-report">
        <div className="td-panel-head">
          <h2 className="td-rp-question">How are we doing month by month?</h2>
          <div className="td-report-actions">
            <button className="td-btn" disabled={!months.length || !!busy} onClick={() => doExport("csv")}>
              <Download size={13} /> {busy === "csv" ? "Exporting…" : "CSV"}
            </button>
            <button className="td-btn" disabled={!months.length || !!busy} onClick={() => doExport("xlsx")}>
              <FileSpreadsheet size={13} /> {busy === "xlsx" ? "Building…" : "Excel"}
            </button>
          </div>
        </div>
        <div className="td-report-controls">
          <label className="td-deal-field">
            <span className="td-field-label">Period</span>
            <select className="td-select" value={period} onChange={(e) => setPeriod(e.target.value)}>
              {SC_PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          </label>
          {period === "custom" && (
            <>
              <label className="td-deal-field">
                <span className="td-field-label">From month</span>
                <input className="td-input" type="month" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
              </label>
              <label className="td-deal-field">
                <span className="td-field-label">To month</span>
                <input className="td-input" type="month" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
              </label>
            </>
          )}
          <span className="td-report-range">{fmtDate(range.from + "T00:00:00")} – {fmtDate(range.to + "T00:00:00")}{data ? " · " + rpAsOf(data.generated_at) : ""}</span>
        </div>

        {error && <div className="td-sync-banner"><AlertTriangle size={15} /><span>{error}</span></div>}
        {loading && !data && <div className="td-sc-loading">Loading…</div>}

        {data && (
          <>
            <div className="td-stat-row">
              <RpStat label="Sold (contracts signed)" value={money(t.booked)} icon={ClipboardList} accent="#B8860B"
                foot={t.booked_jobs + " contracts"} onClick={onOpen && (() => onOpen("sales"))} />
              <RpStat label="Cash collected" value={money(t.collected)} icon={Wallet} accent="#3F8EA6"
                onClick={onOpen && (() => onOpen("cash"))} />
              <RpStat label="Jobs completed" value={money(t.completed)} icon={Check} accent="#6B5B95"
                foot={t.completed_jobs + " jobs"} onClick={onOpen && (() => onOpen("profit"))} />
              <RpStat label="Gross profit — jobs with vendor costs" value={money(t.gp_total)} icon={Percent} accent="#3F7D58"
                foot={(t.gp_pct === null ? "—" : pct(t.gp_pct)) + " on " + money(t.gp_revenue) + " revenue · " +
                  t.gp_jobs + " of " + t.completed_jobs_n + " completed jobs have vendor costs"} onClick={onOpen && (() => onOpen("profit"))} />
            </div>

            {byType && byType.totals && (
              <div className="td-sc-types">
                <span className="td-sc-types-head">Sold by job type</span>
                {(byType.types || []).map((tp) => {
                  const v = byType.totals.by_type[tp.key] || { booked: 0, jobs: 0 };
                  return (
                    <span key={tp.key} className="td-sc-type">
                      <span className="td-sc-type-label">{tp.label}</span>
                      <strong className="td-num">{money(v.booked)}</strong>
                      <span className="td-sc-type-sub">
                        {v.jobs} {v.jobs === 1 ? "job" : "jobs"}
                        {byType.totals.booked ? ", " + pct(v.booked / byType.totals.booked) : ""}
                      </span>
                    </span>
                  );
                })}
                {/* Same jobs and months as Booked above, so this only shows if
                    the two reports ever disagree. */}
                {Math.abs(Number(byType.totals.booked) - Number(t.booked)) >= 0.01 && (
                  <span className="td-sc-type-warn">
                    <AlertTriangle size={12} /> The split totals {money(byType.totals.booked)}, not {money(t.booked)}. Reload to refresh.
                  </span>
                )}
              </div>
            )}

            <div className="td-sc-chart">
              <TrendChart months={months} series={[
                { key: "booked", label: "Sold", color: "#B8860B" },
                { key: "collected", label: "Collected", color: "#3F8EA6" },
                { key: "gp_total", label: "Gross profit", color: "#3F7D58" },
              ]} />
            </div>

            <div className="td-table-wrap">
              <table className="td-table td-sc-table">
                <thead>
                  <tr>
                    <th>Month</th><th className="td-num">Sold</th><th className="td-num">Collected</th>
                    <th className="td-num">Completed</th><th className="td-num">GP finalized</th>
                    <th className="td-num">GP provisional</th><th className="td-num">GP total</th><th className="td-num">GP %</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.m}>
                      <td>{scMonthLabel(m.m)}</td>
                      <td className="td-num" title={typeSplit(m.m)}>{money(m.booked)}<span className="td-sc-sub">{m.booked_jobs || ""}</span></td>
                      <td className="td-num">{money(m.collected)}</td>
                      <td className="td-num">{money(m.completed)}<span className="td-sc-sub">{m.completed_jobs || ""}</span></td>
                      <td className="td-num">{money(m.gp_finalized)}</td>
                      <td className="td-num td-sc-prov" title={m.provisional_by_signed ? m.provisional_by_signed + " dated by signed date" : ""}>
                        {money(m.gp_provisional)}<span className="td-sc-sub">{m.provisional_jobs || ""}</span></td>
                      <td className="td-num"><strong>{money(m.gp_total)}</strong></td>
                      <td className="td-num">{m.gp_pct === null || m.gp_pct === undefined ? "—" : pct(m.gp_pct)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><strong>Total</strong></td>
                    <td className="td-num">{money(t.booked)}<span className="td-sc-sub" /></td><td className="td-num">{money(t.collected)}</td>
                    <td className="td-num">{money(t.completed)}<span className="td-sc-sub" /></td><td className="td-num">{money(t.gp_finalized)}</td>
                    <td className="td-num">{money(t.gp_provisional)}<span className="td-sc-sub" /></td><td className="td-num"><strong>{money(t.gp_total)}</strong></td>
                    <td className="td-num">{t.gp_pct === null ? "—" : pct(t.gp_pct)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="td-sc-key">Small numbers are job counts. Provisional GP is live margin on completed jobs not yet finalized and will move as vendor bills land.</p>
          </>
        )}
      </div>

      {data && data.coverage && (
        <div className="td-panel td-sc-coverage">
          <div className="td-panel-head"><span><AlertTriangle size={14} style={{ verticalAlign: -2, marginRight: 6 }} />How complete these numbers are</span></div>
          <dl>
            {scCoverageLines(data.coverage).map(([k, v]) => (<React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>))}
          </dl>
        </div>
      )}
    </div>
  );
}

const shortMoney = (v) => {
  const a = Math.abs(v), s = v < 0 ? "-$" : "$";
  if (a >= 1e6) return s + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
  if (a >= 1e3) return s + Math.round(a / 1e3) + "k";
  return s + Math.round(a);
};

/** One sentence for screen readers: the latest month of each series and its change. */
function trendSummary(months, series) {
  if (!months.length) return "Monthly trend: no data";
  const last = months[months.length - 1], prev = months[months.length - 2];
  return "Monthly trend. " + scMonthLabel(last.m) + ": " + series.map((s) => {
    const v = Number(last[s.key]) || 0;
    const d = prev ? v - (Number(prev[s.key]) || 0) : null;
    return s.label + " " + money(v) + (d === null ? "" : " (" + (d >= 0 ? "up " : "down ") + money(Math.abs(d)) + " from the month before)");
  }).join("; ") + ". The table below lists every month.";
}

function TrendChart({ months, series }) {
  if (!months.length) return null;
  const W = 760, H = 230, P = { l: 52, r: 14, t: 12, b: 26 };
  const vals = series.flatMap((s) => months.map((m) => Number(m[s.key]) || 0));
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals);
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const x = (i) => P.l + (months.length === 1 ? iw / 2 : (i * iw) / (months.length - 1));
  const y = (v) => P.t + ih * (1 - (v - min) / (max - min));
  const ticks = [0, 1, 2, 3, 4].map((i) => min + ((max - min) * i) / 4);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="td-sc-svg" role="img" aria-label={trendSummary(months, series)}>
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="#EBE6DC" />
            <text x={P.l - 6} y={y(v) + 4} textAnchor="end" className="td-sc-axis">{shortMoney(v)}</text>
          </g>
        ))}
        {months.map((m, i) => (
          <text key={m.m} x={x(i)} y={H - 6} textAnchor="middle" className="td-sc-axis">
            {new Date(m.m + "T00:00:00").toLocaleString("en-US", { month: "short" })}
          </text>
        ))}
        {series.map((s) => (
          <g key={s.key}>
            <polyline fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round"
              points={months.map((m, i) => x(i) + "," + y(Number(m[s.key]) || 0)).join(" ")} />
            {months.map((m, i) => (
              <circle key={m.m} cx={x(i)} cy={y(Number(m[s.key]) || 0)} r="3.2" fill={s.color} tabIndex={0}
                aria-label={s.label + ", " + scMonthLabel(m.m) + ": " + money(m[s.key])} className="td-sc-point">
                <title>{s.label} · {scMonthLabel(m.m)}: {money(m[s.key])}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <div className="td-sc-legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
      </div>
    </div>
  );
}

/**
 * The report builder. Filters narrow the row set, the grouping decides how the
 * summary is cut, and both exports take exactly what is on screen — so a figure
 * in a spreadsheet can always be traced back to the filters that produced it.
 */
function TransactionReport({ jobs }) {
  const [preset, setPreset] = useState("this_month");
  const [customFrom, setCustomFrom] = useState(isoDay(startOfMonth(new Date())));
  const [customTo, setCustomTo] = useState(isoDay(new Date()));
  const [groupBy, setGroupBy] = useState("week");
  const [direction, setDirection] = useState("in");
  const [fType, setFType] = useState("");
  const [fMethod, setFMethod] = useState("");
  const [fTrade, setFTrade] = useState("");
  const [fStage, setFStage] = useState("");
  const [fVendor, setFVendor] = useState("");
  const [fCategory, setFCategory] = useState("");
  const [fStatus, setFStatus] = useState("");
  // "" = every job (the default, so cash always reconciles); "live" hides
  // lost/abandoned jobs; "dead" shows only them.
  const [fJobStatus, setFJobStatus] = useState("");
  const [search, setSearch] = useState("");
  const [showRows, setShowRows] = useState(false);
  const [busy, setBusy] = useState("");

  const [from, to] = useMemo(() => {
    if (preset === "custom") return [dayStart(customFrom), dayEnd(customTo)];
    const [a, b] = DATE_PRESETS[preset].range();
    return [dayStart(a), dayEnd(b)];
  }, [preset, customFrom, customTo]);

  const { rows: allRows, undated } = useMemo(() => buildLedgerRows(jobs), [jobs]);

  // Which ledgers the "Show" choice includes. "both" stays payments + costs
  // (cash only); "all" adds client credits on top.
  const showIn = ["in", "both", "all"].includes(direction);
  const showOut = ["out", "vendor", "both", "all"].includes(direction);
  const showCredit = ["credit", "all"].includes(direction);
  // Vendor credits: their own option, the vendor view (costs + credits), and Everything.
  const showVCredit = ["vcredit", "vendor", "all"].includes(direction);
  const showNet = showIn && showOut;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!from || !to) return [];
    return allRows.filter((r) => {
      if (!(r.when >= from && r.when <= to)) return false;
      if (r.direction === "in" && !showIn) return false;
      if (r.direction === "out" && !showOut) return false;
      if (r.direction === "credit" && !showCredit) return false;
      if (r.direction === "vcredit" && !showVCredit) return false;
      if (fType && r.typeKey !== fType) return false;
      if (fMethod && r.method !== fMethod) return false;
      if (fTrade && r.tradeKey !== fTrade) return false;
      if (fStage && r.stageKey !== fStage) return false;
      if (fVendor && r.vendor !== fVendor) return false;
      if (fCategory && r.category !== fCategory) return false;
      if (fStatus && r.status !== fStatus) return false;
      if (fJobStatus === "live" && r.jobStatusKey !== "live") return false;
      if (fJobStatus === "dead" && r.jobStatusKey === "live") return false;
      if (q && !(String(r.customer).toLowerCase().includes(q) ||
                 String(r.vendor).toLowerCase().includes(q) ||
                 String(r.address).toLowerCase().includes(q) ||
                 String(r.note).toLowerCase().includes(q) ||
                 jobNo(r.jobNumber).toLowerCase().includes(q) ||
                 String(r.projectRef).toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => b.when - a.when);
  }, [allRows, from, to, showIn, showOut, showCredit, showVCredit, fType, fMethod, fTrade, fStage, fVendor, fCategory, fStatus, fJobStatus, search]);

  const groups = useMemo(() => {
    const g = GROUPINGS[groupBy] || GROUPINGS.none;
    const map = new Map();
    rows.forEach((r) => {
      const key = g.key(r.when, r);
      const e = map.get(key) || { key, count: 0, moneyIn: 0, moneyOut: 0, credits: 0, vcredits: 0 };
      e.count += 1;
      if (r.direction === "in") e.moneyIn += r.amount;
      else if (r.direction === "out") e.moneyOut += r.amount;
      else if (r.direction === "credit") e.credits += r.amount;
      else if (r.direction === "vcredit") e.vcredits += r.amount;
      map.set(key, e);
    });
    const dateGrouped = ["day", "week", "month", "quarter", "year"].includes(groupBy);
    return [...map.values()]
      .map((e) => ({ ...e, net: e.moneyIn - e.moneyOut, label: groupLabel(groupBy, e.key) }))
      .sort((a, b) => dateGrouped ? (a.key < b.key ? 1 : -1) : (b.moneyIn + b.moneyOut + b.credits + b.vcredits) - (a.moneyIn + a.moneyOut + a.credits + a.vcredits));
  }, [rows, groupBy]);

  const totalIn = rows.filter((r) => r.direction === "in").reduce((s, r) => s + r.amount, 0);
  const totalOut = rows.filter((r) => r.direction === "out").reduce((s, r) => s + r.amount, 0);
  const totalCredit = rows.filter((r) => r.direction === "credit").reduce((s, r) => s + r.amount, 0);
  const creditJobs = new Set(rows.filter((r) => r.direction === "credit").map((r) => r.jobNumber)).size;
  const totalVCredit = rows.filter((r) => r.direction === "vcredit").reduce((s, r) => s + r.amount, 0);
  // Rows on lost/abandoned jobs stay in every total above; this only says how
  // many there are, because those jobs are missing from Balances owed.
  const deadRows = rows.filter((r) => r.jobStatusKey !== "live");
  const deadJobs = new Set(deadRows.map((r) => r.jobNumber)).size;

  const vendorNames = useMemo(
    () => [...new Set(allRows.filter((r) => r.vendor).map((r) => r.vendor))].sort(), [allRows]);

  const rangeLabel = isoDay(from) + "_to_" + isoDay(to);
  const filenameBase = "tradedesk_" +
    ({ in: "client-payments", out: "vendor-costs", vendor: "vendor-costs-and-credits", vcredit: "vendor-credits", credit: "client-credits", both: "payments-and-costs", all: "all-transactions" }[direction] || "transactions") +
    "_" + rangeLabel;

  const doExport = async (kind) => {
    if (!rows.length) return;
    setBusy(kind);
    try {
      if (kind === "csv") exportCsv(rows, filenameBase + ".csv");
      else await exportXlsx(rows, filenameBase + ".xlsx", groups);
    } catch (err) {
      alert("Export failed: " + (err && err.message ? err.message : String(err)));
    } finally {
      setBusy("");
    }
  };

  const reset = () => {
    setFType(""); setFMethod(""); setFTrade(""); setFStage("");
    setFVendor(""); setFCategory(""); setFStatus(""); setFJobStatus(""); setSearch("");
  };
  const activeFilters = [fType, fMethod, fTrade, fStage, fVendor, fCategory, fStatus, fJobStatus, search].filter(Boolean).length;

  return (
    <div className="td-panel td-report">
      <div className="td-panel-head">
        <span><SlidersHorizontal size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Payment reports</span>
        <div className="td-report-actions">
          <button className="td-btn" disabled={!rows.length || busy} onClick={() => doExport("csv")}>
            <Download size={13} /> {busy === "csv" ? "Exporting…" : "CSV"}
          </button>
          <button className="td-btn" disabled={!rows.length || busy} onClick={() => doExport("xlsx")}>
            <FileSpreadsheet size={13} /> {busy === "xlsx" ? "Building…" : "Excel"}
          </button>
        </div>
      </div>

      <div className="td-report-controls">
        <label className="td-deal-field">
          <span className="td-field-label">Period</span>
          <select className="td-select" value={preset} onChange={(e) => setPreset(e.target.value)}>
            {Object.entries(DATE_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        {preset === "custom" && (
          <>
            <label className="td-deal-field">
              <span className="td-field-label">From</span>
              <input className="td-input" type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">To</span>
              <input className="td-input" type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </label>
          </>
        )}
        <label className="td-deal-field">
          <span className="td-field-label">Show</span>
          <select className="td-select" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="in">Client payments (money in)</option>
            <option value="out">Vendor costs (money out)</option>
            <option value="vendor">Vendor costs + vendor credits</option>
            <option value="vcredit">Vendor credits</option>
            <option value="credit">Client credits</option>
            <option value="both">Payments + costs</option>
            <option value="all">Everything (incl. credits)</option>
          </select>
        </label>
        <label className="td-deal-field">
          <span className="td-field-label">Group</span>
          <select className="td-select" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
            {Object.entries(GROUPINGS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>

        {showIn && (
          <>
            <label className="td-deal-field">
              <span className="td-field-label">Payment type</span>
              <select className="td-select" value={fType} onChange={(e) => setFType(e.target.value)}>
                <option value="">All types</option>
                {paymentTypeKeys().map((k) => <option key={k} value={k}>{PAYMENT_TYPES[k].label}</option>)}
              </select>
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Method</span>
              <select className="td-select" value={fMethod} onChange={(e) => setFMethod(e.target.value)}>
                <option value="">All methods</option>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </>
        )}

        {showOut && (
          <>
            <label className="td-deal-field">
              <span className="td-field-label">Cost category</span>
              <select className="td-select" value={fCategory} onChange={(e) => setFCategory(e.target.value)}>
                <option value="">All categories</option>
                {VENDOR_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Vendor</span>
              <select className="td-select" value={fVendor} onChange={(e) => setFVendor(e.target.value)}>
                <option value="">All vendors</option>
                {vendorNames.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
            <label className="td-deal-field">
              <span className="td-field-label">Status</span>
              <select className="td-select" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
                <option value="">Paid and pending</option>
                <option value="paid">Paid only</option>
                <option value="pending">Pending only</option>
              </select>
            </label>
          </>
        )}

        <label className="td-deal-field">
          <span className="td-field-label">Trade</span>
          <select className="td-select" value={fTrade} onChange={(e) => setFTrade(e.target.value)}>
            <option value="">All trades</option>
            {tradeKeysFor(jobs).map((k) => <option key={k} value={k}>{TRADES[k] ? TRADES[k].label : k}</option>)}
          </select>
        </label>
        <label className="td-deal-field">
          <span className="td-field-label">Stage</span>
          <select className="td-select" value={fStage} onChange={(e) => setFStage(e.target.value)}>
            <option value="">All stages</option>
            {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <label className="td-deal-field">
          <span className="td-field-label">Job status</span>
          <select className="td-select" value={fJobStatus} onChange={(e) => setFJobStatus(e.target.value)}>
            <option value="">All jobs</option>
            <option value="live">Hide lost jobs</option>
            <option value="dead">Lost / abandoned only</option>
          </select>
        </label>
        <label className="td-deal-field td-report-search">
          <span className="td-field-label">Search</span>
          <input className="td-input" placeholder={showCredit ? "Customer, vendor, address, job #, credit reason" : "Customer, vendor, address, job #"} value={search}
            onChange={(e) => setSearch(e.target.value)} />
        </label>
        {activeFilters > 0 && (
          <button className="td-btn td-report-reset" onClick={reset}>
            <X size={13} /> Clear {activeFilters} filter{activeFilters === 1 ? "" : "s"}
          </button>
        )}
      </div>

      <div className="td-report-totals">
        <div><span className="td-field-label">Transactions</span><strong>{rows.length}</strong></div>
        {showIn && <div><span className="td-field-label">Money in</span><strong className="td-text-green">{money(totalIn)}</strong></div>}
        {showOut && <div><span className="td-field-label">Money out</span><strong className="td-text-red">{money(totalOut)}</strong></div>}
        {showNet && <div title="Cash only — client credits are not money in or out"><span className="td-field-label">Net</span><strong className={totalIn - totalOut < 0 ? "td-text-red" : "td-text-green"}>{money(totalIn - totalOut)}</strong></div>}
        {showCredit && <div title="Taken off what clients owe. Not cash, not refunds."><span className="td-field-label">Credits applied</span><strong className="td-credit-text">{totalCredit ? "\u2212" + money(totalCredit) : money(0)}</strong></div>}
        {showCredit && <div><span className="td-field-label">Jobs credited</span><strong>{creditJobs}</strong></div>}
        {showVCredit && <div title="Taken back off job costs by vendors. Not cash — refund checks included."><span className="td-field-label">Vendor credits</span><strong className="td-credit-text">{money(totalVCredit)}</strong></div>}
        {showVCredit && showOut && <div title="Vendor costs less vendor credits"><span className="td-field-label">Net vendor cost</span><strong>{money(totalOut - totalVCredit)}</strong></div>}
        {deadRows.length > 0 && (
          <div title="Included in the totals. These jobs are lost or abandoned, so they are not in Booked, the Scorecard or Balances owed.">
            <span className="td-field-label">On lost jobs</span>
            <strong className="td-text-red">{deadRows.length} row{deadRows.length === 1 ? "" : "s"} · {deadJobs} job{deadJobs === 1 ? "" : "s"}</strong>
          </div>
        )}
        {undated > 0 && (
          <div title="These have no usable payment date, so they cannot belong to any period.">
            <span className="td-field-label">Undated</span>
            <strong className="td-text-red">{undated}</strong>
          </div>
        )}
        <div className="td-report-range">
          {from && to ? isoDay(from) + " → " + isoDay(to) : "Pick a valid date range"}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={CalendarIcon} title="Nothing in this period"
          sub="Widen the date range or clear a filter." />
      ) : (
        <>
          <div className="td-table-wrap">
            <table className="td-table">
              <thead>
                <tr>
                  <th>{GROUPINGS[groupBy].label.replace(/^By /, "").replace(/^No grouping$/, "Total")}</th>
                  <th className="td-num">Count</th>
                  {showIn && <th className="td-num">Money in</th>}
                  {showOut && <th className="td-num">Money out</th>}
                  {showNet && <th className="td-num">Net</th>}
                  {showCredit && <th className="td-num">Credits applied</th>}
                  {showVCredit && <th className="td-num">Vendor credits</th>}
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.key}>
                    <td>{g.label}</td>
                    <td className="td-num">{g.count}</td>
                    {showIn && <td className="td-num td-text-green">{money(g.moneyIn)}</td>}
                    {showOut && <td className="td-num td-text-red">{money(g.moneyOut)}</td>}
                    {showNet && <td className={"td-num " + (g.net < 0 ? "td-text-red" : "td-text-green")}>{money(g.net)}</td>}
                    {showCredit && <td className="td-num td-credit-text">{g.credits ? "\u2212" + money(g.credits) : money(0)}</td>}
                    {showVCredit && <td className="td-num td-credit-text">{money(g.vcredits)}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Total</strong></td>
                  <td className="td-num"><strong>{rows.length}</strong></td>
                  {showIn && <td className="td-num"><strong>{money(totalIn)}</strong></td>}
                  {showOut && <td className="td-num"><strong>{money(totalOut)}</strong></td>}
                  {showNet && <td className="td-num"><strong>{money(totalIn - totalOut)}</strong></td>}
                  {showCredit && <td className="td-num"><strong>{totalCredit ? "\u2212" + money(totalCredit) : money(0)}</strong></td>}
                  {showVCredit && <td className="td-num"><strong>{money(totalVCredit)}</strong></td>}
                </tr>
              </tfoot>
            </table>
          </div>

          <button className="td-btn td-report-toggle" onClick={() => setShowRows((s) => !s)}>
            <ArrowDownUp size={13} /> {showRows ? "Hide" : "Show"} the {rows.length} individual transaction{rows.length === 1 ? "" : "s"}
          </button>

          {showRows && (
            <div className="td-table-wrap">
              <table className="td-table">
                <thead>
                  <tr>
                    <th>Date</th><th>Type</th><th className="td-num">Amount</th>
                    <th>Customer</th><th>Job</th><th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 500).map((r) => (
                    <tr key={r.direction + r.id}>
                      <td>{fmtDate(r.date)}</td>
                      <td>{r.typeLabel}{r.fromCrm && <span className="td-ghl-badge" style={{ marginLeft: 6 }}>GHL</span>}</td>
                      <td className={"td-num " + (r.direction === "in" ? "td-text-green" : (r.direction === "credit" || r.direction === "vcredit") ? "td-credit-text" : "td-text-red")}>
                        {r.direction === "in" ? "" : r.direction === "vcredit" ? "+" : "\u2212"}{moneyDec(r.amount)}
                      </td>
                      <td>{r.customer}</td>
                      <td>{jobNo(r.jobNumber)}{r.jobStatusKey !== "live" && <span className="td-linked-lost" style={{ marginLeft: 6 }}>{r.jobStatusLabel}</span>}</td>
                      <td className="td-cell-sub">
                        {[r.method, r.vendor, (r.direction === "out" || r.direction === "vcredit") ? r.status : null, (r.direction === "credit" || r.direction === "vcredit") && r.note ? "\u201c" + r.note + "\u201d" : r.note]
                          .filter(Boolean).join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 500 && (
                <div className="td-report-trunc">
                  Showing the first 500 of {rows.length}. The export includes all of them.
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* =========================================================================
   GLOBAL STYLE
   ========================================================================= */

/* =========================================================================
   CALENDAR — who is where, and when
   -------------------------------------------------------------------------
   The board answers "what stage is this job at". This answers "who is working
   on Thursday", which the board cannot, because a column has no dates in it.

   Two views over the same events. The month grid is for "what is happening in
   November"; the per-person timeline is for "is Mike free that week", and the
   second question is the one that actually gets asked when someone rings up
   wanting a date.

   A person's colour comes from their assignee row and never changes, so the
   same green means the same crew in every month you page through.
   ========================================================================= */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The street line, which is what identifies a job at a glance on a small block. */
const shortAddress = (job) =>
  String((job && job.customerAddress) || "").split(",")[0].trim() || (job && job.customerName) || "";

const sameDay = (a, b) =>
  a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * Stack overlapping bars so none hides another. Each lane records the first
 * column it is free from; a segment drops into the first lane whose free point
 * has been passed. Longest-first within a start column, so the long run of work
 * sits above the one-day visit rather than under it.
 */
function packLanes(segments) {
  const freeFrom = [];
  segments.forEach((s) => {
    let lane = 0;
    while (freeFrom[lane] !== undefined && freeFrom[lane] > s.colStart) lane++;
    s.lane = lane;
    freeFrom[lane] = s.colEnd + 1;
  });
  return segments.reduce((m, s) => Math.max(m, s.lane + 1), 0);
}

/**
 * Every booking that can be drawn. An assignment with no start date is a
 * decision about who, not about when — it belongs on the card, and putting it
 * somewhere arbitrary on the calendar would be a lie. No end date reads as a
 * single day. Both Calendar tabs draw from this one list.
 */
function useCalendarEvents(jobs, assigneeById) {
  return useMemo(() => {
    const out = [];
    jobs.forEach((j) => {
      (j.assignments || []).forEach((a) => {
        if (!assigneeRole(a.role).scheduled) return;
        const start = dayStart(a.startDate);
        if (!start) return;
        const end = dayStart(a.endDate) || start;
        if (end < start) return;
        out.push({ id: a.id, job: j, assignment: a, person: assigneeById.get(a.assigneeId), start, end });
      });
    });
    return out;
  }, [jobs, assigneeById]);
}

/**
 * Where the SyncFlow calendar is published. Set VITE_SYNCFLOW_URL in Netlify
 * to the app's published address; without it the tab explains what is missing.
 */
const SYNCFLOW_URL = String(import.meta.env.VITE_SYNCFLOW_URL || "").replace(/\/+$/, "");
const SYNCFLOW_ORIGIN = (() => { try { return SYNCFLOW_URL ? new URL(SYNCFLOW_URL).origin : ""; } catch { return ""; } })();
const CAL_TAB_KEY = "tradedesk-calendar-tab";

const CALENDAR_TABS = [
  { key: "crew", label: "Crew calendar", icon: Users },
  { key: "syncflow", label: "SyncFlow", icon: CalendarCheck },
];

function CalendarView({ ctx }) {
  const { jobs, assigneeById } = ctx;
  const events = useCalendarEvents(jobs, assigneeById);
  const [tab, setTab] = useState(() => {
    try { return localStorage.getItem(CAL_TAB_KEY) === "syncflow" ? "syncflow" : "crew"; } catch { return "crew"; }
  });
  const choose = (key) => {
    setTab(key);
    try { localStorage.setItem(CAL_TAB_KEY, key); } catch { /* storage off — still switches */ }
  };

  return (
    <div className="td-cal-wrap">
      <div className="td-cal-tabs" role="tablist" aria-label="Calendar">
        {CALENDAR_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={cls("td-cal-tab", tab === t.key && "active")} onClick={() => choose(t.key)}>
            <t.icon size={14} /> {t.label}
          </button>
        ))}
      </div>
      {tab === "syncflow"
        ? <SyncFlowCalendar ctx={ctx} events={events} />
        : <CrewCalendar ctx={ctx} events={events} />}
    </div>
  );
}

/** "2026-12-21T00:00:00" in the browser's zone, which is how SyncFlow reads all-day events. */
const localIso = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T00:00:00";
};

/**
 * The same bookings the crew calendar draws, in the shape SyncFlow takes. Days
 * only, so each one is all-day and ends at midnight after its last day. The
 * trade picks SyncFlow's colour; a service visit is "service" whatever the trade.
 */
const toSyncFlowBooking = (ev) => {
  const person = ev.person ? ev.person.name : "Unassigned";
  const trade = ev.assignment.role === "service" ? "service" : (ev.job.trade || "roofing");
  return {
    id: String(ev.id),
    jobId: String(ev.job.id),
    title: person + " · " + shortAddress(ev.job),
    start: localIso(ev.start),
    end: localIso(addDaysTo(ev.end, 1)),
    allDay: true,
    category: trade,
    location: ev.job.customerAddress || "",
    notes: [ev.job.customerName, jobRef(ev.job), assigneeRole(ev.assignment.role).label].filter(Boolean).join(" · "),
    person,
    role: ev.assignment.role,
    assigneeId: ev.assignment.assigneeId,
  };
};

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A booking SyncFlow asks to save or remove, checked against the same rules as
 * the job card before it goes through the same save: the office, and a project
 * manager on their own jobs, book and remove crews; anyone else may only move
 * the dates of a crew already on a job they can see. Returns null when the
 * request is fine, else why not.
 */
function checkSyncFlowBooking(ctx, d) {
  const job = ctx.jobs.find((j) => j.id === d.jobId);
  if (!job) return "That job is not one you can see.";
  if (d.type === "remove-booking") {
    if (!ctx.canBookCrew(job)) return "Only the office or this job's project manager can take someone off it.";
    if (!(job.assignments || []).some((a) => a.id === d.assignmentId)) return "That booking is gone already.";
    return null;
  }
  const b = d.booking;
  if (!assigneeRole(b.role).scheduled || !ASSIGNEE_ROLES[b.role]) return "That role is not booked on the calendar.";
  if (!YMD.test(b.startDate || "") || !YMD.test(b.endDate || "")) return "Those dates did not come through.";
  if (b.endDate < b.startDate) return "The last day is before the first day.";
  const person = ctx.assigneeById.get(b.assigneeId);
  if (!person || person.role !== b.role) return "Pick someone for that role.";
  if (!b.assignmentId) {
    if (!ctx.canBookCrew(job)) return "Only the office or this job's project manager can book a crew on it.";
    if (!person.active) return person.name + " is retired.";
    return null;
  }
  const current = (job.assignments || []).find((a) => a.id === b.assignmentId);
  if (!current) return "That booking is gone already.";
  // As on the job card, a booking's person and role are fixed; only its dates move.
  if (current.assigneeId !== b.assigneeId || current.role !== b.role) {
    return "To change who is booked, remove the booking and book the new person.";
  }
  return null;
}

/**
 * SyncFlow, the scheduling calendar built for Sean's and Kenny's service
 * bookings, shown in a frame. It is fed the bookings above over postMessage
 * once it says it is ready, and again whenever they change. Crews can be
 * booked, moved and removed from there: each request comes back here, is
 * checked like the job card, and goes through the job card's own save.
 * Moving a booking changes only its dates, the same as on the job card.
 */
function SyncFlowCalendar({ ctx, events }) {
  const { jobs, assignees, canBookCrew } = ctx;
  const frameRef = useRef(null);
  // Counts "ready" messages, so a SyncFlow that reloads inside the frame is fed again.
  const [ready, setReady] = useState(0);
  const [notice, setNotice] = useState("");

  const bookings = useMemo(() => events.map(toSyncFlowBooking), [events]);

  /**
   * Sean's and Kenny's appointments from their GHL service calendars, so a
   * slot booked from SyncFlow (or in GHL) shows on the calendar. Re-read when
   * SyncFlow says it booked one, and every few minutes while the tab is open.
   */
  const [appointments, setAppointments] = useState([]);
  const [apptTick, setApptTick] = useState(0);
  useEffect(() => {
    if (!SYNCFLOW_ORIGIN) return undefined;
    let live = true;
    const now = Date.now();
    repo.serviceAppointments(now - 90 * 86400000, now + 180 * 86400000)
      .then((list) => { if (live) setAppointments(list); })
      .catch((e) => { if (live) setNotice(e.message || "Couldn't load Sean's and Kenny's appointments."); });
    return () => { live = false; };
  }, [apptTick]);
  useEffect(() => {
    if (!SYNCFLOW_ORIGIN) return undefined;
    const t = setInterval(() => setApptTick((n) => n + 1), 5 * 60000);
    return () => clearInterval(t);
  }, []);

  /**
   * What SyncFlow's booking form offers: live jobs, people on scheduled roles
   * (retired ones only where they are already booked, as on the job card),
   * and whether this user may book or remove people at all.
   */
  const options = useMemo(() => {
    const booked = new Set(events.map((ev) => ev.assignment.assigneeId));
    return {
      jobs: jobs
        .filter((j) => !deadStatus(j) && !isPaidCompleted(j))
        .sort((a, b) => (b.number || 0) - (a.number || 0))
        .map((j) => ({
          id: String(j.id),
          label: (j.customerName || "Job") + " · " + jobRef(j),
          sub: j.customerAddress || "",
          canBook: canBookCrew(j),
        })),
      people: assignees
        .filter((p) => assigneeRole(p.role).scheduled && (p.active || booked.has(p.id)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((p) => ({ id: p.id, name: p.name, role: p.role })),
      roles: scheduledRoleKeys().map((k) => ({ key: k, label: assigneeRole(k).label })),
      // True when there is at least one job this user may book crews on.
      canManage: jobs.some((j) => canBookCrew(j)),
      // Customers on live jobs, for SyncFlow's Sean / Kenny booking form. One
      // row per person: the same email or phone on two jobs is one contact.
      contacts: (() => {
        const seen = new Set();
        const out = [];
        jobs.filter((j) => !deadStatus(j)).sort((a, b) => (b.number || 0) - (a.number || 0)).forEach((j) => {
          const name = String(j.customerName || "").trim();
          if (!name) return;
          const email = String(j.customerEmail || "").trim();
          const phone = String(j.customerPhone || "").trim();
          const key = (email || phone || name + "|" + (j.customerAddress || "")).toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          const parts = name.split(/\s+/);
          out.push({
            id: String(j.id),
            name,
            firstName: parts[0] || name,
            lastName: parts.slice(1).join(" "),
            email,
            phone,
            address: j.customerAddress || "",
          });
        });
        return out;
      })(),
    };
  }, [jobs, assignees, events, canBookCrew]);

  // The latest ctx for the message handler, without re-subscribing on every render.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  useEffect(() => {
    if (!SYNCFLOW_ORIGIN) return undefined;
    const onMessage = (e) => {
      if (e.origin !== SYNCFLOW_ORIGIN) return;
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data || {};
      if (d.source !== "syncflow") return;
      const c = ctxRef.current;
      if (d.type === "ready") setReady((n) => n + 1);
      if (d.type === "open-job" && d.jobId) c.setSelectedJobId(d.jobId);
      if (d.type === "refresh-appointments") {
        // GHL can take a moment to list a new booking; read now and again shortly.
        setApptTick((n) => n + 1);
        setTimeout(() => setApptTick((n) => n + 1), 4000);
      }
      if (d.type === "save-booking" && d.booking) {
        const b = { ...d.booking };
        const why = checkSyncFlowBooking(c, { type: d.type, jobId: b.jobId, booking: b });
        if (why) { setNotice(why); return; }
        setNotice("");
        if (b.assignmentId) {
          c.updateAssignment(b.jobId, b.assignmentId, { startDate: b.startDate, endDate: b.endDate });
        } else {
          c.addAssignment({ jobId: b.jobId, role: b.role, assigneeId: b.assigneeId,
            startDate: b.startDate, endDate: b.endDate });
        }
      }
      if (d.type === "remove-booking") {
        const why = checkSyncFlowBooking(c, d);
        if (why) { setNotice(why); return; }
        setNotice("");
        c.removeAssignment(d.jobId, d.assignmentId);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (!ready || !frameRef.current || !frameRef.current.contentWindow) return;
    frameRef.current.contentWindow.postMessage(
      { source: "tradedesk", type: "bookings", bookings, options, appointments }, SYNCFLOW_ORIGIN);
  }, [ready, bookings, options, appointments]);

  if (!SYNCFLOW_ORIGIN) {
    return (
      <div className="td-panel">
        <EmptyState icon={CalendarCheck} title="SyncFlow is not connected yet"
          sub="Set VITE_SYNCFLOW_URL in Netlify to the SyncFlow app's published address, then redeploy." />
      </div>
    );
  }

  return (
    <div className="td-panel td-syncflow">
      {notice && (
        <div className="td-syncflow-notice" role="alert">
          {notice}
          <IconBtn icon={X} title="Dismiss" onClick={() => setNotice("")} />
        </div>
      )}
      <iframe ref={frameRef} className="td-syncflow-frame" title="SyncFlow calendar"
        src={SYNCFLOW_URL + "/?embed=tradedesk"} />
    </div>
  );
}

function CrewCalendar({ ctx, events }) {
  const { assigneeById, setSelectedJobId, search } = ctx;
  const [mode, setMode] = useState("month");
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const [roleFilter, setRoleFilter] = useState("all");
  const [personFilter, setPersonFilter] = useState("all");
  const [popover, setPopover] = useState(null);

  const today = dayStart(new Date());
  const monthStart = cursor;
  const monthEnd = useMemo(
    () => dayStart(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0)), [cursor]);
  const daysInMonth = monthEnd.getDate();

  const needle = search.trim().toLowerCase();
  const filtered = useMemo(() => events.filter((ev) => {
    if (roleFilter !== "all" && ev.assignment.role !== roleFilter) return false;
    if (personFilter !== "all" && ev.assignment.assigneeId !== personFilter) return false;
    if (!needle) return true;
    const hay = [ev.job.customerName, ev.job.customerAddress, jobRef(ev.job),
                 ev.person && ev.person.name].filter(Boolean).join(" ").toLowerCase();
    return hay.includes(needle);
  }), [events, roleFilter, personFilter, needle]);

  const inMonth = useMemo(
    () => filtered.filter((ev) => ev.end >= monthStart && ev.start <= monthEnd),
    [filtered, monthStart, monthEnd]);

  // Only people who actually appear this month, so the timeline is not mostly
  // empty rows for crews working elsewhere.
  const peopleThisMonth = useMemo(() => {
    const seen = new Map();
    inMonth.forEach((ev) => { if (ev.person && !seen.has(ev.person.id)) seen.set(ev.person.id, ev.person); });
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [inMonth]);

  const everyone = useMemo(() => {
    const seen = new Map();
    events.forEach((ev) => { if (ev.person && !seen.has(ev.person.id)) seen.set(ev.person.id, ev.person); });
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [events]);

  const weeks = useMemo(() => {
    const out = [];
    let cur = startOfWeek(monthStart);
    const last = startOfWeek(monthEnd);
    while (cur <= last) { out.push(cur); cur = addDaysTo(cur, 7); }
    return out;
  }, [monthStart, monthEnd]);

  /** Clip events to a window and turn them into grid-placed segments. */
  const segmentsFor = (list, winStart, winEnd) => {
    const segs = list
      .filter((ev) => ev.end >= winStart && ev.start <= winEnd)
      .map((ev) => {
        const s = ev.start < winStart ? winStart : ev.start;
        const e = ev.end > winEnd ? winEnd : ev.end;
        return {
          ev,
          // Rounded, not floored: a window that spans a daylight-saving change
          // is 6.96 or 7.04 days long, and flooring would shunt every bar after
          // the change back a column.
          colStart: Math.round((s - winStart) / 86400000),
          colEnd: Math.round((e - winStart) / 86400000),
          openLeft: ev.start < winStart,
          openRight: ev.end > winEnd,
        };
      })
      .sort((a, b) => a.colStart - b.colStart || (b.colEnd - b.colStart) - (a.colEnd - a.colStart));
    const lanes = packLanes(segs);
    return { segs, lanes };
  };

  const openPopover = (e, ev) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPopover({ ev, x: r.left, y: r.bottom + 6 });
  };

  const monthLabel = monthStart.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const Bar = ({ s }) => {
    const color = (s.ev.person && s.ev.person.color) || "#4A6070";
    return (
      <button type="button"
        className={cls("td-cal-bar", s.openLeft && "td-cal-bar-l", s.openRight && "td-cal-bar-r")}
        style={{
          gridColumn: (s.colStart + 1) + " / span " + (s.colEnd - s.colStart + 1),
          gridRow: s.lane + 1,
          background: color,
          color: textOn(color),
        }}
        onClick={(e) => openPopover(e, s.ev)}
        title={(s.ev.person ? s.ev.person.name : "Unknown") + " · " + shortAddress(s.ev.job) + " · " +
               fmtDateRange(s.ev.assignment.startDate, s.ev.assignment.endDate)}>
        <span className="td-cal-bar-text">
          <strong>{s.ev.person ? s.ev.person.name : "Unknown"}</strong>
          <span>{shortAddress(s.ev.job)}</span>
        </span>
      </button>
    );
  };

  return (
    <div className="td-cal">
      <div className="td-panel">
        <div className="td-panel-head td-cal-head">
          <div className="td-cal-nav">
            <button className="td-btn td-btn-sm" onClick={() => setCursor(startOfMonth(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1)))} aria-label="Previous month"><ChevronLeft size={14} /></button>
            <button className="td-btn td-btn-sm" onClick={() => setCursor(startOfMonth(new Date()))}>Today</button>
            <button className="td-btn td-btn-sm" onClick={() => setCursor(startOfMonth(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)))} aria-label="Next month"><ChevronRight size={14} /></button>
            <div className="td-cal-month">{monthLabel}</div>
          </div>

          <div className="td-cal-controls">
            <select className="td-select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="all">All roles</option>
              {scheduledRoleKeys().map((k) => <option key={k} value={k}>{assigneeRole(k).label}</option>)}
            </select>
            <select className="td-select" value={personFilter} onChange={(e) => setPersonFilter(e.target.value)}>
              <option value="all">Everyone</option>
              {everyone.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <div className="td-cal-modes">
              <button type="button" className={cls("td-cal-mode", mode === "month" && "active")} onClick={() => setMode("month")}>
                <LayoutGrid size={13} /> Month
              </button>
              <button type="button" className={cls("td-cal-mode", mode === "people" && "active")} onClick={() => setMode("people")}>
                <Users size={13} /> By person
              </button>
            </div>
          </div>
        </div>

        {inMonth.length === 0 ? (
          <EmptyState icon={CalendarIcon} title={"Nothing scheduled in " + monthLabel}
            sub="Assign an installer or a service crew on a job card and give them a date range — it shows up here." />
        ) : mode === "month" ? (
          <div className="td-cal-month-grid">
            <div className="td-cal-weekdays">
              {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
            </div>
            {weeks.map((w) => {
              const wEnd = addDaysTo(w, 6);
              const { segs, lanes } = segmentsFor(inMonth, w, wEnd);
              return (
                <div className="td-cal-week" key={+w}>
                  <div className="td-cal-days">
                    {WEEKDAYS.map((_, i) => {
                      const d = addDaysTo(w, i);
                      return (
                        <div key={i} className={cls("td-cal-day",
                          d.getMonth() !== monthStart.getMonth() && "td-cal-day-out",
                          sameDay(d, today) && "td-cal-day-today")}>
                          <span className="td-cal-daynum">{d.getDate()}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="td-cal-lanes" style={{ gridTemplateRows: "repeat(" + Math.max(lanes, 1) + ", auto)" }}>
                    {segs.map((s) => <Bar key={s.ev.id} s={s} />)}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="td-cal-people-scroll">
            <div className="td-cal-people" style={{ "--days": daysInMonth }}>
              <div className="td-cal-people-row td-cal-people-head">
                <div className="td-cal-person-name" />
                <div className="td-cal-person-track td-cal-person-dates">
                  {Array.from({ length: daysInMonth }, (_, i) => {
                    const d = addDaysTo(monthStart, i);
                    return (
                      <div key={i} className={cls("td-cal-pday", sameDay(d, today) && "td-cal-day-today",
                        (d.getDay() === 0 || d.getDay() === 6) && "td-cal-pday-weekend")}>
                        <span>{WEEKDAYS[(d.getDay() + 6) % 7][0]}</span>
                        <strong>{d.getDate()}</strong>
                      </div>
                    );
                  })}
                </div>
              </div>
              {peopleThisMonth.map((p) => {
                const mine = inMonth.filter((ev) => ev.person && ev.person.id === p.id);
                const { segs, lanes } = segmentsFor(mine, monthStart, monthEnd);
                return (
                  <div className="td-cal-people-row" key={p.id}>
                    <div className="td-cal-person-name">
                      <span className="td-cal-dot" style={{ background: p.color }} />
                      <span className="td-cal-person-label">{p.name}</span>
                    </div>
                    <div className="td-cal-person-track"
                      style={{ gridTemplateRows: "repeat(" + Math.max(lanes, 1) + ", auto)" }}>
                      {segs.map((s) => <Bar key={s.ev.id} s={s} />)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {popover && (
        <CalendarPopover ev={popover.ev} x={popover.x} y={popover.y}
          assigneeById={assigneeById}
          onClose={() => setPopover(null)}
          onOpenJob={() => { setSelectedJobId(popover.ev.job.id); setPopover(null); }} />
      )}
    </div>
  );
}

/**
 * The detail behind a block. A bar is too small to carry the job number, the
 * stage and who else is on site, so it carries the address and this carries
 * the rest.
 */
function CalendarPopover({ ev, x, y, assigneeById, onClose, onOpenJob }) {
  const ref = useRef(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener("keydown", onKey);
    // Deferred: the click that opened this popover is still propagating, and
    // without the delay it closes itself on the way back up.
    const t = setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      clearTimeout(t);
    };
  }, [onClose]);

  const job = ev.job;
  const stage = STAGES.find((s) => s.key === job.stage);
  const others = (job.assignments || [])
    .filter((a) => a.id !== ev.assignment.id)
    .map((a) => ({ a, p: assigneeById.get(a.assigneeId) }))
    .filter((o) => o.p);

  // Keep it on screen when the bar that opened it sits near an edge.
  const left = Math.min(Math.max(8, x), (typeof window !== "undefined" ? window.innerWidth : 1200) - 308);
  const color = (ev.person && ev.person.color) || "#4A6070";

  return (
    <div className="td-cal-pop" ref={ref} style={{ left, top: y }} role="dialog">
      <div className="td-cal-pop-head">
        <span className="td-assign-chip" style={{ background: color, color: textOn(color) }}>
          {ev.person ? ev.person.name : "Unknown"}
        </span>
        <span className="td-cell-sub">{assigneeRole(ev.assignment.role).label}</span>
        <div style={{ flex: 1 }} />
        <IconBtn icon={X} title="Close" onClick={onClose} />
      </div>

      <div className="td-cal-pop-dates">
        <CalendarIcon size={13} /> {fmtDateRange(ev.assignment.startDate, ev.assignment.endDate)}
      </div>

      <div className="td-cal-pop-job">
        <div className="td-cal-pop-addr"><Building2 size={13} /> {job.customerAddress || "—"}</div>
        <div className="td-cell-sub">{job.customerName} · {jobRef(job)}</div>
        <div className="td-cal-pop-meta">
          <StatusPill>{stage ? stage.label : job.stage}</StatusPill>
          <span className="td-cal-pop-amt">{money(job.contractAmount)}</span>
        </div>
      </div>

      {others.length > 0 && (
        <div className="td-cal-pop-others">
          <span className="td-field-label">Also on this job</span>
          {others.map(({ a, p }) => (
            <div key={a.id} className="td-cal-pop-other">
              <span className="td-cal-dot" style={{ background: p.color }} />
              <span>{p.name}</span>
              <span className="td-cell-sub">{assigneeRole(a.role).label}</span>
              {a.startDate && <span className="td-cell-sub">{fmtDateRange(a.startDate, a.endDate)}</span>}
            </div>
          ))}
        </div>
      )}

      <button className="td-btn td-btn-primary td-btn-sm td-cal-pop-open" onClick={onOpenJob}>
        Open job <ChevronRight size={13} />
      </button>
    </div>
  );
}

/* =========================================================================
   SCHEDULE MATCH REVIEW
   -------------------------------------------------------------------------
   A scheduled task reads the installer calendars and ties each event back to
   a job. Event titles are typed by people, so they come in every shape:
   "Solid Shield-Thompson Roof", "Mario - 1219 Winton Roof Install". When the
   task can narrow an event to several jobs but not one, it parks it here with
   its candidates.

   This page records which job was meant, and nothing else. It does not touch
   the job, the calendars or the CRM — the task does all of that on its next
   run, reading the decision made here. Keep it that way: a page that both
   decides and acts would double-apply the moment the task retried.
   ========================================================================= */

// Loose containment either way, so "Roof" matches "Roofing" and
// "27800 Parkview Dr" matches "27800 Parkview Dr, Euclid OH 44132". Only ever
// used to tint a field as corroborating — never to pick for anyone.
const looseHit = (a, b) => {
  const norm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
};

function ScheduleReviewView({ ctx }) {
  const { reviewRows, reviewRecent, reviewLoading, reviewError, loadReview } = ctx;
  const [tab, setTab] = useState("pending");

  return (
    <div className="td-view">
      <style>{`
        .td-rev-head{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;}
        .td-rev-head p{margin:0;font-size:12.5px;line-height:1.5;color:#6E675C;max-width:70ch;flex-basis:100%;}
        .td-rev-card{border:1px solid #EBE6DC;border-radius:11px;background:#fff;
          padding:15px 16px;margin-bottom:13px;}
        .td-rev-title{font-size:15px;font-weight:650;line-height:1.35;word-break:break-word;}
        .td-rev-meta{display:flex;flex-wrap:wrap;gap:5px 11px;margin-top:4px;
          font-size:12px;color:#6E675C;}
        .td-rev-src{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;
          background:#EEF3F5;color:#3F6E80;font-size:11px;font-weight:650;letter-spacing:.03em;}
        .td-rev-parsed{display:flex;flex-wrap:wrap;gap:6px;margin:11px 0 3px;}
        .td-rev-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;
          background:#F5F2EC;font-size:11.5px;color:#4A443B;}
        .td-rev-chip b{font-weight:650;color:#8A8478;font-weight:600;}
        .td-rev-cands{display:grid;gap:9px;margin-top:12px;
          grid-template-columns:repeat(auto-fit,minmax(240px,1fr));}
        .td-rev-cand{text-align:left;border:1.5px solid #EBE6DC;border-radius:9px;background:#fff;
          padding:11px 12px;font:inherit;cursor:pointer;display:block;width:100%;}
        .td-rev-cand:hover{border-color:#C9C1B2;}
        .td-rev-cand.sel{border-color:#3F8EA6;background:#F2F8FA;}
        .td-rev-cand-name{font-size:13.5px;font-weight:650;}
        .td-rev-cand-row{font-size:12px;color:#6E675C;margin-top:3px;line-height:1.45;
          word-break:break-word;}
        .td-rev-hit{background:#E6EFE8;color:#2F6B46;border-radius:4px;padding:0 4px;font-weight:600;}
        .td-rev-open{display:inline-flex;align-items:center;gap:4px;margin-top:7px;
          font-size:11.5px;color:#3F6E80;background:none;border:none;padding:0;cursor:pointer;}
        .td-rev-none{margin-top:9px;}
        .td-rev-empty{margin-top:10px;padding:9px 12px;border-radius:8px;background:#FDF3E3;
          color:#8A5A12;font-size:12.5px;line-height:1.5;}
        .td-rev-actions{display:flex;align-items:center;flex-wrap:wrap;gap:9px;margin-top:13px;
          padding-top:12px;border-top:1px solid #F0ECE3;}
        .td-rev-msg{font-size:12px;flex-basis:100%;}
        .td-rev-msg-err{color:#9B3A20;}
        .td-rev-msg-ok{color:#2F6B46;}
        .td-rev-recent{width:100%;border-collapse:collapse;}
        .td-rev-recent td,.td-rev-recent th{text-align:left;font-size:12.5px;padding:9px 10px 9px 0;
          border-bottom:1px solid #F0ECE3;vertical-align:top;}
        .td-rev-recent th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#8A8478;}
        .td-rev-stale{color:#8A5A12;font-size:11.5px;}
        @media (max-width:560px){
          .td-rev-cands{grid-template-columns:1fr;}
          .td-rev-actions .td-btn{flex:1;justify-content:center;}
        }
      `}</style>

      <div className="td-rev-head">
        <div className="td-segment">
          <button className={cls("td-segment-btn", tab === "pending" && "active")}
            onClick={() => setTab("pending")}>
            Needs a decision{reviewRows.length ? " (" + reviewRows.length + ")" : ""}
          </button>
          <button className={cls("td-segment-btn", tab === "recent" && "active")}
            onClick={() => setTab("recent")}>Recent</button>
        </div>
        <button className="td-btn td-btn-sm" onClick={loadReview} disabled={reviewLoading}>
          <RefreshCw size={13} className={cls(reviewLoading && "td-spin")} /> Refresh
        </button>
        <p>
          Calendar events the sync could not tie to one job. Picking the right job here is
          all this page does — the scheduled task reads the decision on its next run and
          does the scheduling.
        </p>
      </div>

      {reviewError && <div className="td-access-err"><AlertTriangle size={14} /> {reviewError}</div>}

      {tab === "pending" ? (
        reviewLoading && reviewRows.length === 0 ? (
          <div className="td-muted-line"><RefreshCw size={13} className="td-spin" /> Loading…</div>
        ) : reviewRows.length === 0 ? (
          <EmptyState icon={CalendarCheck} title="Nothing waiting"
            sub="Every calendar event matched a job on its own." />
        ) : reviewRows.map((row) => (
          <ScheduleReviewRow key={row.id} ctx={ctx} row={row} />
        ))
      ) : (
        <ScheduleReviewRecent ctx={ctx} rows={reviewRecent} />
      )}
    </div>
  );
}

function ScheduleReviewRow({ ctx, row }) {
  const [picked, setPicked] = useState(null); // job_id | "__none"
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);       // { text, err }
  const empty = row.candidates.length === 0;

  const confirm = async () => {
    if (!picked || busy) return;
    setBusy(true); setMsg(null);
    try {
      const saved = await repo.resolveScheduleReview(row.id, picked === "__none" ? null : picked);
      if (!saved) {
        // Someone else decided it, or the task moved it on. Saying "saved"
        // here would be a lie the next run would expose.
        setMsg({ text: "This one was already handled or the event changed — refreshing.", err: true });
        await ctx.loadReview();
        return;
      }
      await ctx.loadReview();
    } catch (e) {
      setMsg({ text: e && e.message ? e.message : "That could not be saved.", err: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="td-rev-card">
      <div className="td-rev-title">{row.eventTitle}</div>
      <div className="td-rev-meta">
        <span className="td-rev-src">{row.source === "ghl" ? "GHL" : "GOOGLE"}</span>
        <span>{row.eventStart ? fmtDateTime(row.eventStart) : "no date on the event"}</span>
        {row.otherEventId && <span>· linked to the other calendar</span>}
      </div>

      <div className="td-rev-parsed">
        {[["Installer", row.parsed.installer], ["Customer", row.parsed.customer],
          ["Address", row.parsed.address], ["Job type", row.parsed.jobType]]
          .filter(([, v]) => v)
          .map(([k, v]) => <span key={k} className="td-rev-chip"><b>{k}</b> {v}</span>)}
        {!row.parsed.installer && !row.parsed.customer && !row.parsed.address && !row.parsed.jobType && (
          <span className="td-rev-chip">nothing could be read out of the title</span>
        )}
      </div>

      {empty ? (
        <div className="td-rev-empty">
          No job in TradeDesk looked like a match for this event. Marking it "none of these"
          tells the sync to leave it alone.
        </div>
      ) : (
        <div className="td-rev-cands">
          {row.candidates.map((c, i) => (
            <ScheduleReviewCandidate key={c.job_id || i} ctx={ctx} c={c} parsed={row.parsed}
              selected={picked === c.job_id} onPick={() => setPicked(c.job_id)} />
          ))}
        </div>
      )}

      <div className="td-rev-none">
        <button type="button"
          className={cls("td-rev-cand", picked === "__none" && "sel")}
          onClick={() => setPicked("__none")}>
          <span className="td-rev-cand-name">None of these</span>
          <span className="td-rev-cand-row">Leave this event unscheduled and out of the sync.</span>
        </button>
      </div>

      <div className="td-rev-actions">
        <button className="td-btn td-btn-primary td-btn-sm" onClick={confirm} disabled={!picked || busy}>
          {busy ? <RefreshCw size={13} className="td-spin" /> : <Check size={13} />} Confirm
        </button>
        {picked && !busy && (
          <button className="td-btn td-btn-sm td-btn-ghost" onClick={() => setPicked(null)}>Clear</button>
        )}
        {msg && <div className={cls("td-rev-msg", msg.err ? "td-rev-msg-err" : "td-rev-msg-ok")}>{msg.text}</div>}
      </div>
    </div>
  );
}

function ScheduleReviewCandidate({ ctx, c, parsed, selected, onPick }) {
  // Only offer to open a job this browser actually has; a candidate the task
  // wrote for a job since deleted would otherwise open an empty modal.
  const known = ctx.jobs.some((j) => j.id === c.job_id);
  const hit = (field, against) => looseHit(field, against);

  return (
    <div className={cls("td-rev-cand", selected && "sel")} onClick={onPick}
      role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(); } }}>
      <div className="td-rev-cand-name">
        <span className={cls(hit(c.customer_name, parsed.customer) && "td-rev-hit")}>
          {c.customer_name || "(no name)"}
        </span>
      </div>
      {c.address && (
        <div className="td-rev-cand-row">
          <span className={cls(hit(c.address, parsed.address) && "td-rev-hit")}>{c.address}</span>
        </div>
      )}
      <div className="td-rev-cand-row">
        {c.job_number ? "Job " + c.job_number : "no job number"}
        {c.job_type ? " · " : ""}
        {c.job_type && (
          <span className={cls(hit(c.job_type, parsed.jobType) && "td-rev-hit")}>{c.job_type}</span>
        )}
      </div>
      {(c.assigned_installer || c.scheduled_date) && (
        <div className="td-rev-cand-row">
          {c.assigned_installer && (
            <span className={cls(hit(c.assigned_installer, parsed.installer) && "td-rev-hit")}>
              {c.assigned_installer}
            </span>
          )}
          {c.assigned_installer && c.scheduled_date ? " · " : ""}
          {c.scheduled_date && fmtDateNum(c.scheduled_date)}
        </div>
      )}
      {known && (
        <button type="button" className="td-rev-open"
          onClick={(e) => { e.stopPropagation(); ctx.setSelectedJobId(c.job_id); }}>
          <ExternalLink size={11} /> Open this job
        </button>
      )}
    </div>
  );
}

function ScheduleReviewRecent({ ctx, rows }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const undo = async (row) => {
    setBusy(row.id); setErr("");
    try {
      const back = await repo.undoScheduleReview(row.id);
      if (!back) setErr("That one has already been carried out, so it cannot be undone.");
      await ctx.loadReview();
    } catch (e) {
      setErr(e && e.message ? e.message : "That could not be undone.");
    } finally {
      setBusy("");
    }
  };

  if (rows.length === 0) {
    return <EmptyState icon={CalendarCheck} title="Nothing in the last 14 days" />;
  }

  const label = { resolved: "Matched", no_match: "No match", applied: "Scheduled", stale: "Stale" };

  return (
    <div className="td-panel">
      {err && <div className="td-access-err"><AlertTriangle size={14} /> {err}</div>}
      <table className="td-rev-recent">
        <thead>
          <tr><th>Event</th><th>Decision</th><th>Who</th><th /></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <div style={{ fontWeight: 600 }}>{r.eventTitle}</div>
                <div className="td-cell-sub">
                  {r.source === "ghl" ? "GHL" : "Google"}
                  {r.eventStart ? " · " + fmtDateTime(r.eventStart) : ""}
                </div>
                {r.status === "stale" && (
                  <div className="td-rev-stale">
                    The calendar event changed after this was queued — it will be re-checked
                    on the next run.
                  </div>
                )}
              </td>
              <td>
                {label[r.status] || r.status}
                {r.appliedAt && <div className="td-cell-sub">carried out {fmtDate(r.appliedAt)}</div>}
              </td>
              <td>
                {r.resolvedBy || "—"}
                {r.resolvedAt && <div className="td-cell-sub">{fmtDate(r.resolvedAt)}</div>}
              </td>
              <td>
                {/* Undo is gone the moment the task has acted: the schedule is
                    out in the world by then and this page cannot pull it back. */}
                {!r.appliedAt && (r.status === "resolved" || r.status === "no_match") && (
                  <button className="td-btn td-btn-sm td-btn-ghost" disabled={busy === r.id}
                    onClick={() => undo(r)}>
                    {busy === r.id ? <RefreshCw size={12} className="td-spin" /> : null} Undo
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* =========================================================================
   ACCESS — who can sign in, and what they get
   -------------------------------------------------------------------------
   Visible only to a super administrator, and only because the Access item is
   left out of the nav for everyone else. That is not the control: every
   function this screen calls checks is_super_admin() in Postgres and raises
   42501 otherwise, and user_roles is writable by nobody else at all. The anon
   key ships inside the browser bundle, so a screen is never a permission.

   Two things are set here, and they do different jobs:

     Role   — what the person can see. 'admin' is the office: every job, every
              payment, the reports. 'project_manager' is their own jobs only,
              with the contract amount but no other money.
     Person — which name on the assignment lists is this login. can_see_job()
              matches on exactly that, so a project manager with nobody linked
              sees an empty board, which is why that case is called out below.
   ========================================================================= */

function AccessView({ ctx }) {
  const { assignees, reload } = ctx;
  const [users, setUsers] = useState(null);
  const [roles, setRoles] = useState([]);
  const [ghlUsers, setGhlUsers] = useState([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const load = React.useCallback(async () => {
    try {
      const [u, r, g] = await Promise.all([
        repo.listUsers(), repo.listAppRoles(),
        // The GHL directory is optional: if it cannot be read the rest of the
        // screen still works, it just has no GoHighLevel names to offer.
        repo.listGhlUsers().catch(() => []),
      ]);
      setUsers(u);
      setRoles(r);
      setGhlUsers(g || []);
      setErr("");
    } catch (e) {
      setUsers([]);
      setErr(e && e.message ? e.message : "Could not read the user list.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Every change here alters what somebody else is allowed to load, so the
  // whole app is re-read afterwards rather than patched in place — including
  // this user's own role, which they can lower but (by the database guard)
  // never to the point of leaving nobody in charge.
  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
      await load();
      await reload();
      setErr("");
    } catch (e) {
      setErr(e && e.message ? e.message : "That change was refused.");
    } finally {
      setBusy("");
    }
  };

  const unlinked = assignees.filter((a) => !a.userId && a.active !== false);
  // GoHighLevel side: which GHL person opens TradeDesk from the sidebar as
  // which login. 'linked' was set here or by a past sign-in; 'email' is the
  // automatic match td-sso will make on first visit. A login holds one GHL user.
  const ghlOf = (userId) => ghlUsers.filter((g) => g.user_id === userId);
  const ghlPickable = ghlUsers.filter((g) => !g.deleted && g.link_kind !== "linked");
  const emailOf = (userId) => ((users || []).find((x) => x.user_id === userId) || {}).email || "";
  const refreshGhl = () => run("ghl-refresh", async () => {
    await repo.refreshGhlUsers();
    await new Promise((r) => setTimeout(r, 4000));
  });
  const linkedTo = (userId) => assignees.filter((a) => a.userId === userId);
  const roleLabel = (key) => (roles.find((r) => r.key === key) || {}).label || key;

  return (
    <div className="td-view">
      <style>{`
        .td-access-head{margin-bottom:14px;}
        .td-access-head h2{margin:0 0 4px;font-size:16px;font-weight:650;}
        .td-access-head p{margin:0;font-size:12.5px;line-height:1.5;color:#6E675C;max-width:66ch;}
        .td-access-user{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;
          padding:13px 15px;border-bottom:1px solid #EBE6DC;}
        .td-access-user:last-child{border-bottom:none;}
        .td-access-who{min-width:230px;flex:1;}
        .td-access-email{font-size:13.5px;font-weight:600;word-break:break-all;}
        .td-access-seen{font-size:11.5px;color:#8A8478;margin-top:2px;}
        .td-access-people{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:2;min-width:260px;}
        .td-access-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 6px 3px 9px;
          border-radius:999px;font-size:11.5px;font-weight:600;color:#fff;}
        .td-access-chip button{border:none;background:transparent;color:inherit;cursor:pointer;
          padding:0;display:inline-flex;opacity:.75;}
        .td-access-chip button:hover{opacity:1;}
        .td-access-ghl{background:#2F5D8A;color:#fff;}
        .td-access-warn{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;
          color:#9B3A20;background:#FBEDE9;border-radius:6px;padding:3px 8px;}
        .td-access-err{display:flex;align-items:center;gap:8px;margin-bottom:12px;padding:9px 12px;
          border-radius:8px;background:#FBEDE9;color:#9B3A20;font-size:12.5px;}
        .td-access-foot{margin-top:14px;font-size:12px;line-height:1.6;color:#6E675C;}
        .td-access-foot strong{color:#3A352E;}
      `}</style>

      <div className="td-access-head">
        <h2>Access</h2>
        <p>
          Who can sign in to TradeDesk and what they get once they do. Office staff see
          everything; a project manager sees only the jobs they are assigned to, with the
          contract amount but no payments, margin or reports. Accounts themselves are created
          in Supabase — this is where they are given a role and matched to a name.
        </p>
      </div>

      {err && <div className="td-access-err"><AlertTriangle size={14} /> {err}</div>}

      <div className="td-panel">
        {users === null ? (
          <div className="td-muted-line" style={{ padding: 16 }}><RefreshCw size={13} className="td-spin" /> Loading…</div>
        ) : users.length === 0 ? (
          <EmptyState icon={Users} title="No sign-ins found" sub="Accounts are created in Supabase Authentication." />
        ) : users.map((u) => {
          const mine = linkedTo(u.user_id);
          const blind = u.role === "project_manager" && mine.length === 0;
          return (
            <div className="td-access-user" key={u.user_id}>
              <div className="td-access-who">
                <div className="td-access-email">{u.email}</div>
                <div className="td-access-seen">
                  {u.last_sign_in_at ? "last signed in " + timeAgo(u.last_sign_in_at) : "has never signed in"}
                </div>
              </div>

              <select className="td-select" style={{ minWidth: 165 }}
                value={u.role}
                disabled={busy === u.user_id}
                onChange={(e) => run(u.user_id, () => repo.setUserRole(u.user_id, e.target.value))}>
                {roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </select>

              <div className="td-access-people">
                {ghlOf(u.user_id).map((g) => (
                  <span key={"ghl-" + g.ghl_user_id} className="td-access-chip td-access-ghl"
                    title={g.link_kind === "linked"
                      ? "GoHighLevel user " + (g.email || "") + " signs in as this login"
                      : "Matched by email — signs in as this login on first visit from GoHighLevel"}>
                    <Link2 size={11} /> {g.name || g.email}{g.link_kind === "email" ? " (email)" : ""}
                    {g.link_kind === "linked" && (
                      <button type="button" title="Unlink GoHighLevel user"
                        onClick={() => run("ghl-" + g.ghl_user_id, () => repo.linkGhlUser(g.ghl_user_id, null))}>
                        <X size={11} />
                      </button>
                    )}
                  </span>
                ))}

                {mine.map((a) => (
                  <span key={a.id} className="td-access-chip"
                    style={{ background: a.color, color: textOn(a.color) }}
                    title={assigneeRole(a.role).label}>
                    {a.name}
                    <button type="button" title="Unlink"
                      onClick={() => run("link-" + a.id, () => repo.linkAssignee(a.id, null))}>
                      <X size={11} />
                    </button>
                  </span>
                ))}

                <select className="td-select" style={{ minWidth: 170 }} value=""
                  disabled={busy !== ""}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) return;
                    if (id.startsWith("ghl:")) {
                      const gid = id.slice(4);
                      run("ghl-" + gid, () => repo.linkGhlUser(gid, u.user_id));
                    } else run("link-" + id, () => repo.linkAssignee(id, u.user_id));
                  }}>
                  <option value="">Link a name…</option>
                  {!ghlOf(u.user_id).some((g) => g.link_kind === "linked") && ghlPickable.length > 0 && (
                    <optgroup label="GoHighLevel user">
                      {ghlPickable.map((g) => (
                        <option key={g.ghl_user_id} value={"ghl:" + g.ghl_user_id}>
                          {g.name || g.email}{g.email ? " — " + g.email : ""}
                          {g.user_id && g.user_id !== u.user_id ? " (now: " + emailOf(g.user_id) + ")" : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {assigneeRoleKeys().map((rk) => {
                    const opts = unlinked.filter((a) => a.role === rk);
                    if (!opts.length) return null;
                    return (
                      <optgroup key={rk} label={assigneeRole(rk).label}>
                        {opts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </optgroup>
                    );
                  })}
                </select>

                {blind && (
                  <span className="td-access-warn" title="can_see_job() matches on the linked name">
                    <AlertTriangle size={11} /> no name linked — sees no jobs
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="td-access-head" style={{ marginTop: 22, display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <h2>GoHighLevel users</h2>
          <p>
            Everyone in the Renew sub-account, refreshed nightly. Opening TradeDesk from the GoHighLevel
            sidebar signs a person in as the login shown here — matched by email unless linked above with
            “Link a name…”. Anyone without a login is refused.
          </p>
        </div>
        <button className="td-btn td-btn-sm" onClick={refreshGhl} disabled={busy !== ""}>
          <RefreshCw size={13} className={busy === "ghl-refresh" ? "td-spin" : ""} /> Refresh from GoHighLevel
        </button>
      </div>

      <div className="td-panel">
        {ghlUsers.length === 0 ? (
          <div className="td-muted-line" style={{ padding: 16 }}>
            No GoHighLevel users loaded yet. Use “Refresh from GoHighLevel”.
          </div>
        ) : (
          <div className="td-table-wrap">
            <table className="td-table">
              <thead>
                <tr><th>Name</th><th>GoHighLevel email</th><th>GHL role</th><th>Signs in as</th></tr>
              </thead>
              <tbody>
                {ghlUsers.map((g) => (
                  <tr key={g.ghl_user_id} style={g.deleted ? { opacity: 0.5 } : undefined}>
                    <td>{g.name || "—"}{g.deleted ? " (removed)" : ""}</td>
                    <td style={{ wordBreak: "break-all" }}>{g.email || "—"}</td>
                    <td>{[g.ghl_type, g.ghl_role].filter(Boolean).join(" · ") || "—"}</td>
                    <td>
                      {g.user_id ? (
                        <>{emailOf(g.user_id)} <span className="td-access-seen" style={{ display: "inline" }}>
                          {g.link_kind === "linked" ? "· linked" : "· by email"}</span></>
                      ) : (
                        <span className="td-access-warn"><AlertTriangle size={11} /> no TradeDesk login — refused</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="td-access-foot">
        <strong>{roleLabel("super_admin")}</strong> is the only role that can open this screen or
        change a role, and the database refuses the change that would leave nobody holding it.
        Hiding a tab is not access control: the same rules run in Postgres, so a restricted login
        is refused the rows even if it talks to the database directly.
      </div>
    </div>
  );
}

function GlobalStyle() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap');

      .td-root {
        --td-ink: #1B2027;
        --td-ink-border: #333B47;
        --td-ink-text: #E9E4D8;
        --td-ink-muted: #929BA8;
        --td-paper: #F3EFE6;
        --td-card: #FFFFFF;
        --td-border: #E1D8C4;
        --td-track: #EAE3D2;
        --td-text: #221E17;
        --td-muted: #6E6759;
        --td-accent: #D9531E;
        --td-amber: #B8860B;
        --td-green: #3F7D58;
        --td-red: #B23A2E;
        --td-radius: 5px;
        font-family: 'Inter', -apple-system, sans-serif;
        color: var(--td-text);
        background: var(--td-paper);
        width: 100%;
        min-height: 100vh;
        box-sizing: border-box;
      }
      .td-root *, .td-root *::before, .td-root *::after { box-sizing: border-box; }
      .td-root button, .td-root input, .td-root select, .td-root textarea { font-family: inherit; font-size: inherit; color: inherit; }
      .td-root :focus-visible { outline: 2px solid var(--td-accent); outline-offset: 1px; }
      @media (prefers-reduced-motion: reduce) { .td-root * { animation: none !important; transition: none !important; } }

      .td-loading-screen { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; gap: 10px; color: var(--td-muted); font-size: 13px; }
      .td-spin { animation: td-spin 1s linear infinite; color: var(--td-accent); }
      @keyframes td-spin { to { transform: rotate(360deg); } }

      /* ---------- Shell ---------- */
      /* No reset existed, so the browser's default 8px body margin sat under a
         100vh shell and gave the page 16px of scroll. Small, but it is enough
         to drag the board's horizontal scrollbar off the bottom of the screen. */
      html, body { margin: 0; padding: 0; height: 100%; }
      #root { height: 100%; }
      /* 100dvh rather than 100vh: on mobile, vh is the tallest possible
         viewport, so with the browser chrome showing the board's scrollbar
         ends up just off the bottom of the screen. dvh tracks the real one.
         The safe-area insets keep content clear of the notch and the home
         indicator when the app is installed and running standalone. */
      .td-shell { display: flex; height: 100vh; height: 100dvh; min-height: 560px;
        box-sizing: border-box;
        padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
      .td-sidebar { width: 216px; flex: none; background: var(--td-ink); color: var(--td-ink-text); display: flex; flex-direction: column; padding: 18px 14px; border-right: 1px solid var(--td-ink-border); }
      .td-brand { display: flex; align-items: center; gap: 10px; padding: 4px 6px 20px; }
      .td-brand-mark { width: 30px; height: 30px; border-radius: 4px; background: var(--td-accent); color: #fff; display: flex; align-items: center; justify-content: center; flex: none; }
      .td-brand-name { font-family: 'Oswald', sans-serif; font-weight: 600; font-size: 16px; letter-spacing: 0.02em; line-height: 1.1; }
      .td-brand-tag { font-size: 10px; color: var(--td-ink-muted); letter-spacing: 0.02em; margin-top: 2px; }
      .td-nav { display: flex; flex-direction: column; gap: 2px; flex: 1; }
      .td-nav-item { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border: none; background: transparent; color: var(--td-ink-muted); border-radius: 4px; cursor: pointer; text-align: left; font-size: 13px; font-weight: 500; border-left: 2px solid transparent; }
      .td-nav-item:hover { background: rgba(255,255,255,0.05); color: var(--td-ink-text); }
      .td-nav-item.active { background: rgba(217,83,30,0.14); color: #fff; border-left: 2px solid var(--td-accent); }
      .td-sidebar-foot { border-top: 1px solid var(--td-ink-border); padding-top: 12px; margin-top: 12px; }
      .td-trade-legend-title { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--td-ink-muted); margin-bottom: 8px; }
      .td-trade-legend { display: flex; flex-wrap: wrap; gap: 6px; }
      .td-legend-chip { width: 22px; height: 22px; border-radius: 4px; background: rgba(255,255,255,0.06); border: 1px solid var(--td-ink-border); color: var(--tc); display: flex; align-items: center; justify-content: center; }

      .td-main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
      .td-topbar { display: flex; align-items: center; gap: 14px; padding: 12px 22px; background: var(--td-ink); border-bottom: 1px solid var(--td-ink-border); color: var(--td-ink-text); }
      .td-hamburger { display: none; background: none; border: none; color: var(--td-ink-text); cursor: pointer; padding: 4px; }
      .td-topbar-title { font-family: 'Oswald', sans-serif; font-size: 15px; font-weight: 600; letter-spacing: 0.02em; white-space: nowrap; }
      .td-topbar-search { display: flex; align-items: center; gap: 8px; background: rgba(255,255,255,0.07); border: 1px solid var(--td-ink-border); border-radius: 4px; padding: 7px 10px; flex: 1; max-width: 380px; color: var(--td-ink-muted); }
      .td-topbar-search input { background: none; border: none; outline: none; color: var(--td-ink-text); width: 100%; }
      .td-topbar-search input::placeholder { color: var(--td-ink-muted); }
      /* min-height:0 lets a flex child actually shrink, which is what allows the
         board below to bound itself to the viewport instead of growing the page. */
      .td-content { flex: 1; overflow-y: auto; padding: 22px; display: flex; flex-direction: column; min-height: 0; }
      .td-view { display: flex; flex-direction: column; gap: 18px; }
      .td-view-flush { gap: 14px; flex: 1; min-height: 0; }

      /* ---------- Buttons / inputs ---------- */
      .td-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 13px; border-radius: 4px; border: 1px solid var(--td-border); background: var(--td-card); color: var(--td-text); font-size: 13px; font-weight: 500; cursor: pointer; }
      .td-btn:hover { border-color: #C9BDA0; }
      .td-btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .td-btn-primary { background: var(--td-accent); border-color: var(--td-accent); color: #fff; }
      .td-btn-primary:hover { background: #C24916; border-color: #C24916; }
      .td-btn-danger { color: var(--td-red); border-color: #E2B8AE; background: #FBF1EE; }
      .td-btn-danger:hover { background: #F6E2DC; }
      .td-btn-sm { padding: 5px 9px; font-size: 12px; }
      .td-iconbtn { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 4px; border: 1px solid var(--td-border); background: var(--td-card); color: var(--td-muted); cursor: pointer; flex: none; }
      .td-iconbtn:hover { border-color: #C9BDA0; color: var(--td-text); }
      .td-iconbtn-danger:hover { color: var(--td-red); border-color: #E2B8AE; }
      .td-link-btn { display: inline-flex; align-items: center; gap: 3px; background: none; border: none; color: var(--td-accent); font-size: 12.5px; font-weight: 600; cursor: pointer; padding: 2px; }
      .td-toggle-chip { display: inline-flex; align-items: center; gap: 5px; padding: 7px 11px; border-radius: 4px; border: 1px solid var(--td-border); background: var(--td-card); color: var(--td-muted); font-size: 12.5px; cursor: pointer; white-space: nowrap; }
      .td-toggle-chip.active { background: #E1EEE4; border-color: #BEDAC7; color: var(--td-green); }

      .td-input, .td-select, .td-textarea { width: 100%; padding: 8px 10px; border-radius: 4px; border: 1px solid var(--td-border); background: var(--td-card); color: var(--td-text); font-size: 13px; }
      .td-input:focus, .td-select:focus, .td-textarea:focus { border-color: var(--td-accent); }
      .td-textarea { resize: vertical; font-family: inherit; }
      .td-select { cursor: pointer; }
      .td-select-full { width: 100%; }
      .td-input-num { text-align: right; }

      .td-field { display: flex; flex-direction: column; gap: 5px; }
      .td-field-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--td-muted); font-weight: 600; }
      .td-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

      /* ---------- Modal ---------- */
      .td-doc-pick { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .td-doc-list { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
      .td-doc-chip { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; background: var(--td-paper); border: 1px solid var(--td-border); border-radius: 6px; padding: 2px 4px 2px 7px; font-size: 12px; }
      .td-doc-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
      a.td-doc-name { color: var(--td-text); text-decoration: underline; text-underline-offset: 2px; }
      .td-doc-x { background: none; border: none; color: var(--td-muted); cursor: pointer; padding: 2px; display: flex; border-radius: 4px; }
      .td-doc-x:hover, .td-doc-x:focus-visible { color: var(--td-red); background: rgba(0,0,0,0.05); }
      .td-toast-region { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 200; width: max-content; max-width: calc(100vw - 32px); pointer-events: none; }
      .td-toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; background: var(--td-ink); color: var(--td-ink-text); border-radius: 8px; padding: 10px 10px 10px 14px; box-shadow: 0 10px 30px rgba(15,12,6,0.35); font-size: 13.5px; }
      .td-toast-icon { color: #7FC79A; flex-shrink: 0; }
      .td-toast-msg { line-height: 1.4; }
      .td-toast-undo { background: none; border: 1px solid var(--td-ink-border); color: #F2C46D; font-weight: 700; border-radius: 6px; padding: 5px 10px; cursor: pointer; font-size: 13px; flex-shrink: 0; }
      .td-toast-undo:hover, .td-toast-undo:focus-visible { background: rgba(255,255,255,0.08); }
      .td-toast-close { background: none; border: none; color: var(--td-ink-muted); cursor: pointer; padding: 4px; display: flex; flex-shrink: 0; }
      .td-toast-close:hover, .td-toast-close:focus-visible { color: var(--td-ink-text); }
      .td-modal-veil { position: fixed; inset: 0; background: rgba(20,17,10,0.45); display: flex; align-items: center; justify-content: center; z-index: 100; padding: 16px; }
      .td-modal { background: var(--td-paper); border-radius: 8px; width: 100%; max-width: 460px; max-height: 88vh; display: flex; flex-direction: column; box-shadow: 0 24px 60px rgba(15,12,6,0.35); }
      .td-modal-wide { max-width: 780px; }
      .td-modal-head { display: flex; align-items: center; justify-content: space-between; padding: 16px 20px; border-bottom: 1px solid var(--td-border); font-family: 'Oswald', sans-serif; font-weight: 600; font-size: 15px; letter-spacing: 0.01em; }
      .td-modal-close { background: none; border: none; cursor: pointer; color: var(--td-muted); padding: 4px; }
      .td-modal-body { padding: 18px 20px; overflow-y: auto; }
      .td-modal-foot { display: flex; align-items: center; gap: 8px; padding: 14px 20px; border-top: 1px solid var(--td-border); }

      .td-notes { margin-top: 6px; }
      .td-notes-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; border-top: 1px dashed var(--td-border); padding-top: 14px; margin-bottom: 9px; }
      .td-notes-head .td-notes-title { border-top: none; padding-top: 0; margin-bottom: 0; }
      .td-note-form { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
      .td-notes-warn { margin-bottom: 8px; color: #8A5A00; }
      .td-note-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      .td-note { border: 1px solid var(--td-border); border-radius: 4px; padding: 8px 10px; background: var(--td-card); }
      .td-note-legacy { border-style: dashed; }
      .td-note-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; font-size: 12px; color: var(--td-muted); margin-bottom: 4px; }
      .td-note-author { font-weight: 600; color: var(--td-text); }
      .td-note-body { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.45; }
      .td-drawer-section-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--td-muted); font-weight: 700; margin-bottom: 9px; border-top: 1px dashed var(--td-border); padding-top: 14px; }
      .td-muted-line { font-size: 12.5px; color: var(--td-muted); font-style: italic; }
      .td-info-row { display: flex; align-items: center; gap: 9px; font-size: 13px; color: var(--td-text); margin-bottom: 4px; }
      .td-info-row svg { color: var(--td-muted); flex: none; }
      .td-comm-icon { width: 24px; height: 24px; border-radius: 50%; background: var(--td-track); color: var(--td-muted); display: flex; align-items: center; justify-content: center; flex: none; }

      /* ---------- Badges / pills ---------- */
      .td-trade-badge { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border-radius: 20px; background: color-mix(in srgb, var(--tc) 12%, white); color: var(--tc); font-size: 12px; font-weight: 600; border: 1px solid color-mix(in srgb, var(--tc) 30%, white); white-space: nowrap; }
      .td-trade-badge-sm { padding: 3px 8px; font-size: 11px; }
      .td-pill { display: inline-block; padding: 3px 9px; border-radius: 20px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; white-space: nowrap; }
      .td-pill-neutral { background: var(--td-track); color: var(--td-muted); }
      .td-pill-green { background: #E1EEE4; color: var(--td-green); }
      .td-pill-amber { background: #F3E7C9; color: #8A6A0B; }
      .td-pill-red { background: #F4DBD6; color: var(--td-red); }
      .td-text-red { color: var(--td-red); font-weight: 600; }
      .td-text-green { color: var(--td-green); font-weight: 600; }

      /* ---------- Stat cards ---------- */
      .td-stat-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
      .td-ticket-stat { background: var(--td-card); border: 1px solid var(--td-border); border-left: 3px solid var(--tc); border-radius: var(--td-radius); padding: 13px 14px; }
      .td-ticket-stat-top { display: flex; align-items: center; justify-content: space-between; color: var(--tc); margin-bottom: 8px; }
      .td-ticket-stat-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--td-muted); font-weight: 700; }
      .td-ticket-stat-value { font-family: 'Oswald', sans-serif; font-size: 22px; font-weight: 600; line-height: 1; }
      .td-ticket-stat-foot { font-size: 11.5px; color: var(--td-muted); margin-top: 6px; }

      .td-dash-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      .td-panel { background: var(--td-card); border: 1px solid var(--td-border); border-radius: var(--td-radius); padding: 14px 16px; }
      .td-panel-head { display: flex; align-items: center; justify-content: space-between; font-family: 'Oswald', sans-serif; font-size: 13px; font-weight: 600; letter-spacing: 0.01em; margin-bottom: 12px; }
      .td-list { display: flex; flex-direction: column; gap: 3px; }
      .td-list-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 6px; background: none; border: none; border-radius: 4px; cursor: pointer; text-align: left; }
      .td-list-row:hover { background: var(--td-paper); }
      .td-list-row-main { flex: 1; min-width: 0; }
      .td-list-row-title { font-size: 12.5px; font-weight: 600; }
      .td-list-row-sub { font-size: 11.5px; color: var(--td-muted); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .td-list-row-end { font-size: 11px; color: var(--td-muted); font-family: 'IBM Plex Mono', monospace; flex: none; }

      /* ---------- Charts ---------- */
      .td-barchart { display: flex; flex-direction: column; gap: 9px; }
      .td-barrow { display: grid; grid-template-columns: 130px 1fr 64px; align-items: center; gap: 8px; }
      .td-barrow-label { font-size: 11.5px; color: var(--td-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .td-barrow-track { height: 9px; background: var(--td-track); border-radius: 3px; overflow: hidden; }
      .td-barrow-fill { height: 100%; border-radius: 3px; }
      .td-barrow-value { font-size: 11.5px; font-family: 'IBM Plex Mono', monospace; text-align: right; }
      .td-donut-wrap { position: relative; margin: 0 auto; }
      .td-donut-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
      .td-donut-total { font-family: 'Oswald', sans-serif; font-size: 22px; font-weight: 600; }
      .td-donut-total-label { font-size: 10px; color: var(--td-muted); text-transform: uppercase; letter-spacing: 0.05em; }

      /* ---------- Progress bar ---------- */
      .td-progress-track { height: 7px; background: var(--td-track); border-radius: 4px; overflow: hidden; margin: 10px 0 16px; }
      .td-progress-fill { height: 100%; background: var(--td-accent); border-radius: 4px; transition: width 0.2s ease; }
      .td-progress-green { background: var(--td-green); }

      /* ---------- Tables ---------- */
      .td-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .td-filter-group { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      /* .td-select is width:100% for form fields, which in a flex row forces
         every control onto its own line. Toolbar and detail-header controls
         size to their content instead. */
      .td-filter-group .td-select, .td-deal-modal-row .td-select { width: auto; min-width: 140px; }
      .td-table-wrap { background: var(--td-card); border: 1px solid var(--td-border); border-radius: var(--td-radius); overflow: hidden; overflow-x: auto; }
      .td-table { width: 100%; border-collapse: collapse; font-size: 13px; }
      .td-table thead th { text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--td-muted); padding: 10px 14px; background: var(--td-paper); border-bottom: 1px solid var(--td-border); white-space: nowrap; }
      .td-table td { padding: 11px 14px; border-bottom: 1px solid var(--td-border); vertical-align: middle; }
      .td-table-row { cursor: pointer; }
      .td-table-row:hover { background: #FBF8F1; }
      .td-table tbody tr:last-child td { border-bottom: none; }
      .td-cell-name { font-weight: 600; }
      .td-cell-sub { color: var(--td-muted); font-size: 12px; display: flex; align-items: center; gap: 3px; }
      /* On a <td>, flex would break it out of the table layout and misalign the row divider. */
      td.td-cell-sub { display: table-cell; }
      .td-mono { font-family: 'IBM Plex Mono', monospace; font-size: 12px; }

      .td-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 50px 20px; color: var(--td-muted); text-align: center; background: var(--td-card); border: 1px dashed var(--td-border); border-radius: var(--td-radius); }
      .td-empty-title { font-weight: 600; font-size: 13.5px; color: var(--td-text); }
      .td-empty-sub { font-size: 12px; max-width: 280px; }

      /* ---------- Kanban / tickets ---------- */
      .td-segment { display: inline-flex; border: 1px solid var(--td-border); border-radius: 4px; overflow: hidden; }
      .td-segment-btn { padding: 7px 13px; background: var(--td-card); border: none; border-right: 1px solid var(--td-border); font-size: 12.5px; font-weight: 500; cursor: pointer; color: var(--td-muted); }
      .td-segment-btn:last-child { border-right: none; }
      .td-segment-btn.active { background: var(--td-ink); color: #fff; }

      /* The board scrolls sideways within the viewport, so the horizontal
         scrollbar is always reachable. Previously the columns grew to their
         content, the page grew with them, and the only way to the scrollbar was
         to scroll to the bottom of the longest column. Each column now scrolls
         its own cards vertically instead. */
      .td-kanban { display: flex; gap: 12px; overflow-x: auto; overflow-y: hidden;
        align-items: stretch; flex: 1; min-height: 0; padding-bottom: 4px; overscroll-behavior-x: contain; }
      .td-kanban-col { flex: none; width: 230px; background: #EAE4D4; border: 1px solid var(--td-border);
        border-radius: var(--td-radius); padding: 10px; min-height: 120px;
        display: flex; flex-direction: column; max-height: 100%; }
      .td-kanban-col-over { outline: 2px dashed var(--td-accent); outline-offset: -2px; }
      .td-kanban-col-head { display: flex; align-items: center; justify-content: space-between; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.02em; color: var(--td-muted); padding: 2px 2px 0; }
      .td-kanban-count { background: rgba(0,0,0,0.08); border-radius: 10px; padding: 1px 7px; font-size: 10.5px; }
      .td-kanban-col-total { font-family: 'IBM Plex Mono', monospace; font-size: 13px; font-weight: 600; padding: 4px 2px 10px; color: var(--td-text); }
      .td-kanban-col-body { display: flex; flex-direction: column; gap: 8px; min-height: 40px;
        flex: 1; overflow-y: auto; overscroll-behavior-y: contain; padding-right: 2px; }
      /* A visible track beats an invisible one you have to hunt for. */
      .td-kanban { scrollbar-width: auto; }
      .td-kanban::-webkit-scrollbar { height: 12px; }
      .td-kanban::-webkit-scrollbar-track { background: rgba(0,0,0,0.05); border-radius: 6px; }
      .td-kanban::-webkit-scrollbar-thumb { background: #BFB6A4; border-radius: 6px; border: 3px solid transparent; background-clip: content-box; }
      .td-kanban::-webkit-scrollbar-thumb:hover { background: #A69C88; background-clip: content-box; }
      .td-kanban-col-body::-webkit-scrollbar { width: 8px; }
      .td-kanban-col-body::-webkit-scrollbar-thumb { background: #C9C0AE; border-radius: 4px; }
      .td-select-on { background: #E9EFF3; border-color: #A9C3D2; }

      .td-ticket { position: relative; background: var(--td-card); border: 1px solid var(--td-border); border-left: 3px solid var(--tc); border-radius: 4px; padding: 10px 11px; cursor: grab; box-shadow: 0 1px 2px rgba(20,16,8,0.06); }
      .td-ticket:active { cursor: grabbing; }
      .td-ticket-dragging { opacity: 0.5; }
      .td-ticket-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 7px; }
      .td-ticket-no { font-family: 'IBM Plex Mono', monospace; font-size: 10px; color: var(--td-muted); letter-spacing: 0.02em; }
      .td-ticket-title { font-size: 12.5px; font-weight: 600; line-height: 1.3; margin-bottom: 4px; }
      .td-ticket-contact { font-size: 11.5px; color: var(--td-muted); margin-bottom: 8px; }
      .td-ticket-foot { display: flex; align-items: center; justify-content: space-between; border-top: 1px dashed var(--td-border); padding-top: 7px; }
      .td-ticket-value { font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; font-weight: 700; color: var(--td-text); }
      .td-ticket-date { font-size: 10.5px; color: var(--td-muted); }
      .td-ticket-flags { display: flex; flex-direction: column; gap: 3px; margin-top: 7px; }
      .td-ticket-flag { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 3px; width: fit-content; }
      .td-ticket-flag-red { background: #F4DBD6; color: var(--td-red); }
      .td-ticket-flag-amber { background: #F3E7C9; color: #8A6A0B; }
      .td-ticket-flag-green { background: #DCE9DA; color: #3E6B3A; }
      .td-ticket-flag-neutral { background: #EFEBE3; color: #6B6459; }
      .td-paidstatus { display: flex; flex-direction: column; gap: 6px; margin: 10px 0 4px; }
      .td-paidstatus-opts { display: flex; flex-wrap: wrap; gap: 8px; }
      .td-hold-toggle.td-paidstatus-on { background: #DCE9DA; border-color: #A9C9A4; color: #3E6B3A; }
      .td-ticket-flag-repair { background: #E2E4EE; color: #4A5480; }
      /* Lost or abandoned: still readable, visibly not live. */
      .td-ticket-dead { opacity: .62; }
      .td-combo-parts { display: block; color: #7A6A93; }
      .td-repair-icon { color: #4A5480; vertical-align: -2px; margin-right: 5px; }
      .td-repair-filter { display: inline-flex; align-items: center; gap: 6px; padding: 7px 11px;
        border: 1px solid #DCD5C9; background: #FDFCFA; color: #6B6459; border-radius: 7px;
        font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
      .td-repair-filter:hover { border-color: #C6BCA9; }
      .td-repair-filter.active { background: #E2E4EE; border-color: #B9BFD6; color: #4A5480; }
      .td-ticket-jobno { font-family: 'IBM Plex Mono', monospace; font-size: 10px; color: #A39A88; margin-top: -4px; }
      .td-ghl-badge { font-size: 9.5px; font-weight: 700; letter-spacing: .04em; padding: 2px 6px;
        border-radius: 3px; background: #E2E4EE; color: #4A5480; white-space: nowrap; }
      .td-idline { display: flex; gap: 18px; flex-wrap: wrap; padding: 0 0 14px; font-size: 12px; color: var(--td-muted); }
      .td-idline-item { font-family: 'IBM Plex Mono', monospace; }
      .td-idline-item strong { font-family: inherit; font-weight: 600; color: var(--td-muted); text-transform: uppercase;
        letter-spacing: .03em; font-size: 10.5px; margin-right: 5px; }
      .td-ticket-substage { font-size: 10.5px; font-weight: 600; color: #8A8478; letter-spacing: .01em;
        text-transform: uppercase; margin-top: 6px; }
      /* Collected in full: the card stops asking for attention. */
      .td-ticket-paid { background: #F6FAF5; border-color: #CBDFC7; }
      /* On hold outranks paid — a stalled job should look stalled. */
      .td-ticket-flagmark { position: absolute; top: 7px; right: 7px;
        display: inline-flex; pointer-events: none; }
      .td-ticket-flagmark + .td-ticket-head { padding-right: 20px; }
      .td-flag-icon { vertical-align: -2px; margin-right: 5px; }
      .td-flag-select.active { background: #FDF3E3; border-color: #E6D3A6; }
      .td-substage-chip { font-size: 10.5px; font-weight: 700; text-transform: uppercase;
        letter-spacing: .02em; color: #8A8478; background: #F0EBE1; border-radius: 4px; padding: 4px 8px; }
      .td-hold-toggle { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px;
        border: 1px solid #DCD5C9; background: #FDFCFA; color: #6B6459; border-radius: 7px;
        font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
      .td-hold-toggle:hover { border-color: #C6BCA9; }
      .td-hold-toggle.active { background: #FDF3E3; border-color: #E6D3A6; color: #8A5A12; }
      .td-hold-toggle.td-lost-toggle:hover { border-color: #D9A497; color: #9A2E1C; }
      .td-hold-toggle:disabled { opacity: .6; cursor: default; }
      .td-lost-chip { font-size: 11.5px; padding: 3px 8px; align-self: center; }
      /* Job type: sits beside the repair toggle and reads as its sibling. */
      .td-type-select { padding: 6px 10px; border: 1px solid #DCD5C9; background: #FDFCFA; color: #6B6459;
        border-radius: 7px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
      .td-type-select:hover { border-color: #C6BCA9; }
      .td-idline-edit { display: inline-flex; align-items: center; }
      .td-projno-input { width: 96px; padding: 3px 7px; font-family: 'IBM Plex Mono', monospace; font-size: 12px; }
      .td-needs-id { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600;
        color: #8A6A0B; background: #F3E7C9; border-radius: 4px; padding: 2px 7px; align-self: center; }
      .td-needs-id-inline { margin-left: 6px; padding: 1px 6px; font-size: 10.5px; }
      .td-form-note { margin: -4px 0 0; font-size: 12px; line-height: 1.5; color: var(--td-muted); }
      .td-form-note-warn { color: #8A6A0B; }
      .td-sc-types { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px;
        margin: 0 0 14px; padding: 10px 14px; border: 1px solid #EBE6DC; border-radius: 8px; font-size: 13px; }
      .td-sc-types-head { font-weight: 600; color: var(--td-muted); }
      .td-sc-type { display: inline-flex; align-items: baseline; gap: 6px; }
      .td-sc-type-label { color: #6B6459; }
      .td-sc-type-sub { font-size: 12px; color: var(--td-muted); }
      .td-sc-type-warn { display: inline-flex; align-items: center; gap: 5px; color: #8A6A0B; font-size: 12px; }

      .td-deal-modal-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }

      /* ---------- Ageing: stalled jobs ---------- */
      /* Strong enough to find across a full column at a glance, light enough
         that the figures on the card stay readable. */
      .td-ticket-overdue { box-shadow: 0 0 0 1px #C25B47 inset, 0 1px 3px rgba(178,58,46,.18); }
      .td-ticket-flag-overdue { background: #F6CFC6; color: #8C2D1C; }
      .td-age-emoji { font-size: 12px; line-height: 1; filter: saturate(1.1); }
      .td-ticket-flagmark { gap: 3px; align-items: center; }
      .td-age-panel { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 18px;
        padding: 10px 13px; margin-top: 2px; border: 1px solid var(--td-border);
        border-radius: var(--td-radius); background: #FBF9F5; }
      .td-age-panel-hot { background: #FDEEEA; border-color: #E0B3A8; }
      .td-age-item { display: flex; flex-direction: column; gap: 2px; }
      .td-age-item strong { font-family: 'IBM Plex Mono', monospace; font-size: 15px; font-weight: 700; }
      .td-age-gap { display: flex; align-items: center; gap: 7px; width: 100%;
        padding: 8px 10px; border-radius: 7px; background: #F3E7C9; color: #8A6A0B;
        font-size: 12.5px; font-weight: 600; }
      .td-age-gap svg { flex: none; }

      /* ---------- Reports: named reports (monthly scorecard) ---------- */
      .td-rpt-tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
      .td-rpt-tab { border: 1px solid var(--td-border); background: var(--td-card); border-radius: 999px;
        padding: 6px 14px; font-size: 13px; font-weight: 600; cursor: pointer; color: inherit; }
      .td-rpt-tab-on { background: #2B2A27; border-color: #2B2A27; color: #fff; }
      .td-sc .td-stat-row { margin-bottom: 14px; }
      .td-bal .td-stat-row { grid-template-columns: repeat(5, 1fr); }
      @media (max-width: 1100px) { .td-bal .td-stat-row { grid-template-columns: repeat(3, 1fr); } }
      @media (max-width: 900px) { .td-bal .td-stat-row { grid-template-columns: 1fr 1fr; } }
      .td-sc .td-report-controls { grid-template-columns: repeat(auto-fit, minmax(165px, 220px)); }
      .td-sc-chart { margin: 4px 0 14px; }
      .td-sc-svg { width: 100%; height: auto; display: block; }
      .td-sc-axis { font-family: 'IBM Plex Mono', monospace; font-size: 10.5px; fill: #8A8478; }
      .td-sc-legend { display: flex; gap: 16px; flex-wrap: wrap; font-size: 12px; color: var(--td-muted); margin-top: 4px; }
      .td-sc-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
      .td-sc-table td, .td-sc-table th { white-space: nowrap; }
      .td-sc-sub { display: inline-block; min-width: 18px; margin-left: 6px; font-size: 10.5px; color: #8A8478; }
      .td-sc-prov { color: #8A5A12; }
      .td-sc-key { font-size: 12px; color: var(--td-muted); margin: 10px 0 0; }
      .td-bal-jobs { margin-top: 14px; }
      .td-bal-row { cursor: pointer; }
      .td-bal-row:hover td { background: #FAF7F1; }
      .td-bal-job { font-family: 'IBM Plex Mono', monospace; font-size: 12px; white-space: nowrap; }
      .td-bal-sub { font-size: 11.5px; color: var(--td-muted); }
      .td-bal-jobs td { vertical-align: top; }
      .td-bal-jobs .td-num { white-space: nowrap; }
      .td-bal-src { display: inline-block; margin-left: 6px; padding: 0 5px; border-radius: 3px; font-size: 10px; font-weight: 700;
        text-transform: uppercase; letter-spacing: .03em; background: #F6E7C8; color: #8A5A12; vertical-align: 1px; }
      .td-bal-flags { display: flex; flex-wrap: wrap; gap: 4px; max-width: 280px; }
      .td-bal-flag { font-size: 11px; padding: 1px 6px; border-radius: 3px; line-height: 1.5; }
      .td-bal-flag-red { background: #F8E1DC; color: #9A2E1C; }
      .td-bal-flag-amber { background: #F6E7C8; color: #7A4F0E; }
      .td-bal-flag-grey { background: #EFEBE3; color: #5E594F; }
      .td-sc-loading { padding: 24px 0; color: var(--td-muted); font-size: 13px; }

      /* ---------- Snapshot + Reports (question list) ---------- */
      .td-rp-question { margin: 0; font-family: 'Oswald', sans-serif; font-size: 16px; font-weight: 600; letter-spacing: 0.01em; }
      .td-report-controls.td-rp-controls { grid-template-columns: repeat(auto-fit, minmax(165px, 220px)); }
      .td-rp-stat { display: block; width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer; transition: border-color .12s, box-shadow .12s; }
      .td-rp-stat:hover { border-color: var(--tc); box-shadow: 0 1px 0 rgba(0,0,0,.04); }
      .td-rp-stat:focus-visible { outline: 2px solid var(--tc); outline-offset: 2px; }
      .td-rp-open { display: flex; align-items: center; gap: 2px; margin-top: 8px; font-size: 11.5px; font-weight: 600; color: var(--tc); }
      .td-rp-delta { margin-top: 6px; font-size: 11.5px; color: var(--td-muted); }
      .td-rp-delta-up { color: var(--td-green); }
      .td-rp-delta-down { color: var(--td-red); }
      .td-rp-group { margin: 16px 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--td-muted); font-weight: 700; }
      .td-rp-group span { margin-left: 8px; text-transform: none; letter-spacing: 0; font-weight: 500; font-family: 'IBM Plex Mono', monospace; }
      .td-rp-notice { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; padding: 10px 12px; border-radius: var(--td-radius);
        background: #F6E7C8; color: #6B4510; font-size: 12.5px; }
      .td-rp-chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .td-rp-chip { border: 1px solid #E3CC98; background: #FFF8E8; border-radius: 999px; padding: 3px 9px; font-size: 12px; cursor: pointer; color: inherit; }
      .td-rp-chip:hover { background: #fff; }
      .td-rp-more { font-size: 12px; }
      .td-rp-source { margin: 14px 0 0; font-size: 12px; color: var(--td-muted); }
      .td-rp-intro { margin: 0 0 12px; font-size: 13px; color: var(--td-muted); }
      .td-rp-list { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
      .td-rp-list-group { background: var(--td-card); border: 1px solid var(--td-border); border-radius: var(--td-radius); padding: 12px 12px 6px; }
      .td-rp-list-group h3 { margin: 0 0 6px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--td-muted); }
      .td-rp-list-item { display: grid; grid-template-columns: 1fr auto; grid-template-rows: auto auto; column-gap: 10px; align-items: center; width: 100%;
        padding: 10px; margin-bottom: 6px; border: none; border-radius: 4px; background: none; text-align: left; cursor: pointer; color: inherit; font: inherit; }
      .td-rp-list-item:hover, .td-rp-list-item:focus-visible { background: var(--td-paper); }
      .td-rp-list-item svg { grid-row: 1 / span 2; grid-column: 2; color: var(--td-muted); }
      .td-rp-list-q { font-weight: 650; font-size: 14px; }
      .td-rp-list-blurb { font-size: 12px; color: var(--td-muted); margin-top: 2px; }
      .td-rp-back { display: inline-flex; align-items: center; gap: 4px; margin: 0 0 10px; padding: 4px 2px; border: none; background: none;
        color: var(--td-muted); font: inherit; font-size: 13px; cursor: pointer; }
      .td-rp-back:hover { color: inherit; }
      .td-rp-answer { margin: 2px 0 12px; font-size: 14px; }
      .td-rp-asof { font-size: 12px; color: var(--td-muted); }
      .td-rp-section { margin: 20px 0 8px; font-family: 'Oswald', sans-serif; font-size: 13.5px; font-weight: 600; }
      .td-rp-section span { margin-left: 8px; font-family: inherit; font-weight: 400; font-size: 12px; color: var(--td-muted); font-family: 'IBM Plex Sans', sans-serif; }
      .td-rp-table td, .td-rp-table th { white-space: nowrap; }
      .td-rp-skeleton { display: grid; gap: 10px; padding: 12px 0; }
      .td-rp-skeleton span { display: block; height: 14px; border-radius: 4px; background: var(--td-track); animation: td-rp-pulse 1.2s ease-in-out infinite; }
      .td-rp-skeleton span:nth-child(1) { width: 45%; } .td-rp-skeleton span:nth-child(2) { width: 100%; height: 120px; } .td-rp-skeleton span:nth-child(3) { width: 70%; }
      @keyframes td-rp-pulse { 50% { opacity: .55; } }
      @media (prefers-reduced-motion: reduce) { .td-rp-skeleton span { animation: none; } }
      .td-rp-vendor + .td-rp-vendor { margin-top: 4px; }
      .td-sc-point:focus { outline: none; stroke: #2B2A27; stroke-width: 2; }
      .td-input-missing { border-color: var(--td-red); background: #FDF3F1; }
      .td-field-missing { display: block; margin-top: 3px; font-size: 11px; color: var(--td-red); font-weight: 600; }
      @media (max-width: 900px) { .td-rp-list { grid-template-columns: 1fr; } }
      .td-sc-coverage dl { display: grid; grid-template-columns: max-content 1fr; gap: 8px 16px; margin: 0; font-size: 13px; }
      .td-sc-coverage dt { font-weight: 650; }
      .td-sc-coverage dd { margin: 0; color: #4A463F; }
      .td-sc .td-sc-coverage { margin-top: 12px; }
      @media (max-width: 640px) {
        .td-sc-coverage dl { grid-template-columns: 1fr; gap: 2px; }
        .td-sc-coverage dd { margin-bottom: 8px; }
      }

      /* ---------- Reports: the transaction report builder ---------- */
      .td-report { margin-bottom: 16px; }
      .td-report .td-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .td-report-actions { display: flex; gap: 8px; }
      .td-report-controls { display: grid; gap: 10px 12px; align-items: end; margin: 12px 0 14px;
        grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); }
      .td-report-search { grid-column: span 2; }
      .td-report-reset { align-self: end; white-space: nowrap; }
      .td-report-totals { display: flex; align-items: baseline; gap: 22px; flex-wrap: wrap;
        padding: 11px 13px; margin-bottom: 12px; border: 1px solid var(--td-border);
        border-radius: var(--td-radius); background: #FBF9F5; }
      .td-report-totals > div { display: flex; flex-direction: column; gap: 2px; }
      .td-report-totals strong { font-family: 'IBM Plex Mono', monospace; font-size: 15px; font-weight: 700; }
      .td-report-range { margin-left: auto; font-family: 'IBM Plex Mono', monospace;
        font-size: 11.5px; color: var(--td-muted); align-self: center; }
      .td-report-toggle { margin: 12px 0 4px; }
      .td-report-trunc { padding: 9px 12px; font-size: 12px; color: var(--td-muted);
        border-top: 1px solid var(--td-border); }
      .td-report .td-num { text-align: right; font-family: 'IBM Plex Mono', monospace; }
      .td-report tfoot td { border-top: 2px solid var(--td-border); background: #FBF9F5; }
      .td-paytype-chip { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .02em;
        color: #4A5480; background: #E2E4EE; border-radius: 3px; padding: 2px 6px; white-space: nowrap; }
      @media (max-width: 640px) {
        .td-report-search { grid-column: span 1; }
        .td-report-range { margin-left: 0; }
      }

      /* Job detail header. Chips on one line, editable fields on a grid that
         reflows instead of crushing its columns. */
      .td-deal-head { display: flex; flex-direction: column; gap: 12px; margin-bottom: 14px; }
      .td-deal-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
      .td-deal-fields { display: grid; gap: 10px 12px; align-items: end;
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
      .td-deal-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
      /* Beat the .td-deal-modal-row/.td-filter-group width:auto rule and let the
         grid track decide the width, so nothing truncates mid-word. */
      .td-deal-field .td-select, .td-deal-field .td-input { width: 100%; min-width: 0; }
      .td-deal-field-amount .td-input { font-weight: 700; }
      .td-deal-field-name { grid-column: 1 / -1; }
      /* The contact line keeps its icons and its place; only the two values
         become boxes. Capped so a short phone number does not stretch to the
         width of the card. */
      .td-nav-badge { margin-left: auto; min-width: 19px; height: 19px; padding: 0 6px;
        border-radius: 999px; background: #C1440E; color: #fff; font-size: 11px; font-weight: 700;
        display: inline-flex; align-items: center; justify-content: center; }
      .td-gp-final { display: flex; align-items: center; flex-wrap: wrap; gap: 9px 12px;
        margin: 10px 0 2px; padding: 10px 13px; border: 1px solid #EBE6DC; border-radius: 9px;
        background: #FBFAF7; }
      .td-gp-final-main { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; flex: 1; min-width: 0; }
      .td-gp-final > button { flex: none; }
      .td-gp-badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px;
        border-radius: 999px; background: #E6EFE8; color: #2F6B46; font-size: 12px; font-weight: 650; }
      .td-gp-when { font-size: 12px; color: #6E675C; }
      .td-gp-drift-note { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px;
        border-radius: 999px; background: #FDF3E3; color: #8A5A12; font-size: 12px; font-weight: 600; }
      .td-gp-drift { font-size: 11.5px; color: #8A5A12; margin-top: 2px; }
      .td-gp-msg { flex-basis: 100%; font-size: 12px; color: #2F6B46; }
      .td-gp-msg-err { color: #9B3A20; }
      .td-contact-edit { flex-wrap: wrap; margin-bottom: 8px; }
      .td-contact-edit .td-input { flex: 1 1 150px; min-width: 0; max-width: 250px;
        padding: 5px 8px; font-size: 13px; }
      .td-contact-edit .td-input-addr { flex: 1 1 320px; max-width: 524px; }
      /* The same grid for a project manager, with the values set as text. Kept
         on the identical field frame so the card does not change shape. */
      .td-deal-ro-value { font-size: 13.5px; font-weight: 600; color: #3A352E;
        padding: 7px 0; min-height: 19px; display: flex; align-items: center; gap: 6px; }
      .td-deal-field-amount .td-deal-ro-value { font-weight: 700; }
      .td-hold-toggle { white-space: nowrap; }
      .td-substage-chip { white-space: nowrap; }

      /* ---------- Assignments on the job card ---------- */
      .td-assign { display: grid; gap: 12px 18px; margin: 12px 0 2px; padding: 11px 13px;
        border: 1px solid var(--td-border); border-radius: var(--td-radius); background: #FBF9F5;
        grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); align-items: start; }
      .td-assign-role { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
      .td-assign-role-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
      .td-assign-note { font-size: 10.5px; color: var(--td-muted); font-style: italic; }
      .td-assign-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
        background: var(--td-card); border: 1px solid var(--td-border); border-radius: 4px; padding: 5px 6px; }
      .td-assign-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px;
        border-radius: 3px; font-size: 12px; font-weight: 600; white-space: nowrap; }
      .td-assign-retired { opacity: .7; }
      .td-assign-dates { display: inline-flex; align-items: center; gap: 5px; padding: 3px 7px;
        border: 1px dashed var(--td-border); border-radius: 3px; background: transparent;
        font-family: 'IBM Plex Mono', monospace; font-size: 11.5px; color: var(--td-text); cursor: pointer; }
      .td-assign-dates:hover { border-style: solid; border-color: var(--td-accent); }
      .td-assign-dates-empty { color: var(--td-muted); font-family: 'Inter', sans-serif; font-style: italic; }
      .td-assign-date { width: 132px; min-width: 0; padding: 4px 6px; font-size: 12px; }
      .td-assign-dash { color: var(--td-muted); font-size: 12px; }
      .td-assign-add { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 2px; }
      .td-assign-add .td-select, .td-assign-add .td-input { min-width: 0; }
      .td-assign-add > .td-select { flex: 1 1 150px; }
      .td-btn-ghost { background: transparent; border-color: transparent; color: var(--td-muted); }
      .td-btn-ghost:hover { color: var(--td-text); }

      /* ---------- Calendar ---------- */
      .td-cal-head { align-items: flex-start; gap: 12px; flex-wrap: wrap; }
      .td-cal-nav { display: flex; align-items: center; gap: 6px; }
      .td-cal-month { font-family: 'Oswald', sans-serif; font-size: 16px; font-weight: 600; margin-left: 6px; }
      .td-cal-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .td-cal-wrap { display: flex; flex-direction: column; gap: 12px; }
      .td-cal-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--td-border); }
      .td-cal-tab { display: flex; align-items: center; gap: 6px; padding: 8px 12px; border: none; background: none;
        border-bottom: 2px solid transparent; margin-bottom: -1px; cursor: pointer; font: inherit; font-size: 13px;
        font-weight: 600; color: var(--td-muted, inherit); opacity: 0.7; }
      .td-cal-tab:hover { opacity: 1; }
      .td-cal-tab.active { opacity: 1; border-bottom-color: var(--td-ink); color: var(--td-ink); }
      .td-syncflow { padding: 0; overflow: hidden; }
      .td-syncflow-notice { display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 8px 12px; font-size: 13px; background: #FCEBDD; color: #7A2E0B; border-bottom: 1px solid var(--td-border); }
      .td-syncflow-frame { display: block; width: 100%; height: calc(100dvh - 190px); min-height: 560px; border: 0; }
      .td-cal-modes { display: flex; border: 1px solid var(--td-border); border-radius: var(--td-radius); overflow: hidden; }
      .td-cal-mode { display: flex; align-items: center; gap: 5px; padding: 6px 10px; border: none;
        background: var(--td-card); font-size: 12px; font-weight: 600; color: var(--td-muted); cursor: pointer; }
      .td-cal-mode.active { background: var(--td-ink); color: var(--td-ink-text); }

      .td-cal-weekdays { display: grid; grid-template-columns: repeat(7, 1fr);
        font-size: 10.5px; text-transform: uppercase; letter-spacing: .05em; font-weight: 700;
        color: var(--td-muted); padding: 0 0 5px; }
      .td-cal-weekdays > div { padding-left: 6px; }
      .td-cal-week { border: 1px solid var(--td-border); border-radius: var(--td-radius);
        margin-bottom: 7px; overflow: hidden; background: var(--td-card); }
      .td-cal-days { display: grid; grid-template-columns: repeat(7, 1fr); }
      .td-cal-day { min-height: 22px; padding: 3px 6px; border-right: 1px solid var(--td-track); }
      .td-cal-day:last-child { border-right: none; }
      .td-cal-day-out { background: #F7F4EC; }
      .td-cal-daynum { font-family: 'IBM Plex Mono', monospace; font-size: 11px; color: var(--td-muted); }
      .td-cal-day-out .td-cal-daynum { opacity: .55; }
      .td-cal-day-today { background: #FDF0E8; }
      .td-cal-day-today .td-cal-daynum { color: var(--td-accent); font-weight: 700; }
      /* Bars live on their own grid under the day numbers rather than inside a
         cell, which is what lets one run from Tuesday to Friday as a single
         block instead of four disconnected pills. */
      .td-cal-lanes { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px;
        padding: 2px 2px 5px; }
      .td-cal-bar { display: block; min-width: 0; overflow: hidden; text-align: left;
        border: none; border-radius: 3px; padding: 3px 6px; font: inherit; font-size: 11px;
        line-height: 1.25; cursor: pointer; }
      .td-cal-bar:hover { filter: brightness(1.08); }
      /* A run that carries on past the edge of the window is squared off there,
         so a four-day job does not read as ending on Sunday. */
      .td-cal-bar-l { border-top-left-radius: 0; border-bottom-left-radius: 0; }
      .td-cal-bar-r { border-top-right-radius: 0; border-bottom-right-radius: 0; }
      .td-cal-bar-text { display: flex; gap: 6px; align-items: baseline; min-width: 0; }
      .td-cal-bar-text strong { font-weight: 700; white-space: nowrap; }
      .td-cal-bar-text span { opacity: .85; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

      .td-cal-people-scroll { overflow-x: auto; }
      .td-cal-people { --col: 30px; min-width: min-content; }
      .td-cal-people-row { display: grid; grid-template-columns: 148px calc(var(--days) * var(--col));
        border-bottom: 1px solid var(--td-track); }
      .td-cal-people-row:last-child { border-bottom: none; }
      .td-cal-people-head { border-bottom: 1px solid var(--td-border); }
      .td-cal-person-name { display: flex; align-items: center; gap: 7px; padding: 7px 10px 7px 2px;
        font-size: 12.5px; font-weight: 600; position: sticky; left: 0; background: var(--td-card); z-index: 1;
        border-right: 1px solid var(--td-track); }
      .td-cal-person-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .td-cal-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
      .td-cal-person-track { display: grid; grid-template-columns: repeat(var(--days), var(--col));
        gap: 2px; padding: 4px 0; align-content: start; }
      .td-cal-person-dates { gap: 0; padding: 0; }
      .td-cal-pday { display: flex; flex-direction: column; align-items: center; justify-content: center;
        padding: 4px 0; border-right: 1px solid var(--td-track); font-size: 9px; color: var(--td-muted); }
      .td-cal-pday strong { font-family: 'IBM Plex Mono', monospace; font-size: 11px; font-weight: 600; }
      .td-cal-pday-weekend { background: #F7F4EC; }

      .td-cal-pop { position: fixed; z-index: 120; width: 300px; display: flex; flex-direction: column; gap: 9px;
        background: var(--td-card); border: 1px solid var(--td-border); border-radius: var(--td-radius);
        padding: 12px; box-shadow: 0 10px 30px rgba(34,30,23,.18); }
      .td-cal-pop-head { display: flex; align-items: center; gap: 8px; }
      .td-cal-pop-dates { display: flex; align-items: center; gap: 6px;
        font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; font-weight: 600; }
      .td-cal-pop-job { display: flex; flex-direction: column; gap: 4px;
        border-top: 1px solid var(--td-track); padding-top: 9px; }
      .td-cal-pop-addr { display: flex; align-items: flex-start; gap: 6px; font-size: 13px; font-weight: 600; line-height: 1.3; }
      .td-cal-pop-addr svg { flex: none; margin-top: 2px; }
      .td-cal-pop-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 3px; }
      .td-cal-pop-amt { font-family: 'IBM Plex Mono', monospace; font-size: 13px; font-weight: 700; }
      .td-cal-pop-others { display: flex; flex-direction: column; gap: 4px;
        border-top: 1px solid var(--td-track); padding-top: 9px; }
      .td-cal-pop-other { display: flex; align-items: center; gap: 6px; font-size: 12px; }
      .td-cal-pop-open { justify-content: center; }

      @media (max-width: 720px) {
        .td-cal-bar-text span { display: none; }
        .td-cal-person-name { width: 120px; }
        .td-cal-people-row { grid-template-columns: 120px calc(var(--days) * var(--col)); }
      }

      /* ---------- Job detail ---------- */
      .td-job-detail { display: flex; flex-direction: column; gap: 4px; }
      .td-linked-badge { display: inline-flex; align-items: center; gap: 2px; margin-left: 6px; font-size: 10.5px; font-weight: 700; color: #5B5BA0; background: #ECEBF7; border-radius: 3px; padding: 0 5px; vertical-align: 2px; }
      .td-linked { border: 1px solid var(--td-border); border-radius: var(--td-radius); padding: 10px 12px; margin: 12px 0 4px; background: var(--td-card); }
      .td-linked-head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 13px; font-weight: 600; }
      .td-linked-total { font-weight: 500; color: var(--td-muted); font-size: 12px; }
      .td-linked-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
      .td-linked-list li { display: grid; grid-template-columns: 78px 1fr 90px 1fr auto auto auto; gap: 8px; align-items: center; font-size: 12.5px; }
      .td-linked-lost { font-size: 10.5px; text-transform: uppercase; font-weight: 700; color: #9A2E1C; background: #F8E1DC; border-radius: 3px; padding: 0 5px; }
      .td-linked-add { display: flex; gap: 6px; margin-top: 8px; }
      .td-linked-add .td-input { max-width: 200px; }
      .td-linked-err { color: #9A2E1C; font-size: 12px; margin-top: 6px; }
      @media (max-width: 640px) { .td-linked-list li { grid-template-columns: 70px 1fr auto auto; } }
      .td-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
      .td-money { display: grid; grid-template-columns: 1fr 1fr; background: var(--td-card); border: 1px solid var(--td-border); border-radius: var(--td-radius); margin: 12px 0 4px; overflow: hidden; }
      .td-money-col { display: flex; flex-direction: column; padding: 10px 16px 12px; min-width: 0; }
      .td-money-list { display: flex; flex-direction: column; flex: 1; margin: 0; }
      .td-money dt, .td-money dd { margin: 0; }
      .td-money-col + .td-money-col { border-left: 1px solid var(--td-border); }
      .td-money-head { margin: 0; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; color: var(--td-text); padding-bottom: 6px; border-bottom: 2px solid var(--td-text); margin-bottom: 2px; }
      .td-money-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 7px 0; border-bottom: 1px dashed var(--td-border); }
      .td-money-row:has(+ .td-money-row-end) { border-bottom: none; }
      .td-money-row-end { border-bottom: none; border-top: 1px solid var(--td-border); margin-top: auto; padding-top: 9px; }
      .td-money-row-top .td-money-val { font-size: 19px; }
      .td-money-val { font-family: 'Oswald', sans-serif; font-size: 17px; font-weight: 600; white-space: nowrap; }
      .td-money-zero { color: var(--td-muted); font-weight: 500; }
      .td-money-val-wrap { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; text-align: right; }
      .td-money-foot { margin: 0; grid-column: 1 / -1; display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 9px 16px; background: var(--td-paper); border-top: 1px solid var(--td-border); }
      @media (max-width: 640px) {
        .td-money { grid-template-columns: 1fr; }
        .td-money-col + .td-money-col { border-left: none; border-top: 1px solid var(--td-border); }
      }
      .td-payment-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; background: var(--td-card); border: 1px solid var(--td-border); border-radius: var(--td-radius); padding: 12px 14px; margin: 12px 0 4px; }
      .td-payment-summary-item { display: flex; flex-direction: column; gap: 4px; }
      .td-payment-summary-value { font-family: 'Oswald', sans-serif; font-size: 17px; font-weight: 600; }
      .td-job-detail-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 10px; }
      .td-job-detail-col { display: flex; flex-direction: column; }
      .td-payment-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; max-height: 220px; overflow-y: auto; }
      .td-payment-row { display: flex; align-items: center; gap: 8px; background: var(--td-card); border: 1px solid var(--td-border); border-radius: 4px; padding: 8px 9px; }
      .td-payment-row-main { flex: 1; min-width: 0; }
      .td-payment-row-top { display: flex; align-items: center; gap: 8px; margin-bottom: 2px; }
      .td-payment-amount { font-family: 'IBM Plex Mono', monospace; font-weight: 700; font-size: 13px; }
      .td-payment-form { display: flex; flex-direction: column; gap: 6px; border-top: 1px dashed var(--td-border); padding-top: 10px; }
      .td-payment-form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .td-payment-btns { display: flex; flex-wrap: wrap; gap: 6px; }
      /* Client credits: plum, deliberately not red — a credit is not an error. */
      .td-credit-text { color: #6A4C93; font-weight: 600; }
      .td-credit-row { background: #F6F2FA; border-color: #DCD1EA; }
      .td-credit-chip { color: #6A4C93; background: #E9E1F3; }
      .td-btn.td-credit-btn { color: #6A4C93; border-color: #CDBFE0; }
      .td-btn.td-credit-btn-solid { background: #6A4C93; color: #fff; border-color: #6A4C93; }
      .td-btn.td-credit-btn-solid:disabled { opacity: .5; cursor: not-allowed; }
      .td-credit-form { margin-top: 10px; border-top-color: #CDBFE0; }
      .td-vendor-net-strip { margin: -2px 0 8px; }
      .td-credit-form-title { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; font-weight: 700; color: #6A4C93; }

      /* ---------- Responsive ---------- */
      @media (max-width: 900px) {
        .td-stat-row { grid-template-columns: 1fr 1fr; }
        .td-dash-grid { grid-template-columns: 1fr; }
        .td-form-grid { grid-template-columns: 1fr; }
        .td-job-detail-cols { grid-template-columns: 1fr; }
        .td-payment-summary { grid-template-columns: 1fr 1fr; }
        .td-hamburger { display: block; }
        .td-topbar-title { display: none; }
        .td-sidebar { position: fixed; left: -240px; top: 0; bottom: 0; z-index: 90; transition: left 0.2s ease; }
        .td-sidebar-open .td-sidebar { left: 0; }
      }
      @media (max-width: 560px) {
        .td-stat-row { grid-template-columns: 1fr; }
        .td-content { padding: 14px; }
        .td-topbar { padding: 10px 12px; }
        .td-topbar-search { max-width: none; }
        .td-payment-summary { grid-template-columns: 1fr 1fr; }
      }
    `}</style>
  );
}
