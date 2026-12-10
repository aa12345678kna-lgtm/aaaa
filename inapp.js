// v9: إذا انفتح ابراهيم ال فارس من داخل تطبيق (تيك توك، انستقرام، سناب…) نطلب يفتحه في المتصفح.
// متصفحات التطبيقات غالباً ما تحفظ الملف الجاهز، لذلك نوصي بفتحه في Safari أو Chrome.
(() => {
  const ua = navigator.userAgent || '';
  const forced = new URLSearchParams(location.search).get('inapp') === '1';
  const apps = [
    [/musical_ly|BytedanceWebview|trill_|TikTok/i, 'تيك توك'],
    [/Instagram/i, 'انستقرام'],
    [/Snapchat/i, 'سناب شات'],
    [/FBAN|FBAV|FB_IAB/i, 'فيسبوك'],
    [/\bTwitter\b/i, 'X'],
    [/LinkedInApp/i, 'لينكدإن'],
  ];
  const app = apps.find(([pattern]) => pattern.test(ua))?.[1] || (forced ? 'تطبيق' : null);
  if (!app) return;

  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const url = location.href.replace(/[?&]inapp=1/, '').replace(/\?$/, '');
  const pathAndQuery = url.replace(/^https?:\/\//, '');

  const box = document.createElement('section');
  box.className = 'inapp';
  box.setAttribute('role', 'alert');
  box.innerHTML = `
    <b>افتح ابراهيم ال فارس في المتصفح</b>
    <span>أنت فاتح الصفحة من داخل ${app}، وهنا غالباً ما ينحفظ الملف الجاهز. اضغط ⋯ أو ↗ فوق، ثم «فتح في المتصفح».</span>
    <div class="inapp-actions">
      ${isIOS ? `<a class="btn primary" href="x-safari-https://${pathAndQuery}">افتح في Safari</a>` : ''}
      ${isAndroid ? `<a class="btn primary" href="intent://${pathAndQuery}#Intent;scheme=https;package=com.android.chrome;end">افتح في Chrome</a>` : ''}
      <button class="btn ghost" type="button">انسخ الرابط</button>
    </div>
    <small dir="ltr"></small>`;
  box.querySelector('small').textContent = url;
  const copy = box.querySelector('button');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); copy.textContent = 'تم النسخ، الصقه في Safari أو Chrome'; }
    catch { copy.textContent = 'اضغط مطولاً على الرابط تحت وانسخه'; }
  });

  const place = () => {
    const header = document.querySelector('.wrap > header');
    if (header) header.after(box); else document.body.prepend(box);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place); else place();
})();
