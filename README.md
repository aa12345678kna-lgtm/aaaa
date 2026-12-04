# Barhoum Video Studio

استوديو فيديو static باللغة العربية يعمل داخل المتصفح، مع إبقاء ملفات المستخدم محلية قدر الإمكان.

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

يمكن تشغيله مباشرة عبر أي خادم static، مثل:

```bash
python3 -m http.server 3000
```

بعدها افتح `/` أو `/studio/`.

## ملاحظة التصدير

يختار الاستوديو صيغة التسجيل التي يدعمها المتصفح. عند عدم توفر HEVC/MP4 يستخدم WebM محليًا. وحدات `vendor/ffmpeg` موضوعة كبنية توافق قابلة لاستبدالها بمحرك WASM كامل لاحقًا.

## النشر

أي دفع إلى الفرع `main` يشغّل `.github/workflows/pages.yml` وينشر الجذر على GitHub Pages.
