// Supabase Edge Function: tgbot  (Telegram admin bot)
import { createClient } from "npm:@supabase/supabase-js@2.50.0";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TZ = "Asia/Tashkent";

// ---- PURE ----
const CATS: any = [["acc", "Aksessuar"], ["nb", "Notebook"], ["ph", "Yangi + b/u"]];
const ALIAS: any = { acc: "acc", aksessuar: "acc", aksesuar: "acc", nb: "nb", notebook: "nb", noutbuk: "nb", ph: "ph", telefon: "ph", yangi: "ph", bu: "ph", "b/u": "ph" };
const money = (n: any) => Number(n || 0).toLocaleString("ru-RU") + " so'm";
const pad2 = (n: any) => String(n).padStart(2, "0");
function mRange(m: string) {
  const [y, mo] = m.split("-").map(Number);
  return { from: `${m}-01`, nx: mo === 12 ? `${y + 1}-01-01` : `${y}-${pad2(mo + 1)}-01` };
}
function monthDays(m: string) {
  const [y, mo] = m.split("-").map(Number);
  const n = new Date(Date.UTC(y, mo, 0)).getUTCDate(), out: any = [];
  for (let d = 1; d <= n; d++) {
    const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    out.push({ ds: `${m}-${pad2(d)}`, wd: wd === 0 ? 7 : wd });
  }
  return out;
}
function empCats(e: any) {
  const c = e.cats && e.cats.length ? e.cats : CATS.map((x: any) => x[0]);
  return CATS.filter(([k]: any) => c.includes(k));
}
function absence(e: any, m: string, att: any, off: any, today: string) {
  const wdays = e.work_days && e.work_days.length ? e.work_days : [1, 2, 3, 4, 5, 6];
  const start = e.start_date || "0000-00-00";
  const sched = monthDays(m).filter((x: any) => wdays.includes(x.wd) && x.ds >= start);
  const a = new Set(att), o = new Set(off);
  const missed = sched.filter((x: any) => x.ds < today && !a.has(x.ds) && !o.has(x.ds)).map((x: any) => x.ds);
  const daily = sched.length ? Number(e.base_salary || 0) / sched.length : 0;
  return { missed, daily, amt: Math.round(daily * missed.length) };
}
function calcPay(e: any, rows: any, fines: any, adv: any, ab: any, extra: any) {
  const cats = empCats(e).map(([k, name]: any) => {
    const r = (rows || []).find((x: any) => x.cat === k);
    const plan = r ? Number(r.plan) : Number((e.cat_plans || {})[k] || 0);
    const sales = r ? Number(r.sales) : 0;
    const pct = plan > 0 ? sales / plan * 100 : 0;
    const tier = [...((e.cat_kpi || {})[k] || [])].sort((a: any, b: any) => b.pct - a.pct).find((t: any) => pct >= t.pct);
    return { k, name, plan, sales, pct, bonus: tier ? Number(tier.bonus) : 0 };
  });
  const bonus = cats.reduce((x: number, c: any) => x + c.bonus, 0);
  const fixed = Number(e.base_salary || 0);
  return { cats, fixed, bonus, extra, fines, adv, missed: ab.missed.length, absAmt: ab.amt,
    net: fixed + bonus + extra - fines - adv - ab.amt };
}
function parseDate(tok: string, year: number) {
  const m = tok.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const y = m[3] ? +m[3] : year, d = +m[1], mo = +m[2];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}
