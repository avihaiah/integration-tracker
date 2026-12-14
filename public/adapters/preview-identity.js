// תצוגה מקומית: במקום כניסה של Microsoft, בוחרים בתור מי להיכנס. הבחירה נשמרת עד סגירת הלשונית.
// במצב SharePoint הקובץ הזה לא בשימוש, והזהות מגיעה מ-identity.js.
const KEY = 'it.preview.who';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function switchButton() {
  const b = document.createElement('button');
  b.className = 'btn small pvswitch'; b.type = 'button'; b.textContent = 'תצוגה מקומית: החלפת משתמש';
  b.addEventListener('click', () => { sessionStorage.removeItem(KEY); location.reload(); });
  document.body.appendChild(b);
}

export function pickPreviewUser(root, pv, { managerEmail }) {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* ערך שמור פגום: מתחילים בלי משתמש שמור */ }
  if (saved?.email) { switchButton(); return Promise.resolve(saved); }
  return new Promise((resolve) => {
    const choose = (who) => { sessionStorage.setItem(KEY, JSON.stringify(who)); root.innerHTML = ''; switchButton(); resolve(who); };
    const draw = (msg = '') => {
      const users = pv.users().sort((a, b) => (a.email === managerEmail ? -1 : b.email === managerEmail ? 1 : (a.body + a.email).localeCompare(b.body + b.email, 'he')));
      const hasMgr = users.some((u) => u.email === managerEmail);
      root.innerHTML = `<div class="center pvpick"><h1>מעקב אינטגרציה</h1>
        <p><b>תצוגה מקומית.</b> הנתונים נשמרים רק בדפדפן הזה. בחרו בתור מי להיכנס.</p>
        <div class="pvusers">${hasMgr ? '' : `<button class="btn primary" data-pv="${esc(managerEmail)}">מנהל האינטגרציה <span class="when">${esc(managerEmail)}</span></button>`}
          ${users.map((u) => `<button class="btn ${u.email === managerEmail ? 'primary' : ''}" data-pv="${esc(u.email)}" data-pvname="${esc(u.name || '')}">${esc(u.name || u.email)} <span class="when">${esc(u.body)}${u.pending ? ' · ממתין לאישור' : ''}</span></button>`).join('')}</div>
        <form class="inline" id="pvnew"><label>כתובת אחרת<input type="email" name="email" required dir="ltr"></label><label>שם<input type="text" name="name"></label><button class="btn">כניסה</button></form>
        <p class="when">כתובת שעוד לא רשומה מגיעה למסך ההרשמה.</p>
        <div class="pvtools"><label class="btn small">טעינת קובץ ייצוא<input type="file" hidden accept=".json,application/json" id="pvload"></label><button class="btn small" type="button" id="pvreset">מחיקת הנתונים המקומיים</button></div>
        ${msg ? `<p class="when">${esc(msg)}</p>` : ''}</div>`;
      root.querySelectorAll('[data-pv]').forEach((b) => b.addEventListener('click', () => choose({ email: b.dataset.pv, name: b.dataset.pvname || null })));
      root.querySelector('#pvnew').addEventListener('submit', (e) => { e.preventDefault(); const f = new FormData(e.target); choose({ email: String(f.get('email')).trim().toLowerCase(), name: String(f.get('name') || '').trim() || null }); });
      root.querySelector('#pvreset').addEventListener('click', () => { pv.reset(); draw('הנתונים המקומיים נמחקו.'); });
      root.querySelector('#pvload').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { pv.loadExport(JSON.parse(await f.text())); draw('הקובץ נטען.'); } catch (err) { draw(err.message || 'הקובץ לא נטען'); }
      });
    };
    draw();
  });
}
