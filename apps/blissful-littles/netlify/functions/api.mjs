// Blissful Littles API — one teacher (Nikki), families joined by invitation.
// Storage: Netlify Blobs (strong consistency, etag-guarded writes).
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import webpush from "web-push";
import { peony, peonyMode } from "../lib/peony.mjs";

const DAY = 86400000;
const COLS = ["families", "kids", "pays", "rems", "msgs"];
const PARENT_KINDS = ["note", "meal", "nap", "med"];
const STAFF_KINDS = ["in", "out", "meal", "nap", "potty", "play", "mood", "med", "note", "photo"];
const PALETTES = ["terracotta", "sage", "marigold", "plum"];

const db = () => getStore({ name: "littles", consistency: "strong" });
const pics = () => getStore({ name: "littles-photos", consistency: "strong" });

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (message, status = 400) => json({ error: message }, status);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── storage ── */
const read = async (key, def) => (await db().get(key, { type: "json" })) ?? def;
async function mutate(key, def, fn) {
  const s = db();
  for (let i = 0; i < 8; i++) {
    const cur = await s.getWithMetadata(key, { type: "json" });
    const val = cur ? cur.data : structuredClone(def);
    const result = await fn(val);
    const res = cur ? await s.setJSON(key, val, { onlyIfMatch: cur.etag }) : await s.setJSON(key, val, { onlyIfNew: true });
    if (res.modified) return result;
    await sleep(40 + Math.random() * 160);
  }
  throw new Error("busy");
}

/* ── crypto ── */
const rand = (n = 24) => crypto.randomBytes(n).toString("base64url");
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString("hex");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function sign(payload, secret) {
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return p + "." + crypto.createHmac("sha256", secret).update(p).digest("base64url");
}
function unsign(token, secret) {
  const [p, s] = String(token || "").split(".");
  if (!p || !s) return null;
  const want = crypto.createHmac("sha256", secret).update(p).digest("base64url");
  if (!same(want, s)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, "base64url").toString());
    return d.exp > Date.now() ? d : null;
  } catch { return null; }
}

/* ── who is calling ── */
async function who(req) {
  const st = await read("settings", null);
  if (!st) return { st };
  const url = new URL(req.url);
  const tok = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") || url.searchParams.get("t");
  const d = unsign(tok, st.secret);
  if (!d) return { st };
  if (d.r === "s" && d.u === "n") { if (st.nikki && d.pv === st.nikki.pv) return { st, staff: true, user: "n" }; return { st }; }
  if (d.r === "s" && d.pv === st.pv) return { st, staff: true, user: "o" };
  if (d.r === "p") {
    const fams = await read("families", []);
    const f = fams.find((x) => x.id === d.f && x.inv === d.v && x.inviteHash);
    if (f) return { st, fid: f.id, fam: f };
  }
  return { st };
}

