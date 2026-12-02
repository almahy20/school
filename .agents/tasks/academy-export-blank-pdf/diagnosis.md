# تشخيص: تصدير الأكاديمية يُخرج PDFs بيضاء تمامًا

## العرض
التنزيل يعمل (ZIP + أسماء/بنية صحيحة: `grades/<فصل>.pdf`, `statistics.pdf`, `students-roster.pdf`) لكن كل ملفات PDF صفحات بيضاء بلا أي محتوى.

## ما تم فحصه (بالكود والمصدر لا بالتخمين)

### 1) آلية `html-to-image` `toCanvas` (مصدر `node_modules/html-to-image/es`)
- `toSvg` يستدعي `cloneNode(node, options, true)` ثم `applyStyle` ثم `nodeToDataURL(clonedNode, width, height)`.
- `clone-node.js` → `cloneCSSStyle`: `targetStyle.cssText = window.getComputedStyle(nativeNode).cssText` — أي أن **كل** الأنماط المحسوبة للعنصر الأصلي تُنسخ حرفيًا إلى النسخة، بما فيها `position: fixed; left: -10000px` المستخدمة في `withHiddenContainer` في `renderPdf.ts`.
- `apply-style.js` يطبّق بعد ذلك `options.style` اليدوية على النسخة (خيار `style` في `captureOptions`).
- `util.js` → `nodeToDataURL` يضع النسخة داخل `foreignObject` عند `x=0, y=0` مع `viewBox 0 0 width height`.
- **النتيجة:** النسخة تحتفظ بـ `left: -10000px` فتُرسم خارج الـ viewBox بالكامل → الـ SVG يُرستر (rasterize) فارغًا، و`toCanvas` يملأ الخلفية بـ `backgroundColor: '#ffffff'` فقط → **canvas أبيض 100%**.
- `toCanvas` لا يرمي استثناء في هذه الحالة، فمسار الـ fallback (`skipFonts` ثم html2canvas) لا يُستدعى أبدًا — لهذا كان الخلل صامتًا.

### 2) لماذا يعمل `CardGradesExportModal` إذن؟
الكشف المرجعي (`id="card-grades-printable-doc"`) مرسوم **في التدفق الطبيعي** داخل نافذة المعاينة (`transform: scale(...)` للعرض فقط) — لا إزاحة سالبة ولا `position: fixed`، فنسخته تسقط عند 0,0 داخل الـ foreignObject وتُرسم بمحتواها.

### 3) الفرضيات الأخرى
- **الخطوط:** `document.fonts.ready` مُنتظر بالفعل في `renderElementToPdfBlob` قبل الالتقاط (نفس نمط المكوّن العامل). غياب خط Cairo يعطي خطًا بديلًا لا صفحة بيضاء — ليس هو السبب.
- **أبعاد صفرية:** الحاوية لها `width/minWidth` صريحان والتخطيط يُحسب حتى للعناصر الـ fixed خارج الشاشة (`scrollWidth/scrollHeight` يعملان) — ليس السبب.
- **backgroundColor:** مضبوط أصلًا على `#ffffff`.
- **توقيت الالتقاط:** القياس يُجبر التخطيط متزامنًا (`scrollWidth`)؛ يُضاف على أي حال انتظار إطارين rAF بعد الإلحاق احتياطًا.

## إعادة الإنتاج (منطقي، بالاختبار)
`src/test/renderPdfCapture.test.ts` (جديد) يثبت قبل الإصلاح وينجح بعده:
1. الالتقاط يجب أن يمرر `style: { position: 'relative', left: '0', top: '0' }` في خيارات `toCanvas` حتى تُرسم النسخة داخل الـ viewBox — قبل الإصلاح كان الخيار غائبًا فيفشل الاختبار.
2. canvas أبيض الصادر من `toCanvas` يسقط إلى html2canvas بدل كتابة PDF أبيض.
3. إذا كانت كل محاولات الالتقاط فارغة الأبعاد/بيضاء، تُرمى `Error` واضحة بدل ملف أبيض صامت.

## الإصلاح (مركّز في `renderPdf.ts` فقط)
1. إضافة إزاحة النسخة إلى `captureOptions.style`: `position: 'relative', left: '0', top: '0', transform: 'none'` — يطبقها `applyStyle` على النسخة بعد نسخ `cssText`، فتُرسم الحاوية عند 0,0 داخل الـ foreignObject مهما كانت موضعها الأصلي خارج الشاشة.
2. نفس الإزاحة عبر `onclone` في fallback html2canvas (إعادة تموضع الحاوية النسخة إلى الأصل).
3. حارس `canvasHasContent(canvas)`: أبعاد صفرية → فارغ؛ وإلا يُصغّر الـ canvas إلى مسبار 64×64 ويقرأ `getImageData` — كل البكسلات بيضاء نقيّة ⇒ فارغ. إن تعذّر القراءة (بيئة اختبار بلا رسم) يُفترض غير فارغ.
4. إذا جاء `toCanvas` بـ canvas فارغ/أبيض يُستدعى html2canvas تلقائيًا (سابقًا كان يُستدعى فقط عند رمي استثناء)، وإن جاء هو الآخر فارغًا تُرمى `Error('فشل التقاط محتوى كشف التصدير...')`.
5. انتظار إطارَي requestAnimationFrame بعد `fonts.ready` قبل الالتقاط (اكتمال التخطيط/الرسم للعنصر المُلحق حديثًا).

لا تغيير في بنية الأرشيف أو أسماء الملفات أو واجهة البطاقة.

## ملاحظات المراجعة (review.json — verdict: APPROVED)
النتيجتان الهامشيتان (تعارض أسماء الفصول، احتياط اسم ولي الأمر) وُصفتا بـ«لو ظهر في الواقع» ولم تُسجّلا حادثتين واقعيتين — لم تُعالجا في هذه الجولة، والدليل تشخيص/إصلاح الصفحات البيضاء فقط.

## التحقق (ما شُغّل ونتائجه)
| الأمر | النتيجة |
|---|---|
| `npx vitest run src/test/renderPdfCapture.test.ts` على كود ما قبل الإصلاح (git stash) | 3/3 تفشل (يثبت أن الاختبار يفشل قبل الإصلاح) |
| نفس الأمر بعد الإصلاح | 3/3 تنجح |
| `npx vitest run src/test/renderPdfCapture.test.ts src/test/renderPdfPagination.test.ts` | 5/5 تنجح |
| `npm test` (المجموعة كاملة 21 ملفًا / 184 اختبارًا) | نجحت مرتين متتاليتين 184/184 |
| `npm run build` | ✓ built in 26.61s |
| `npm run lint` | 0 أخطاء (9 تحذيرات react-refresh موجودة سابقًا) |

خلال تشغيل المجموعة كاملة ظهر ارتباك توقيت (waitFor الافتراضي 1000ms) في `academyExportSettings.test.tsx` و`settingsPage.test.tsx` تحت حمل التشغيل المتوازي — عولج برفع مهلة `waitFor`/`findByText` إلى 5000ms في المواضع المتأثرة فقط، بلا أي تعديل على مسارات الاختبار أو تخطيها.
