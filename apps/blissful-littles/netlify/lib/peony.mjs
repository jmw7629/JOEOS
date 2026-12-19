// Peony — the in-app helper. She reads the whole daycare, answers questions,
// and does anything the app can do (log, photos, families, kids, reminders,
// payments, settings) through the same operations as the buttons, with Undo.
// Owner login → the owner's own Claude (claude-owner service on their server).
// Nikki's login → an Anthropic API key.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";
const KINDS = ["in", "out", "meal", "nap", "potty", "play", "mood", "med", "note", "photo"];
const COLS = ["families", "kids", "rems", "pays"];
const LABEL = { in: "arrived", out: "went home", meal: "Ate", nap: "Nap", potty: "Potty", play: "Play", mood: "Mood", med: "Health", note: "Note" };
const PALETTES = ["terracotta", "sage", "marigold", "plum"];

export function peonyMode(ctx) {
  const env = (k) => Netlify.env.get(k);
  if (ctx.user === "o") return env("OWNER_CLAUDE_URL") && env("OWNER_CLAUDE_TOKEN") ? "ready" : "off";
  return env("ANTHROPIC_API_KEY") ? "ready" : "off";
}

/* ── what Peony may write, field by field ── */
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const FIELDS = {
  families: { name: "s", parents: "s", phone: "s", email: "s", rate: "n", freq: ["week", "two", "month"], nextDue: "d", days: "wk", extra: "dl", skip: "dl" },
  kids: { first: "s", last: "s", birthday: "d", familyId: "fam", allergies: "s", pickup: "s", emergency: "s", notes: "s" },
  rems: { title: "s", text: "s", date: "d", time: "t", familyId: "famall", done: "b" },
  pays: { familyId: "fam", amount: "n", method: "s", date: "d", status: ["paid", "scheduled"] },
};
function coerce(type, v, famIds) {
  v = String(v ?? "").trim();
  if (Array.isArray(type)) { if (!type.includes(v)) throw new Error(`"${v}" is not one of ${type.join(", ")}`); return v; }
  switch (type) {
    case "s": return v.slice(0, 2000);
    case "n": { const n = parseFloat(v.replace(/[^0-9.]/g, "")); if (!(n >= 0)) throw new Error("not a number"); return Math.min(n, 100000); }
    case "d": if (v && !isDate(v)) throw new Error("dates look like 2026-12-21"); return v;
    case "t": if (v && !/^\d{2}:\d{2}$/.test(v)) throw new Error("times look like 14:30"); return v;
    case "b": return v === "true";
    case "wk": return [...new Set(v.split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => n >= 0 && n <= 6))].sort();
    case "dl": return [...new Set(v.split(/[,\s]+/).filter(isDate))].sort();
    case "fam": if (!famIds.includes(v)) throw new Error("unknown family"); return v;
    case "famall": if (v !== "all" && !famIds.includes(v)) throw new Error("unknown family"); return v;
  }
  throw new Error("bad field");
}

/* ── the model's answer shape ── */
const ACTION = {
  type: "object",
  additionalProperties: false,
  required: ["type", "col", "id", "kids", "kind", "text", "time", "family", "file", "amount", "method", "fields"],
  properties: {
    type: { type: "string", enum: ["log", "photo", "save", "remove", "pay", "message", "invite", "settings", "look"] },
    col: { type: "string", enum: ["", ...COLS] },
    id: { type: "string" },
    kids: { type: "array", items: { type: "string" } },
    kind: { type: "string", enum: ["", ...KINDS] },
    text: { type: "string" },
    time: { type: "string" },
    family: { type: "string" },
    file: { type: "integer" },
    amount: { type: "number" },
    method: { type: "string" },
    fields: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "value"], properties: { key: { type: "string" }, value: { type: "string" } } } },
  },
};
const CHAT = { type: "object", additionalProperties: false, required: ["reply", "actions"], properties: { reply: { type: "string" }, actions: { type: "array", items: ACTION } } };
const POLISH = { type: "object", additionalProperties: false, required: ["text"], properties: { text: { type: "string" } } };