/* ── views ── */
const pub = (st) => ({ teacher: st.teacher, daycare: st.daycare, palette: st.palette, look: st.look || {} });
// Custom look (set in Studio or by Peony): CSS that can't fetch anything, words, choices, a notice board.
function cleanLook(l) {
  const list = (a, n, m) => (Array.isArray(a) ? a : []).map((x) => str(x, m).trim()).filter(Boolean).slice(0, n);
  const css = str(l?.css, 12000).replace(/<\/?style/gi, "").replace(/@import[^;]*;?/gi, "").replace(/url\s*\([^)]*\)/gi, "none").replace(/expression\s*\(|behavior\s*:|javascript:/gi, "");
  const chips = {};
  for (const k of STAFF_KINDS) { const c = list(l?.chips?.[k], 12, 60); if (c.length) chips[k] = c; }
  return { css, tagline: str(l?.tagline, 80).trim(), board: str(l?.board, 600).trim(), quick: list(l?.quick, 12, 80), chips };
}
const cleanFam = ({ inviteHash, inv, ...f }) => ({ ...f, invited: !!inviteHash });
const dateKeys = (n) => {
  const out = [];
  for (let i = -1; i < n; i++) out.push(new Date(Date.now() - i * DAY).toISOString().slice(0, 10));
  return out;
};
async function logsFor(days, kidIds) {
  const keys = dateKeys(days);
  const vals = await Promise.all(keys.map((k) => read("logs/" + k, null)));
  const out = {};
  keys.forEach((k, i) => {
    const v = vals[i];
    if (!v) return;
    const day = {};
    for (const [kid, items] of Object.entries(v)) if (!kidIds || kidIds.includes(kid)) day[kid] = items;
    if (Object.keys(day).length) out[k] = day;
  });
  return out;
}
async function state(ctx) {
  const [families, kids, pays, rems, msgs] = await Promise.all(COLS.map((c) => read(c, [])));
  if (ctx.staff) {
    return { role: "staff", me: ctx.user, hasNikki: !!ctx.st.nikki, nikkiInvited: !!(ctx.st.nikkiInvite && ctx.st.nikkiInvite.exp > Date.now()), peony: peonyMode(ctx), settings: pub(ctx.st), families: families.map(cleanFam), kids, pays, rems, msgs, logs: await logsFor(45) };
  }
  const myKids = kids.filter((k) => k.familyId === ctx.fid);
  const ids = myKids.map((k) => k.id);
  return {
    role: "parent",
    settings: pub(ctx.st),
    families: [cleanFam(ctx.fam)].map(({ invited, ...f }) => f),
    kids: myKids,
    pays: pays.filter((p) => p.familyId === ctx.fid),
    rems: rems.filter((r) => r.familyId === "all" || r.familyId === ctx.fid),
    msgs: msgs.filter((m) => m.familyId === ctx.fid),
    logs: await logsFor(45, ids),
  };
}

/* ── input hygiene ── */
const str = (v, n = 2000) => String(v ?? "").slice(0, n);
const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const nearToday = (s) => okDate(s) && Math.abs(Date.parse(s) - Date.now()) < 2 * DAY;
function cleanItem(col, it) {
  if (!it || typeof it !== "object" || !/^[\w-]{4,40}$/.test(String(it.id || ""))) throw new Error("bad item");
  const o = JSON.parse(JSON.stringify(it));
  for (const [k, v] of Object.entries(o)) if (typeof v === "string") o[k] = str(v);
  if (col === "families") delete o.invited;
  return o;
}
function cleanEntry(e, kinds) {
  if (!kinds.includes(e?.kind)) throw new Error("bad kind");
  const at = Number(e.at) || Date.now();
  const out = { id: /^[\w-]{4,40}$/.test(e.id || "") ? e.id : rand(9), kind: e.kind, text: str(e.text, 1000), at, by: str(e.by, 40) };
  if (e.kind === "photo") {
    if (!/^[\w-]{8,40}$/.test(e.photo || "")) throw new Error("bad photo");
    out.photo = e.photo;
  }
  return out;
}

