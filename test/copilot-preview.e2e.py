# בדיקת קצה של מצב קופיילוט בדפדפן אמיתי, תחת מדיניות האבטחה של Managed Runtime.
# הרצה: npm run build && npx vite preview   (בחלון אחר)   ואז: python3 -I test/copilot-preview.e2e.py [base-url] [screenshots-dir]
# כל בקשה לשרת אחר נחסמת. כל שגיאת קונסול, שגיאת דף או הפרת מדיניות אבטחה נכשלת בסוף.
import sys, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4173/'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
MGR = 'avihaiah@postil.com'
problems, done = [], []

def step(msg):
    done.append(msg); print('✓', msg, flush=True)

def shot(page, name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True); page.screenshot(path=os.path.join(SHOTS, name + '.png'), full_page=True)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1400, 'height': 900}, accept_downloads=True, locale='he-IL')
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(BASE.rstrip('/')) or r.request.url.startswith('blob:') or r.request.url.startswith('data:') else (problems.append('בקשה החוצה: ' + r.request.url), r.abort()))
    page = ctx.new_page()
    page.on('console', lambda m: problems.append(f'console.{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: problems.append('pageerror: ' + str(e)))
    page.add_init_script("document.addEventListener('securitypolicyviolation', e => console.error('CSP violation: ' + e.violatedDirective + ' ' + e.blockedURI))")

    def as_user(email=None, name=None):
        if page.locator('.pvswitch').count():
            page.click('.pvswitch'); page.wait_for_selector('.pvpick')
        if email == MGR and page.locator(f'[data-pv="{MGR}"]').count():
            page.click(f'[data-pv="{MGR}"]')
        elif page.locator(f'[data-pv="{email}"]').count():
            page.click(f'[data-pv="{email}"]')
        else:
            page.fill('#pvnew input[name=email]', email); page.fill('#pvnew input[name=name]', name or ''); page.click('#pvnew button')

    def skip_tour():
        try:
            page.wait_for_selector('[data-tour=skip]', timeout=2500); page.click('[data-tour=skip]'); page.wait_for_timeout(300)
        except Exception:
            pass

    page.goto(BASE)
    page.evaluate('localStorage.clear(); sessionStorage.clear()')
    page.reload()
    page.wait_for_selector('.pvpick')
    shot(page, '01-preview-picker')
    step('מסך בחירת משתמש של התצוגה המקומית נטען')

    # מנהל האינטגרציה נכנס ראשון ונוצר אוטומטית
    as_user(MGR)
    page.wait_for_selector('nav.side')
    skip_tour()
    assert page.locator('.viewbar').count() == 0, 'סרגל "לפעול בתור" לא אמור להופיע'
    assert page.locator('#refresh').count() == 1, 'חסר לחצן רענון'
    me = page.inner_text('.me')
    assert 'צוות היבוא' in me and 'מנהל אינטגרציה' in me, me
    step('מנהל האינטגרציה נוצר בכניסה הראשונה, בגוף צוות היבוא, בלי סרגל מנהל מערכת')

    # משתמשת חדשה נרשמת
    as_user('dana@post.test', 'דנה כהן')
    page.wait_for_selector('#register')
    opts = page.eval_on_selector_all('#register select option', 'os => os.map(o => o.textContent)')
    assert 'הנהלה' not in opts and 'מכירות' not in opts and 'שליחים' in opts, opts
    shot(page, '02-register')
    page.select_option('#register select', 'שליחים')
    page.click('#register button')
    page.wait_for_selector('#recheck')
    assert 'ממתינה לאישור של מנהל האינטגרציה' in page.inner_text('.center')
    shot(page, '03-waiting')
    step('הרשמה עצמית: בחירת גוף (בלי הנהלה ומכירות), והבקשה ממתינה לאישור')

    # המנהל מאשר
    as_user(MGR)
    page.wait_for_selector('nav.side')
    assert page.inner_text('[data-tab=admin] .tabbadge') == '1'
    page.click('[data-tab=admin]')
    page.wait_for_selector('[data-approveuser="dana@post.test"]')
    assert 'ביקש: הרשמה עצמית' in page.inner_text('main')
    roles = page.eval_on_selector_all('#newuser select[name=role] option', 'os => os.map(o => o.value)')
    assert 'manager' not in roles, roles
    shot(page, '04-admin-approve')
    page.click('[data-approveuser="dana@post.test"]')
    page.wait_for_selector('.toast, #toast.show')
    page.wait_for_function("!document.querySelector('[data-approveuser]')")
    step('מנהל האינטגרציה רואה את הבקשה בעמוד הניהול ומאשר אותה')

    # פרויקט חדש, התחלה וסגירה של שלב
    page.click('[data-tab=home]')
    page.click('#quicknew')
    page.fill('.dlg input[name=name]', 'פרויקט תצוגה')
    page.fill('.dlg input[name=start]', '2026-11-01')
    page.click('.dlg .btn.primary')
    page.wait_for_selector('section.task[data-step=a1] [data-act=start]')
    skip_tour()
    page.click('section.task[data-step=a1] [data-act=start]')
    page.wait_for_selector('section.task[data-step=a1] [data-act=finish]')
    page.click('section.task[data-step=a1] [data-act=finish]')
    page.wait_for_function("!document.querySelector('section.task[data-step=a1]')")
    page.click('section.task[data-step=a2] [data-act=start]')
    page.wait_for_function("document.querySelector('#toast').textContent.includes('השלב התחיל')")
    page.click('[data-tab=log]')
    log = page.inner_text('main')
    assert 'השלב הסתיים' in log and 'הכדור עבר אל שליחים' in log, log[:400]
    shot(page, '05-project-log')
    step('פרויקט נפתח, שלב התחיל ונסגר, והיומן נרשם')

    # קובץ: צירוף והורדה
    page.click('[data-tab=all]')
    page.set_input_files('[data-files=projlog] input[data-upload]', files=[{'name': 'סיכום.txt', 'mimeType': 'text/plain', 'buffer': 'שלום'.encode()}])
    page.wait_for_selector('[data-files=projlog] a[href^="/api/files/"]')
    with page.expect_download() as d:
        page.click('[data-files=projlog] a[href^="/api/files/"]')
    dl = d.value
    data = open(dl.path(), 'rb').read()
    assert dl.suggested_filename == 'סיכום.txt' and data == 'שלום'.encode(), (dl.suggested_filename, data)
    step('קובץ צורף והורד, בשם ובתוכן הנכונים')

    # דנה מעבירה את הכדור הלאה
    as_user('dana@post.test')
    page.wait_for_selector('nav.side')
    skip_tour()
    page.click('[data-tab=home]')
    page.click('.ptile[data-open]')
    page.wait_for_selector('section.task[data-step=a2] [data-act=pass]')
    page.click('section.task[data-step=a2] [data-act=pass]')
    page.wait_for_function("document.querySelector('#toast').textContent.includes('הכדור עבר')")
    assert page.locator('#refresh').count() == 1
    page.click('#refresh')
    page.wait_for_function("document.querySelector('#toast').textContent.includes('הנתונים עודכנו')")
    assert page.locator('[data-tab=admin]').count() == 0
    assert page.locator('[data-hometab=mgmt]').count() == 0
    step('חברת צוות מעבירה את הכדור בשלב שלה, רענון ידני עובד, ואין לה ניהול או דשבורד')

    # דשבורד הנהלה ולקוח חדש
    as_user(MGR)
    page.wait_for_selector('nav.side')
    page.click('[data-tab=home]')
    page.click('[data-hometab=mgmt]')
    page.wait_for_selector('#newlead')
    page.click('#newlead')
    page.fill('.dlg input[name=name]', 'לקוח לדוגמה')
    page.fill('.dlg input[name=volm_min]', '1000')
    page.fill('.dlg input[name=volm_max]', '2000')
    page.fill('.dlg input[name=revenue]', '50000')
    page.click('.dlg .btn.primary')
    page.wait_for_selector('.crow button.cname:has-text("לקוח לדוגמה")')
    shot(page, '06-dashboard')
    step('דשבורד ההנהלה נפתח ולקוח חדש נוסף')

    # שמירה בין טעינות
    page.reload()
    page.wait_for_selector('nav.side')
    page.click('[data-tab=home]')
    page.click('[data-hometab=tiles]')
    page.wait_for_selector('.ptile:has-text("פרויקט תצוגה")')
    assert 'לקוח לדוגמה' in page.evaluate("localStorage.getItem('it.preview.data')")
    step('אחרי טעינה מחדש של הדף הנתונים נשארים')

    b.close()

if problems:
    print('\nבעיות:'); [print(' -', x) for x in problems]; sys.exit(1)
print(f'\nכל {len(done)} הבדיקות עברו, בלי שגיאות קונסול ובלי הפרות של מדיניות האבטחה.')
