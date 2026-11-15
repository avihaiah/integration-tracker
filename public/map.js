// מפת הנתיב, תצוגת ציר זמן: מסלול לכל גוף, ימים קלנדריים מימין לשמאל.
// גרסה נקייה (15.11.2026): שם קצר ליד הפס, קווי תלות ותכנון מקורי רק לפי בחירה, משימות מקבילות מקופלות.
import { STEPS, PAR, CUSTOMER, PHASES, def } from '/shared/model.js';
import { schedule, isWorkday, endAfter, nextWorkday, eff, canStart, zone, elapsed } from '/shared/calc.js';

const DOW = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
const DAY = 86400000, LH = 44, HEAD = 128;
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// שער 2: המאשר עוד לא ידוע, ברירת המחדל היא מנהל האינטגרציה, ולכן הוא במסלול של צוות היבוא.
const laneOf = (s) => s.body || 'צוות היבוא';
const maxD = (...a) => a.filter(Boolean).sort().pop();
const dm = (d) => `${Number(d.slice(8))}.${Number(d.slice(5, 7))}`;
const CHECK = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// מתי כל משימה מקבילה מתוכננת, לפי הבייסליין.
function parRange(p, R, project, holidays) {
  const first = nextWorkday(project.start, holidays, true), close = R.g3.end;
  if (p.id === 'p1') return [first, endAfter(first, 2, holidays)];
  if (p.id === 'p2') return [first, close];
  if (p.id === 'p3' || p.id === 'p4') return [R.b1.start, close];
  if (p.id === 'p5') return [R.c2.start, close];
  const s = nextWorkday(R.e1.end, holidays);
  return [s, endAfter(s, 5, holidays)];
}

// מיקום תוויות במסלול אחד: אחרי הפס אם יש מקום, אחרת לפניו, אחרת מקוצר, ואם אין מקום בכלל בלי תווית (השם המלא בריחוף ובלחיצה).
// כל המידות נמדדות מהקצה הימני של הציר.
function placeLabels(items, W) {
  const taken = items.map((it) => [it.a, it.b]);
  const free = (lo, hi, self) => lo >= 0 && hi <= W && taken.every((t, i) => i === self || hi < t[0] - 3 || lo > t[1] + 3);
  items.forEach((it, i) => {
    const w = it.text.length * (it.bold ? 7 : 6.4) + 6;
    const after = [it.b + 6, it.b + 6 + w], before = [it.a - 6 - w, it.a - 6];
    if (free(after[0], after[1], i)) { it.pos = `right:${after[0]}px`; taken.push(after); return; }
    if (free(before[0], before[1], i)) { it.pos = `left:${W - before[1]}px`; taken.push(before); return; }
    const nextStart = Math.min(W, ...taken.filter((t, j) => j !== i && t[0] > it.b).map((t) => t[0])), room = nextStart - after[0] - 4;
    if (room >= 36) { it.pos = `right:${after[0]}px;max-width:${Math.floor(room)}px`; taken.push([after[0], after[0] + room]); }
  });
}

