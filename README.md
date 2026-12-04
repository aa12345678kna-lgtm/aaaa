# Barhoum Video Studio

استوديو فيديو static باللغة العربية يعمل داخل المتصفح، ويعالج الملفات محليًا عبر FFmpeg WebAssembly.

## المحرك

- **FFmpeg:** معالجة الفيديو والصوت وتحويل الصيغ.
- **FFmpeg Worker:** تشغيل المعالجة خارج واجهة المستخدم مع تحديث التقدم.
- **MP4-HEVC:** إخراج MP4 مع الحفاظ على مسار فيديو H.265/HEVC عند توفره في الملف.
- **JavaScript Engine:** تشغيل واجهة الرفع والمعاينة والتحكم والتنزيل.
- **WebAssembly (WASM):** تشغيل FFmpeg داخل المتصفح دون رفع الفيديو إلى خادم.

يتم تحميل إصدار FFmpeg WASM المثبت `0.12.10` من jsDelivr، بينما تبقى واجهة الدمج المحلية داخل `vendor/ffmpeg/`.

## البنية

```text
├── index.html
├── studio/
│   └── index.html
├── studio.js
├── mp4-hevc.js
├── worker.js
├── vendor/ffmpeg/
│   ├── index.js
│   ├── classes.js
│   ├── const.js
│   └── worker.js
└── .github/workflows/pages.yml
```

## التشغيل المحلي

```bash
python3 -m http.server 3000
```

بعدها افتح `/` أو `/studio/`. يحتاج FFmpeg WASM إلى اتصال بالـ CDN عند أول تشغيل لتحميل core وملف WASM، ثم تتم المعالجة محليًا داخل المتصفح.

## النشر

أي دفع إلى الفرع `main` يشغّل `.github/workflows/pages.yml` وينشر الجذر على GitHub Pages.
