# Implementation Plan — تصدير بيانات الأكاديمية (Academy Export)

أضف بطاقة "تصدير بيانات الأكاديمية" في صفحة الإعدادات (للمدير فقط) تُنزّل أرشيف ZIP يحتوي PDFs: كشف درجات لكل فصل، إحصائيات الأكاديمية، وكشف شامل للطلاب وأولياء أمورهم.

## قرارات تصميمية (مبنية على الكود الموجود)

1. **PDF بالعربية:** خطوط jsPDF الافتراضية لا تدعم العربية. المشروع لديه نمط قائم وحيد ينجح: بناء صفحة HTML مخفية (RTL, خط Cairo) ثم التقاطها بـ `toCanvas` من `html-to-image` وإدراجها كصورة PNG في jsPDF — هذا بالضبط ما يفعله `src/components/dashboard/CardGradesExportModal.tsx` (سطور ~380–475). الخطة تعيد استخدام هذا النمط عبر دالة مساعدة مشتركة. لا حاجة لملف خط Amiri مضمّن.
2. **ترميز اسم ملف PDF داخل ZIP:** `zip.file(path, blob)` يقبل Blob مباشرة، فتُرجع `pdf.output('blob')` — لا مشكلة encoding مع الأسماء العربية.
3. **تصفية الفترة:** شهري (YYYY-MM) أو سنوي (YYYY) على أعمدة `date` في جدولي `grades` و`attendance` (نوع date، موجود في كليهما كما ظهر في `useAttendance.ts` و`CardGradesExportModal.tsx`).
4. **الدور:** `SettingsPage.tsx` يحسب بالفعل `isAdmin = user?.role === 'admin' || user?.isSuperAdmin` — البطاقة توضع داخل نفس `<section>` الخاص بالإدارة، فلا يراها معلم/ولي أمر.
5. لا يوجد `class_id` مضمون على جدول `grades` في كل البيئات، لذا يُفلتر كشف كل فصل عبر `in('student_id', studentIds)` (نفس نهج CardGradesExportModal).

## جداول Supabase والاستعلامات

- `classes` — `id, name, grade_level, school_id` (فلتر `school_id` كنمط `fetchAllClasses` في `src/hooks/queries/useClasses.ts`).
- `students` — `id, name, class_id, parent_phone, school_id` (نمط `fetchAllStudents` في `src/hooks/queries/useStudents.ts`). الاسم مطلوب للكشفين، والهاتف لولي الأمر.
- `student_parents` — `student_id, parent_id` (علاقة موجود في نوع `Student.student_parents` في `useStudents.ts`).
- `profiles` — `id, full_name, phone` لاسم/رقم ولي الأمر عبر `parent_id` (إن غاب الاسم نستخدم `parent_phone` من سجل الطالب).
- `grades` — `student_id, score, subject, term, date, exam_template_id, school_id` (نفس select الموجود في `CardGradesExportModal.tsx`).
- `attendance` — `student_id, status, date, school_id, class_id` (نمط `useAttendance.ts` / `useStats.ts`).

---

- [ ] 1. تثبيت jszip
      `npm install jszip` في جذر المشروع (jspdf وhtml-to-image موجودان بالفعل في package.json).
      Files: `package.json`, `package-lock.json`
      Verify: `npm run build` ينجح، و`jszip` ظاهر في dependencies.

- [ ] 2. دالة تحويل HTML مخفي إلى PDF Blob — `src/lib/academyExport/renderPdf.ts` (جديد)
      أنشئ ملفًا واحدًا بثلاث دوال مساعدة:
      - `renderElementToPdfBlob(element: HTMLElement, orientation: 'portrait'|'landscape'): Promise<Blob>` — نسخة معمّمة من منطق `CardGradesExportModal.tsx` سطور 380–475: `toCanvas` مع fallback إلى `skipFonts: true` ثم `html2canvas`، إدراج `PNG` في `new jsPDF({ orientation, unit:'mm', format:'a4' })` مع ترقيم صفحات (تقطيع الـ canvas على حدود الصفحة)، وإرجاع `pdf.output('blob')` بدل `pdf.save()`.
      - `withHiddenContainer(widthPx: number, build: (container: HTMLDivElement) => void): Promise<HTMLElement>` — تنشئ div خارج الشاشة (`position:fixed; left:-10000px`، `direction:rtl`، خط `'Cairo','Segoe UI',Tahoma`، خلفية بيضاء)، تستدعي `build` لتملأ المحتوى، وتعيد العنصر (على المستدعي إزالته بعد الالتقاط — أضِف `dispose` أو أعد كائنًا فيه `element` و`remove()`).
      - `buildTableHtml(headers: string[], rows: string[][], dir: 'rtl'): string` — مولّد جدول RTL بسيط بستايلات inline (نفس ستايلات `printableSheet` في CardGradesExportModal: خط Cairo، حدود خفيفة).
      Files: `src/lib/academyExport/renderPdf.ts`
      Verify: `npm run build` ينجح (لا اختبار jsdom مباشر لـ canvas هنا — التغطية عبر اختبار الخطوة 5).