const SYSTEM = `You are Peony, the gentle helper inside Blissful Littles, a small home daycare run by one teacher. You talk with the teacher or the owner (the "me" in the context). Many of them do not use apps much, so be warm, plain and brief: one to three short sentences, no lists unless asked, no technical words.

You can do anything the app can do. Answer questions from the daycare data you are given, and when they ask you to record, add, change or remove something, do it with actions. Each action is carried out right away and gets an Undo button, so act without asking "are you sure", except before removing a family or a child: then ask first and only remove once they say yes.

Every action has all fields; fill the ones that apply and leave the rest empty ("" / [] / -1 / 0).
- log: something that happened today. kids = kid ids, kind = in|out|meal|nap|potty|play|mood|med|note, text = short warm description, time = "HH:MM" if they said one. "Lucas has arrived" → log in for Lucas. "Mia went home" → log out. "We did arts and crafts" with no names → one log, kind play, for every child checked in right now. Write the text the way a loving teacher would tell a parent, in plain words, without inventing details.
- photo: file = index of an attached image, kids = who is in it, text = caption. If they send a photo and say who is in it, use this.
- save: create or change a family, child, reminder or payment. col = families|kids|rems|pays, id = the existing id to change or "" to create, fields = only the fields to set, as key/value strings:
  families: name, parents, phone, email, rate (number), freq (week|two|month), nextDue (date), days (weekdays they come every week, 0=Sunday … 6=Saturday, e.g. "1,3,5"), extra (all extra dates, comma separated), skip (all skipped dates, comma separated). extra/skip replace the whole list, so include the dates already there that should stay.
  kids: first, last, birthday (date), familyId, allergies, pickup (who may pick up), emergency, notes.
  rems: title, text, date, time, familyId ("all" for everyone or a family id), done (true|false).
  pays: familyId, amount, method, date, status (paid|scheduled).
  Dates are YYYY-MM-DD and times HH:MM. Work out "next Friday" and similar from today's date.
- remove: col and id of what to remove.
- pay: a family paid. family = family id, amount (0 means their usual rate), method (cash, Venmo, Zelle, check …). This records it and moves their next due date forward.
- message: write a note to a family for the teacher to look at before sending. family = family id, text = the message. Never claim it was sent.
- invite: make a fresh invitation link for a family (family = id), for the teacher to send.
- settings: change the teacher name, daycare name or color set. fields keys: teacher, daycare, palette (terracotta|sage|marigold|plum).
- look: change how the app looks or add to it. fields keys (only the ones you change):
  css = the WHOLE custom stylesheet (it replaces the current one, so keep the rules that should stay). Families see it too. Only colors, fonts, sizes, spacing, corners, shadows and similar; no url(), no @import. Fonts available: Fraunces (headings), Nunito (body), Caveat (handwriting), plus system fonts. Useful hooks: :root variables --bg (page), --card, --ink (text), --soft (quiet text), --line, --clay (main accent, buttons), --sage, --gold, --rose, --plum and their -bg partners, --r (corner radius); body; h1, h2; .top (header); .hero (the big welcome on Today); .card; .btn, .btn.clay; .stat; .chip; .cal (calendar); .drawer (side menu); .love (the daily love note); .tl (day timeline); .peony-fab (your own button); .board (notice board). To make all text bigger use body{font-size:21px}. Write light-dark(lightValue, darkValue) for colors so dark mode still works.
  tagline = the handwritten words under the welcome (now "little days, lovingly kept" unless set).
  board = a notice shown at the top of Today and on every family's page ("" removes it). This is how to add an announcement.
  quick = extra quick notes families can tap to send, separated by |.
  chips_<kind> = the quick choices for meal, nap, potty, play, mood, photo, med or note in the day sheet, separated by | (replaces that list).
If they ask for something bigger than these (a brand-new screen or feature), say kindly that it needs a builder and it will be passed along, and offer the closest thing you can do now.

Only use ids that are in the data. If a name could mean more than one child or family, or you are missing something you need, ask instead of guessing. Never invent children, families, amounts or events. If they ask for something the app cannot do, say so kindly. If they ask you to polish or finish wording, just give the improved words in your reply. Your reply should say plainly what you did or found, in your own words; the action cards show the details.`;

const POLISH_SYSTEM = `You help a home daycare teacher finish a short note for a child's day, which parents will read. Keep her meaning and her voice, fix spelling and grammar, make it warm and clear, and keep it about as short as she wrote it (one or two sentences). Do not add facts she did not give. If the draft is empty, write one short, simple line that fits the kind of entry. Return only the finished note.`;