// o: { deps, base, par, phases } . phases הוא מצב חמשת שלבי־העל (done / cur / todo).
export function mapTime(project, st, holidays, today, o = {}) {
  const R = schedule(project, st, holidays, 'opt', today);
  const PL = schedule(project, {}, holidays, 'opt', project.start); // התכנון המקורי
  const pars = PAR.map((p) => ({ p, r: parRange(p, R, project, holidays) }));
  const d0 = ms(project.start) - DAY;
  const dEnd = ms(maxD(R.g3.end, PL.g3.end, today, ...(o.par ? pars.map((x) => x.r[1]) : []))) + 4 * DAY;
  const N = Math.round((dEnd - d0) / DAY) + 1;
  // הציר מתכווץ לרוחב המסך, כך שרואים את כל הפרויקט בלי לגלול. רק בפרויקט ארוך מאוד (פחות מ-5 פיקסלים ליום) נשארת גלילה.
  const PPD = Math.max(5, Math.min(44, Math.floor(((o.width || 1010) / N) * 100) / 100)), W = Math.round(N * PPD);
  const col = (d) => Math.round((ms(d) - d0) / DAY);
  const span = (a, b) => [col(a) * PPD + 2, (col(b) + 1) * PPD - 2]; // [תחילה, סוף] מימין

  const first = {};
  for (const s of STEPS) { const l = laneOf(s), d = R[s.id].start; if (!first[l] || d < first[l]) first[l] = d; }
  const lanes = Object.keys(first).filter((l) => l !== CUSTOMER).sort((x, y) => (first[x] < first[y] ? -1 : first[x] > first[y] ? 1 : 0)); // אין מסלול ללקוח: הוא לא שחקן במערכת

  const byLane = Object.fromEntries(lanes.map((l) => [l, []])), pos = {};
  for (const s0 of STEPS) {
    const cur = st[s0.id] || {}, s = eff(s0, cur), r = R[s.id], lane = laneOf(s0), status = cur.status || 'todo';
    const edited = cur.plan_min != null || cur.plan_max != null || !!cur.plan_start;
    // שלב של אפס ימים שתלוי בשער בלבד (סיסמאות הטסט) נעשה באותו יום: הוא מצטרף לתווית השער ולא מקבל סימן משלו.
    const gateDep = s0.side !== 'gate' && r.len === 0 && s0.deps.length === 1 && def(s0.deps[0]).side === 'gate' ? s0.deps[0] : null;
    if (gateDep && pos[gateDep]) { const g = byLane[laneOf(def(gateDep))].find((x) => x.s.id === gateDep); if (g) g.text += ` ו${s0.short || s0.name}`; pos[s0.id] = pos[gateDep]; continue; }
    const it = { s: s0, r, text: (s0.short || s0.name) + (edited ? ' ✎' : ''), cls: '', html: '' };
    if (s0.side === 'gate') {
      const x = (col(r.end) + 1) * PPD;
      it.a = x - 10; it.b = x + 10; it.bold = true; it.cls = 'gate';
      it.html = `<button class="tg ${cur.approved_at ? 'on' : ''}" data-map="${s0.id}" title="${esc(s0.name)}" aria-label="${esc(s0.name)}" style="right:${x - 8}px"></button>`;
    } else {
      const cust = s0.side === 'cust', ready = status === 'todo' && canStart(s0, st);
      const state = status === 'done' ? 'dn' : status === 'doing' ? 'cu' : ready ? 'rd' : 'fu';
      if (r.len === 0) { it.a = col(r.start) * PPD; it.b = it.a + 6; }
      else [it.a, it.b] = span(r.start, r.end);
      const w = it.b - it.a, segs = [];
      if (r.len > 0 && status !== 'todo') {
        // מעבר למינימום: כתום בתוך המרווח, כהה מעבר למקסימום (החלטה A-5).
        const okEnd = endAfter(r.start, Math.min(r.len, Math.max(s.min, 1)), holidays), maxEnd = s.max == null ? r.end : endAfter(r.start, Math.max(s.max, 1), holidays);
        const seg = (from, to, c) => { const [a, b] = span(from, to); segs.push(`<i class="${c}" style="right:${a - it.a}px;width:${b - a}px"></i>`); };
        if (r.end > okEnd && maxEnd > okEnd) seg(nextWorkday(okEnd, holidays), r.end < maxEnd ? r.end : maxEnd, 'sb');
        if (r.end > maxEnd) seg(nextWorkday(maxEnd, holidays), r.end, 'so');
      }
      if (status === 'doing') { const z = zone(s, elapsed(cur, holidays, today)); it.bold = true; if (z === 'over') { it.text += ' · חורג'; it.cls = 'over'; } else if (z === 'buf') { it.text += ' · במרווח'; it.cls = 'buf'; } }
      else if (ready) { it.text += ' · מחכה להתחלה'; it.bold = true; it.cls = 'buf'; }
      const pl = PL[s0.id];
      const base = o.base && pl.len > 0 ? (() => { const [a, b] = span(pl.start, pl.end); return `<i class="tbase" style="right:${a}px;width:${b - a}px"></i>`; })() : '';
      it.html = `${base}<button class="tb ${cust ? 'k' : ''} ${state}" data-map="${s0.id}" title="${esc(s0.name)} · ${r.len} ימי עבודה" aria-label="${esc(s0.name)}" style="right:${it.a}px;width:${w}px">${segs.join('')}${status === 'done' && w >= 20 ? CHECK : ''}</button>`;
    }
    pos[s0.id] = { a: it.a, b: it.b, y: lanes.indexOf(lane) * LH + LH / 2 };
    byLane[lane].push(it);
  }

  // שלבי־העל מעל הציר
  let prev = -1; const bands = [], seps = [];
  PHASES.forEach((name, i) => {
    const list = STEPS.filter((x) => x.phase === i), from = Math.max(col(list.map((x) => R[x.id].start).sort()[0]), prev + 1), to = col(list.map((x) => R[x.id].end).sort().pop());
    if (from > to) return;
    prev = to; const state = o.phases?.[i]?.state || 'todo', w = Math.max((to - from + 1) * PPD - 3, i === PHASES.length - 1 ? 60 : 0);
    bands.push(`<span class="tph ${state}" title="${name}" style="right:${from * PPD + 1}px;width:${w}px">${name}${state === 'cur' && w > 120 ? ' · עכשיו' : ''}</span>`);
    if (bands.length > 1) seps.push(`<i class="tsep" style="right:${from * PPD}px"></i>`);
  });

  // ציר התאריכים וההצללות
  const tc = ms(today) >= d0 && ms(today) <= dEnd ? col(today) : -1, axis = [], shade = [];
  let last = -9;
  for (let c = 0; c < N; c++) {
    const d = iso(d0 + c * DAY), dow = new Date(ms(d)).getUTCDay();
    if (!isWorkday(d, holidays)) shade.push(`<i class="twe" style="right:${c * PPD}px;width:${PPD}px"></i>`);
    if (c === tc) continue;
    if ((dow === 0 || c === 1 || Number(d.slice(8)) === 1) && (c - last) * PPD >= 60 && (tc < 0 || Math.abs(c - tc) * PPD >= 78)) { axis.push(`<span class="tax" style="right:${c * PPD + 2}px">${DOW[dow]}׳ ${dm(d)}</span>`); last = c; }
  }
  if (tc >= 0) axis.push(`<span class="tax now" style="right:${Math.max(0, tc * PPD - 14)}px">היום ${dm(today)}</span>`);

  let depsSvg = '';
  if (o.deps) {
    const H = lanes.length * LH, paths = [];
    for (const s of STEPS.filter((x) => x.side !== 'gate')) {
      for (const d of s.deps.flatMap((x) => (def(x).side === 'gate' ? def(x).deps : [x]))) {
        const x1 = W - pos[d].b - 1, y1 = pos[d].y, x2 = W - pos[s.id].a + 1, y2 = pos[s.id].y;
        paths.push(`<path d="M${x1} ${y1} H${(x1 + x2) / 2} V${y2} H${x2}"/>`);
      }
    }
    depsSvg = `<svg class="tdeps" aria-hidden="true" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none" stroke="#201e1d" stroke-opacity=".35" stroke-width="1.3">${paths.join('')}</svg>`;
  }

  const laneHtml = lanes.map((l) => {
    const items = byLane[l]; placeLabels(items, W);
    return `<div class="tl lane ${l === CUSTOMER ? 'cust' : ''}"><div class="tnm">${l === CUSTOMER ? 'הלקוח' : esc(l)}</div><div class="ttr" style="width:${W}px">${items.map((it) => it.html + (it.pos ? `<span class="tlb ${it.cls} ${it.bold ? 'b' : ''}" style="${it.pos}">${esc(it.text)}</span>` : '')).join('')}</div></div>`;
  }).join('');

  // משימות מקבילות: מקופלות לשורה אחת, נפתחות בלחיצה.
  const pst = (p) => st[p.id]?.status || 'todo', cnt = (k) => PAR.filter((p) => pst(p) === k).length;
  const parSum = [cnt('doing') ? `${cnt('doing')} פתוחות` : '', cnt('todo') ? `${cnt('todo')} עוד לא התחילו` : '', cnt('done') ? `${cnt('done')} הושלמו` : ''].filter(Boolean).join(', ');
  const parRows = !o.par ? '' : pars.map(({ p, r }) => {
    const [a, b] = span(r[0], r[1]), state = pst(p) === 'done' ? 'dn' : pst(p) === 'doing' ? 'cu' : 'fu';
    const it = [{ a, b, text: p.name + (p.tag ? ` (${p.tag})` : '') }]; placeLabels(it, W);
    return `<div class="tl lane par"><div class="tnm">${esc(p.body)}</div><div class="ttr" style="width:${W}px"><button class="tb thin ${state}" data-map="${p.id}" title="${esc(p.name)}" aria-label="${esc(p.name)}" style="right:${a}px;width:${b - a}px"></button><span class="tlb" style="${it[0].pos || `right:${a + 6}px;top:22px`}">${esc(it[0].text)}</span></div></div>`;
  }).join('');

  return `<div class="tmap" style="min-width:${W + HEAD}px">
    <div class="tl"><div class="tnm"></div><div class="ttr" style="width:${W}px;height:30px">${bands.join('')}</div></div>
    <div class="tl"><div class="tnm"></div><div class="ttr" style="width:${W}px;height:28px">${axis.join('')}</div></div>
    <div class="tbody"><div class="tov" style="width:${W}px" aria-hidden="true">${shade.join('')}${seps.join('')}${tc >= 0 ? `<i class="tnow" style="right:${tc * PPD + PPD / 2 - 1}px"></i>` : ''}</div>${depsSvg ? `<div class="tov" style="width:${W}px">${depsSvg}</div>` : ''}<div class="tlanes">${laneHtml}</div></div>
    <div class="tl parhead"><button class="parbtn" data-mappar aria-expanded="${!!o.par}"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>משימות מקבילות (${PAR.length})</button><span class="when">${parSum}${o.par ? '' : '. נפתח בלחיצה.'}</span></div>
    ${parRows ? `<div class="tbody"><div class="tov" style="width:${W}px" aria-hidden="true">${shade.join('')}${tc >= 0 ? `<i class="tnow" style="right:${tc * PPD + PPD / 2 - 1}px"></i>` : ''}</div><div class="tlanes">${parRows}</div></div>` : ''}
  </div>`;
}