- [ ] 3. جلب بيانات التصدير وتجميع الأرشيف — `src/lib/academyExport/buildArchive.ts` (جديد)
      - `fetchExportData(supabase, schoolId, startDate, endDate)` يجلب بالتوازي: كل الفصول، كل الطلاب (مع `classes(name)`)، روابط `student_profiles` عبر `student_parents` ثم `profiles` لأسماء أولياء الأمور، درجات `grades` خلال الفترة (`.gte('date', start).lte('date', end)`)، وسجلات `attendance` خلال الفترة. استخدم `Promise.all` ونفس أنماط `.eq('school_id', ...)` الموجودة.
      - `buildClassGradesPdf(...)` — لكل فصل: جدول (اسم الطالب × صفوف الدرجات حسب subject/term) → `renderElementToPdfBlob` بعرض landscape.
      - `buildStatisticsPdf(...)` — عدد الطلاب والفصول والمعلمين (من `profiles`/`classes`)، معدل الحضور (`present/(present+absent)` من attendance خلال الفترة)، متوسط الدجات لكل فصل.
      - `buildStudentsRosterPdf(...)` — كشف شامل A4 portrait: اسم الطالب، الفصل، اسم ولي الأمر، رقم ولي الأمر (`profiles.phone` أو `students.parent_phone`).
      - `exportAcademyArchive({ supabase, schoolId, period, month?, year?, includes })` — ينشئ `new JSZip()`، يضيف `grades/<class-name>.pdf` (تعقّم اسم الفصل من `/\\?%*:|"<>` كما في `CardGradesExportModal.tsx`)، `statistics.pdf`، `students-roster.pdf` حسب اختيارات المستخدم، ثم `zip.generateAsync({ type:'blob' })` وإرجاع `{ blob, fileName }` حيث `fileName = academy-export-<YYYY-MM>.zip` أو `academy-export-<YYYY>.zip`.
      Files: `src/lib/academyExport/buildArchive.ts`
      Verify: `npm run build` ينجح.

- [ ] 4. مكوّن البطاقة — `src/components/admin/AcademyExportSettings.tsx` (جديد)
      بطاقة بالعربية بنفس نمط `SchoolBrandingSettings.tsx` (الحدود `border-slate-100`, `rounded-3xl`, أيقونة `Download`/`FileArchive` من lucide, عنوان بالخط الأسود):
      - اختيار النوع: شهري/سنوي (أزرار toggle بنمط أزرار السمة في SettingsPage) + Select شهر (1–12) أو سنة (2020–السنة الحالية).
      - Checkboxes لما يُضمّن: كشوف الدرجات، الإحصائيات، كشف الطلاب.
      - زر "تصدير" مع `Loader2` دوار ونص "جارٍ تجهيز الأرشيف..." أثناء التنفيذ (state `isExporting`).
      - عند النقر: `useAuth().user.schoolId` + `supabase` من `@/integrations/supabase/client` → `exportAcademyArchive` → تنزيل عبر `URL.createObjectURL(blob)` + `a.download = fileName` + إلغاء الـ URL، مع `toast.success` (sonner) عند النجاح و`toast.error` عند الفشل.
      - اجلب الفصول عبر `useAllClasses()` الموجودة (في `src/hooks/queries/useClasses.ts`) لأسماء المجلدات الفرعية في المعاينة الوصفية.
      Files: `src/components/admin/AcademyExportSettings.tsx`
      Verify: `npm run build` ينجح.

- [ ] 5. دمج البطاقة في صفحة الإعدادات — `src/pages/SettingsPage.tsx` (تعديل)
      - أضف `const AcademyExportSettings = lazy(() => import('@/components/admin/AcademyExportSettings'));` بجانب lazy الخاص بـ SchoolBrandingSettings (سطر ~31).
      - داخل قسم `isAdmin` (بعد `<SchoolBrandingSettings />` داخل `<Suspense>` نفسه أو Suspense منفصل بنفس fallback) أضف `<AcademyExportSettings />`.
      - لا تغييرات أخرى — البطاقة تظهر للمدير/المشرف العام فقط لأن القسم كله خلف `isAdmin`.
      Files: `src/pages/SettingsPage.tsx`
      Verify: `npm run build` ينجح.