/* ── operations ── */
async function staffOp(op, b, ctx, origin) {
  switch (op) {
    case "put": {
      if (!COLS.includes(b.col)) throw new Error("bad col");
      const item = cleanItem(b.col, b.item);
      await mutate(b.col, [], (a) => {
        const i = a.findIndex((x) => x.id === item.id);
        if (b.col === "families" && i >= 0) { item.inviteHash = a[i].inviteHash; item.inv = a[i].inv; }
        i >= 0 ? (a[i] = item) : a.push(item);
      });
      return {};
    }
    case "del": {
      if (!COLS.includes(b.col)) throw new Error("bad col");
      await mutate(b.col, [], (a) => { const i = a.findIndex((x) => x.id === b.id); if (i >= 0) a.splice(i, 1); });
      return {};
    }
    case "log": {
      if (!okDate(b.date)) throw new Error("bad date");
      const e = cleanEntry(b.entry, STAFF_KINDS);
      await mutate("logs/" + b.date, {}, (d) => { (d[b.kidId] ||= []).push(e); d[b.kidId].sort((x, y) => x.at - y.at); });
      return { entry: e };
    }
    case "unlog": {
      if (!okDate(b.date)) throw new Error("bad date");
      let photo = null;
      await mutate("logs/" + b.date, {}, (d) => {
        const list = d[b.kidId] || [];
        photo = list.find((x) => x.id === b.id)?.photo || null;
        d[b.kidId] = list.filter((x) => x.id !== b.id);
      });
      if (photo) await pics().delete(photo);
      return {};
    }
    case "invite": {
      const token = rand(24);
      const f = await mutate("families", [], (a) => {
        const f = a.find((x) => x.id === b.familyId);
        if (!f) throw new Error("no family");
        if (b.reset || !f.inviteHash) { f.inv = (f.inv || 0) + 1; }
        f.inviteHash = sha(token);
        return f;
      });
      return { link: origin + "/?join=" + token, family: cleanFam(f) };
    }
    case "revoke": {
      await mutate("families", [], (a) => { const f = a.find((x) => x.id === b.familyId); if (f) { f.inviteHash = null; f.inv = (f.inv || 0) + 1; } });
      return {};
    }
    case "settings": {
      const s = await mutate("settings", null, (st) => {
        if (b.teacher) st.teacher = str(b.teacher, 60);
        if (b.daycare) st.daycare = str(b.daycare, 80);
        if (b.look && typeof b.look === "object") st.look = cleanLook({ ...(st.look || {}), ...b.look });
        if (PALETTES.includes(b.palette)) st.palette = b.palette;
        return pub(st);
      });
      return { settings: s };
    }
    case "password": {
      if (String(b.next || "").length < 6) throw new Error("Choose at least 6 characters.");
      const mine = ctx.user === "n" ? ctx.st.nikki : ctx.st, other = ctx.user === "n" ? ctx.st : ctx.st.nikki;
      if (!same(hashPw(b.current, mine.salt), mine.hash)) { await sleep(700); return { error: "That current password is not right." }; }
      if (other && same(hashPw(b.next, other.salt), other.hash)) return { error: "Please choose a password that is different from the other login." };
      const pv = mine.pv + 1;
      await mutate("settings", null, (st) => { const t = ctx.user === "n" ? st.nikki : st; t.salt = rand(16); t.hash = hashPw(b.next, t.salt); t.pv = pv; });
      return { token: sign({ r: "s", u: ctx.user, pv, exp: Date.now() + 120 * DAY }, ctx.st.secret) };
    }
    case "staffinvite": {
      if (ctx.user !== "o") throw new Error("not allowed");
      const token = rand(24);
      await mutate("settings", null, (st) => { st.nikkiInvite = { hash: sha(token), exp: Date.now() + 7 * DAY }; });
      return { link: origin + "/?staff=" + token };
    }
    case "staffrevoke": {
      if (ctx.user !== "o") throw new Error("not allowed");
      await mutate("settings", null, (st) => { st.nikki = null; st.nikkiInvite = null; });
      return {};
    }
    case "msg": return addMsg(b, "staff");
    case "read": return markRead(b.familyId, "parent");
    case "multi": {
      for (const s of (Array.isArray(b.steps) ? b.steps : []).slice(0, 10)) {
        if (!["put", "del", "unlog", "settings"].includes(s?.op)) throw new Error("bad step");
        await staffOp(s.op, s, ctx, origin);
      }
      return {};
    }
  }
  throw new Error("unknown op");
}

async function parentOp(op, b, ctx) {
  const kids = await read("kids", []);
  const mine = (id) => kids.some((k) => k.id === id && k.familyId === ctx.fid);
  switch (op) {
    case "log": {
      if (!nearToday(b.date) || !mine(b.kidId)) throw new Error("not allowed");
      const e = cleanEntry({ ...b.entry, by: "Family" }, PARENT_KINDS);
      await mutate("logs/" + b.date, {}, (d) => { (d[b.kidId] ||= []).push(e); d[b.kidId].sort((x, y) => x.at - y.at); });
      return { entry: e };
    }
    case "msg": return addMsg({ ...b, familyId: ctx.fid }, "parent");
    case "read": return markRead(ctx.fid, "staff");
    case "schedule": {
      if (!okDate(b.date)) throw new Error("bad date");
      const amount = Math.max(0, Math.min(100000, Number(b.amount) || 0));
      const pay = { id: rand(9), familyId: ctx.fid, amount, date: b.date, method: str(b.method, 60), status: "scheduled", at: Date.now() };
      await mutate("pays", [], (a) => { a.push(pay); });
      await mutate("rems", [], (a) => { a.push({ id: "r" + pay.id, title: "Payment: $" + amount.toFixed(2), text: pay.method, date: b.date, time: "", familyId: ctx.fid, done: false, payId: pay.id }); });
      return { pay };
    }
    case "unschedule": {
      await mutate("pays", [], (a) => { const i = a.findIndex((p) => p.id === b.id && p.familyId === ctx.fid && p.status === "scheduled"); if (i >= 0) a.splice(i, 1); });
      await mutate("rems", [], (a) => { const i = a.findIndex((r) => r.payId === b.id); if (i >= 0) a.splice(i, 1); });
      return {};
    }
  }
  throw new Error("not allowed");
}

