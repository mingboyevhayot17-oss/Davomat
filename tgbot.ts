// Remax davomat: Telegram admin boti (Supabase Edge Function "tgbot")
import { createClient } from "npm:@supabase/supabase-js@2.50.0";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TZ = "Asia/Tashkent";
const CATS: [string, string][] = [["acc", "Aksessuar"], ["nb", "Notebook"], ["ph", "Yangi + b/u"]];
const CAT_ALIAS: Record<string, string> = {
  acc: "acc", aks: "acc", aksessuar: "acc", nb: "nb", notebook: "nb", noutbuk: "nb",
  ph: "ph", tel: "ph", telefon: "ph", yangi: "ph",
};

const money = (n: number) => Math.round(n).toLocaleString("ru-RU") + " so'm";
const fmtCur = (e: any, n: number) => e.plan_currency === "UZS" ? money(n) : "$" + Math.round(n).toLocaleString("ru-RU");
const todayStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const hhmm = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : "—";
const num = (s: string) => parseInt(s.replace(/[.,_]/g, ""), 10);
const isNum = (s: string) => /^\d[\d.,_]*$/.test(s);
const catName = (k: string) => (CATS.find((c) => c[0] === k) || ["", k])[1];

function mRange(m: string) {
  const [y, mo] = m.split("-").map(Number);
  return { from: `${m}-01`, nx: mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01` };
}
function parseMonth(s: string): string | null {
  let m = s.match(/^(\d{4})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\.(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  return null;
}
function parseDay(s: string): string | null {
  const m = s.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const y = m[3] || todayStr().slice(0, 4);
  return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
const isDate = (s: string) => /^\d{1,2}\.\d{1,2}(\.\d{4})?(-\d{1,2}\.\d{1,2}(\.\d{4})?)?$/.test(s);

/* ---------- Telegram ---------- */
async function cfg(k: string): Promise<string | undefined> {
  const { data } = await db.from("private_config").select("value").eq("key", k).maybeSingle();
  return data?.value;
}
async function tg(method: string, body: Record<string, unknown>) {
  const tok = await cfg("tg_token");
  return await fetch(`https://api.telegram.org/bot${tok}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}
const say = (chat: number, text: string, extra: Record<string, unknown> = {}) =>
  tg("sendMessage", { chat_id: chat, text: text.slice(0, 4000), ...extra });
async function isAdmin(id: number) {
  const list = ((await cfg("tg_admins")) || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(String(id));
}

/* ---------- maosh hisobi (saytdagi bilan bir xil) ---------- */
function monthDays(m: string) {
  const [y, mo] = m.split("-").map(Number);
  const n = new Date(Date.UTC(y, mo, 0)).getUTCDate(), out: { ds: string; wd: number }[] = [];
  for (let d = 1; d <= n; d++) {
    const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    out.push({ ds: `${m}-${String(d).padStart(2, "0")}`, wd: wd === 0 ? 7 : wd });
  }
  return out;
}
function absence(e: any, m: string, att: string[], off: string[]) {
  const today = todayStr();
  const wdays = e.work_days && e.work_days.length ? e.work_days : [1, 2, 3, 4, 5, 6];
  const start = e.start_date || "0000-00-00";
  const sched = monthDays(m).filter((x) => wdays.includes(x.wd) && x.ds >= start);
  const a = new Set(att), o = new Set(off);
  const missed = sched.filter((x) => x.ds < today && !a.has(x.ds) && !o.has(x.ds)).map((x) => x.ds);
  const daily = sched.length ? Number(e.base_salary || 0) / sched.length : 0;
  return { missed, daily, amt: Math.round(daily * missed.length) };
}
function calcPay(e: any, rows: any[], fines: number, adv: number, ab: any, extra: number) {
  const have = e.cats && e.cats.length ? e.cats : CATS.map((c) => c[0]);
  const cats = CATS.filter((c) => have.includes(c[0])).map(([k, name]) => {
    const r = rows.find((x) => x.cat === k);
    const plan = r ? Number(r.plan) : Number((e.cat_plans || {})[k] || 0);
    const sales = r ? Number(r.sales) : 0;
    const pct = plan > 0 ? sales / plan * 100 : 0;
    const tier = [...((e.cat_kpi || {})[k] || [])].sort((a: any, b: any) => b.pct - a.pct).find((t: any) => pct >= t.pct);
    return { k, name, plan, sales, pct, bonus: tier ? Number(tier.bonus) : 0 };
  });
  const bonus = cats.reduce((x, c) => x + c.bonus, 0);
  const fixed = Number(e.base_salary || 0);
  return { cats, fixed, bonus, extra, fines, adv, missed: ab.missed.length, absAmt: ab.amt, net: fixed + bonus + extra - fines - adv - ab.amt };
}
async function payData(month: string) {
  const { from, nx } = mRange(month);
  const [e, a, m, v, o, b] = await Promise.all([
    db.from("employees").select("*").eq("active", true).eq("is_admin", false).order("full_name"),
    db.from("attendance").select("employee_id,work_date,fine_amount,fine_waived").gte("work_date", from).lt("work_date", nx),
    db.from("monthly_cat").select("*").eq("month", month),
    db.from("advances").select("*").gte("paid_on", from).lt("paid_on", nx),
    db.from("days_off").select("*").gte("day", from).lt("day", nx),
    db.from("bonuses").select("*").gte("given_on", from).lt("given_on", nx),
  ]);
  return { e: e.data || [], a: a.data || [], m: m.data || [], v: v.data || [], o: o.data || [], b: b.data || [] };
}
function payFor(x: any, d: any, month: string) {
  const att = d.a.filter((r: any) => r.employee_id === x.id);
  const fines = att.filter((r: any) => !r.fine_waived).reduce((s: number, r: any) => s + r.fine_amount, 0);
  const adv = d.v.filter((r: any) => r.employee_id === x.id).reduce((s: number, r: any) => s + Number(r.amount), 0);
  const extra = d.b.filter((r: any) => r.employee_id === x.id).reduce((s: number, r: any) => s + Number(r.amount), 0);
  const offs = d.o.filter((r: any) => r.employee_id === x.id).map((r: any) => r.day);
  const ab = absence(x, month, att.map((r: any) => r.work_date), offs);
  return calcPay(x, d.m.filter((r: any) => r.employee_id === x.id), fines, adv, ab, extra);
}

/* ---------- buyruqlar: hisobot ---------- */
async function cmdBugun(chat: number) {
  const t = todayStr();
  const [e, a, o] = await Promise.all([
    db.from("employees").select("*").eq("active", true).eq("is_admin", false).order("full_name"),
    db.from("attendance").select("*").eq("work_date", t),
    db.from("days_off").select("employee_id").eq("day", t),
  ]);
  const by: Record<string, any> = Object.fromEntries((a.data || []).map((r: any) => [r.employee_id, r]));
  const off = new Set((o.data || []).map((r: any) => r.employee_id));
  let came = 0, late = 0;
  const lines: string[] = [];
  for (const x of e.data || []) {
    const r = by[x.id];
    if (r) {
      came++; if (r.late_minutes > 0) late++;
      lines.push(`${r.late_minutes > 0 ? "⏰" : "✅"} ${x.full_name}: keldi ${hhmm(r.check_in)}` +
        `${r.late_minutes > 0 ? ` (${r.late_minutes} daq. kech)` : ""}${r.check_out ? `, ketdi ${hhmm(r.check_out)}` : ""}`);
    } else {
      lines.push(off.has(x.id) ? `🏖 ${x.full_name}: dam kuni` : `⏳ ${x.full_name}: hali kelmagan (${String(x.work_start).slice(0, 5)} da boshlanadi)`);
    }
  }
  await say(chat, `📅 Bugun, ${t}\nKelgan: ${came}/${(e.data || []).length}, kechikkan: ${late}\n\n` + lines.join("\n"));
}
async function cmdOy(chat: number, args: string[]) {
  const month = (args[0] && parseMonth(args[0])) || todayStr().slice(0, 7);
  const d = await payData(month);
  let total = 0;
  const lines = d.e.map((x: any) => {
    const c = payFor(x, d, month); total += c.net;
    return `👤 ${x.full_name}: ${money(c.net)}`;
  });
  await say(chat, `📊 ${month} oyi, maosh (hozirgi holatda)\n\n${lines.join("\n")}\n\n💰 Jami: ${money(total)}\n\nBatafsil: /maosh Ism`);
}
async function cmdMaosh(chat: number, args: string[]) {
  let month = todayStr().slice(0, 7);
  const last = args[args.length - 1];
  if (last && parseMonth(last)) { month = parseMonth(last)!; args = args.slice(0, -1); }
  const emp = await pick(chat, args.join(" "));
  if (!emp) return;
  const d = await payData(month);
  const x = d.e.find((y: any) => y.id === emp.id) || emp;
  const c = payFor(x, d, month);
  const kpi = c.cats.filter((k) => k.plan > 0)
    .map((k) => `${k.name}: ${k.pct.toFixed(1)}% (${fmtCur(x, k.sales)} / ${fmtCur(x, k.plan)}) → +${money(k.bonus)}`).join("\n");
  await say(chat, `👤 ${x.full_name}, ${month}\n\nFiksa: ${money(c.fixed)}\n${kpi || "KPI: plan yo'q"}\n` +
    `Qo'shimcha bonus: +${money(c.extra)}\nKelmagan kunlar (${c.missed}): −${money(c.absAmt)}\n` +
    `Shtraf: −${money(c.fines)}\nAvans: −${money(c.adv)}\n\n💰 Qo'lga tegadi: ${money(c.net)}`);
}

/* ---------- buyruqlar: kiritish (tasdiqlash bilan) ---------- */
async function pick(chat: number, name: string) {
  if (!name) { await say(chat, "Hodim ismini yozing. Masalan: /maosh Ali"); return null; }
  const { data } = await db.from("employees").select("*").eq("active", true).eq("is_admin", false).ilike("full_name", `%${name}%`);
  if (!data || !data.length) { await say(chat, `"${name}" ismli hodim topilmadi.`); return null; }
  if (data.length > 1) {
    const ex = data.filter((x: any) => x.full_name.toLowerCase() === name.toLowerCase());
    if (ex.length === 1) return ex[0];
    await say(chat, "Bir nechta hodim mos keldi, aniqroq yozing:\n" + data.map((x: any) => "• " + x.full_name).join("\n"));
    return null;
  }
  return data[0];
}
function splitBy(tokens: string[], pred: (s: string) => boolean) {
  const i = tokens.findIndex(pred);
  return i < 0 ? null : { name: tokens.slice(0, i).join(" "), rest: tokens.slice(i) };
}
async function ask(chat: number, from: number, payload: Record<string, unknown>, text: string) {
  const id = crypto.randomUUID().slice(0, 8);
  await db.from("private_config").upsert({ key: "pend_" + id, value: JSON.stringify({ ...payload, by: from }) });
  await say(chat, text + "\n\nTasdiqlaysizmi?", {
    reply_markup: { inline_keyboard: [[{ text: "✅ Ha", callback_data: "ok:" + id }, { text: "❌ Yo'q", callback_data: "no:" + id }]] },
  });
}
async function cmdMoney(chat: number, from: number, kind: "avans" | "bonus", args: string[]) {
  const sp = splitBy(args, isNum);
  if (!sp || !sp.name) return say(chat, `Namuna: /${kind} Ali 200000 izoh`);
  const amount = num(sp.rest[0]);
  if (!(amount > 0)) return say(chat, "Summani to'g'ri yozing.");
  const emp = await pick(chat, sp.name); if (!emp) return;
  const note = sp.rest.slice(1).join(" ");
  await ask(chat, from, { t: kind, emp: emp.id, name: emp.full_name, amount, note },
    `${kind === "avans" ? "💸 Avans" : "🎁 Bonus"}: ${emp.full_name}, ${money(amount)}${note ? `\nIzoh: ${note}` : ""}`);
}
async function cmdDam(chat: number, from: number, args: string[]) {
  const sp = splitBy(args, isDate);
  if (!sp || !sp.name) return say(chat, "Namuna: /dam Ali 05.12 yoki /dam Ali 05.12-10.12");
  const [a, b] = sp.rest[0].split("-");
  const d1 = parseDay(a), d2 = parseDay(b || a);
  if (!d1 || !d2 || d2 < d1) return say(chat, "Sanalarni to'g'ri yozing (kun.oy).");
  const days: string[] = [];
  for (let x = Date.parse(d1 + "T00:00:00Z"); x <= Date.parse(d2 + "T00:00:00Z"); x += 864e5) days.push(new Date(x).toISOString().slice(0, 10));
  if (days.length > 62) return say(chat, "Bir marta eng ko'pi bilan 62 kun.");
  const emp = await pick(chat, sp.name); if (!emp) return;
  await ask(chat, from, { t: "dam", emp: emp.id, name: emp.full_name, days }, `🏖 Dam kuni: ${emp.full_name}, ${d1}${d2 !== d1 ? " dan " + d2 + " gacha" : ""} (${days.length} kun)`);
}
async function cmdSavdo(chat: number, from: number, mode: "add" | "set", args: string[]) {
  const sp = splitBy(args, (s) => s.toLowerCase() in CAT_ALIAS);
  const cmd = mode === "add" ? "/savdo" : "/savdo_jami";
  if (!sp || !sp.name || !sp.rest[1] || !isNum(sp.rest[1])) return say(chat, `Namuna: ${cmd} Ali acc 5000000\nYo'nalishlar: acc, nb, ph (aksessuar, notebook, telefon)`);
  const cat = CAT_ALIAS[sp.rest[0].toLowerCase()];
  const amount = num(sp.rest[1]);
  const month = (sp.rest[2] && parseMonth(sp.rest[2])) || todayStr().slice(0, 7);
  const emp = await pick(chat, sp.name); if (!emp) return;
  const have = emp.cats && emp.cats.length ? emp.cats : CATS.map((c) => c[0]);
  if (!have.includes(cat)) return say(chat, `${emp.full_name} uchun "${catName(cat)}" yo'nalishi belgilanmagan.`);
  const { data: ex } = await db.from("monthly_cat").select("*").eq("employee_id", emp.id).eq("month", month).eq("cat", cat).maybeSingle();
  const cur = ex ? Number(ex.sales) : 0;
  const plan = ex ? Number(ex.plan) : Number((emp.cat_plans || {})[cat] || 0);
  const now = mode === "add" ? cur + amount : amount;
  await ask(chat, from, { t: "savdo", emp: emp.id, name: emp.full_name, cat, amount, mode, month, plan },
    `🎯 Savdo: ${emp.full_name}, ${catName(cat)}, ${month}\nHozir: ${fmtCur(emp, cur)} → yangi jami: ${fmtCur(emp, now)}\nPlan: ${fmtCur(emp, plan)}`);
}

async function run(p: any): Promise<string> {
  const today = todayStr();
  if (p.t === "avans" || p.t === "bonus") {
    const tbl = p.t === "avans" ? "advances" : "bonuses";
    const row: any = { employee_id: p.emp, amount: p.amount, note: p.note || null };
    row[p.t === "avans" ? "paid_on" : "given_on"] = today;
    const { error } = await db.from(tbl).insert(row);
    return error ? "Xato: " + error.message : `✅ ${p.t === "avans" ? "Avans" : "Bonus"} yozildi: ${p.name}, ${money(p.amount)}`;
  }
  if (p.t === "dam") {
    const rows = p.days.map((d: string) => ({ employee_id: p.emp, day: d, by_admin: true }));
    const { error } = await db.from("days_off").upsert(rows, { onConflict: "employee_id,day", ignoreDuplicates: true });
    return error ? "Xato: " + error.message : `✅ Dam kuni belgilandi: ${p.name} (${p.days.length} kun)`;
  }
  if (p.t === "savdo") {
    const { data: ex } = await db.from("monthly_cat").select("*").eq("employee_id", p.emp).eq("month", p.month).eq("cat", p.cat).maybeSingle();
    const plan = ex ? Number(ex.plan) : p.plan;
    const sales = p.mode === "add" ? (ex ? Number(ex.sales) : 0) + p.amount : p.amount;
    const { error } = await db.from("monthly_cat").upsert({ employee_id: p.emp, month: p.month, cat: p.cat, plan, sales }, { onConflict: "employee_id,month,cat" });
    if (error) return "Xato: " + error.message;
    return `✅ Savdo yozildi: ${p.name}, ${catName(p.cat)}\nJami savdo: ${sales.toLocaleString("ru-RU")}, plan: ${plan.toLocaleString("ru-RU")}, bajarilishi: ${plan > 0 ? (sales / plan * 100).toFixed(1) + "%" : "plan yo'q"}`;
  }
  return "Noma'lum amal.";
}

const HELP = `🤖 Remax davomat boti

/bugun: bugungi davomat
/oy [2026-12]: oylik maosh ro'yxati
/maosh Ism [2026-12]: hodim hisobi
/savdo Ism acc 5000000: savdoni qo'shish (acc, nb, ph)
/savdo_jami Ism acc 5000000: jami savdoni belgilash
/avans Ism 200000 izoh
/bonus Ism 100000 izoh
/dam Ism 05.12 yoki 05.12-10.12
/id: Telegram ID`;

async function onMessage(m: any) {
  const chat = m.chat.id, from = m.from?.id;
  const parts = String(m.text).trim().split(/\s+/);
  const cmd = parts[0].toLowerCase().split("@")[0];
  const args = parts.slice(1);
  if (!cmd.startsWith("/")) return;
  if (cmd === "/id") return void await say(chat, `Sizning Telegram ID: ${from}`);
  if (!from || !(await isAdmin(from))) {
    if (m.chat.type === "private") await say(chat, `Ruxsat yo'q. Sizning ID: ${from}. Uni bosh adminga bering.`);
    return;
  }
  switch (cmd) {
    case "/start": case "/yordam": case "/help": return void await say(chat, HELP);
    case "/bugun": return await cmdBugun(chat);
    case "/oy": return await cmdOy(chat, args);
    case "/maosh": return await cmdMaosh(chat, args);
    case "/avans": return await cmdMoney(chat, from, "avans", args);
    case "/bonus": return await cmdMoney(chat, from, "bonus", args);
    case "/dam": return await cmdDam(chat, from, args);
    case "/savdo": return await cmdSavdo(chat, from, "add", args);
    case "/savdo_jami": return await cmdSavdo(chat, from, "set", args);
    default: return void await say(chat, "Noma'lum buyruq. /yordam");
  }
}
async function onCallback(q: any) {
  const chat = q.message.chat.id;
  await tg("answerCallbackQuery", { callback_query_id: q.id });
  if (!(await isAdmin(q.from.id))) return;
  await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  const [act, id] = String(q.data).split(":");
  const key = "pend_" + id;
  const { data } = await db.from("private_config").select("value").eq("key", key).maybeSingle();
  if (!data) return void await say(chat, "Bu so'rov eskirgan yoki allaqachon bajarilgan.");
  await db.from("private_config").delete().eq("key", key);
  if (act !== "ok") return void await say(chat, "❌ Bekor qilindi.");
  await say(chat, await run(JSON.parse(data.value)));
}

Deno.serve(async (req: Request) => {
  try {
    const sec = await cfg("tg_secret");
    if (sec && req.headers.get("x-telegram-bot-api-secret-token") !== sec) return new Response("no", { status: 401 });
    const u = await req.json();
    if (u.callback_query) await onCallback(u.callback_query);
    else if (u.message?.text) await onMessage(u.message);
  } catch (e) { console.error(e); }
  return new Response("ok");
});
