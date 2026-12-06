// Mestario: ИИ-помощник. Работает как собеседник @ai в личном чате (вызывается триггером базы на каждое
// сообщение боту) и в старом окне «один вопрос». Кредиты списываются за время работы модели:
// 1 ИИ-кредит за каждые 2 секунды работы; Mestario AI 4.0 — бесплатно до 07.12.2026 13:00 (Баку), потом 1 кредит за 0,5 с. Админам сайта — без ограничений.
// Отвечает Google Gemini (бесплатная модель Flash). Ключ хранится только в базе (private.ai_config),
// функция получает его через ai_server_config() с правами service_role; в репозитории ключа нет.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { webSearch, looksFresh, skipSearch } from "./search.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = `Ты — ИИ-помощник мессенджера Mestario. Отвечай на языке вопроса (обычно по-русски), ясно и по делу,
без лишней воды; при необходимости используй короткие списки. Время твоей работы стоит пользователю кредитов,
поэтому отвечай сразу по существу, полно, но без лишнего. Не выдумывай фактов; если не уверен —
так и скажи. Не помогай с опасными, незаконными или вредными просьбами. Ответ — не длиннее 2500 символов.`;

// сегодняшняя дата (по Баку) — к инструкции помощника при каждом вопросе: собственные знания модели заканчиваются
// годом-двумя раньше. Свежие данные приходят из поиска в интернете (search.ts) вместе с вопросом
function withNow(sys: string) {
  if (sys !== SYSTEM && sys !== AI_SYS) return sys;
  const now = new Date().toLocaleString("ru-RU", { timeZone: "Asia/Baku", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return sys + `\nСейчас ${now} (время Баку). Твои собственные знания устарели и заканчиваются раньше этой даты.
Если вместе с вопросом пришли «Результаты поиска в интернете» — отвечай по ним (это свежие данные), называй даты;
не выдавай свои старые знания за текущие. Если поиска нет, а вопрос о том, что могло измениться (новости, цены, курсы,
версии, кто на какой должности) — честно скажи, что данные могут быть устаревшими. Список источников не пиши — его добавит приложение.`;
}
const GL = "https://generativelanguage.googleapis.com/v1beta";
const FALLBACK = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
let apiKey = "", models: string[] | null = null, useVertex = false;

async function key() {
  if (apiKey) return apiKey;
  const { data } = await sb.rpc("ai_server_config");
  apiKey = (data && data.api_key) || Deno.env.get("GEMINI_API_KEY") || "";
  return apiKey;
}
// подбираем самую новую обычную модель Flash из тех, что доступны ключу
async function pickModels(k: string) {
  if (models) return models;
  try {
    const r = await tfetch(GL + "/models?pageSize=200", { headers: { "x-goog-api-key": k } }, 4000);
    if (r.ok) {
      const j = await r.json();
      const ver = (n: string) => Number((/gemini-(\d+(?:\.\d+)?)/.exec(n) || [])[1] || 0);
      const found = (j.models || [])
        .filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m: any) => String(m.name).replace(/^models\//, ""))
        .filter((n: string) => /^gemini-\d+(\.\d+)?-flash(-lite)?$/.test(n))
        // сначала обычные Flash (умнее), потом Lite; внутри — от новой версии к старой
        .sort((a: string, b: string) => (a.endsWith("-lite") ? 1 : 0) - (b.endsWith("-lite") ? 1 : 0) || ver(b) - ver(a));
      if (found.length) { models = [...found, ...FALLBACK.filter((x) => !found.includes(x))]; return models; }
    }
  } catch (_) { /* ниже запасной список */ }
  models = FALLBACK;
  return models;
}
// все модели, доступные ключу (для уровней Mestario AI)
let allModels: string[] | null = null, allAt = 0;
async function listAll(k: string) {
  if (allModels && Date.now() - allAt < 30 * 60_000) return allModels;
  try {
    const r = await tfetch(GL + "/models?pageSize=300", { headers: { "x-goog-api-key": k } }, 4000);
    if (r.ok) {
      const j = await r.json();
      allModels = (j.models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m: any) => String(m.name).replace(/^models\//, ""));
      allAt = Date.now();
      return allModels!;
    }
  } catch (_) { /* ниже запасной список */ }
  return allModels || ["gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-flash-latest", "gemini-flash-lite-latest", "gemma-3-27b-it", "gemma-3-4b-it"];
}
// Mestario AI 3.0 — самая умная (Gemini Pro), 2.5 — Gemini Flash, 2.0 — Flash-Lite, 1.5 — большая Gemma, 1.0 — лёгкая Gemma.
// Если модель уровня недоступна (нет в ключе, лимит), берём следующую ниже — никогда не выше.
// Mestario AI 4.0 — Gemini 4 Hydrogen. Акция: бесплатно до 7 декабря 2026, 13:00 по Баку; потом 1 кредит за 0,5 секунды
const M40_FREE_UNTIL = Date.parse("2026-12-07T09:00:00Z");
const m40Free = () => Date.now() < M40_FREE_UNTIL;
const TIERS: string[] = ["m40", "m30", "m25", "m20", "m15", "m10"];
const TIER_NAME: Record<string, string> = { m40: "Mestario AI 4.0", m35: "Mestario AI 3.5", m30: "Mestario AI 3.0", m25: "Mestario AI 2.5", m20: "Mestario AI 2.0", m15: "Mestario AI 1.5", m10: "Mestario AI 1.0", photos: "Mestario Photos 1", photos2: "Mestario Photos 2" };
function tierGroups(all: string[]) {
  const ver = (n: string) => Number((/(?:gemini|gemma)-(\d+(?:\.\d+)?)/.exec(n) || [])[1] || 0);
  const pick = (re: RegExp, latest?: string) => {
    const xs = all.filter((n) => re.test(n)).sort((a, b) => ver(b) - ver(a) || (a.includes("preview") ? 1 : 0) - (b.includes("preview") ? 1 : 0));
    if (latest && all.includes(latest)) xs.push(latest);
    return xs.filter((n) => ver(n) >= 2.5 || n.startsWith("gemma") || n.endsWith("-latest"));
  };
  // 3.0 — Pro (если у ключа есть квота), затем три самые новые Flash; 2.5 — Flash постарше
  const flash = pick(/^gemini-[\d.]+-flash(-preview)?$/, "gemini-flash-latest");
  const fresh = flash.filter((n) => !n.endsWith("-latest")).slice(0, 3);
  return {
    m40: ["gemini-4-hydrogen"].filter((n) => all.includes(n)),
    m30: [...pick(/^gemini-[\d.]+-pro(-preview)?$/, "gemini-pro-latest"), ...fresh],
    m25: flash.filter((n) => !fresh.includes(n)),
    m20: pick(/^gemini-[\d.]+-flash-lite(-preview)?$/, "gemini-flash-lite-latest"),
    m15: ["gemma-4-31b-it", "gemma-3-27b-it", "gemma-3-12b-it"].filter((n) => all.includes(n)),
    m10: ["gemma-4-26b-a4b-it", "gemma-3n-e4b-it", "gemma-3-4b-it"].filter((n) => all.includes(n)),
  } as Record<string, string[]>;
}
async function tierModels(k: string, tier: string) {
  const g = tierGroups(await listAll(k));
  const start = Math.max(0, TIERS.indexOf(tier));
  const out: { model: string; tier: string }[] = [];
  // свой уровень и ниже; у 1.5 и 1.0 запас — Flash-Lite (2.0), чтобы ответ был всегда
  for (const t of [...TIERS.slice(start), ...(start >= 3 ? ["m20"] : [])]) for (const m of g[t] || []) if (!out.some((x) => x.model === m)) out.push({ model: m, tier: t });
  return out;
}
type Turn = { role: "user" | "model"; text: string };
const isPrem = (p: any) => !!(p && (p.is_admin || (p.premium_until && new Date(p.premium_until).getTime() > Date.now())));
// «гонка» моделей: не ждём зависшую модель до таймаута — если первая не начала отвечать за delay мс,
// параллельно запускаем следующую (до 3 одновременно). Кто первым выдал текст — тот и отвечает, остальные отменяются.
// Отказ (лимит, перегрузка) сразу запускает следующую модель.
type Try = { ok: boolean; status: number; text?: string; err?: string; [k: string]: unknown };
function race(models: string[], delay: number,
  run: (m: string, sig: AbortSignal, mine: () => boolean) => Promise<Try>,
  onFail: (m: string, r: Try) => void = () => {}): Promise<{ res: Try; model: string }> {
  return new Promise((resolve) => {
    let winner = -1, next = 0, running = 0, done = false, timer = 0, last: Try = { ok: false, status: 503, err: "no model" };
    const ctls: AbortController[] = [];
    const stopOthers = (i: number) => ctls.forEach((c, j) => { if (j !== i && c) c.abort(); });
    const ended = new Set<number>();
    const finish = (res: Try, model: string, i: number) => {
      done = true; clearTimeout(timer); stopOthers(i);
      resolve({ res, model });
    };
    const launch = () => {
      clearTimeout(timer);
      if (done || winner >= 0) return;
      if (next >= models.length) { if (!running) finish(last, models[models.length - 1] || "", -1); return; }
      const i = next++, m = models[i], c = new AbortController();
      ctls[i] = c; running++;
      if (running < 3 && next < models.length) timer = setTimeout(launch, delay);
      const mine = () => {
        if (winner < 0 && !done) {
          winner = i; clearTimeout(timer);
          // кого обогнали, пока они молчали, — на 10 минут пропускаем (как зависшую)
          for (let j = 0; j < i; j++) if (ctls[j] && !ended.has(j)) onFail(models[j], { ok: false, status: 504, err: "slow" });
          stopOthers(i);
        }
        return winner === i;
      };
      run(m, c.signal, mine).catch((e) => ({ ok: false, status: 500, err: String(e).slice(0, 120) } as Try)).then((res) => {
        running--; ended.add(i);
        if (done) return;
        if (winner === i || (res.ok && winner < 0)) return finish(res, m, i);
        if (winner >= 0) return;   // ответил кто-то другой
        last = res; onFail(m, res);
        launch();
      });
    };
    launch();
  });
}
function blockFor(m: string, r: Try) {
  const s = r.status;
  if (s === 429) blocked.set(m, Date.now() + 30 * 60_000);
  else if (s === 404) blocked.set(m, Date.now() + 6 * 3600_000);
  else if (s === 403 || s === 504) blocked.set(m, Date.now() + 10 * 60_000);
  else if (s >= 500) blocked.set(m, Date.now() + 3 * 60_000);
}
// любой запрос наружу — с ограничением по времени: зависший ответ не должен держать ИИ минутами
async function tfetch(url: string, init: RequestInit, ms: number) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); }
}
// «размышление» модели перед ответом — главная задержка (5–20 с); для чата выключаем его или ставим минимальным
const noThink = new Set<string>();
function thinkCfg(model: string) {
  if (noThink.has(model)) return undefined;
  if (/gemini-2\.5/.test(model)) return { thinkingBudget: 0 };
  if (/gemini-[3-9]/.test(model)) return { thinkingLevel: "minimal" };
  return undefined;
}
function genCfg(model: string, extra: Record<string, unknown> = {}) {
  const tc = thinkCfg(model);
  return tc ? { ...extra, thinkingConfig: tc } : extra;
}
const thinkRejected = (status: number, err: string) => status === 400 && /think/i.test(err);

// «диспетчер» поиска: быстрая лёгкая модель решает, нужен ли интернет для ответа, и составляет поисковый запрос
// (с учётом переписки: «а у него?» → «рост Месси»). Не ответила за 4 с — решаем по словам.
type Plan = { query: string; city?: string };
async function planSearch(question: string, context: string): Promise<Plan | null> {
  if (skipSearch(question)) return null;
  const k = await key();
  const fallback: Plan | null = looksFresh(question) ? { query: question.slice(0, 200) } : null;
  if (!k) return fallback;
  try {
    const all = await listAll(k);
    const lite = [...all.filter((n) => /^gemini-[\d.]+-flash-lite(-preview)?$|^gemini-flash-lite-latest$/.test(n)), "gemini-flash-lite-latest"]
      .find((n) => (blocked.get(n) || 0) < Date.now());
    if (!lite) return fallback;
    const now = new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Baku", day: "numeric", month: "long", year: "numeric" });
    const prompt = `Сегодня ${now}. Ты решаешь, нужен ли поиск в интернете, чтобы ответить на последнее сообщение пользователя.
