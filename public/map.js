// מפת הנתיב: מסלולים לפי גוף, ציר ימים קלנדריים מימין לשמאל. לפי התצוגה של כלי המעקב הקודם.
import { STEPS, PAR, CUSTOMER, def } from '/shared/model.js';
import { schedule, isWorkday, endAfter, nextWorkday, eff } from '/shared/calc.js';

const LANES = [CUSTOMER, 'צוות היבוא', 'סחר מקוון', 'שרשרת אספקה', 'שליחים', 'מיון נפחי', 'תבל', 'רשום', 'פוקוס', 'דיגיטל', 'מרכז מיון', 'כספים', 'BI', 'אבטחת מידע'];
const C = { us: '#0e9f6e', cust: '#2f7cf6', bad: '#d93025', buf: '#f59e0b', flex: '#a855f7', par: '#94a0b4', gate: '#ec3013', today: '#ec3013', ink: '#201e1d', muted: '#77716f', faint: '#b5afad', line: '#eae7e7', line2: '#d7d3d3', lane: '#faf9f9', surf: '#ffffff' };
const DOW = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
const DAY = 86400000;
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const laneOf = (s) => (s.id === 'g2' ? 'פוקוס' : s.body);
const maxD = (...a) => a.filter(Boolean).sort().pop();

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