function parseMonth(tok: string) {
  let m = tok.match(/^(\d{4})-(\d{2})$/);
  if (m) return tok;
  m = tok.match(/^(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[2]}-${pad2(m[1])}`;
  return null;
}
function parseNameNum(args: any) {
  const i = args.findIndex((a: string) => /^\d+$/.test(a));
  if (i < 1) return null;
  return { name: args.slice(0, i), num: Number(args[i]), rest: args.slice(i + 1).join(" ") };
}
function parseSavdo(args: any) {
  const i = args.findIndex((a: string) => ALIAS[a.toLowerCase()]);
  if (i < 1 || !/^\d+$/.test(args[i + 1] || "")) return null;
  const month = args[i + 2] ? parseMonth(args[i + 2]) : null;
  return { name: args.slice(0, i), cat: ALIAS[args[i].toLowerCase()], num: Number(args[i + 1]), month };
}
function parseDam(args: any, year: number) {
  const i = args.findIndex((a: string) => parseDate(a, year));
  if (i < 1) return null;
  const d1 = parseDate(args[i], year);
  const d2 = args[i + 1] ? parseDate(args[i + 1], year) : null;
  return { name: args.slice(0, i), d1, d2: d2 || d1 };
}
// ---- END PURE ----

async function cfg() {
  const { data } = await sb.from("private_config").select("key,value");
  const m: any = {};
  (data || []).forEach((r: any) => { m[r.key] = r.value; });
  return m;
}
async function tg(tok: string, method: string, body: any) {
  const r = await fetch(`https://api.telegram.org/bot${tok}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
async function send(tok: string, chat: any, text: string, extra: any = {}) {
  const parts: any = []; let cur = "";
  for (const ln of text.split("\n")) {
    if ((cur + "\n" + ln).length > 3800) { parts.push(cur); cur = ln; } else cur = cur ? cur + "\n" + ln : ln;
  }
  parts.push(cur);
  for (let i = 0; i < parts.length; i++) await tg(tok, "sendMessage", { chat_id: chat, text: parts[i], ...(i === parts.length - 1 ? extra : {}) });
}
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const hhmm = (iso: any) => iso ? new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "—";
const nowMin = () => { const [h, m] = hhmm(new Date().toISOString()).split(":").map(Number); return h * 60 + m; };
const isoWd = (ds: string) => { const [y, m, d] = ds.split("-").map(Number); const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w === 0 ? 7 : w; };
const cu = (e: any, n: any) => e.plan_currency === "UZS" ? money(n) : "$" + Number(n || 0).toLocaleString("ru-RU");

async function emps() {
  const { data } = await sb.from("employees").select("*").eq("active", true).eq("is_admin", false).order("full_name");
  return data || [];
}
function pick(list: any, tokens: string[]) {
  const t = tokens.map((x) => x.toLowerCase());
  const exact = list.filter((e: any) => e.full_name.toLowerCase() === t.join(" "));
  if (exact.length === 1) return { e: exact[0] };
  const m = list.filter((e: any) => t.every((x) => e.full_name.toLowerCase().includes(x)));
  if (m.length === 1) return { e: m[0] };
  if (m.length === 0) return { err: `"${tokens.join(" ")}" ismli hodim topilmadi.` };
  return { err: "Bir nechta hodim mos keldi: " + m.map((e: any) => e.full_name).join(", ") + ". Ismni aniqroq yozing." };
}

async function cmdBugun() {
  const d = today();
  const [E, A, O] = await Promise.all([emps(), sb.from("attendance").select("*").eq("work_date", d),
    sb.from("days_off").select("employee_id").eq("day", d)]);
  const att = A.data || [], off = new Set((O.data || []).map((r: any) => r.employee_id));
  const now = nowMin(), wd = isoWd(d);
  let came = 0;
  const lines = E.map((e: any) => {
    const r = att.find((x: any) => x.employee_id === e.id);
    if (r) {
      came++;
      let s = `${r.late_minutes > 0 ? "⏰" : "✅"} ${e.full_name}: keldi ${hhmm(r.check_in)}`;
      if (r.late_minutes > 0) s += ` (${r.late_minutes} daq. kech)`;
      if (r.check_out) s += `, ketdi ${hhmm(r.check_out)}`;
      return s;
    }
    if (off.has(e.id)) return `🏖 ${e.full_name}: dam kuni`;
    const wdays = e.work_days && e.work_days.length ? e.work_days : [1, 2, 3, 4, 5, 6];
    if (!wdays.includes(wd)) return `😴 ${e.full_name}: ish kuni emas`;
    const [h, m] = String(e.work_start).slice(0, 5).split(":").map(Number);
    return now < h * 60 + m ? `⏳ ${e.full_name}: hali vaqti kelmadi (${String(e.work_start).slice(0, 5)})` : `❌ ${e.full_name}: kelmagan`;
  });
  return `📅 Bugun, ${d}\n\n${lines.join("\n") || "Hodimlar yo'q"}\n\nKelgan: ${came}/${E.length}`;
}

async function payroll(m: string, ids?: any) {
  const { from, nx } = mRange(m);
  let E = await emps();
  if (ids) E = E.filter((e: any) => ids.includes(e.id));
  const [A, M, V, O, B] = await Promise.all([
    sb.from("attendance").select("employee_id,work_date,fine_amount,fine_waived,late_minutes").gte("work_date", from).lt("work_date", nx),
    sb.from("monthly_cat").select("*").eq("month", m),
    sb.from("advances").select("*").gte("paid_on", from).lt("paid_on", nx),
    sb.from("days_off").select("*").gte("day", from).lt("day", nx),
    sb.from("bonuses").select("*").gte("given_on", from).lt("given_on", nx)]);
  const t = today();
  return E.map((e: any) => {
    const mine = (x: any) => (x.data || []).filter((r: any) => r.employee_id === e.id);
    const att = mine(A);
    const fines = att.filter((r: any) => !r.fine_waived).reduce((x: number, r: any) => x + r.fine_amount, 0);
    const adv = mine(V).reduce((x: number, r: any) => x + Number(r.amount), 0);
    const extra = mine(B).reduce((x: number, r: any) => x + Number(r.amount), 0);
    const ab = absence(e, m, att.map((r: any) => r.work_date), mine(O).map((r: any) => r.day), t);
    const c = calcPay(e, mine(M), fines, adv, ab, extra);
    return { e, c, att, lateDays: att.filter((r: any) => r.late_minutes > 0).length,
      lateMin: att.reduce((x: number, r: any) => x + r.late_minutes, 0) };
  });
}
function fmtPay(p: any, detail: boolean) {
  const { e, c } = p;
  let s = `👤 ${e.full_name}\nKelgan: ${p.att.length} kun, kechikkan: ${p.lateDays} kun (${p.lateMin} daq.)\n`;
  if (detail) {
    for (const x of c.cats) s += x.plan > 0 ? `🎯 ${x.name}: ${cu(e, x.sales)} / ${cu(e, x.plan)} = ${x.pct.toFixed(1)}%, bonus ${money(x.bonus)}\n` : `🎯 ${x.name}: plan yo'q\n`;
  }
  s += `Fiksa ${money(c.fixed)} | KPI +${money(c.bonus)} | Bonus +${money(c.extra)}\n`;
  s += `Kelmagan ${c.missed} kun −${money(c.absAmt)} | Shtraf −${money(c.fines)} | Avans −${money(c.adv)}\n`;
  s += `💰 Qo'lga tegadi: ${money(c.net)}`;
  return s;
}
async function cmdOy(args: string[]) {
  const m = (args[0] && parseMonth(args[0])) || today().slice(0, 7);
  const list = await payroll(m);
  if (!list.length) return "Hodimlar yo'q.";
  const total = list.reduce((x: number, p: any) => x + p.c.net, 0);
  return `📊 Hisobot: ${m}\n\n` + list.map((p: any) => fmtPay(p, false)).join("\n\n") + `\n\n━━━━━━\nJami to'lanadi: ${money(total)}`;
}
async function cmdMaosh(args: string[]) {
  let m = today().slice(0, 7);
  if (args.length && parseMonth(args[args.length - 1])) { m = parseMonth(args[args.length - 1])!; args = args.slice(0, -1); }
  if (!args.length) return "Hodim ismini yozing: /maosh Ali";
  const E = await emps(); const r: any = pick(E, args);
  if (r.err) return r.err;
  const [p] = await payroll(m, [r.e.id]);
  return `💰 ${m}\n\n` + fmtPay(p, true);
}

async function prepare(cmd: string, args: string[]) {
  const year = +today().slice(0, 4);
  const E = await emps();
  if (cmd === "avans" || cmd === "bonus") {
    const p = parseNameNum(args);
    if (!p || p.num <= 0) return { err: `Yozilishi: /${cmd} Ali 200000 izoh` };
    const r: any = pick(E, p.name); if (r.err) return r;
    return { text: `${cmd === "avans" ? "💵 Avans" : "🎁 Bonus"}: ${r.e.full_name}, ${money(p.num)}${p.rest ? ", izoh: " + p.rest : ""}`,
      action: { type: cmd, emp: r.e.id, name: r.e.full_name, amount: p.num, note: p.rest } };
  }
  if (cmd === "savdo" || cmd === "savdoqosh" || cmd === "plan") {
    const p = parseSavdo(args);
    if (!p) return { err: `Yozilishi: /${cmd} Ali acc 5000000\nYo'nalishlar: acc (aksessuar), nb (notebook), ph (yangi/b-u)` };
    const r: any = pick(E, p.name); if (r.err) return r;
    if (!empCats(r.e).some(([k]: any) => k === p.cat)) return { err: `${r.e.full_name}ga bu yo'nalish biriktirilmagan.` };
    const month = p.month || today().slice(0, 7);
    const label = CATS.find((x: any) => x[0] === p.cat)[1];
    const what = cmd === "plan" ? "plan" : cmd === "savdo" ? "savdo (jami)" : "savdoga qo'shish";
    return { text: `🎯 ${r.e.full_name}, ${label}, ${month}: ${what} ${cu(r.e, p.num)}`,
      action: { type: cmd, emp: r.e.id, name: r.e.full_name, cat: p.cat, amount: p.num, month } };
  }
  if (cmd === "dam") {
    const p = parseDam(args, year);
    if (!p) return { err: "Yozilishi: /dam Ali 05.12 yoki /dam Ali 05.12 10.12" };
    const r: any = pick(E, p.name); if (r.err) return r;
    if (p.d2 < p.d1!) return { err: "Oxirgi sana boshidan oldin bo'lmasin." };
    return { text: `🏖 Dam kuni: ${r.e.full_name}, ${p.d1}${p.d2 !== p.d1 ? " — " + p.d2 : ""}`,
      action: { type: "dam", emp: r.e.id, name: r.e.full_name, d1: p.d1, d2: p.d2 } };
  }
  return null;
}
async function execute(a: any) {
  if (a.type === "avans") {
    const { error } = await sb.from("advances").insert({ employee_id: a.emp, amount: a.amount, paid_on: today(), note: a.note || null });
    return error ? "Xato: " + error.message : `✅ Avans qo'shildi: ${a.name}, ${money(a.amount)}`;
  }
  if (a.type === "bonus") {
    const { error } = await sb.from("bonuses").insert({ employee_id: a.emp, amount: a.amount, given_on: today(), note: a.note || null });
    return error ? "Xato: " + error.message : `✅ Bonus qo'shildi: ${a.name}, ${money(a.amount)}`;
  }
  if (a.type === "dam") {
    const rows: any = [];
    for (let x = Date.parse(a.d1 + "T00:00:00Z"); x <= Date.parse(a.d2 + "T00:00:00Z") && rows.length < 62; x += 864e5)
      rows.push({ employee_id: a.emp, day: new Date(x).toISOString().slice(0, 10), by_admin: true });
    const { error } = await sb.from("days_off").upsert(rows, { onConflict: "employee_id,day", ignoreDuplicates: true });
    return error ? "Xato: " + error.message : `✅ Dam kuni belgilandi: ${a.name}, ${rows.length} kun`;
  }
  if (a.type === "savdo" || a.type === "savdoqosh" || a.type === "plan") {
    const { data: ex } = await sb.from("monthly_cat").select("*").eq("employee_id", a.emp).eq("month", a.month).eq("cat", a.cat).maybeSingle();
    const { data: e } = await sb.from("employees").select("cat_plans").eq("id", a.emp).single();
    const row: any = { employee_id: a.emp, month: a.month, cat: a.cat,
      plan: ex ? Number(ex.plan) : Number(((e && e.cat_plans) || {})[a.cat] || 0), sales: ex ? Number(ex.sales) : 0 };
    if (a.type === "plan") row.plan = a.amount; else if (a.type === "savdo") row.sales = a.amount; else row.sales += a.amount;
    const { error } = await sb.from("monthly_cat").upsert(row, { onConflict: "employee_id,month,cat" });
    if (error) return "Xato: " + error.message;
    const pct = row.plan > 0 ? (row.sales / row.plan * 100).toFixed(1) + "%" : "plan yo'q";
    return `✅ Saqlandi: ${a.name}, ${a.month}. Plan: ${row.plan}, savdo: ${row.sales} (${pct})`;
  }
  return "Noma'lum amal.";
}

const HELP = `🤖 Buyruqlar:

/bugun — kim keldi, kim kechikdi
/oy — shu oy hisoboti (yoki /oy 2026-11)
/maosh Ali — hodimning oylik hisobi (/maosh Ali 2026-11)
/savdo Ali acc 5000000 — jami savdoni o'rnatish
/savdoqosh Ali acc 500000 — savdoga qo'shish
/plan Ali acc 8000000 — oylik plan
/avans Ali 200000 izoh
/bonus Ali 100000 izoh
/dam Ali 05.12 (yoki /dam Ali 05.12 10.12)
/id — Telegram ID'ingiz

Yo'nalishlar: acc (aksessuar), nb (notebook), ph (yangi/b-u)`;

Deno.serve(async (req: Request) => {
  try {
    const c = await cfg();
    const tok = c.tg_token;
    if (!tok || req.headers.get("x-telegram-bot-api-secret-token") !== c.tg_secret) return new Response("forbidden", { status: 403 });
    const admins = String(c.tg_admins || "").split(",").map((s) => s.trim()).filter(Boolean);
    const upd = await req.json();
    sb.from("bot_pending").delete().lt("created_at", new Date(Date.now() - 864e5).toISOString()).then(() => {});

    if (upd.callback_query) {
      const cq = upd.callback_query;
      await tg(tok, "answerCallbackQuery", { callback_query_id: cq.id });
      if (!admins.includes(String(cq.from.id))) return new Response("ok");
      const [act, id] = String(cq.data).split(":");
      const { data: p } = await sb.from("bot_pending").select("*").eq("id", id).maybeSingle();
      let text = "Bu so'rov eskirgan yoki allaqachon bajarilgan.";
      if (p) {
        await sb.from("bot_pending").delete().eq("id", id);
        text = act === "ok" ? await execute(p.payload) : "❌ Bekor qilindi";
      }
      await tg(tok, "editMessageText", { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text });
      return new Response("ok");
    }

    const msg = upd.message;
    if (!msg || !msg.text || !msg.text.startsWith("/")) return new Response("ok");
    const chat = msg.chat.id, uid = String(msg.from.id);
    const parts = msg.text.trim().split(/\s+/);
    const cmd = parts[0].slice(1).split("@")[0].toLowerCase();
    const args = parts.slice(1);

    if (cmd === "id") { await send(tok, chat, `Sizning Telegram ID: ${uid}`); return new Response("ok"); }
    if (!admins.includes(uid)) { await send(tok, chat, "Ruxsat yo'q. Admin sifatida qo'shilish uchun /id yozib, ID'ni adminga bering."); return new Response("ok"); }

    if (cmd === "start" || cmd === "yordam" || cmd === "help") await send(tok, chat, HELP);
    else if (cmd === "bugun") await send(tok, chat, await cmdBugun());
    else if (cmd === "oy") await send(tok, chat, await cmdOy(args));
    else if (cmd === "maosh") await send(tok, chat, await cmdMaosh(args));
    else {
      const r: any = await prepare(cmd, args);
      if (!r) await send(tok, chat, "Noma'lum buyruq. /yordam");
      else if (r.err) await send(tok, chat, r.err);
      else {
        const { data } = await sb.from("bot_pending").insert({ payload: r.action }).select("id").single();
        await send(tok, chat, r.text + "\n\nTasdiqlaysizmi?", { reply_markup: { inline_keyboard: [[
          { text: "✅ Tasdiqlash", callback_data: "ok:" + data!.id }, { text: "❌ Bekor", callback_data: "no:" + data!.id }]] } });
      }
    }
  } catch (e) { console.error(e); }
  return new Response("ok");
});