Поиск НУЖЕН для всего, что могло измениться после 2024 года или требует точных свежих данных: новости, события, цены, курсы валют,
погода, спорт и счёт матчей, версии программ и устройств, кто сейчас занимает должность, факты о компаниях, людях, фильмах, играх, законы.
Поиск НЕ нужен для: разговора, советов, объяснения понятий, математики, кода, переводов, сочинений, шуток.
Если нужен — составь короткий поисковый запрос (2–6 ключевых слов, без «сегодня», «какой», «последний») на языке вопроса (не переводи), с учётом переписки.
Если вопрос о погоде — в "city" укажи город по-английски (если город не назван — "Baku"), иначе "city" пустой.
Верни только JSON: {"search": true или false, "query": "запрос", "city": ""}.
${context ? "Переписка (последние сообщения):\n" + context.slice(-1500) + "\n" : ""}Последнее сообщение: ${question.slice(0, 1000)}`;
    const r = await tfetch(`${GL}/models/${lite}:generateContent`, { method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": k },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: genCfg(lite, { maxOutputTokens: 160, temperature: 0, responseMimeType: "application/json" }) }) }, 4000);
    if (r.status === 429) { blocked.set(lite, Date.now() + 10 * 60_000); return fallback; }
    if (!r.ok) return fallback;
    const j = await r.json();
    const raw = ((j.candidates || [])[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
    const plan = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    if (!plan || !plan.search) return null;
    const query = String(plan.query || question).trim().slice(0, 200);
    return query ? { query, city: String(plan.city || "").trim().slice(0, 80) || undefined } : null;
  } catch (_) { return fallback; }
}
// потоковый ответ: текст приходит кусками, onText получает всё накопленное
async function streamModel(k: string, model: string, turns: Turn[], onText: (t: string) => void, sys = SYSTEM, ext?: AbortSignal) {
  const sysText = withNow(sys);
  const body = (gc: any) => JSON.stringify({
    systemInstruction: { parts: [{ text: sysText }] },
    contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: gc,
  });
  const c = new AbortController();
  if (ext) { if (ext.aborted) c.abort(); else ext.addEventListener("abort", () => c.abort()); }
  let tm = setTimeout(() => c.abort(), 12000);   // первые слова — не дольше 12 с, иначе к следующей модели
  let full = "";
  try {
    let r = await fetch(`${GL}/models/${model}:streamGenerateContent?alt=sse`, { method: "POST", signal: c.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": k }, body: body(genCfg(model, { maxOutputTokens: 4096, temperature: 0.7 })) });
    if (!r.ok) {
      const err = await r.text().catch(() => "");
      if (!thinkRejected(r.status, err)) return { ok: false, status: r.status, err: err.slice(0, 300) };
      noThink.add(model);
      r = await fetch(`${GL}/models/${model}:streamGenerateContent?alt=sse`, { method: "POST", signal: c.signal,
        headers: { "content-type": "application/json", "x-goog-api-key": k }, body: body({ maxOutputTokens: 4096, temperature: 0.7 }) });
      if (!r.ok) return { ok: false, status: r.status, err: (await r.text().catch(() => "")).slice(0, 300) };
    }
    const rd = r.body!.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const j = JSON.parse(line.slice(5));
          const piece = ((j.candidates || [])[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || "").join("");
          if (piece) {
            if (!full) { clearTimeout(tm); tm = setTimeout(() => c.abort(), 60000); }   // ответ пошёл — даём дописать
            full += piece; onText(full);
          }
        } catch (_) { /* неполная строка */ }
      }
    }
  } catch (e) {
    if (!full) return { ok: false, status: 504, err: "timeout " + String(e).slice(0, 100) };
  } finally { clearTimeout(tm); }
  full = full.trim();
  return { ok: !!full, status: 200, text: full, err: full ? "" : "empty" };
}
async function callModel(k: string, model: string, text: string | Turn[], vertex: boolean, sys = SYSTEM, maxTok = 4096, opts: { json?: boolean; think?: boolean } = {}) {
  const turns: Turn[] = typeof text === "string" ? [{ role: "user", text }] : text;
  const url = vertex
    ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(k)}`
    : `${GL}/models/${model}:generateContent`;
  const send = (gc: any) => tfetch(url, {
    method: "POST",
    headers: vertex ? { "content-type": "application/json" } : { "content-type": "application/json", "x-goog-api-key": k },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: withNow(sys) }] },
      contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
      generationConfig: gc,
    }),
  }, maxTok > 4096 ? 60000 : 30000);
  let r: Response;
  const base: any = { maxOutputTokens: maxTok, temperature: opts.think ? 0.4 : 0.7 };
  if (opts.json) base.responseMimeType = "application/json";
  // обычный чат — без «размышления» (быстро); сборка бота — с размышлением (точнее)
  try { r = await send(opts.think ? base : genCfg(model, base)); } catch (e) { return { ok: false, status: 504, err: "timeout" }; }
  let j = await r.json().catch(() => ({}));
  if (!r.ok && thinkRejected(r.status, JSON.stringify(j))) {
    noThink.add(model);
    try { r = await send(base); } catch (e) { return { ok: false, status: 504, err: "timeout" }; }
    j = await r.json().catch(() => ({}));
  }
  if (!r.ok) return { ok: false, status: r.status, err: JSON.stringify(j).slice(0, 300) };
  const out = ((j.candidates || [])[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
  return { ok: !!out, status: r.status, text: out, err: out ? "" : "empty " + JSON.stringify(j).slice(0, 200) };
}
// у каждой модели свой бесплатный лимит: исчерпанную пропускаем 30 минут и идём к следующей,
// а если кончились все — отвечает запасной бесплатный ИИ (Pollinations)
const blocked = new Map<string, number>();
async function ask(text: string | Turn[], onText?: (t: string) => void, sys = SYSTEM, maxTok = 4096, opts: { json?: boolean; think?: boolean } = {}) {
  const k = await key();
  let last: any = { ok: false, status: 503, err: "no key" };
  if (k && onText) {
    // чат: гонка моделей — отвечает первая, начавшая писать
    const pm = await pickModels(k);
    let list = pm.filter((m) => (blocked.get(m) || 0) < Date.now()).slice(0, 6);
    if (!list.length) list = pm.slice(0, 4);
    const turns: Turn[] = typeof text === "string" ? [{ role: "user", text }] : text;
    const { res, model } = await race(list, 2500, (m, sig, mine) => streamModel(k, m, turns, (full) => { if (mine()) onText(full); }, sys, sig), blockFor);
    if (res.ok) return { ...res, model, vertex: false };
    last = { ...res, model, vertex: false };
  } else if (k) {
    const list = (await pickModels(k)).filter((m) => (blocked.get(m) || 0) < Date.now()).slice(0, 8);
    const started = Date.now();
    for (const vertex of useVertex ? [true] : [false, true]) {
      let any429 = false;
      for (const m of list) {
        if (Date.now() - started > (opts.think ? 80000 : 35000)) break;   // общий предел: дальше — запасной ИИ, а не бесконечный перебор
        const turns: Turn[] = typeof text === "string" ? [{ role: "user", text }] : text;
        const res: any = onText && !vertex ? await streamModel(k, m, turns, onText, sys) : await callModel(k, m, text, vertex, sys, maxTok, opts);
        // модель, которая не отвечает или недоступна ключу, на время пропускаем — не тратим на неё секунды
        if (!res.ok && res.status !== 429 && (res.status === 404 || res.status === 403 || res.status === 504)) blocked.set(m, Date.now() + 10 * 60_000);
        if (res.ok) { useVertex = vertex; return { ...res, model: m, vertex }; }
        last = { ...res, model: m, vertex };
        if (res.status === 429) { blocked.set(m, Date.now() + 30 * 60_000); any429 = true; }
      }
      if (any429) break;   // ключ принят, просто лимиты — адрес Vertex не поможет
    }
  }
  const fb = await pollinationsText(text, sys);
  return fb.ok ? fb : last;
}
async function pollinationsText(text: string | Turn[], sys = SYSTEM) {
  try {
    const turns: Turn[] = typeof text === "string" ? [{ role: "user", text }] : text;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 25000);
    const r = await fetch("https://text.pollinations.ai/openai", {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "openai", messages: [{ role: "system", content: withNow(sys) },
        ...turns.map((t) => ({ role: t.role === "model" ? "assistant" : "user", content: t.text }))] }),
    });
    clearTimeout(tm);
    const j = await r.json().catch(() => ({}));
    const out = String(j?.choices?.[0]?.message?.content || "").trim();
    return out ? { ok: true, status: 200, text: out, model: "pollinations" } : { ok: false, status: r.status, err: "pollinations empty", model: "pollinations" };
  } catch (e) {
    return { ok: false, status: 504, err: String(e).slice(0, 200), model: "pollinations" };
  }
}