export function mapSvg(project, st, holidays, today) {
  const R = schedule(project, st, holidays, 'opt', today);
  const PL = schedule(project, {}, holidays, 'opt', project.start); // התכנון המקורי
  const pars = PAR.map((p) => ({ p, r: parRange(p, R, project, holidays) }));
  const d0 = ms(project.start) - DAY;
  const dEnd = ms(maxD(R.g3.end, PL.g3.end, today, ...pars.map((x) => x.r[1]))) + 2 * DAY;
  const N = Math.round((dEnd - d0) / DAY) + 1;
  const HEAD = 130, PPD = Math.max(16, Math.min(40, 1180 / N)), LH = 56, TOP = 46, W = HEAD + N * PPD + 16, body = LANES.length * LH, H = TOP + body + 26;
  const col = (d) => Math.round((ms(d) - d0) / DAY), XR = (c) => W - HEAD - c * PPD, XL = (c) => XR(c) - PPD;
  const Y = (l) => TOP + LANES.indexOf(l) * LH;
  const bar = (a, b) => [XL(col(b)) + 2, Math.max(3, XR(col(a)) - XL(col(b)) - 4)];
  const o = [], labels = [], veil = [];
  const T = (x, y, text, a = {}) => `<text x="${x}" y="${y}" ${Object.entries({ 'font-size': 12, fill: C.ink, ...a }).map(([k, v]) => `${k}="${v}"`).join(' ')}>${esc(text)}</text>`;

  LANES.forEach((l, i) => { o.push(`<rect x="0" y="${TOP + i * LH}" width="${W}" height="${LH}" fill="${i % 2 ? C.surf : C.lane}"/>`, T(W - 10, TOP + i * LH + LH / 2 + 5, l, { 'font-size': 13, 'font-weight': 700 })); });
  for (let c = 0; c < N; c++) {
    const d = iso(d0 + c * DAY), w = isWorkday(d, holidays), cx = (XR(c) + XL(c)) / 2, dow = new Date(ms(d)).getUTCDay(), hol = holidays.includes(d), dd = Number(d.slice(8));
    if (!w) { o.push(`<rect x="${XL(c)}" y="${TOP}" width="${PPD}" height="${body}" fill="${C.line2}" fill-opacity=".32"/>`); veil.push(c); }
    if (PPD >= 17 || dow === 0) o.push(T(cx, 17, hol ? 'חג' : DOW[dow], { 'text-anchor': 'middle', 'font-size': 11, fill: w ? C.muted : C.faint, 'font-weight': hol ? 700 : 400 }));
    if (dow === 0 || c === 0 || dd === 1) o.push(T(cx, 35, `${dd}.${Number(d.slice(5, 7))}`, { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, direction: 'ltr' }));
    else if (PPD >= 24) o.push(T(cx, 35, String(dd), { 'text-anchor': 'middle', 'font-size': 10.5, fill: w ? C.muted : C.faint }));
    o.push(`<line x1="${XL(c)}" x2="${XL(c)}" y1="${TOP}" y2="${TOP + body}" stroke="${C.line}" stroke-opacity="${dow === 6 ? 1 : 0.45}"/>`);
  }
  o.push(`<line x1="${W - HEAD}" x2="${W - HEAD}" y1="${TOP}" y2="${TOP + body}" stroke="${C.line2}"/>`);

  // משימות מקבילות: פסים דקים
  const track = {};
  for (const { p, r } of pars) {
    const t = (track[p.body] = (track[p.body] || 0) + 1) > 1 || STEPS.some((s) => laneOf(s) === p.body) ? 1 : 0;
    const y = Y(p.body) + (t ? 40 : 12), [x, w] = bar(r[0], r[1]), done = st[p.id]?.status === 'done';
    o.push(`<g data-map="${p.id}" style="cursor:pointer"><title>${esc(p.name)}</title><rect x="${x}" y="${y}" width="${w}" height="7" rx="3.5" fill="${p.tag === 'גמיש' ? C.flex : C.par}" fill-opacity="${done ? 1 : 0.6}"/></g>`);
    labels.push(T(x + w - 3, y + (t ? 19 : -3), p.name + (done ? ' ✓' : ''), { 'font-size': 11.5, fill: C.muted }));
  }

  // קווי תלות (שער מדולג: מחברים ישר לשלבים שלפניו)
  const conn = [];
  for (const s of STEPS.filter((x) => x.side !== 'gate')) {
    const deps = s.deps.flatMap((d) => (def(d).side === 'gate' ? def(d).deps : [d]));
    for (const d of deps) {
      const a = R[d], b = R[s.id];
      const x1 = XL(col(a.end)) + 1, y1 = Y(laneOf(def(d))) + 29, x2 = XR(col(b.start)) - 1, y2 = Y(laneOf(s)) + 29;
      conn.push(`<path d="M${x1} ${y1} H${(x1 + x2) / 2} V${y2} H${x2}"/>`);
    }
  }
  o.push(`<g fill="none" stroke="${C.ink}" stroke-opacity=".28" stroke-width="1.3">${conn.join('')}</g>`);

  // שלבים ושערים
  const occ = {};
  const place = (lane, right, w) => {
    const q = (occ[lane] = occ[lane] || { a: [], b: [] }), left = right - w, free = (arr) => arr.every(([l, r]) => right < l - 6 || left > r + 6);
    if (free(q.a)) { q.a.push([left, right]); return 'a'; }
    if (free(q.b)) { q.b.push([left, right]); return 'b'; }
    q.a.push([left, right]); return 'a';
  };
  for (const s0 of STEPS) {
    const cur = st[s0.id] || {}, s = eff(s0, cur), r = R[s.id], lane = laneOf(s);
    const edited = cur.plan_min != null || cur.plan_max != null || !!cur.plan_start;
    if (s.side === 'gate') {
      const x = XL(col(r.end)), y = Y(lane) + 29;
      o.push(`<g data-map="${s.id}" style="cursor:pointer"><title>${esc(s.name)}</title><rect x="${x - 8}" y="${y - 8}" width="16" height="16" transform="rotate(45 ${x} ${y})" fill="${cur.approved_at ? C.gate : C.surf}" stroke="${C.gate}" stroke-width="2"/></g>`);
      continue;
    }
    const status = cur.status || 'todo', y = Y(lane) + 20, hh = 18, base = s.side === 'cust' ? C.cust : C.us, pl = PL[s.id], g = [];
    if (pl.len > 0) { const [px, pw] = bar(pl.start, pl.end); g.push(`<rect x="${px + 1}" y="${y + hh + 4}" width="${Math.max(3, pw - 2)}" height="3" rx="1.5" fill="${C.muted}" fill-opacity=".55"/>`); }
    let right;
    if (r.len === 0) { right = XR(col(r.start)); g.push(`<rect x="${right - 5}" y="${y}" width="5" height="${hh}" rx="2" fill="${base}" fill-opacity="${status === 'done' ? 1 : 0.6}"/>`); }
    else {
      const op = status === 'todo' ? 0.55 : 1, okEnd = endAfter(r.start, Math.min(r.len, Math.max(s.min, 1)), holidays);
      const [x1, w1] = bar(r.start, okEnd); right = x1 + w1;
      g.push(`<rect x="${x1}" y="${y}" width="${w1}" height="${hh}" rx="5" fill="${base}" fill-opacity="${op}"/>`);
      // מעבר למינימום: כתום בתוך המרווח, אדום מעבר למקסימום.
      const maxEnd = s.max == null ? r.end : endAfter(r.start, Math.max(s.max, 1), holidays);
      const seg = (from, to, fill) => { const [x2, w2] = bar(from, to); g.push(`<rect x="${x2}" y="${y}" width="${w2}" height="${hh}" rx="5" fill="${fill}" fill-opacity="${status === 'todo' ? 0.6 : 1}"/>`); };
      if (r.end > okEnd && maxEnd > okEnd) seg(nextWorkday(okEnd, holidays), r.end < maxEnd ? r.end : maxEnd, C.buf);
      if (r.end > maxEnd) seg(nextWorkday(maxEnd, holidays), r.end, C.bad);
      if (status === 'doing') { const [x3, w3] = bar(r.start, r.end); g.push(`<rect x="${x3 - 1}" y="${y - 1}" width="${w3 + 2}" height="${hh + 2}" rx="6" fill="none" stroke="${C.ink}" stroke-width="1.6"/>`); }
    }
    o.push(`<g data-map="${s.id}" style="cursor:pointer"><title>${esc(s.name)} · ${r.len} ימי עבודה</title>${g.join('')}</g>`);
    const lb = s.name + (status === 'done' ? ' ✓' : '') + (edited ? ' ✎' : ''), pos = place(lane, right, lb.length * 6.6 + 6);
    labels.push(T(right - 2, pos === 'a' ? y - 4 : y + hh + 19, lb, { 'font-weight': 700, 'paint-order': 'stroke', stroke: LANES.indexOf(lane) % 2 ? C.surf : C.lane, 'stroke-width': 3 }));
  }
  for (const c of veil) o.push(`<rect x="${XL(c)}" y="${TOP}" width="${PPD}" height="${body}" fill="${C.surf}" fill-opacity=".5" pointer-events="none"/>`);
  o.push(...labels);
  if (ms(today) >= d0 && ms(today) <= dEnd) {
    const c = col(today), x = (XR(c) + XL(c)) / 2;
    o.push(`<line x1="${x}" x2="${x}" y1="${TOP - 4}" y2="${TOP + body}" stroke="${C.today}" stroke-width="2" stroke-dasharray="5 4"/>`, T(x - 5, TOP + body + 16, 'היום', { 'font-weight': 700, fill: C.today }));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" direction="rtl" style="font-family:Assistant,Arial,sans-serif" role="img" aria-label="מפת הנתיב">${o.join('')}</svg>`;
}

export const MAP_LEGEND = [['בצד שלנו', C.us], ['בצד הלקוח', C.cust], ['בתוך המרווח', C.buf], ['מעבר למקסימום', C.bad], ['גמיש', C.flex], ['מקביל', C.par], ['תכנון מקורי', C.muted]];
