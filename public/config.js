// מצב ההפעלה, במקום אחד.
// 'cloudflare': האתר החי. הממשק מדבר עם השרת (src/index.js) דרך /api.
// 'copilot': אין שרת. הלוגיקה (core/api.js) רצה בדפדפן, מול האחסון שנבחר כאן. `npm run build` בונה את המצב הזה.
export const MODE = 'cloudflare';

export const COPILOT = {
  // 'preview': אחסון מקומי בדפדפן, עם בחירת משתמש, לתצוגה ולבדיקה בלי SharePoint.
  // 'sharepoint': רשימות SharePoint דרך שירותי החיבור (adapters/sharepoint-store.js).
  store: 'preview',
  // מנהל האינטגרציה היחיד. נוצר בכניסה הראשונה שלו, בגוף צוות היבוא.
  managerEmail: 'avihaiah@postil.com',
};