// ---------- изображения ----------
let imageModels: string[] | null = null;
async function pickImageModels(k: string) {
  if (imageModels) return imageModels;
  try {
    const r = await fetch(GL + "/models?pageSize=300", { headers: { "x-goog-api-key": k } });
    const j = await r.json();
    const ver = (n: string) => Number((/gemini-(\d+(?:\.\d+)?)/.exec(n) || [])[1] || 0);
    imageModels = (j.models || [])
      .filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m: any) => String(m.name).replace(/^models\//, ""))
      .filter((n: string) => /^gemini-[\d.]+-(flash|pro).*image/.test(n))
      // сначала Flash (быстрее), потом Pro; внутри — от новой версии к старой
      .sort((a: string, b: string) => (a.includes("-pro") ? 1 : 0) - (b.includes("-pro") ? 1 : 0) || (ver(b) - ver(a)) || (a.includes("preview") ? 1 : 0) - (b.includes("preview") ? 1 : 0));
  } catch (_) { imageModels = []; }
  if (!imageModels!.length) imageModels = ["gemini-3.1-flash-image-preview", "gemini-2.5-flash-image"];
  return imageModels!;
}
let geminiImgBlockedUntil = 0;   // бесплатный ключ: квота на картинки нулевая — не тратим время пользователя на повторные отказы
// промпт для Flux — по-английски (так он рисует точнее); переводим один раз на всю цепочку рисовалок
async function toEnglish(prompt: string) {
  const tr: any = await ask("Переведи на английский как короткий промпт для генерации изображения (до 60 слов). Выведи только сам промпт, без кавычек и пояснений:\n" + prompt);
  return tr && tr.ok ? String(tr.text).replace(/^["'«]|["'»]$/g, "").slice(0, 600) : prompt;
}
// Cloudflare Workers AI, FLUX.2 [klein] 4B: бесплатно ~95 картинок 1024×1024 в сутки (10 000 «нейронов», сброс в 00:00 UTC).
// Токен и номер аккаунта — только в секретах функции (CF_AI_TOKEN, CF_ACCOUNT_ID), в коде и в базе их нет.
let cfBlockedUntil = 0;
// klein — FLUX.2 [klein] 4B (Mestario Photos 2, ~104 «нейрона» за картинку); schnell — FLUX.1 [schnell] (Photos 1, ~58)
async function cloudflareImage(en: string, which: "klein" | "schnell" = "klein") {
  const token = Deno.env.get("CF_AI_TOKEN") || "", acc = Deno.env.get("CF_ACCOUNT_ID") || "";
  const model = which === "klein" ? "flux-2-klein" : "flux-1-schnell";
  if (!token || !acc) return { ok: false, status: 0, model, err: "not configured" };
  if (Date.now() < cfBlockedUntil) return { ok: false, status: 429, model, err: "daily limit" };
  let init: RequestInit;
  if (which === "klein") {
    const form = new FormData();
    form.append("prompt", en.slice(0, 2000));
    form.append("width", "1024");
    form.append("height", "1024");
    init = { method: "POST", headers: { Authorization: "Bearer " + token }, body: form };
  } else init = { method: "POST", headers: { Authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ prompt: en.slice(0, 2000), steps: 4 }) };
  try {
    const r = await tfetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/@cf/black-forest-labs/${which === "klein" ? "flux-2-klein-4b" : "flux-1-schnell"}`, init, 60000);
    const ct = (r.headers.get("content-type") || "").split(";")[0];
    if (r.ok && ct.startsWith("image/")) {
      const bytes = new Uint8Array(await r.arrayBuffer());
      return bytes.length > 1000 ? { ok: true, model, mime: ct, bytes, text: "" } : { ok: false, status: 502, model, err: "tiny image" };
    }
    const j: any = await r.json().catch(() => ({}));
    const b = j?.result?.image || j?.image;
    if (r.ok && b) {
      const bytes = Uint8Array.from(atob(String(b)), (ch) => ch.charCodeAt(0));
      const mime = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0xff ? "image/jpeg" : "image/webp";
      return { ok: true, model, mime, bytes, text: "" };
    }
    const err = JSON.stringify(j?.errors || j).slice(0, 300);
    // дневной бесплатный лимит кончился — не дёргаем Cloudflare до полуночи по UTC
    if (r.status === 429 || /neuron|allocation|quota|limit/i.test(err)) {
      const d = new Date(); d.setUTCHours(24, 0, 0, 0); cfBlockedUntil = d.getTime();
    } else if (r.status === 401 || r.status === 403) cfBlockedUntil = Date.now() + 10 * 60_000;
    return { ok: false, status: r.status, model, err };
  } catch (e) {
    return { ok: false, status: 504, model, err: String(e).slice(0, 200) };
  }
}
// v2 — Mestario Photos 2 (премиум): FLUX.2 klein, при сбое — FLUX.1; без премиума — сразу FLUX.1 (Photos 1)
async function makeImage(prompt: string, english = false, v2 = false) {
  const k = await key();
  let last: any = { ok: false, err: "no model" };
  // промпт переводим один раз — пригодится и запасной рисовалке
  let en = english ? prompt : "";
  if (Deno.env.get("CF_AI_TOKEN") && Deno.env.get("CF_ACCOUNT_ID")) {
    for (const which of (v2 ? ["klein", "schnell"] : ["schnell"]) as ("klein" | "schnell")[]) {
      if (Date.now() < cfBlockedUntil) break;
      en = en || await toEnglish(prompt);
      const cf = await cloudflareImage(en, which);
      if (cf.ok) return cf;
      console.error("cloudflare image", which, cf.status, cf.err);
      last = cf;
    }
  }
  for (const model of Date.now() < geminiImgBlockedUntil ? [] : (await pickImageModels(k)).slice(0, 2)) {
    const r = await fetch(`${GL}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": k },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      last = { ok: false, status: r.status, model, err: JSON.stringify(j).slice(0, 300) };
      if (r.status === 429 || r.status === 403) { geminiImgBlockedUntil = Date.now() + 3600_000; break; }
      continue;
    }
    const parts = (j.candidates || [])[0]?.content?.parts || [];
    const img = parts.find((x: any) => x.inlineData && String(x.inlineData.mimeType || "").startsWith("image/"));
    const text = parts.filter((x: any) => x.text).map((x: any) => x.text).join("").trim();
    if (img) return { ok: true, model, mime: img.inlineData.mimeType, bytes: Uint8Array.from(atob(img.inlineData.data), (ch) => ch.charCodeAt(0)), text };
    last = { ok: false, status: 200, model, err: "no image " + text.slice(0, 200) };
  }
  // у бесплатного ключа Gemini картинок нет — рисуем через бесплатный Pollinations (без ключа)
  const p = en ? await pollinations(en, true) : await pollinations(prompt, english);
  return p.ok ? p : last.status === 429 && p.status !== 429 ? p : last;
}
async function pollinations(prompt: string, english = false) {
  try {
    const en = english ? prompt : await toEnglish(prompt);
    const seed = Math.floor(Math.random() * 1e9);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(en)}?width=1024&height=1024&nologo=true&seed=${seed}`;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 90000);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(tm);
    const mime = (r.headers.get("content-type") || "").split(";")[0];
    if (!r.ok || !mime.startsWith("image/")) return { ok: false, status: r.status, model: "pollinations", err: "bad response " + mime };
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length < 1000) return { ok: false, status: 502, model: "pollinations", err: "tiny image" };
    return { ok: true, model: "pollinations", mime, bytes, text: "" };
  } catch (e) {
    return { ok: false, status: 504, model: "pollinations", err: String(e).slice(0, 200) };
  }
}
// просьба нарисовать: «нарисуй…», «/img …», «сгенерируй картинку…», «draw…»
function wantsImage(t: string) {
  const s = t.trim().toLowerCase();
  if (/^(\/img|\/image|нарисуй|изобрази|draw |paint )/.test(s)) return true;
  return /(сгенерир|создай|сделай|нарисуй|придумай|скинь|покажи|generate|create|make)/.test(s) &&
    /(картинк|изображени|рисунок|рисунк|фото|фотк|мем|арт|аватар|логотип|лого|постер|обои|иллюстрац|стикер|image|picture|photo|meme|logo|wallpaper)/.test(s);
}

// ответ модели в чате: без разметки Markdown (сайт показывает обычный текст)
function plain(t: string) {
  return t.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "").replace(/^\s*[-*]\s+/gm, "• ").trim();
}
const CHAT_NOTE = "\nСейчас ты отвечаешь в чате мессенджера: ниже — последние сообщения переписки с пользователем, отвечай на последнее. " +
  "Пиши обычным текстом без Markdown (без ** и #), списки — с символом •. Любой код всегда оформляй блоком ```язык ... ``` " +
  "с указанием языка — пользователь увидит его с кнопками «Копировать» и «Скачать файлом». " +
  "Ты умеешь рисовать и присылать картинки (рисунки, фото, мемы, арты, логотипы, обои и т. п.). Если пользователь просит " +
  "изображение или изменить прошлое, ответь ТОЛЬКО одной строкой: [[IMAGE: подробное описание картинки на английском]] — " +
  "без других слов; картинка придёт автоматически. Никогда не пиши, что «отправляешь запрос» или «генерируешь», не прислав эту строку.";

// блоки кода из ответа превращаем в файлы
const EXT: Record<string, string> = { python: "py", py: "py", javascript: "js", js: "js", jsx: "jsx", typescript: "ts", ts: "ts", tsx: "tsx",
  html: "html", css: "css", json: "json", bash: "sh", sh: "sh", shell: "sh", zsh: "sh", powershell: "ps1", sql: "sql", java: "java",
  c: "c", cpp: "cpp", "c++": "cpp", csharp: "cs", cs: "cs", go: "go", rust: "rs", php: "php", kotlin: "kt", swift: "swift",
  lua: "lua", ruby: "rb", yaml: "yml", yml: "yml", xml: "xml", markdown: "md", md: "md", dart: "dart", r: "r", luau: "lua", vb: "vb", toml: "toml" };
// текст ответа → сообщения до 3900 символов: проза без Markdown, блоки кода остаются ```язык …```
// (сайт показывает их карточкой с кнопками). Блок длиннее одного сообщения уходит файлом.
function buildReply(t: string) {
  const segs: { kind: "text" | "code"; text: string; lang?: string }[] = [];
  let last = 0;
  const re = /```([\w+#.-]*)[^\n]*\n([\s\S]*?)```/g;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(t))) {
    if (mm.index > last) segs.push({ kind: "text", text: plain(t.slice(last, mm.index)) });
    segs.push({ kind: "code", lang: (mm[1] || "").toLowerCase(), text: mm[2].replace(/\s+$/, "") });
    last = re.lastIndex;
  }
  if (last < t.length) segs.push({ kind: "text", text: plain(t.slice(last)) });
  const files: { name: string; code: string }[] = [];
  const msgs: string[] = [];
  let cur = "";
  const push = (piece: string) => {
    if (!piece) return;
    if (cur && (cur + "\n\n" + piece).length > 3900) { msgs.push(cur); cur = ""; }
    if (piece.length > 3900) { for (let i = 0; i < piece.length; i += 3900) msgs.push(piece.slice(i, i + 3900)); return; }
    cur = cur ? cur + "\n\n" + piece : piece;
  };
  let n = 0;
  for (const s of segs) {
    if (s.kind === "text") { push(s.text.trim()); continue; }
    if (!s.text.trim()) continue;
    n++;
    const ext = EXT[s.lang || ""] || "txt";
    const block = "```" + (s.lang || ext) + "\n" + s.text + "\n```";
    if (block.length <= 3800) push(block);
    else { const name = `code_${n}.${ext}`; files.push({ name, code: s.text + "\n" }); push(`📄 Код длинный — он в файле ${name} (ниже)`); }
  }
  if (cur) msgs.push(cur);
  return { msgs, files };
}

// расшифровка голосового для ИИ: тот же Gemini, что отвечает; результат сохраняется для всех участников чата
function b64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function voiceText(m: any): Promise<string> {
  const { data: done } = await sb.from("message_transcripts").select("body").eq("message_id", m.id).maybeSingle();
  if (done) return done.body;
  if (Number(m.voice_secs ?? m.video_secs) > 600) return "";
  const f = await sb.storage.from("attachments").download(m.file_path);
  if (f.error || !f.data) return "";
  const bytes = new Uint8Array(await f.data.arrayBuffer());
  if (bytes.length > 15 * 1024 * 1024) return "";
  const t = String(m.file_type || "");
  const mime = /webm/.test(t) ? "video/webm" : /ogg/.test(t) ? "audio/ogg" : /mp4|m4a|aac/.test(t) ? (m.video_secs != null ? "video/mp4" : "audio/aac") : /mpeg|mp3/.test(t) ? "audio/mp3" : /wav/.test(t) ? "audio/wav" : (t || "audio/ogg");
  const k = await key();
  if (!k) return "";
  const data = b64(bytes);
  const prompt = "Это голосовое сообщение из мессенджера. Запиши дословно, что сказано, на языке оригинала, с обычной пунктуацией. " +
    "Без пояснений, кавычек и меток времени. Если речи нет или ничего не разобрать — ответь ровно: [без слов]";
  for (const model of (await pickModels(k)).filter((x) => (blocked.get(x) || 0) < Date.now()).slice(0, 6)) {
    let r: Response;
    try {
      r = await tfetch(`${GL}/models/${model}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": k },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime, data } }, { text: prompt }] }], generationConfig: genCfg(model, { temperature: 0, maxOutputTokens: 4096 }) }),
      }, 30000);
    } catch (_) { continue; }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) { blocked.set(model, Date.now() + 30 * 60_000); continue; }
    if (!r.ok) continue;
    const out = ((j.candidates || [])[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim().replace(/^["«]|["»]$/g, "").slice(0, 8000);
    if (!out) continue;
    await sb.from("message_transcripts").upsert({ message_id: m.id, chat_id: m.chat_id, body: out, by_user: m.sender_id });
    return out;
  }
  return "";
}

let botCached = "";
async function botId() {
  if (!botCached) botCached = (await sb.from("profiles").select("id").eq("username", "ai").maybeSingle()).data?.id || "";
  return botCached;
}
async function botReply(messageId: number) {
  // запросы к базе — параллельно: каждая лишняя очередь — это задержка перед ответом
  const [bq, mq] = await Promise.all([
    botId(),
    sb.from("messages").select("id,chat_id,sender_id,body,file_path,file_type,voice_secs,video_secs,sticker_id,deleted_at").eq("id", messageId).maybeSingle(),
  ]);
  const bot = bq, m = mq.data;
  if (!bot || !m || m.deleted_at || m.sender_id === bot) return "skip";
  const [{ data: chat }, { data: members }] = await Promise.all([
    sb.from("chats").select("id,is_group").eq("id", m.chat_id).maybeSingle(),
    sb.from("chat_members").select("user_id").eq("chat_id", m.chat_id).eq("user_id", bot),
  ]);
  if (!chat || chat.is_group) return "skip";
  if (!(members || []).length) return "skip";
  // отвечаем ровно один раз: запустить могут и база, и само приложение
  const { data: claimed } = await sb.rpc("ai_claim", { p_message: m.id });
  if (!claimed) return "dup";
  const say = (body: string) => sb.from("messages").insert({ chat_id: m.chat_id, sender_id: bot, body: body.slice(0, 4000) });

  const [{ data: u }, bal, { data: hist }] = await Promise.all([
    sb.from("profiles").select("is_admin,banned_at,deleted_at,premium_until").eq("id", m.sender_id).maybeSingle(),
    sb.rpc("ai_balance", { p_user: m.sender_id }),
    sb.from("messages").select("id,sender_id,body,voice_secs,video_secs").eq("chat_id", m.chat_id).is("deleted_at", null)
      .lte("id", m.id).order("id", { ascending: false }).limit(14),
  ]);
  if (!u || u.banned_at || u.deleted_at) return "skip";
  const unlimited = !!u.is_admin;
  const isVoice = !!m.file_path && (m.voice_secs != null || m.video_secs != null);
  if ((!m.body || !String(m.body).trim()) && !isVoice) { await say("Я понимаю текст и голосовые сообщения. Напишите вопрос словами или запишите голосовое."); return "no text"; }
  let balance = 0;
  if (!unlimited) {
    balance = Number(bal.data) || 0;
    if (balance < 1) {
      await say("У вас нет ИИ-кредитов. Я списываю 1 кредит за каждые 2 секунды работы над ответом. В окне ИИ до 7 декабря, 13:00 бесплатно отвечает Mestario AI 4.0.\nКупить кредиты можно за Mest: кнопка «+ Кредиты» вверху этого чата (1 Mest = 1 кредит).");
      return "no credits";
    }
  }
  const t0 = Date.now();
  // голосовое: сначала расшифровываем (текст сохраняется и виден под голосовым), дальше отвечаем на сказанное
  let question = String(m.body || "").trim();
  if (!question && isVoice) {
    const heard = await voiceText(m);
    if (!heard) { await say("Не получилось разобрать голосовое — попробуйте ещё раз или напишите текстом. Кредиты не списаны."); return "voice failed"; }
    if (/^\[без слов\]$/i.test(heard.trim())) { await say("В голосовом не слышно слов — запишите, пожалуйста, ещё раз. Кредиты не списаны."); return "voice empty"; }
    question = heard;
  }
  // последние сообщения переписки — чтобы можно было уточнять; у голосовых берём их расшифровку
  const vids = (hist || []).filter((x: any) => !x.body && (x.voice_secs != null || x.video_secs != null)).map((x: any) => x.id);
  const heardMap = new Map<number, string>();
  if (vids.length) for (const r of ((await sb.from("message_transcripts").select("message_id,body").in("message_id", vids)).data || [])) heardMap.set(r.message_id, r.body);
  heardMap.set(m.id, question);
  const turns: Turn[] = [];
  for (const x of (hist || []).reverse()) {
    const body = x.body || (heardMap.has(x.id) ? "(голосовое) " + heardMap.get(x.id) : "");
    if (!body) continue;
    const role = x.sender_id === bot ? "model" : "user";
    const text = role === "model" ? String(body).replace(/\n*⏱[^\n]*$/, "") : String(body);
    if (turns.length && turns[turns.length - 1].role === role) turns[turns.length - 1].text += "\n" + text;
    else turns.push({ role, text });
  }
  while (turns.length && turns[0].role === "model") turns.shift();
  if (!turns.length) turns.push({ role: "user", text: question });

  // запись в историю — не ждём, она не нужна для ответа
  const rowP = sb.from("ai_history").insert({ user_id: m.sender_id, question: question.slice(0, 1000) }).select("id").single().then((x: any) => x.data);
  let imagePrompt = "", english = false;
  let r: any = null;
  // ответ печатается прямо в чате по мере готовности: первое сообщение появляется через секунду-две и дописывается
  let live: number | null = null, shown = "", lastPush = 0, chain: Promise<unknown> = Promise.resolve();
  const preview = (full: string) => { const b = buildReply(full).msgs[0] || ""; return b.length > 3900 ? b.slice(0, 3900) : b; };
  const onText = (full: string) => {
    if (/^\s*\[\[/.test(full)) return;                 // это команда нарисовать картинку — не показываем
    const now = Date.now();
    if (now - lastPush < (live ? 700 : 250) || full.length < 12) return;
    lastPush = now;
    const text = preview(full) + " ▍";
    if (text === shown) return;
    shown = text;
    chain = chain.then(async () => {
      if (live == null) {
        const { data } = await sb.from("messages").insert({ chat_id: m.chat_id, sender_id: bot, body: text }).select("id").single();
        live = data ? data.id : null;
      } else await sb.from("messages").update({ body: text }).eq("id", live);
    }).catch(() => {});
  };
  let sources: string[] = [];
  if (wantsImage(question)) imagePrompt = question.replace(/^\s*\/(img|image)\s*/i, "");
  else {
    // свежие данные из интернета: если вопрос о том, что могло измениться, сначала ищем и кладём найденное в вопрос
    const plan = await planSearch(question, turns.slice(0, -1).map((t) => (t.role === "user" ? "Пользователь: " : "ИИ: ") + t.text.slice(0, 400)).join("\n"));
    if (plan) {
      const q = plan.query;
      chain = chain.then(async () => {
        const { data } = await sb.from("messages").insert({ chat_id: m.chat_id, sender_id: bot, body: "🔎 Ищу в интернете: «" + q + "»…" }).select("id").single();
        live = data ? data.id : null;
      }).catch(() => {});
      const ws = await webSearch(q, plan.city);
      if (ws.context) {
        const lastT = turns[turns.length - 1];
        lastT.text += "\n\n" + ws.context;
        sources = ws.sources;
      }
    }
    r = await ask(turns.map((t, i) => i === 0 ? { ...t, text: CHAT_NOTE + "\n\n" + t.text } : t), onText);
    await chain;
    if (r && r.ok && sources.length && !/\[\[\s*IMAGE/i.test(r.text)) r.text = r.text.trimEnd() + "\n\nИсточники: " + sources.join(", ");
    const mk = r && r.ok ? /\[\[\s*IMAGE\s*:\s*([\s\S]+?)\]\]/i.exec(r.text) : null;
    if (mk) { imagePrompt = mk[1].trim(); english = true; }
  }
  if (imagePrompt) {
    const im = await makeImage(imagePrompt, english, true);   // лучшая рисовалка — для всех, без премиума
    const secs = Math.max(1, Math.ceil((Date.now() - t0) / 1000));
    if (!im.ok) {
      console.error("image failed", im.model, im.status, im.err);
      { const row = await rowP; if (row) await sb.from("ai_history").update({ status: "failed" }).eq("id", row.id); }
      await say(im.status === 429 ? "Рисовалка сейчас перегружена — попробуйте через минуту. Кредиты не списаны."
        : "Не получилось нарисовать. Кредиты не списаны — попробуйте описать картинку иначе.");
      return "image failed";
    }
    let itail: string;
    if (unlimited) itail = `⏱ ${secs} с · без ограничений (админ)`;
    else {
      const cost = Math.max(1, Math.ceil(secs / 2));   // 1 кредит — 2 секунды
      const c = (await sb.rpc("ai_charge", { p_user: m.sender_id, p_cost: cost })).data || { charged: cost, left: balance - cost };
      itail = `⏱ ${secs} с · −${c.charged} ${plural(c.charged)} · осталось ${c.left}`;
    }
    const bytes: Uint8Array = im.bytes;
    const ext = String(im.mime).includes("jpeg") ? "jpg" : String(im.mime).includes("webp") ? "webp" : "png";
    const path = `${m.chat_id}/ai-${crypto.randomUUID()}.${ext}`;
    const up = await sb.storage.from("attachments").upload(path, bytes, { contentType: im.mime });
    if (up.error) { await say("Картинка получилась, но не загрузилась. Попробуйте ещё раз."); return "upload failed"; }
    const caption = (plain(im.text || "").slice(0, 3000) + "\n\n" + itail).trim();
    await sb.from("messages").insert({ chat_id: m.chat_id, sender_id: bot, body: caption, file_path: path,
      file_name: "mestario-ai." + ext, file_type: im.mime, file_size: bytes.length });
    { const row = await rowP; if (row) await sb.from("ai_history").update({ answer: "[изображение] " + (im.text || ""), status: "done" }).eq("id", row.id); }
    return "image ok";
  }
  const secs = Math.max(1, Math.ceil((Date.now() - t0) / 1000));
  if (!r || !r.ok) {
    if (live != null) await sb.from("messages").delete().eq("id", live);
    { const row = await rowP; if (row) await sb.from("ai_history").update({ status: "failed" }).eq("id", row.id); }
    await say(r?.status === 429 ? "Я сейчас перегружен — попробуйте через минуту. Кредиты не списаны." : "Не получилось ответить. Кредиты не списаны — попробуйте ещё раз.");
    return "failed";
  }
  let tail: string;
  if (unlimited) tail = `⏱ ${secs} с · без ограничений (админ)`;
  else {
    const cost = Math.max(1, Math.ceil(secs / 2));   // 1 кредит — 2 секунды
    const c = (await sb.rpc("ai_charge", { p_user: m.sender_id, p_cost: cost })).data || { charged: cost, left: balance - cost };
    tail = `⏱ ${secs} с · −${c.charged} ${plural(c.charged)} · осталось ${c.left}`;
  }
  const { msgs, files } = buildReply(r.text);
  { const row = await rowP; if (row) await sb.from("ai_history").update({ answer: r.text.slice(0, 20000), status: "done" }).eq("id", row.id); }
  if (!msgs.length) msgs.push("…");
  msgs[msgs.length - 1] += "\n\n" + tail;
  if (live != null) {
    await sb.from("messages").update({ body: msgs[0].slice(0, 4000) }).eq("id", live);
    for (const x of msgs.slice(1)) await say(x);
  } else for (const x of msgs) await say(x);
  // каждый блок кода — отдельным файлом в тот же чат
  for (const f of files) {
    const bytes = new TextEncoder().encode(f.code);
    const path = `${m.chat_id}/ai-${crypto.randomUUID()}-${f.name}`;
    const up = await sb.storage.from("attachments").upload(path, bytes, { contentType: "text/plain; charset=utf-8" });
    if (up.error) { console.error("code upload", up.error.message); continue; }
    await sb.from("messages").insert({ chat_id: m.chat_id, sender_id: bot, body: "", file_path: path, file_name: f.name,
      file_type: "text/plain", file_size: bytes.length });
  }
  return "ok";
}

// ---------- боты пользователей: ответы ИИ и помощник конструктора ----------
function botVars(t: string, p: any, mest: number) {
  return String(t || "").replaceAll("{name}", p?.display_name || "").replaceAll("{username}", p?.username ? "@" + p.username : "")
    .replaceAll("{mest}", String(mest || 0)).replaceAll("{id}", p?.num != null ? String(p.num) : "")
    .replaceAll("{date}", new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10).split("-").reverse().join("."));
}
async function botAiReply(messageId: number) {
  const { data: ctx } = await sb.rpc("bot_ai_context", { p_message: messageId });
  if (!ctx || ctx.matched) return "skip";
  const cfg = ctx.config || {};
  if (!cfg.ai || !cfg.ai.on || cfg.deleted) return "off";
  const { data: claimed } = await sb.rpc("ai_claim", { p_message: messageId });
  if (!claimed) return "dup";
  const [{ data: m }, { data: who }, { data: w }] = await Promise.all([
    sb.from("messages").select("id,chat_id,sender_id,body,file_path,file_type,voice_secs,video_secs").eq("id", messageId).maybeSingle(),
    sb.from("profiles").select("display_name,username,num").eq("id", ctx.sender).maybeSingle(),
    sb.from("wallets").select("balance").eq("user_id", ctx.sender).maybeSingle(),
  ]);
  const mest = Number(w?.balance || 0);
  const unknown = async () => {
    const u = cfg.unknown;
    if (!u || !u.text) return;
    const mk: any = {}; if (u.kb) mk.kb = u.kb; if (u.inline) mk.inline = u.inline; if (u.hide) mk.hide = true;
    await sb.from("messages").insert({ chat_id: ctx.chat, sender_id: ctx.bot, body: botVars(u.text, who, mest).slice(0, 4000), markup: Object.keys(mk).length ? mk : null });
  };
  const { data: ok } = await sb.rpc("bot_ai_take", { p_owner: ctx.owner, p_kind: "reply" });
  if (!ok) { await unknown(); return "limit"; }
  let question = String(m?.body || "").trim();
  if (!question && m && m.file_path && (m.voice_secs != null || m.video_secs != null)) question = await voiceText(m);
  if (!question || /^\[без слов\]$/i.test(question)) { await unknown(); return "empty"; }
  const { data: hist } = await sb.from("messages").select("id,sender_id,body").eq("chat_id", ctx.chat).is("deleted_at", null)
    .lte("id", messageId).order("id", { ascending: false }).limit(12);
  const turns: Turn[] = [];
  for (const x of (hist || []).reverse()) {
    const text = x.id === messageId ? question : String(x.body || "");
    if (!text) continue;
    const role = x.sender_id === ctx.bot ? "model" : "user";
    if (turns.length && turns[turns.length - 1].role === role) turns[turns.length - 1].text += "\n" + text;
    else turns.push({ role, text });
  }
  while (turns.length && turns[0].role === "model") turns.shift();
  if (!turns.length) turns.push({ role: "user", text: question });
  const buttons = [...new Set(((cfg.cmds || []) as any[]).map((c) => String(c.on || "").split("|")[0].trim()).filter(Boolean))].slice(0, 60);
  const sys = `Ты — бот «${ctx.name}» (@${ctx.username}) в мессенджере Mestario. Собеседника зовут ${who?.display_name || "пользователь"}, у него ${mest} Mest.
Отвечай кратко и по делу, на языке собеседника, обычным текстом без Markdown (без ** и #). Не выдумывай фактов. Не помогай с опасными, незаконными или вредными просьбами.
${buttons.length ? "У бота есть кнопки и команды: " + buttons.join(", ") + ". Если вопрос про них — предложи нажать нужную кнопку." : ""}
${cfg.ai.prompt ? "Инструкция владельца бота (характер, знания, правила):\n" + String(cfg.ai.prompt).slice(0, 3000) : ""}`;
  let live: number | null = null, shown = "", lastPush = 0, chain: Promise<unknown> = Promise.resolve();
  const onText = (full: string) => {
    const now = Date.now();
    if (now - lastPush < (live ? 700 : 250) || full.length < 12) return;
    lastPush = now;
    const text = plain(full).slice(0, 3900) + " ▍";
    if (text === shown) return;
    shown = text;
    chain = chain.then(async () => {
      if (live == null) { const { data } = await sb.from("messages").insert({ chat_id: ctx.chat, sender_id: ctx.bot, body: text }).select("id").single(); live = data ? data.id : null; }
      else await sb.from("messages").update({ body: text }).eq("id", live);
    }).catch(() => {});
  };
  const r: any = await ask(turns, onText, sys);
  await chain;
  if (!r || !r.ok) {
    if (live != null) await sb.from("messages").update({ body: "Не получилось ответить — попробуйте ещё раз." }).eq("id", live);
    else await unknown();
    return "failed";
  }
  const out = plain(r.text).slice(0, 4000) || "…";
  if (live != null) await sb.from("messages").update({ body: out }).eq("id", live);
  else await sb.from("messages").insert({ chat_id: ctx.chat, sender_id: ctx.bot, body: out });
  return "ok";
}
const GEN_SYS = `Ты — опытный помощник конструктора ботов мессенджера Mestario (как боты Telegram, но без кода). Ты собираешь и аккуратно правишь бота по просьбам владельца.
Верни ТОЛЬКО JSON вида {"summary":"...","config":{...}}.
summary — 1–3 коротких предложения по-русски: что именно ты сделал или изменил (или почему не смог).
config — ПОЛНЫЙ бот:
{"start":{"text":"...","kb":[["Кнопка 1","Кнопка 2"]],"inline":[[{"t":"Сайт","u":"https://..."}]]},
 "cmds":[{"on":"Кнопка 1|синоним|/команда|~слово","desc":"что делает (для меню)","text":"...","kb":[["..."]],"inline":[[{"t":"Ещё","s":"Кнопка 2"}]],"hide":false,"pay":0,"paid":"...","give":0,"chance":50,"win":"...","cd":86400,"nomenu":false}],
 "unknown":{"text":"...","kb":[["..."]]},"ai":{"on":false,"prompt":"..."}}
Как работает движок (используй только это):
• start — ответ на «Начать» и /start. cmds — ответы: сообщение совпадает с одним из вариантов "on" (через |) без учёта регистра, эмодзи и знаков; вариант с «~» срабатывает, если сообщение СОДЕРЖИТ эти слова (~привет). unknown — если ничего не подошло.
• kb — клавиатура над полем ввода (до 10 рядов по 4 кнопки, до 40 символов); нажатие кнопки = отправка её текста. Клавиатура остаётся, пока другой ответ не задаст новую, поэтому повторяй главное меню в ответах. hide:true — убрать клавиатуру.
• inline — кнопки под сообщением: {"t":"текст","u":"https://..."} (ссылка) или {"t":"текст","s":"текст команды"}.
• У КАЖДОЙ кнопки (kb и inline с "s") ОБЯЗАТЕЛЬНО есть команда, чей "on" содержит ровно этот текст. Проверь это перед ответом.
• desc — короткое описание для меню команд (его видят пользователи); nomenu:true — не показывать в меню.
• Переменные в тексте: {name} {username} {mest} (баланс Mest человека) {id} {date} {time} {bot} {random:1..6} (случайное число) {random:да|нет|может} (случайный вариант).
• pay — цена в Mest (1–100000): под ответом появится кнопка «Оплатить N Mest», Mest приходят на баланс бота; paid — текст после оплаты (можно {pay}). Используй для «купить», «VIP», «донат», «товар».
• give — выплата из баланса (призового фонда) бота в Mest (1–100000), chance — шанс выплаты в % (1–99, без него 100%), win — текст при выигрыше (можно {give}).
  С pay — это ставка: человек платит pay, с шансом chance получает give и видит win, иначе видит paid (проигрыш). Пример: {"on":"🎲 Ставка 10","text":"Ставка 10 Mest: выпадет 6 — получите 50!","pay":10,"give":50,"chance":16,"win":"🎉 Выпало 6! +{give} Mest","paid":"Не повезло 😅 Попробуйте ещё"}.
  Без pay — бонус: выдаётся не чаще чем раз в cd секунд (по умолчанию 86400 = раз в сутки), при проигрыше показывается text. {bank} — сколько Mest в фонде бота. Ставки делай честными: средняя выплата (give×chance/100) не больше ставки.
• Бот НЕ умеет запоминать данные, считать очки и вести счёт — не обещай этого. Mest начисляются ТОЛЬКО через give (из фонда бота, владелец пополняет его сам); не пиши «вам начислено» без give. Для случайностей используй {random}, для свободных разговоров — ai.on и ai.prompt.
Правила правки: если дан текущий бот — сохрани всё, о чём не просили, и измени только нужное; не удаляй команды без просьбы. Учитывай прошлые просьбы из истории. Не больше 120 команд. Пиши на языке владельца, дружелюбно, с уместными эмодзи.`;
// кнопки, на которые у бота нет ответа (сравнение как в базе: без регистра, ё=е, без эмодзи и знаков)
function normB(t: string) { return String(t || "").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}\/ ]+/gu, " ").replace(/\s+/g, " ").trim(); }
function missingButtons(cfg: any): string[] {
  const ons = new Set(["/start", "start", "старт", "начать"]);
  for (const c of (cfg?.cmds || [])) for (const v of String(c?.on || "").split("|")) if (v.trim()) ons.add(normB(v.trim().replace(/^~/, "")));
  const out: string[] = [], seen = new Set<string>();
  const add = (t: string) => { const n = normB(t); if (n && !ons.has(n) && !seen.has(n)) { seen.add(n); out.push(String(t).trim()); } };
  for (const r of [cfg?.start, cfg?.unknown, ...(cfg?.cmds || [])]) {
    if (!r) continue;
    for (const row of (Array.isArray(r.kb) ? r.kb : [])) for (const b of (Array.isArray(row) ? row : [])) if (typeof b === "string") add(b);
    for (const row of (Array.isArray(r.inline) ? r.inline : [])) for (const b of (Array.isArray(row) ? row : [])) if (b && !b.u && (b.s || b.t)) add(b.s || b.t);
  }
  return out;
}
// ИИ сам создаёт команды для кнопок без ответа
async function fillMissing(cfg: any) {
  const miss = missingButtons(cfg).slice(0, 40);
  if (!miss.length) return { cfg, added: [] as string[] };
  const r: any = await ask("Текущий бот (JSON):\n" + JSON.stringify(cfg).slice(0, 80000) +
    "\n\nУ этих кнопок нет команд: " + JSON.stringify(miss) +
    "\nСоздай для КАЖДОЙ кнопки команду с \"on\" ровно как текст кнопки (можно добавить синонимы через |), с осмысленным ответом в духе бота, desc и клавиатурой (верни главное меню или кнопку назад). " +
    "Верни ТОЛЬКО JSON {\"summary\":\"...\",\"cmds\":[...]} — только новые команды.", undefined, GEN_SYS, 16384, { json: true, think: true });
  if (!r || !r.ok) return { cfg, added: [] as string[] };
  try {
    const raw = String(r.text), a = raw.indexOf("{"), z = raw.lastIndexOf("}");
    const j = JSON.parse(raw.slice(a, z + 1));
    const want = new Set(miss.map(normB));
    const fresh = (Array.isArray(j.cmds) ? j.cmds : []).filter((c: any) => c && c.on && c.text &&
      String(c.on).split("|").some((v: string) => want.has(normB(v))));
    const out = { ...cfg, cmds: [...(cfg.cmds || []), ...fresh].slice(0, 200) };
    return { cfg: out, added: fresh.map((c: any) => String(c.on).split("|")[0].trim()) };
  } catch (_) { return { cfg, added: [] as string[] }; }
}
async function botGen(uid: string, input: any) {
  const id = String(input.bot || "");
  const { data: b } = await sb.from("bots").select("id,owner,config").eq("id", id).maybeSingle();
  if (!b || b.owner !== uid) return { error: "not owner", status: 403 };
  const { data: ok } = await sb.rpc("bot_ai_take", { p_owner: uid, p_kind: "gen" });
  if (!ok) return { error: "no access", status: 402 };
  // отдельный режим: только дописать команды для кнопок без ответа
  if (input.fill_missing) {
    const base = input.config && typeof input.config === "object" ? input.config : b.config;
    const f = await fillMissing(base);
    return { config: f.cfg, summary: f.added.length ? "Создал команды для кнопок: " + f.added.join(", ") + "." : "У всех кнопок уже есть ответы.", added: f.added.length };
  }
  const task = String(input.request || "").trim().slice(0, 2000);
  if (!task) return { error: "empty", status: 400 };
  const cur = input.config && typeof input.config === "object" ? JSON.stringify(input.config).slice(0, 80000) : "";
  const hist = (Array.isArray(input.history) ? input.history : []).slice(-6)
    .map((h: any) => "• " + String(h.request || "").slice(0, 400) + (h.summary ? " → " + String(h.summary).slice(0, 300) : "")).join("\n");
  const prompt = (hist ? "Прошлые просьбы владельца и что ты сделал:\n" + hist + "\n\n" : "") +
    (cur ? "Текущий бот (JSON):\n" + cur + "\n\n" : "Бот пока пустой.\n\n") + "Новая просьба владельца: " + task;
  const r: any = await ask(prompt, undefined, GEN_SYS, 32768, { json: true, think: true });
  if (!r || !r.ok) return { error: r?.status === 429 ? "busy" : "ai", status: 502 };
  const raw = String(r.text);
  const a = raw.indexOf("{"), z = raw.lastIndexOf("}");
  try {
    const j = JSON.parse(raw.slice(a, z + 1));
    const config = j && j.config && typeof j.config === "object" ? j.config : j;
    if (!config || typeof config !== "object" || (!config.start && !config.cmds)) return { error: "bad json", status: 502 };
    // если ИИ оставил кнопки без ответа — сразу дописываем для них команды
    const f = await fillMissing(config);
    const summary = String((j && j.summary) || "").slice(0, 600) + (f.added.length ? " Дописал команды для кнопок: " + f.added.join(", ") + "." : "");
    return { config: f.cfg, summary };
  } catch (_) { return { error: "bad json", status: 502 }; }
}
function plural(n: number) {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? "кредит" : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? "кредита" : "кредитов";
}

// ---------- новый ИИ-помощник: свои чаты в настройках (ai_chats/ai_msgs), картинки, «сколько думать» ----------
const AI_SYS = `Ты — ИИ-помощник мессенджера Mestario. Отвечай на языке пользователя (обычно по-русски), ясно и по делу.
Можно использовать Markdown: короткие списки (- пункт), **жирный** для главного, заголовки ###. Любой код — блоком \`\`\`язык ... \`\`\`.
Ты видишь присланные изображения: описывай, распознавай текст, решай задачи с фото, объясняй.
Если просят нарисовать или изменить картинку, ответь ТОЛЬКО одной строкой: [[IMAGE: подробное описание картинки на английском]] — без других слов.
Не выдумывай фактов; если не уверен — скажи. Не помогай с опасными, незаконными или вредными просьбами.`;
type Part = { text?: string; inlineData?: { mimeType: string; data: string } };
type Content = { role: "user" | "model"; parts: Part[] };
// усилие: Лёгкое / Среднее / Высокое / Очень высокое / Ultra
const EFFORTS = ["low", "medium", "high", "xhigh", "ultra"];
function effortCfg(model: string, effort: string, extra: Record<string, unknown>) {
  if (model.startsWith("gemma") || noThink.has(model)) return extra;
  const i = Math.max(0, EFFORTS.indexOf(effort));
  if (/gemini-2\.5/.test(model)) {
    const b = [0, 256, 1024, 4096, 8192][i];   // экономно: глубокое раздумье только на «Очень высоком» и Ultra
    return { ...extra, thinkingConfig: { thinkingBudget: /pro/.test(model) ? Math.max(128, b) : b } };
  }
  if (/gemini-[3-9]|-latest$/.test(model)) {
    const lv = /pro/.test(model) ? ["low", "low", "low", "high", "high"][i] : ["minimal", "low", "low", "medium", "high"][i];
    return { ...extra, thinkingConfig: { thinkingLevel: lv } };
  }
  return extra;
}
async function streamContents(k: string, model: string, contents: Content[], effort: string, onText: (piece: string) => void, ext?: AbortSignal) {
  // у Gemma нет системной инструкции — кладём её в начало первого сообщения
  const gemma = model.startsWith("gemma");
  const sysText = withNow(AI_SYS);
  const cs = gemma && contents.length ? [{ ...contents[0], parts: [{ text: sysText + "\n\n" }, ...contents[0].parts] }, ...contents.slice(1)] : contents;
  const send = (gc: any, signal: AbortSignal) => fetch(`${GL}/models/${model}:streamGenerateContent?alt=sse`, { method: "POST", signal,
    headers: { "content-type": "application/json", "x-goog-api-key": k },
    body: JSON.stringify(gemma ? { contents: cs, generationConfig: gc } : { systemInstruction: { parts: [{ text: sysText }] }, contents: cs, generationConfig: gc }) });
  const c = new AbortController();
  if (ext) { if (ext.aborted) c.abort(); else ext.addEventListener("abort", () => c.abort()); }
  const first0 = [12000, 20000, 40000, 60000, 80000][Math.max(0, EFFORTS.indexOf(effort))];   // до первых слов: думать дольше — ждём дольше
  const first = gemma ? Math.max(first0, 45000) : first0;   // Gemma всегда сначала думает про себя — даём ей время
  let tm = setTimeout(() => c.abort(), first);
  let got = "";
  try {
    // длина ответа ограничена разумно: обычный ответ — до ~4 тыс. токенов, на «Очень высоком» и Ultra — до 8 тыс.
    const base = { maxOutputTokens: effort === "ultra" || effort === "xhigh" ? 8192 : effort === "high" ? 6144 : 4096, temperature: 0.7 };
    let r = await send(effortCfg(model, effort, base), c.signal);
    if (!r.ok) {
      const err = await r.text().catch(() => "");
      if (!thinkRejected(r.status, err)) return { ok: false, status: r.status, err: err.slice(0, 300) };
      noThink.add(model);
      r = await send(base, c.signal);
      if (!r.ok) return { ok: false, status: r.status, err: (await r.text().catch(() => "")).slice(0, 300) };
    }
    const rd = r.body!.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        try {
          const j = JSON.parse(line.slice(5));
          const piece = ((j.candidates || [])[0]?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || "").join("");
          if (piece) {
            if (!got) { clearTimeout(tm); tm = setTimeout(() => c.abort(), 90000); }
            got += piece; onText(piece);
          }
        } catch (_) { /* неполная строка */ }
      }
    }
  } catch (e) {
    if (!got) return { ok: false, status: 504, err: "timeout " + String(e).slice(0, 100) };
  } finally { clearTimeout(tm); }
  return { ok: !!got.trim(), status: 200, text: got, err: got ? "" : "empty" };
}
// Mestario AI 3.5 — DeepSeek V4.1 Flash (на API — модель deepseek-flash). Ключ — только в секретах функции (DEEPSEEK_API_KEY).
// Не ответила — отвечают модели уровня 3.0 (Gemini), как и раньше.
const DS_URL = "https://api.deepseek.com/chat/completions";
const dsModel = () => Deno.env.get("DEEPSEEK_MODEL") || "deepseek-flash";
async function streamDeepSeek(contents: Content[], effort: string, onText: (piece: string) => void): Promise<Try> {
  const dk = Deno.env.get("DEEPSEEK_API_KEY") || "";
  if (!dk) return { ok: false, status: 503, err: "no key" };
  const messages: any[] = [{ role: "system", content: withNow(AI_SYS) }];
  for (const c of contents) {
    const txt = c.parts.map((p) => p.text || "").filter(Boolean).join("\n\n");
    const imgs = c.parts.filter((p) => p.inlineData);
    if (c.role === "user" && imgs.length) messages.push({ role: "user", content: [...imgs.map((p) => ({ type: "image_url", image_url: { url: `data:${p.inlineData!.mimeType};base64,${p.inlineData!.data}` } })), { type: "text", text: txt || "(картинка без подписи — опиши её)" }] });
    else if (txt) messages.push({ role: c.role === "model" ? "assistant" : "user", content: txt });
  }
  const c = new AbortController();
  const first = [20000, 30000, 45000, 60000, 80000][Math.max(0, EFFORTS.indexOf(effort))];
  let tm = setTimeout(() => c.abort(), first);
  const alive = (ms: number) => { clearTimeout(tm); tm = setTimeout(() => c.abort(), ms); };
  let got = "";
  try {
    const r = await fetch(DS_URL, { method: "POST", signal: c.signal, headers: { "content-type": "application/json", authorization: "Bearer " + dk },
      body: JSON.stringify({ model: dsModel(), messages, stream: true, temperature: 0.7, max_tokens: effort === "ultra" || effort === "xhigh" ? 16384 : 8192 }) });
    if (!r.ok) return { ok: false, status: r.status, err: (await r.text().catch(() => "")).slice(0, 300) };
    const rd = r.body!.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const d = (JSON.parse(data).choices || [])[0]?.delta || {};
          if (d.reasoning_content) alive(90000);            // модель думает — ждём, рассуждение не показываем
          if (d.content) { alive(90000); got += d.content; onText(d.content); }
        } catch (_) { /* неполная строка */ }
      }
    }
  } catch (e) {
    if (!got) return { ok: false, status: 504, err: "timeout " + String(e).slice(0, 100) };
  } finally { clearTimeout(tm); }
  return { ok: !!got.trim(), status: 200, text: got, err: got ? "" : "empty" };
}
async function aiChat(req: Request, input: any) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const effort = input.effort === "max" ? "high" : EFFORTS.includes(input.effort) ? input.effort : "medium";
  let tier = input.model === "photos" || input.model === "photos2" || input.model === "m35" || TIERS.includes(input.model) ? String(input.model) : "m25";
  const photoTier = (t: string) => t === "photos" || t === "photos2";
  // всё, что не зависит друг от друга, — параллельно: каждая очередь к базе — это задержка перед ответом
  const [{ data: au }, k] = await Promise.all([sb.auth.getUser(jwt), key()]);
  const uid = au?.user?.id;
  if (!uid) return reply({ error: "auth" }, 401);
  if (!k) return reply({ error: "not configured" }, 503);
  let listP = tierModels(k, photoTier(tier) ? "m25" : tier === "m35" ? "m30" : tier).catch(() => [] as { model: string; tier: string }[]);
  const [{ data: p }, { data: chat }, bal] = await Promise.all([
    sb.from("profiles").select("banned_at,deleted_at,is_admin,premium_until").eq("id", uid).maybeSingle(),
    sb.from("ai_chats").select("id,user_id,title").eq("id", String(input.ai_chat)).maybeSingle(),
    sb.rpc("ai_balance", { p_user: uid })]);
  if (!p || p.banned_at || p.deleted_at) return reply({ error: "not allowed" }, 403);
  if (!chat || chat.user_id !== uid) return reply({ error: "not found" }, 404);
  // все модели доступны без премиума (за кредиты); Mestario AI 4.0 — бесплатно, пока идёт акция
  const freeTier = tier === "m40" && m40Free();
  const text = String(input.text ?? "").trim().slice(0, 8000);
  const imgs: string[] = (Array.isArray(input.images) ? input.images : []).map(String)
    .filter((x: string) => x.startsWith(uid + "/") && !x.includes("..") && x.length < 200).slice(0, 6);
  if (!text && !imgs.length) return reply({ error: "empty" }, 400);
  const unlimited = !!p.is_admin;
  const balance = unlimited ? 0 : Number(bal.data) || 0;
  if (!unlimited && balance < 1 && !freeTier) return reply({ error: "credits" }, 402);

  const title = chat.title === "Новый чат" ? (text ? text.replace(/\s+/g, " ").slice(0, 48) : "Картинка") : chat.title;
  const [{ data: um, error: uerr }] = await Promise.all([
    sb.from("ai_msgs").insert({ chat_id: chat.id, role: "user", body: text, images: imgs }).select("id").single(),
    sb.from("ai_chats").update({ updated_at: new Date().toISOString(), title }).eq("id", chat.id)]);
  if (uerr || !um) return reply({ error: "db" }, 500);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctl) {
      const out = (o: unknown) => { try { ctl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch (_) { /* клиент ушёл */ } };
      const t0 = Date.now();
      const fail = async (code: string) => { await sb.from("ai_msgs").delete().eq("id", um.id); out({ error: code }); ctl.close(); };
      try {
        // история: последние 12 сообщений (старые ответы укорочены); картинки — из двух последних сообщений с картинками (не больше 4).
        // Так модель не перечитывает всю переписку на каждый вопрос и токенов уходит заметно меньше
        const { data: hist } = await sb.from("ai_msgs").select("id,role,body,images").eq("chat_id", chat.id).lte("id", um.id).order("id", { ascending: false }).limit(12);
        const rows = (hist || []).reverse();
        const withImg = rows.filter((r: any) => r.role === "user" && (r.images || []).length).slice(-2).map((r: any) => r.id);
        let left = 4;
        const contents: Content[] = [];
        for (const r of rows) {
          const parts: Part[] = [];
          if (r.role === "user" && withImg.includes(r.id)) {
            const paths = (r.images || []).slice(0, left);
            const blobs = await Promise.all(paths.map((path: string) => sb.storage.from("ai").download(path).then((x: any) => x.data).catch(() => null)));
            for (const blob of blobs) {
              if (!blob) continue;
              parts.push({ inlineData: { mimeType: blob.type || "image/jpeg", data: b64(new Uint8Array(await blob.arrayBuffer())) } });
              left--;
            }
          }
          let body = String(r.body || "").trim();
          if (r.id !== um.id && body.length > 1500) body = body.slice(0, 1500) + "…";   // давние сообщения — только начало
          if (body) parts.push({ text: body });
          else if (r.role === "user" && parts.length) parts.push({ text: "(картинка без подписи — опиши её)" });
          if (!parts.length) continue;
          const role = r.role === "model" ? "model" : "user";
          const prev = contents[contents.length - 1];
          if (prev && prev.role === role) prev.parts.push(...parts); else contents.push({ role, parts });
        }
        while (contents.length && contents[0].role === "model") contents.shift();

        let answer = "", imagePrompt = "", english = false, hidden = false, used = tier;
        if (photoTier(tier) && text) imagePrompt = text.replace(/^\s*\/(img|image)\s*/i, "");
        else if (wantsImage(text) && !imgs.length) imagePrompt = text.replace(/^\s*\/(img|image)\s*/i, "");
        else {
          let res: any = null, sent = "", held = "";
          // ответ идёт кусками; строку-команду «нарисовать» не показываем (первые символы придерживаем, пока не ясно)
          const onPiece = (piece: string) => {
            sent += piece;
            if (hidden) return;
            if (/^\s*\[\[/.test(sent)) { hidden = true; return; }
            if (sent.trim().length < 2) { held += piece; return; }
            out({ d: held + piece }); held = "";
          };
          // свежие данные из интернета: ищем и добавляем найденное к последнему вопросу
          let sources: string[] = [];
          if (text) {
            const ctxText = rows.slice(0, -1).slice(-6).map((r: any) => (r.role === "model" ? "ИИ: " : "Пользователь: ") + String(r.body || "").slice(0, 400)).join("\n");
            const plan = await planSearch(text, ctxText);
            if (plan) {
              out({ searching: plan.query });
              const ws = await webSearch(plan.query, plan.city);
              const lastC = contents[contents.length - 1];
              if (ws.context && lastC && lastC.role === "user") { lastC.parts.push({ text: ws.context }); sources = ws.sources; }
            }
          }
          const all = await listP;
          const free = (xs: { model: string; tier: string }[]) => xs.filter((x) => (blocked.get(x.model) || 0) < Date.now());
          // сначала — только модели выбранного уровня (иначе отвечала «чужая» модель); остальные — лишь если свои все молчат
          const ownAll = all.filter((x) => x.tier === tier), rest = all.filter((x) => x.tier !== tier);
          const own = free(ownAll).length ? free(ownAll) : ownAll;
          const delay = [2500, 4000, 9000, 15000, 25000][Math.max(0, EFFORTS.indexOf(effort))];
          const gemmaTier = tier === "m15" || tier === "m10";
          const runOn = (xs: { model: string; tier: string }[], d: number) => race(xs.slice(0, 6).map((x) => x.model), d,
            (m, sig, mine) => streamContents(k, m, contents, effort, (piece) => { if (mine()) onPiece(piece); }, sig), blockFor);
          // Mestario AI 3.5 — сначала DeepSeek; если не ответил, дальше — модели 3.0 и ниже
          const ds = tier === "m35" ? await streamDeepSeek(contents, effort, onPiece) : null;
          if (ds && !ds.ok) console.error("deepseek", ds.status, ds.err);
          let won = ds && (ds.ok || sent) ? { res: ds, model: "deepseek" }
            : own.length ? await runOn(own, gemmaTier ? Math.max(delay, 20000) : delay) : { res: { ok: false, status: 503 } as Try, model: "" };
          if (!won.res.ok && !sent) { const r2 = free(rest); if (r2.length) won = await runOn(r2, delay); }
          res = won.res;
          used = won.model === "deepseek" ? "m35" : (all.find((x) => x.model === won.model) || { tier }).tier;
          if ((!res || !res.ok) && !sent && !imgs.length) {
            used = "m10";
            // запасной ИИ без картинок
            const fb = await pollinationsText(contents.map((c) => ({ role: c.role, text: c.parts.map((x) => x.text || "").join("\n") })) as Turn[], AI_SYS);
            if (fb.ok) { res = fb; onPiece(fb.text); }
          }
          if (!res || (!res.ok && !sent)) return await fail(res?.status === 429 ? "busy" : "ai");
          if (held && !hidden) out({ d: held });
          if (sources.length && !hidden && sent.trim()) { const src = "\n\nИсточники: " + sources.join(", "); sent += src; out({ d: src }); }
          answer = sent.trim();
          const mk = /\[\[\s*IMAGE\s*:\s*([\s\S]+?)\]\]/i.exec(answer);
          if (mk) { imagePrompt = mk[1].trim(); english = true; answer = ""; }
        }
        const images: string[] = [];
        if (imagePrompt) {
          // выбрали Photos 1 — рисует FLUX.1; иначе (Photos 2 или картинка из обычного чата) — FLUX.2, для всех
          if (!unlimited && balance < 1) return await fail("credits");   // картинки — за кредиты, даже из бесплатной 4.0
          const v2 = tier !== "photos";
          used = v2 ? "photos2" : "photos";
          out({ drawing: true });
          const im = await makeImage(imagePrompt, english, v2);
          if (!im.ok) return await fail(im.status === 429 ? "busy" : "image");
          const ext = String(im.mime).includes("jpeg") ? "jpg" : String(im.mime).includes("webp") ? "webp" : "png";
          const path = `${uid}/gen-${crypto.randomUUID()}.${ext}`;
          const up = await sb.storage.from("ai").upload(path, im.bytes, { contentType: im.mime });
          if (up.error) return await fail("image");
          images.push(path);
          answer = (im.text || "").trim();
          if (answer) out({ d: answer });
        }
        const secs = Math.max(1, Math.ceil((Date.now() - t0) / 1000));
        // дольше думает — дороже: Лёгкое и Среднее ×1, Высокое ×1.5, Очень высокое ×2, Ultra ×3 (картинки — по секундам)
        // Mestario AI 3.5 (DeepSeek) — ещё ×1.5
        // Mestario AI 4.0 после акции — 1 кредит за 0,5 с, то есть вчетверо дороже обычных 2 с
        const mul = imagePrompt ? 1 : [1, 1, 1.5, 2, 3][Math.max(0, EFFORTS.indexOf(effort))] * (used === "m35" ? 1.5 : used === "m40" ? 4 : 1);
        // 1 кредит — 2 секунды работы; Mestario AI 4.0 (текст) — бесплатно на время акции
        const free = freeTier && !imagePrompt;
        const cost = free ? 0 : Math.max(1, Math.ceil(secs * mul / 2));
        let charged: number | null = null, credits: number | null = null;
        const [cq, { data: mm }] = await Promise.all([
          unlimited || free ? Promise.resolve(null) : sb.rpc("ai_charge", { p_user: uid, p_cost: cost }),
          sb.from("ai_msgs").insert({ chat_id: chat.id, role: "model", body: answer.slice(0, 40000), images, secs, model: TIER_NAME[used] || null }).select("id,role,body,images,secs,model,created_at").single(),
          sb.from("ai_chats").update({ updated_at: new Date().toISOString() }).eq("id", chat.id)]);
        if (!unlimited) {
          const c = (cq as any)?.data || { charged: cost, left: balance - cost };
          charged = c.charged; credits = c.left;
        }
        out({ done: true, msg: mm, user_id: um.id, charged, credits, title });
        ctl.close();
      } catch (e) {
        console.error("aiChat", e);
        await fail("ai");
      }
    },
  });
  return new Response(stream, { headers: { ...cors, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const input = await req.json().catch(() => ({}));
    if (input.ai_chat) return await aiChat(req, input);
    // бот пользователя: ответ ИИ, когда готовой команды нет (вызывает база с секретом или приложение собеседника)
    if (input.bot_message) {
      const id = Number(input.bot_message);
      if (input.client) {
        const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
        const { data: au } = await sb.auth.getUser(jwt);
        const { data: mm } = await sb.from("messages").select("sender_id").eq("id", id).maybeSingle();
        if (!au?.user?.id || !mm || mm.sender_id !== au.user.id) return reply({ error: "forbidden" }, 403);
        const job = botAiReply(id).catch((e) => console.error("botAiReply", e));
        // @ts-ignore: EdgeRuntime есть в среде Supabase
        if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) { EdgeRuntime.waitUntil(job); return reply({ queued: true }); }
        return reply({ result: await job });
      }
      const { data: pc } = await sb.rpc("push_server_config");
      if (!pc || req.headers.get("x-hook-secret") !== pc.hook_secret) return reply({ error: "forbidden" }, 403);
      return reply({ result: await botAiReply(id) });
    }
    // помощник конструктора: собрать или изменить бота по описанию (владелец, с доступом к ИИ для ботов)
    if (input.bot_gen) {
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: au } = await sb.auth.getUser(jwt);
      if (!au?.user?.id) return reply({ error: "auth" }, 401);
      const g: any = await botGen(au.user.id, input);
      return reply(g, g.status || 200);
    }
    // сообщение боту @ai из самого приложения (если запрос из базы завис): только своё сообщение
    if (input.message_id && input.client) {
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: au } = await sb.auth.getUser(jwt);
      const { data: mm } = await sb.from("messages").select("sender_id").eq("id", Number(input.message_id)).maybeSingle();
      if (!au?.user?.id || !mm || mm.sender_id !== au.user.id) return reply({ error: "forbidden" }, 403);
      const job = botReply(Number(input.message_id)).catch((e) => console.error("botReply", e));
      // @ts-ignore: EdgeRuntime есть в среде Supabase — ответ продолжает готовиться, даже если приложение закрыли
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) { EdgeRuntime.waitUntil(job); return reply({ queued: true }); }
      return reply({ result: await job });
    }
    // сообщение боту @ai: вызывает база, с секретом
    if (input.message_id) {
      const { data: pc } = await sb.rpc("push_server_config");
      if (!pc || req.headers.get("x-hook-secret") !== pc.hook_secret) return reply({ error: "forbidden" }, 403);
      return reply({ result: await botReply(Number(input.message_id)) });
    }
    // прогрев (каждые несколько минут из базы): функция не «засыпает», список моделей и пропуск зависших уже в памяти
    if (input.warm) {
      const { data: pc } = await sb.rpc("push_server_config");
      if (!pc || req.headers.get("x-hook-secret") !== pc.hook_secret) return reply({ error: "forbidden" }, 403);
      const k = await key();
      if (k) await Promise.all([listAll(k), pickModels(k), botId()]);
      return reply({ warm: true, blocked: blocked.size });
    }
    // самопроверка из базы: с секретом push-функции, без пользователя и без списания кредитов
    if (input.selftest) {
      const { data: pc } = await sb.rpc("push_server_config");
      if (!pc || req.headers.get("x-hook-secret") !== pc.hook_secret) return reply({ error: "forbidden" }, 403);
      if (input.list) {
        const lr = await fetch(GL + "/models?pageSize=300", { headers: { "x-goog-api-key": await key() } });
        const lj = await lr.json().catch(() => ({}));
        return reply({ status: lr.status, models: (lj.models || []).map((x: any) => String(x.name).replace(/^models\//, "") + " [" + (x.supportedGenerationMethods || []).join(",") + "]") });
      }
      // замер: сколько отвечает каждая модель, с выключенным «размышлением» и без
      if (input.probe) {
        const k = await key(); const out: any[] = [];
        for (const m of (await pickModels(k)).slice(0, 5)) for (const think of [true, false]) {
          const t = Date.now();
          const gc: any = { maxOutputTokens: 256, temperature: 0.7 };
          if (think) gc.thinkingConfig = /gemini-2\.5/.test(m) ? { thinkingBudget: 0 } : { thinkingLevel: String(input.level || "minimal") };
          const r = await fetch(`${GL}/models/${m}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": k },
            body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Привет! Как дела? Ответь одним предложением." }] }], generationConfig: gc }) });
          const j = await r.json().catch(() => ({}));
          out.push({ m, think, status: r.status, ms: Date.now() - t, err: r.ok ? "" : JSON.stringify(j).slice(0, 160) });
        }
        return reply(out);
      }
      // проверка уровней Mestario AI: какая модель отвечает на каждом и сколько это занимает (без пользователя и кредитов)
      if (input.tiers) {
        const k = await key(); const res: any[] = [];
        for (const t of TIERS) for (const eff of ["low", "high"]) {
          // как в настоящем чате: гонка моделей; first — когда пришёл первый кусок ответа
          const list = (await tierModels(k, t)).filter((x) => (blocked.get(x.model) || 0) < Date.now()).slice(0, 6);
          const delay = [2500, 4000, 9000, 15000, 25000][Math.max(0, EFFORTS.indexOf(eff))];
          const t0 = Date.now(); let first = 0; const tried: string[] = [];
          const won = await race(list.map((x) => x.model), delay, async (m, sig, mine) => {
            const ts = Date.now();
            const r = await streamContents(k, m, [{ role: "user", parts: [{ text: "Сколько будет 17*23? Ответь только числом." }] }], eff, () => { if (mine() && !first) first = Date.now() - t0; }, sig);
            tried.push(`${m}:${r.status}:${Date.now() - ts}ms`);
            return r;
          }, blockFor);
          res.push({ tier: t, eff, model: won.model, ok: !!won.res.ok, first, ms: Date.now() - t0, text: String(won.res.text || "").slice(0, 40), tried });
        }
        return reply(res);
      }
      // проверка поиска: что решил «диспетчер» и что нашлось
      if (input.search) {
        const q = String(input.search), t = Date.now();
        const plan = await planSearch(q, "");
        const t1 = Date.now();
        const ws = await webSearch(plan ? plan.query : q, plan?.city || input.city);
        return reply({ plan, planMs: t1 - t, searchMs: Date.now() - t1, sources: ws.sources, diag: ws.diag, context: ws.context.slice(0, 1500) });
      }
      // проверка Mestario AI 3.5: ответ DeepSeek и время
      if (input.deepseek) {
        const t = Date.now(); let first = 0;
        const r = await streamDeepSeek([{ role: "user", parts: [{ text: String(input.deepseek) }] }], String(input.effort || "low"), () => { if (!first) first = Date.now() - t; });
        return reply({ model: dsModel(), ok: r.ok, status: r.status, first, ms: Date.now() - t, text: String(r.text || "").slice(0, 600), err: r.err });
      }
      if (input.image) { const im = await makeImage(String(input.image), false, !!input.v2); return reply({ ok: im.ok, model: im.model, status: im.status, mime: im.mime, size: im.bytes?.length, err: im.err, text: im.text }); }
      const r = await ask("Ответь одним словом: работает");
      return reply({ ok: r.ok, model: r.model, vertex: r.vertex, status: r.status, text: r.text, err: r.err, models: models?.slice(0, 5) });
    }

    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    const uid = u?.user?.id;
    if (!uid) return reply({ error: "auth" }, 401);

    const { data: p } = await sb.from("profiles").select("banned_at,deleted_at,is_admin").eq("id", uid).maybeSingle();
    if (!p || p.banned_at || p.deleted_at) return reply({ error: "not allowed" }, 403);

    const question = String(input.question ?? "").trim().slice(0, 1000);
    if (!question) return reply({ error: "empty" }, 400);
    if (!(await key())) return reply({ error: "not configured" }, 503);

    // списываем кредит заранее; если ответа не будет — вернём
    const free = !!p.is_admin;
    const { data: left, error: takeErr } = free ? { data: -1, error: null } : await sb.rpc("ai_take_credit", { p_user: uid });
    if (takeErr) return reply({ error: "db" }, 500);
    if (left === null) return reply({ error: "credits" }, 402);
    const { data: row, error: insErr } = await sb.from("ai_history").insert({ user_id: uid, question }).select("id").single();
    if (insErr) { if (!free) await sb.rpc("ai_refund_credit", { p_user: uid }); return reply({ error: "db" }, 500); }

    const r = await ask(question);
    if (r && r.ok) {
      await sb.from("ai_history").update({ answer: r.text, status: "done" }).eq("id", row.id);
      return reply({ id: row.id, answer: r.text, credits: left });
    }
    console.error("ai failed", r?.model, r?.status, r?.err);
    // ответа нет — кредит возвращается
    await sb.from("ai_history").update({ status: "failed" }).eq("id", row.id);
    if (!free) await sb.rpc("ai_refund_credit", { p_user: uid });
    return reply({ error: r?.status === 429 ? "busy" : "ai" }, 502);
  } catch (e) {
    console.error(e);
    return reply({ error: "server" }, 500);
  }
});
