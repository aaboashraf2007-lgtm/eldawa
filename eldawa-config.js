/* الدوا — إعدادات الربط بالسيرفر (Firebase)
   =========================================
   - سيبها زي ما هي لو هتشتغل على Firebase (المشروع اللي فيه مشروع الحضور).
   - لو مسحت projectId (خليته "") التطبيق بيشتغل "محلي": البيانات بتتخزن في المتصفح
     على نفس الجهاز بس — مناسبة للتجربة السريعة، مش لعرض على موبايلين.
   - ?emu=1 على localhost بيوصّل بمحاكي Firebase المحلي (للتجربة بدون إنترنت). */
window.ELDAWA_CONFIG = {
  apiKey: "AIzaSyC3Z__GSRpsWpjCnq4bi3CtEx7CoO0S9zk",
  authDomain: "attendance-test-d1df0.firebaseapp.com",
  projectId: "attendance-test-d1df0",
  appId: "1:760128691196:web:2e8eae1ff33b6c5d9f7079",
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