async function addMsg(b, from) {
  const text = str(b.text, 2000).trim();
  if (!text) throw new Error("empty");
  const m = { id: rand(9), familyId: str(b.familyId, 40), from, text, at: Date.now(), read: false };
  await mutate("msgs", [], (a) => { a.push(m); if (a.length > 3000) a.splice(0, a.length - 3000); });
  return { msg: m };
}
async function markRead(fid, from) {
  await mutate("msgs", [], (a) => { a.forEach((m) => { if (m.familyId === fid && m.from === from) m.read = true; }); });
  return {};
}

/* ── which actions buzz whose phone ── */
async function alertFor(b, ctx, out) {
  const st = ctx.st;
  if (ctx.staff) {
    if (b.op === "msg") return { target: { fid: b.familyId }, msg: { title: st.teacher, body: str(b.text, 140), url: "/?open=msgs", tag: "msg" } };
    if (b.op === "log" && NOTIFY_KINDS[b.entry?.kind]) {
      const kid = (await read("kids", [])).find((k) => k.id === b.kidId);
      if (!kid?.familyId) return null;
      const e = out.entry, when = b.time ? " at " + str(b.time, 12) : "";
      const head = e.kind === "in" || e.kind === "out" ? `${kid.first} ${NOTIFY_KINDS[e.kind]}${when}` : e.kind === "photo" ? `${kid.first} ${NOTIFY_KINDS.photo}` : `${kid.first}: ${NOTIFY_KINDS[e.kind]}`;
      return { target: { fid: kid.familyId }, msg: { title: head, body: e.text || `From ${st.teacher} at ${st.daycare}`, url: "/", tag: "day-" + kid.id } };
    }
    if (b.op === "put" && b.col === "rems" && b.notify) {
      const r = b.item;
      return { target: r.familyId === "all" ? { all: true } : { fid: r.familyId }, msg: { title: "Reminder: " + str(r.title, 80), body: str(r.text || "", 140) || `From ${st.teacher}`, url: "/?open=rems", tag: "rem-" + r.id } };
    }
    return null;
  }
  const fam = ctx.fam?.name || "A family";
  if (b.op === "msg") return { target: { staff: true }, msg: { title: fam, body: str(b.text, 140), url: "/?open=msgs", tag: "msg-" + ctx.fid } };
  if (b.op === "schedule") return { target: { staff: true }, msg: { title: fam + " scheduled a payment", body: `$${Number(out.pay?.amount || 0).toFixed(2)} on ${b.date} · ${str(b.method, 40)}`, url: "/?open=fams" } };
  if (b.op === "log") return { target: { staff: true }, msg: { title: fam + " added a note", body: str(b.entry?.text || "", 140), url: "/" } };
  return null;
}