/* ── the daycare as Peony sees it ── */
async function snapshot(h, ctx, b) {
  const day = h.okDate(b.today) && h.nearToday(b.today) ? b.today : new Date().toISOString().slice(0, 10);
  const [families, kids, rems, pays, msgs, logs] = await Promise.all(["families", "kids", "rems", "pays", "msgs"].map((c) => h.read(c, [])).concat(h.read("logs/" + day, {})));
  const wd = new Date(day + "T12:00:00Z").getUTCDay();
  const comes = (f) => f && !(f.skip || []).includes(day) && ((f.days || []).includes(wd) || (f.extra || []).includes(day));
  const fam = (id) => families.find((f) => f.id === id);
  const kidLines = kids.map((k) => {
    const today = (logs[k.id] || []).map((e) => `${clock(e.at, b.tz)} ${e.kind}${e.text ? ": " + e.text : ""}`);
    const io = (logs[k.id] || []).filter((e) => e.kind === "in" || e.kind === "out").pop();
    return { id: k.id, first: k.first, last: k.last || "", birthday: k.birthday || "", familyId: k.familyId || "", allergies: k.allergies || "", pickup: k.pickup || "", emergency: k.emergency || "", notes: k.notes || "", expectedToday: !!comes(fam(k.familyId)), here: io?.kind === "in", today };
  });
  const famLines = families.map(({ inviteHash, inv, ...f }) => ({ ...f, joined: !!inviteHash }));
  const soon = rems.filter((r) => !r.done && (!r.date || r.date >= addDays(day, -7))).slice(-60);
  const recentPays = pays.filter((p) => p.status === "scheduled" || (p.date || "") >= addDays(day, -60)).slice(-60);
  const unread = msgs.filter((m) => m.from === "parent" && !m.read).slice(-20).map((m) => ({ familyId: m.familyId, text: m.text, at: new Date(m.at).toISOString() }));
  const look = ctx.st.look || {};
  return {
    day,
    text: `Today is ${new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })} (${day}). The time is ${b.time || "unknown"}.
You are talking with ${ctx.st.teacher}, the teacher. Daycare: ${ctx.st.daycare}. Color set: ${ctx.st.palette}.
Current look: ${JSON.stringify({ tagline: look.tagline || "", board: look.board || "", quick: look.quick || [], chips: look.chips || {}, css: look.css || "" })}
Families: ${JSON.stringify(famLines)}
Children: ${JSON.stringify(kidLines)}
Reminders: ${JSON.stringify(soon)}
Payments: ${JSON.stringify(recentPays)}
Unread notes from parents: ${JSON.stringify(unread)}`,
  };
}
const addDays = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const clock = (at, tz) => { const d = new Date(at - (Number(tz) || 0) * 60000); return d.toISOString().slice(11, 16); };

/* ── talking to Claude ── */
async function ask({ ctx, system, context, history, text, files, schema }) {
  if (ctx.user === "o") return askOwner({ system, context, history, text, files, schema });
  try { return await askApi({ system, context, history, text, files, schema }); }
  catch (e) {
    if (!(e instanceof Anthropic.APIError)) throw e;
    console.error("peony api", e.status, e.message);
    if (e.status === 401 || e.status === 403) throw new Error("My key isn't working. It needs checking in the settings.");
    if (e.status === 429 || e.status === 529) throw new Error("I'm a little busy right now. Please try again in a minute.");
    throw new Error("Something went wrong on my side. Please try again.");
  }
}

