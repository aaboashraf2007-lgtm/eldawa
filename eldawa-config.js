/* الدوا — إعدادات الربط بالسيرفر (Firebase)
   =========================================
   مشروع Firebase بتاع الدوا لوحده، منفصل خالص عن مشروع الحضور.
   - لو مسحت projectId (خليته "") التطبيق بيشتغل "محلي": البيانات بتتخزن في المتصفح
     على نفس الجهاز بس — مناسبة للتجربة السريعة، مش لعرض على موبايلين.
   - الحسابات (تسجيل الدخول) بتحتاج السيرفر، فمش شغالة في الوضع المحلي.
   - ?emu=1 على localhost بيوصّل بمحاكي Firebase المحلي (للتجربة بدون إنترنت). */
window.ELDAWA_CONFIG = {
  apiKey: "AIzaSyCQL6OpRcL91WsYTpq8NKoFQBAfqVZ8_L0",
  authDomain: "eldawa-a8967.firebaseapp.com",
  projectId: "eldawa-a8967",
  storageBucket: "eldawa-a8967.firebasestorage.app",
  messagingSenderId: "238761580868",
  appId: "1:238761580868:web:5d0b0dac208431fd22df11",
  emu: false
};
/* ?local=1 يخلّي التطبيق يشتغل من غير Firebase خالص */
if (typeof location !== 'undefined' && /[?&]local=1/.test(location.search)) {
  window.ELDAWA_CONFIG.projectId = "";
}
if (typeof location !== 'undefined' && /[?&]emu=1/.test(location.search) &&
    /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  window.ELDAWA_CONFIG.emu = true;
}
