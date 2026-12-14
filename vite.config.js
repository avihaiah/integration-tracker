// בנייה למצב קופיילוט: dist/index.html עם קובץ סקריפט אחד וגיליון סגנונות אחד, מתוך public/ כמו שהוא.
// האתר החי (Cloudflare) לא עובר בנייה: הוא מגיש את public/ ישירות, במצב 'cloudflare'.
import { defineConfig } from 'vite';
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const pub = (f) => fileURLToPath(new URL('./public/' + f, import.meta.url));
// מדיניות האבטחה של Managed Runtime, גם בתצוגה המקומית, כדי לגלות כאן כל דבר שהיא תחסום.
export const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'";

export default defineConfig({
  root: 'public',
  publicDir: false,
  base: './',
  plugins: [{
    name: 'copilot-mode',
    // המתג היחיד: config.js נבנה עם MODE = 'copilot'. שאר הקובץ (בחירת האחסון) נשאר כמו שהוא.
    transform(code, id) {
      if (id === pub('config.js')) return code.replace("export const MODE = 'cloudflare';", "export const MODE = 'copilot';");
    },
    // הלוגו מופיע בתוך app.js כמחרוזת, ולכן מעתיקים אותו כמו שהוא.
    closeBundle() { copyFileSync(pub('logo.png'), fileURLToPath(new URL('./dist/logo.png', import.meta.url))); },
  }],
  build: {
    outDir: '../dist', emptyOutDir: true, modulePreload: false, assetsInlineLimit: 0,
    rollupOptions: { output: { inlineDynamicImports: true, entryFileNames: 'assets/app-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } },
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, headers: { 'Content-Security-Policy': CSP } },
});