/* ── phone alerts (Web Push) ── */
const NOTIFY_KINDS = { in: "checked in", out: "went home", photo: "has a new photo", med: "health note", note: "note" };
function pushReady(origin) {
  const pub = Netlify.env.get("VAPID_PUBLIC_KEY"), priv = Netlify.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return false;
  webpush.setVapidDetails(origin.startsWith("https://") ? origin : "https://blissful-littles.netlify.app", pub, priv);
  return true;
}
async function notify(target, msg, origin) {
  if (!pushReady(origin)) return;
  const subs = await read("subs", []);
  const mine = subs.filter((x) => (target.staff ? x.r === "s" : x.r === "p" && (target.all || x.f === target.fid)));
  const dead = [];
  await Promise.all(mine.map((x) =>
    webpush.sendNotification(x.sub, JSON.stringify(msg), { TTL: 86400, urgency: "normal" })
      .catch((e) => { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(x.id); })));
  if (dead.length) await mutate("subs", [], (a) => { for (let i = a.length - 1; i >= 0; i--) if (dead.includes(a[i].id)) a.splice(i, 1); });
}

/* ── router ── */
export default async (req, context) => {
  const url = new URL(req.url);
  const later = (p) => { const q = p.catch(() => {}); context?.waitUntil ? context.waitUntil(q) : null; return q; };
  const route = url.pathname.replace(/^\/api\/?/, "");
  try {
    if (route === "status") {
      const st = await read("settings", null);
      return json({ ready: !!st, settings: st ? pub(st) : null, setupConfigured: !!Netlify.env.get("SETUP_CODE"), pushKey: Netlify.env.get("VAPID_PUBLIC_KEY") || null });
    }

    if (route === "setup" && req.method === "POST") {
      const b = await req.json();
      const code = Netlify.env.get("SETUP_CODE");
      if (!code) return fail("Setup is not configured yet.", 503);
      if (!same(sha(String(b.code || "").trim().toUpperCase()), sha(code.trim().toUpperCase()))) { await sleep(800); return fail("That setup code is not right.", 403); }
      if (String(b.password || "").length < 6) return fail("Choose at least 6 characters.");
      const salt = rand(16), secret = rand(32);
      const st = { teacher: str(b.teacher || "Nikki", 60), daycare: str(b.daycare || "Blissful Littles", 80), palette: "terracotta", salt, hash: hashPw(b.password, salt), pv: 1, secret };
      const res = await db().setJSON("settings", st, { onlyIfNew: true });
      if (!res.modified) return fail("This daycare is already set up. Please sign in.", 409);
      return json({ token: sign({ r: "s", pv: 1, exp: Date.now() + 120 * DAY }, secret) });
    }

    if (route === "login" && req.method === "POST") {
      const b = await req.json();
      const st = await read("settings", null);
      if (!st) return fail("Not set up yet.", 404);
      if (same(hashPw(b.password, st.salt), st.hash)) return json({ token: sign({ r: "s", u: "o", pv: st.pv, exp: Date.now() + 120 * DAY }, st.secret) });
      if (st.nikki && same(hashPw(b.password, st.nikki.salt), st.nikki.hash)) return json({ token: sign({ r: "s", u: "n", pv: st.nikki.pv, exp: Date.now() + 120 * DAY }, st.secret) });
      await sleep(800); return fail("That password is not right.", 403);
    }

    if (route === "staffjoin" && req.method === "POST") {
      const b = await req.json();
      const st = await read("settings", null);
      const inv = st?.nikkiInvite;
      if (!inv || inv.exp < Date.now() || !same(inv.hash, sha(b.token))) { await sleep(600); return fail("This link is no longer active. Ask for a new one.", 403); }
      if (b.check) return json({ ok: true, teacher: st.teacher, settings: pub(st) });
      if (String(b.password || "").length < 6) return fail("Choose at least 6 characters.");
      if (same(hashPw(b.password, st.salt), st.hash)) return fail("Please choose a password that is different from the other login.");
      const pv = (st.nikki?.pv || 0) + 1, salt = rand(16);
      await mutate("settings", null, (s2) => { s2.nikki = { salt, hash: hashPw(b.password, salt), pv }; s2.nikkiInvite = null; });
      return json({ token: sign({ r: "s", u: "n", pv, exp: Date.now() + 120 * DAY }, st.secret) });
    }

    if (route === "join" && req.method === "POST") {
      const b = await req.json();
      const st = await read("settings", null);
      if (!st) return fail("Not set up yet.", 404);
      const fams = await read("families", []);
      const h = sha(b.token);
      const f = fams.find((x) => x.inviteHash && same(x.inviteHash, h));
      if (!f) { await sleep(600); return fail("This invitation link is no longer active. Ask for a new one.", 403); }
      const kids = (await read("kids", [])).filter((k) => k.familyId === f.id).map((k) => k.first);
      return json({ token: sign({ r: "p", f: f.id, v: f.inv, exp: Date.now() + 400 * DAY }, st.secret), family: f.name, kids, settings: pub(st) });
    }

    const ctx = await who(req);
    if (!ctx.staff && !ctx.fid) return fail("Please sign in.", 401);

    if (route === "state" && req.method === "GET") return json(await state(ctx));

    if (route === "push" && req.method === "POST") {
      const b = await req.json();
      const sub = b.sub;
      if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return fail("bad subscription");
      const id = sha(sub.endpoint);
      await mutate("subs", [], (a) => {
        const i = a.findIndex((x) => x.id === id);
        const row = { id, r: ctx.staff ? "s" : "p", f: ctx.fid || null, sub: { endpoint: sub.endpoint, keys: { p256dh: str(sub.keys.p256dh, 200), auth: str(sub.keys.auth, 100) } }, at: Date.now() };
        i >= 0 ? (a[i] = row) : a.push(row);
        if (a.length > 500) a.splice(0, a.length - 500);
      });
      if (b.test) await notify(ctx.staff ? { staff: true } : { fid: ctx.fid }, { title: "Alerts are on", body: "You'll get a buzz here when something new comes in.", url: "/" }, url.origin);
      return json({ ok: true });
    }
    if (route === "unpush" && req.method === "POST") {
      const b = await req.json();
      const id = sha(b.endpoint || "");
      await mutate("subs", [], (a) => { const i = a.findIndex((x) => x.id === id); if (i >= 0) a.splice(i, 1); });
      return json({ ok: true });
    }

    if (route === "do" && req.method === "POST") {
      const b = await req.json();
      const out = ctx.staff ? await staffOp(b.op, b, ctx, url.origin) : await parentOp(b.op, b, ctx);
      const alert = await alertFor(b, ctx, out);
      if (alert) await later(notify(alert.target, alert.msg, url.origin));
      return json(out);
    }

    if (route === "peony" && req.method === "POST") {
      if (!ctx.staff) return fail("not allowed", 403);
      if (peonyMode(ctx) !== "ready") return fail("not_connected", 503);
      const b = await req.json();
      const run = async (x) => {
        const out = await staffOp(x.op, x, ctx, url.origin);
        const alert = await alertFor(x, ctx, out);
        if (alert) later(notify(alert.target, alert.msg, url.origin));
        return out;
      };
      try { return json(await peony(b, ctx, { run, read, pics, rand, okDate, nearToday, cleanLook })); }
      catch (e) { return json({ reply: String(e?.message || e), done: [], failed: true }); }
    }

    if (route === "photo" && req.method === "POST") {
      if (!ctx.staff) return fail("not allowed", 403);
      const kidId = url.searchParams.get("kid") || "";
      const buf = await req.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > 4_000_000) return fail("Photo is too large.");
      const id = "p" + rand(12);
      await pics().set(id, buf, { metadata: { kid: kidId, type: req.headers.get("content-type") || "image/jpeg" } });
      return json({ id });
    }

    const pm = route.match(/^photo\/([\w-]{8,40})$/);
    if (pm && req.method === "GET") {
      const meta = await pics().getMetadata(pm[1]);
      if (!meta) return fail("not found", 404);
      if (!ctx.staff) {
        const kids = await read("kids", []);
        if (!kids.some((k) => k.id === meta.metadata.kid && k.familyId === ctx.fid)) return fail("not found", 404);
      }
      const data = await pics().get(pm[1], { type: "stream" });
      return new Response(data, { headers: { "content-type": meta.metadata.type || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
    }

    return fail("not found", 404);
  } catch (e) {
    const m = String(e?.message || e);
    return fail(m === "busy" ? "Busy, please try again." : m, m === "busy" ? 503 : 400);
  }
};

export const config = { path: "/api/*" };