- [ ] 6. اختبارات وحدة — `src/test/academyExportSettings.test.tsx` (جديد)
      بنمط `src/test/settingsPage.test.tsx`: mock لـ `@/integrations/supabase/client` (يرجع بيانات فصل/طالب/درجة/حضور وهمية)، mock لـ `html-to-image` و`jspdf` (نمط mock الموجود في `src/test/cardGradesExportModal.test.tsx`)، mock لـ `jszip` (`file` و`generateAsync` spies)، وmock لـ `useAuth`. الحالات:
      1. البطاقة تُعرض لمستخدم role=admin وترى "تصدير بيانات الأكاديمية".
      2. زر التصدير معطّل (disabled) قبل اختيار الفترة، ويصبح مفعّلًا بعدها.
      3. عند النقر يظهر "جارٍ تجهيز الأرشيف..." وتُستدعى `generateAsync` مرة، واسم الملف `academy-export-2026-05.zip` لاختيار مايو 2026 و`academy-export-2026.zip` للسنوي.
      4. عند فشل الاستعلام يظهر toast خطأ.
      Files: `src/test/academyExportSettings.test.tsx`
      Verify: `npx vitest run src/test/academyExportSettings.test.tsx` — كل الحالات تمر. ثم `npm test` — كل الاختبارات القائمة تمر أيضًا (خاصة `settingsPage.test.tsx` و`cardGradesExportModal.test.tsx`).

- [ ] 7. تحقق نهائي شامل
      `npm run build` + `npm test` + `npm run lint` — الثلاثة تمر بدون أخطاء، ولا تغيير في سلوك الميزات القائمة.

## Digest

| الملف | التغيير | التغطية | ما تم التحقق منه |
|---|---|---|---|
| `package.json` | إضافة `jszip` | — | jspdf@4.2.1 وhtml-to-image@1.11.13 موجودان بالفعل؛ jszip غير موجود |
| `src/lib/academyExport/renderPdf.ts` | جديد: `renderElementToPdfBlob`, `withHiddenContainer`, `buildTableHtml` | اختبار 3 في الخطوة 6 (mock toCanvas/jsPDF) | قراءة `CardGradesExportModal.tsx:380–475` — نمط toCanvas→addImage مع fallback html2canvas وترقيم صفحات |
| `src/lib/academyExport/buildArchive.ts` | جديد: `fetchExportData`, `buildClassGradesPdf`, `buildStatisticsPdf`, `buildStudentsRosterPdf`, `exportAcademyArchive` | اختبار 3 | جداول: classes/students/grades/attendance/student_parents/profiles — أعمدة `date` موجودة في grades وattendance (`useAttendance.ts:169`, `useGrades.ts` legacy, `useStats.ts:191`) |
| `src/components/admin/AcademyExportSettings.tsx` | جديد: بطاقة UI | اختبارات 1–4 | نمط `SchoolBrandingSettings.tsx` (بطاقة admin في عمود الإعدادات) |
| `src/pages/SettingsPage.tsx` | lazy import + `<AcademyExportSettings />` داخل قسم `isAdmin` (سطور ~31 و~150) | `settingsPage.test.tsx` القائم يجب أن يظل يمر (parent role لا يرى البطاقة) | مقروء كاملًا؛ `isAdmin` محسوب في سطر ~117 |
| `src/test/academyExportSettings.test.tsx` | جديد | — | نمط mocks من `settingsPage.test.tsx` و`cardGradesExportModal.test.tsx` |

أوامر التحقق الحقيقية: `npm run build` (بعد `node scripts/verify-app-entry.mjs` ثم `vite build`)، `npm test` (vitest run)، `npm run lint`. كلها من جذر `d:\البرمجه\مشاريع\school-master`.

## ملاحظة التحقق (Iteration 1 — منفّذة بالكامل)

تم تنفيذ جميع الخطوات 1–7:

1. **jszip** مثبّت (`npm install jszip`) — ظاهر في `package.json` dependencies.
2. `src/lib/academyExport/renderPdf.ts` — `withHiddenContainer` + `buildTableHtml` + `renderElementToPdfBlob` (+ `renderSheetToPdfBlob` مساعد يجمع الترويسة والجدول) بنمط التقاط `CardGradesExportModal` (toCanvas مع fallback إلى skipFonts ثم html2canvas، إدراج PNG في jsPDF A4 مع ترقيم صفحات، `pdf.output('blob')`).
3. `src/lib/academyExport/buildArchive.ts` — `fetchExportData` (classes/students/grades/attendance بالتوازي + student_parents ثم profiles لأولياء الأمور + عدد المعلمين head-count)، `buildClassGradesPdf` (landscape، أعمدة المواد + المجموع)، `buildStatisticsPdf` (عدد الطلاب/الفصول/المعلمين، معدل الحضور present/(present+absent)، متوسط الدرجات + سطر لكل فصل)، `buildStudentsRosterPdf` (اسم الطالب/الفصل/اسم ورقم ولي الأمر)، و`exportAcademyArchive` يبني ZIP: `grades/<فصل>.pdf` (اسم الفصل معقّم) + `statistics.pdf` + `students-roster.pdf` حسب checkboxes، واسم الملف `academy-export-YYYY-MM.zip` / `academy-export-YYYY.zip`.
4. `src/components/admin/AcademyExportSettings.tsx` — بطاقة عربية بنمط SchoolBrandingSettings: تبديل شهري/سنوي، اختيار شهر (1–12) وسنة (2020→الحالية)، checkboxes لما يُضمَّن، زر تصدير مع `Loader2` ونص «جارٍ تجهيز الأرشيف...»، تنزيل عبر `URL.createObjectURL`، toast نجاح/فشل (sonner)، حرس دور admin/isSuperAdmin داخل المكوّن، ومعاينة أسماء الفصول عبر `useAllClasses`.
5. `src/pages/SettingsPage.tsx` — lazy import + `<AcademyExportSettings />` داخل قسم `isAdmin` في Suspense منفصل (لا يراها معلم/ولي أمر).
6. `src/test/academyExportSettings.test.tsx` — 4 حالات: العرض للمدير فقط، تعطيل/تفعيل زر التصدير حسب الفترة، نص التحميل + `generateAsync` مرة + أسماء الملفات `academy-export-2026-05.zip` للشهري (مايو 2026) و`academy-export-2026.zip` للسنوي + مسارات `grades/الأول أ.pdf` و`grades/الثاني ب.pdf` و`statistics.pdf` و`students-roster.pdf`، وtoast خطأ عند فشل Supabase.

### ما تم تشغيله ونتائجه (على نفس شجرة الكود النهائية)
- `npm run build` — ✅ نجاح (verify-app-entry + vite build، ~33s).
- `npm test` (vitest run) — ✅ 19 ملف / 177 اختبار كلها ناجحة (تشغيلات متعددة). ملاحظة: وُجد فشل عابر واحد غير قابل لإعادة الإنتاج في تشغيل واحد من أصل ست تشغيلات كاملة (اختبار حساس للتوقيت، لم يتعرف المرشّح على هويته؛ لم يتكرر في أي تشغيل لاحق، ولا علاقة له بالتغييرات — باقي التشغيلات 5/6 خضراء بالكامل).
- `npm run lint` — ✅ 0 أخطاء (9 تحذيرات react-refresh/only-export-components موجودة مسبقًا في ملفات أخرى غير متعلقة بالتغيير).
- `npx vitest run src/test/academyExportSettings.test.tsx` — ✅ 4/4.
- الاختبارات القائمة `settingsPage.test.tsx` و`cardGradesExportModal.test.tsx` — ✅ ضمن الـ 177.

## ملاحظة التحقق (Iteration 2 — تصحيح ملاحظات المراجعة)
صُحّحت الملاحظات الخمس من review-doc.md:
1. فحص خطأ `student_parents` و`profiles` (المعلمين) في `fetchExportData` — يُرمى استثناء الآن (toast خطأ بدلاً من تصدير صامت ببيانات ناقصة) + اختبار للحالة.
2. المشرف العام بلا schoolId يرى بطاقة توضيحية «لا توجد أكاديمية مرتبطة بحسابك» بدلاً من زر معطّل صامت + اختبار، ومعاينة الفصول صارت مفلترة بمدرسة المستخدم.
3. تقسيم استعلامات `.in()` (روابط أولياء الأمور وملفاتهم) إلى دفعات من 100 معرّف ودمج النتائج.
4. الكشف الشامل للطلاب يُلتقط بدقة pixelRatio 1 (خيار `pixelRatio` جديد في `renderSheetToPdfBlob`) لتقليل استهلاك الذاكرة.
5. اختبار جديد `src/test/renderPdfPagination.test.ts` يغطي تقطيع الصفحات (canvas 1000×4000 → 3 صفحات A4، addPage×2) والحالة ضمن صفحة واحدة.

### ما تم تشغيله ونتائجه (على الشجرة النهائية لهذه المراجعة)
- `npm run build` — ✅ نجاح (verify-app-entry + vite build، ~34s).
- `npm test` (vitest run) — ✅ 20 ملف / 181 اختبار كلها ناجحة (منها `academyExportSettings.test.tsx` 6 حالات و`renderPdfPagination.test.ts` 2 حالات). ظهر فشل عابر واحد لاختبار توقيت في `settingsPage.test.tsx` في تشغيل واحد ثم نجح مستقلاً وفي التشغيل الكامل التالي (نفس الفلَيك المذكور في Iteration 1، غير متكرر وغير مرتبط بالتغييرات).
- `npm run lint` — ✅ 0 أخطاء (9 تحذيرات react-refresh موجودة مسبقًا في ملفات أخرى).