async function askOwner({ system, context, history, text, files, schema }) {
  const att = (files || []).map((f, i) => f.type.startsWith("text/") || f.type === "application/json" ? `[Attached file ${i}: ${f.name}]\n${Buffer.from(f.data, "base64").toString("utf8").slice(0, 40000)}` : `[Attached file ${i}: ${f.name} (${f.type}). You cannot see it, but you can still save it as a photo if it is an image.]`).join("\n\n");
  const convo = (history || []).map((m) => `${m.role === "user" ? "Them" : "Peony"}: ${m.text}`).join("\n");
  const user = `${context}\n\n${convo ? "Conversation so far:\n" + convo + "\n\n" : ""}They say: ${text}${att ? "\n\n" + att : ""}`;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 55000);
  try {
    const r = await fetch(Netlify.env.get("OWNER_CLAUDE_URL").replace(/\/$/, "") + "/structured", {
      method: "POST",
      signal: ctl.signal,
      headers: { "content-type": "application/json", authorization: "Bearer " + Netlify.env.get("OWNER_CLAUDE_TOKEN") },
      body: JSON.stringify({ system, user, schema, ...(Netlify.env.get("OWNER_CLAUDE_MODEL") ? { model: Netlify.env.get("OWNER_CLAUDE_MODEL") } : {}) }),
    });
    if (r.status === 429) throw new Error("I'm still finishing the last thing. Try again in a moment.");
    if (!r.ok) throw new Error("I couldn't reach my thinking place just now. Please try again.");
    const d = await r.json();
    return typeof d.output === "string" ? JSON.parse(d.output) : d.output;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("That took too long. Please try again.");
    throw e;
  } finally { clearTimeout(timer); }
}

async function askApi({ system, context, history, text, files, schema }) {
  const client = new Anthropic({ apiKey: Netlify.env.get("ANTHROPIC_API_KEY"), timeout: 55000, maxRetries: 1 });
  const msgs = [];
  for (const m of (history || []).slice(-16)) {
    const role = m.role === "user" ? "user" : "assistant";
    if (msgs.length && msgs.at(-1).role === role) msgs.at(-1).content += "\n" + m.text;
    else msgs.push({ role, content: String(m.text || "") });
  }
  if (msgs[0]?.role === "assistant") msgs.shift();
  const blocks = [];
  (files || []).forEach((f, i) => {
    blocks.push({ type: "text", text: `[Attached file ${i}: ${f.name}]` });
    if (/^image\/(jpeg|png|gif|webp)$/.test(f.type)) blocks.push({ type: "image", source: { type: "base64", media_type: f.type, data: f.data } });
    else if (f.type === "application/pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } });
    else blocks.push({ type: "text", text: Buffer.from(f.data, "base64").toString("utf8").slice(0, 40000) });
  });
  blocks.push({ type: "text", text });
  if (msgs.at(-1)?.role === "user") msgs.push({ role: "assistant", content: "…" });
  msgs.push({ role: "user", content: blocks });
  const r = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 6000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    system: [{ type: "text", text: system }, { type: "text", text: context }],
    messages: msgs,
  });
  if (r.stop_reason === "refusal") throw new Error("I can't help with that one.");
  if (r.stop_reason === "max_tokens") throw new Error("That was a lot at once. Could you ask in smaller pieces?");
  const out = r.content.find((c) => c.type === "text");
  if (!out) throw new Error("I lost my words. Please try again.");
  return JSON.parse(out.text);
}

/* ── doing it ── */
async function act(a, i, env) {
  const { h, ctx, b, day, files, kids, families } = env;
  const kidName = (id) => kids.find((k) => k.id === id)?.first || "?";
  const famName = (id) => families.find((f) => f.id === id)?.name || "?";
  const okKids = (a.kids || []).filter((id) => kids.some((k) => k.id === id));
  const at = () => {
    if (!/^\d{2}:\d{2}$/.test(a.time || "")) return Date.now();
    return Date.parse(day + "T" + a.time + ":00Z") + (Number(b.tz) || 0) * 60000;
  };
  const by = ctx.st.teacher;

  if (a.type === "log") {
    if (!okKids.length || !KINDS.includes(a.kind) || a.kind === "photo") return null;
    const out = [];
    for (const kidId of okKids) {
      const r = await h.run({ op: "log", kidId, date: day, time: a.time || "", entry: { kind: a.kind, text: a.text, at: at(), by } });
      out.push({ kind: "log", label: `${kidName(kidId)} · ${LABEL[a.kind]}${a.text ? " — " + a.text : ""}`, undo: { op: "unlog", kidId, date: day, id: r.entry.id } });
    }
    return out;
  }
  if (a.type === "photo") {
    const f = files[a.file];
    if (!f || !/^image\//.test(f.type) || !okKids.length) return null;
    const buf = Buffer.from(f.data, "base64");
    if (buf.byteLength > 4_000_000) throw new Error("That photo is too large.");
    const out = [];
    for (const kidId of okKids) {
      const id = "p" + h.rand(12);
      await h.pics().set(id, buf, { metadata: { kid: kidId, type: f.type } });
      const r = await h.run({ op: "log", kidId, date: day, entry: { kind: "photo", photo: id, text: a.text, at: Date.now(), by } });
      out.push({ kind: "photo", label: `Photo for ${kidName(kidId)}${a.text ? " — " + a.text : ""}`, photo: id, undo: { op: "unlog", kidId, date: day, id: r.entry.id } });
    }
    return out;
  }
  if (a.type === "save") {
    const spec = FIELDS[a.col];
    if (!spec) return null;
    const list = await h.read(a.col, []);
    const old = a.id ? list.find((x) => x.id === a.id) : null;
    if (a.id && !old) throw new Error("I couldn't find that one.");
    const item = old ? { ...old } : { id: h.rand(9) };
    if (!old && a.col === "families") Object.assign(item, { freq: "month", nextDue: day, days: [], extra: [], skip: [] });
    if (!old && a.col === "rems") Object.assign(item, { familyId: "all", done: false, date: day, time: "" });
    if (!old && a.col === "pays") Object.assign(item, { status: "paid", date: day, at: Date.now() });
    const famIds = families.map((f) => f.id);
    for (const { key, value } of a.fields || []) if (spec[key]) item[key] = coerce(spec[key], value, famIds);
    if (a.col === "families" && !item.name) throw new Error("A family needs a name.");
    if (a.col === "kids" && !item.first) throw new Error("A child needs a first name.");
    if (a.col === "rems" && !item.title) throw new Error("A reminder needs a title.");
    if (a.col === "pays" && !item.familyId) throw new Error("A payment needs a family.");
    delete item.inviteHash; delete item.inv; delete item.joined; delete item.invited;
    await h.run({ op: "put", col: a.col, item, notify: a.col === "rems" && !old });
    const what = { families: "family", kids: "child", rems: "reminder", pays: "payment" }[a.col];
    const name = item.name || [item.first, item.last].filter(Boolean).join(" ") || item.title || (item.amount != null ? "$" + Number(item.amount).toFixed(2) + " · " + famName(item.familyId) : "");
    return [{ kind: "save", col: a.col, id: item.id, label: `${old ? "Updated" : "Added"} ${what}: ${name}`, undo: old ? { op: "put", col: a.col, item: strip(old) } : { op: "del", col: a.col, id: item.id } }];
  }
  if (a.type === "remove") {
    if (!FIELDS[a.col]) return null;
    const old = (await h.read(a.col, [])).find((x) => x.id === a.id);
    if (!old) return null;
    await h.run({ op: "del", col: a.col, id: a.id });
    return [{ kind: "remove", label: `Removed ${old.name || old.first || old.title || "it"}`, undo: { op: "put", col: a.col, item: strip(old) } }];
  }
  if (a.type === "pay") {
    const f = families.find((x) => x.id === a.family);
    if (!f) return null;
    const amount = a.amount > 0 ? Math.min(a.amount, 100000) : Number(f.rate) || 0;
    const pay = { id: h.rand(9), familyId: f.id, amount, method: String(a.method || "").slice(0, 60), date: day, status: "paid", forDue: f.nextDue || "", at: Date.now() };
    const next = { ...strip(f), nextDue: nextAfter(f.nextDue || day, f.freq || "month") };
    await h.run({ op: "put", col: "pays", item: pay });
    await h.run({ op: "put", col: "families", item: next });
    return [{ kind: "pay", label: `${f.name} paid $${amount.toFixed(2)}${pay.method ? " · " + pay.method : ""}. Next due ${next.nextDue}`, undo: { op: "multi", steps: [{ op: "del", col: "pays", id: pay.id }, { op: "put", col: "families", item: strip(f) }] } }];
  }
  if (a.type === "message") {
    if (!families.some((f) => f.id === a.family) || !a.text) return null;
    return [{ kind: "draft", familyId: a.family, label: famName(a.family), text: String(a.text).slice(0, 2000) }];
  }
  if (a.type === "invite") {
    if (!families.some((f) => f.id === a.family)) return null;
    const r = await h.run({ op: "invite", familyId: a.family });
    return [{ kind: "link", label: `Invitation for ${famName(a.family)}`, link: r.link }];
  }
  if (a.type === "settings") {
    const patch = {}, before = { teacher: ctx.st.teacher, daycare: ctx.st.daycare, palette: ctx.st.palette };
    for (const { key, value } of a.fields || []) {
      if (key === "teacher" || key === "daycare") patch[key] = String(value).trim().slice(0, 80);
      if (key === "palette" && PALETTES.includes(value)) patch.palette = value;
    }
    if (!Object.keys(patch).length) return null;
    await h.run({ op: "settings", ...patch });
    return [{ kind: "settings", label: "Updated " + Object.keys(patch).map((k) => ({ teacher: "teacher name", daycare: "daycare name", palette: "colors" })[k]).join(" and "), undo: { op: "settings", ...before } }];
  }
  if (a.type === "look") {
    const before = ctx.st.look || {}, patch = {};
    for (const { key, value } of a.fields || []) {
      if (["css", "tagline", "board"].includes(key)) patch[key] = String(value);
      else if (key === "quick") patch.quick = splitBar(value);
      else if (key.startsWith("chips_") && KINDS.includes(key.slice(6))) (patch.chips ||= { ...(before.chips || {}) })[key.slice(6)] = splitBar(value);
    }
    if (!Object.keys(patch).length) return null;
    await h.run({ op: "settings", look: patch });
    ctx.st.look = h.cleanLook({ ...before, ...patch });
    const names = { css: "the look", tagline: "the welcome words", board: "the notice board", quick: "families' quick notes", chips: "quick choices" };
    return [{ kind: "look", label: "Changed " + [...new Set(Object.keys(patch).map((k) => names[k]))].join(" and "), undo: { op: "settings", look: { css: before.css || "", tagline: before.tagline || "", board: before.board || "", quick: before.quick || [], chips: before.chips || {} } } }];
  }
  return null;
}
const splitBar = (v) => String(v || "").split("|").map((x) => x.trim()).filter(Boolean);
const strip = ({ inviteHash, inv, joined, invited, ...x }) => x;
function nextAfter(d, f) {
  if (f === "week") return addDays(d, 7);
  if (f === "two") return addDays(d, 14);
  const [y, m, dd] = d.split("-").map(Number), t = new Date(Date.UTC(y, m, 1));
  t.setUTCDate(Math.min(dd, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
  return t.toISOString().slice(0, 10);
}

/* ── entry point ── */
export async function peony(b, ctx, h) {
  const files = (Array.isArray(b.files) ? b.files : []).slice(0, 4).filter((f) => f && typeof f.data === "string" && typeof f.type === "string").map((f) => ({ name: String(f.name || "file").slice(0, 80), type: f.type.slice(0, 60), data: f.data }));
  const text = String(b.text || "").slice(0, 4000);
  const history = (Array.isArray(b.history) ? b.history : []).slice(-16).map((m) => ({ role: m.role === "user" ? "user" : "assistant", text: String(m.text || "").slice(0, 3000) }));
  const snap = await snapshot(h, ctx, b);

  if (b.mode === "polish") {
    const kids = (await h.read("kids", [])).filter((k) => (b.kids || []).includes(k.id)).map((k) => k.first);
    const out = await ask({ ctx, system: POLISH_SYSTEM, context: `Entry kind: ${String(b.kind || "note")}. Children: ${kids.join(", ") || "everyone here"}.`, history: [], text: `Draft: ${text}`, files: [], schema: POLISH });
    return { text: String(out?.text || "").trim() };
  }

  if (!text && !files.length) throw new Error("Tell me what you need.");
  const out = await ask({ ctx, system: SYSTEM, context: snap.text, history, text: text || "(They only sent files.)", files, schema: CHAT });
  const [kids, families] = await Promise.all([h.read("kids", []), h.read("families", [])]);
  const env = { h, ctx, b, day: snap.day, files, kids, families };
  const done = [], problems = [];
  for (const [i, a] of (out?.actions || []).slice(0, 30).entries()) {
    try { const r = await act(a, i, env); if (r) done.push(...r); }
    catch (e) { problems.push(String(e?.message || e)); }
  }
  let reply = String(out?.reply || "").trim();
  if (problems.length) reply += (reply ? "\n\n" : "") + "I couldn't finish everything: " + problems.join(" ");
  return { reply, done };
}
