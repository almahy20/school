import { jsPDF } from 'jspdf';
import { toCanvas } from 'html-to-image';

// ────────────────────────────────────────────────────────────────────────────
// أدوات مساعدة لتوليد ملفات PDF عربية RTL عبر الالتقاط المرئي للـ HTML المخفي
// (نفس النمط المتبع في CardGradesExportModal.tsx — Cairo + toCanvas + jsPDF)
// ────────────────────────────────────────────────────────────────────────────

export interface HiddenContainerHandle {
  element: HTMLDivElement;
  dispose: () => void;
}

/** هوامش ومقاسات A4 المستخدمة في كل الكشوف (ملليمتر) */
const A4_MARGIN_MM = 8;
const A4 = { portrait: { w: 210, h: 297 }, landscape: { w: 297, h: 210 } };

function pageMetrics(orientation: 'portrait' | 'landscape') {
  const dims = orientation === 'portrait' ? A4.portrait : A4.landscape;
  return {
    contentW: dims.w - A4_MARGIN_MM * 2,
    contentH: dims.h - A4_MARGIN_MM * 2,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function waitFontsReady(): Promise<void> {
  if (document.fonts && (document.fonts as FontFaceSet).ready) {
    try {
      await (document.fonts as FontFaceSet).ready;
    } catch {
      /* تجاهل — استمرار الالتقاط بدون انتظار الخطوط */
    }
  }
}

/**
 * ينشئ حاوية مخفية خارج الشاشة (RTL بخط Cairo) ويسلّمها لدالة البناء
 * لتملأ المحتوى، مع إمكانية التخلص منها بعد الالتقاط.
 */
export function withHiddenContainer(
  widthPx: number,
  build: (container: HTMLDivElement) => void,
): HiddenContainerHandle {
  const container = document.createElement('div');
  container.setAttribute('dir', 'rtl');
  Object.assign(container.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: `${widthPx}px`,
    minWidth: `${widthPx}px`,
    direction: 'rtl',
    fontFamily: "'Cairo', 'Segoe UI', Tahoma, sans-serif",
    background: '#ffffff',
    color: '#0f172a',
    padding: '24px 28px',
    boxSizing: 'border-box',
  } as Partial<CSSStyleDeclaration>);
  build(container);
  document.body.appendChild(container);
  return {
    element: container,
    dispose: () => container.remove(),
  };
}

export interface TableStyleOptions {
  /** شبكة يومية مضغوطة (كشف الحضور: عمود اسم + خلايا يوم) */
  compact?: boolean;
  /** توسيع العمود الأول (أسماء الطلاب) ومحاذاته يمينًا */
  wideFirst?: boolean;
}

/**
 * مولّد جدول RTL بستايلات inline (نفس روح printableSheet في
 * CardGradesExportModal: خط Cairo وحدود خفيفة وصف رأس داكن).
 * الأنماط عبر class داخل <style> داخل الجدول نفسه حتى تُلتقط مع النسخة.
 */
export function buildTableHtml(
  headers: string[],
  rows: (string | number)[][],
  opts: TableStyleOptions = {},
): string {
  const { compact = false, wideFirst = false } = opts;

  const cellClass = (isFirst: boolean) => {
    if (!compact) return 'ac-td';
    return wideFirst && isFirst ? 'ac-td ac-td-name' : 'ac-td ac-td-sm';
  };

  const thead = `<thead><tr>${headers
    .map((h) => `<th class="ac-th${compact ? ' ac-th-sm' : ''}">${escapeHtml(String(h))}</th>`)
    .join('')}</tr></thead>`;
  const tbody = `<tbody>${rows
    .map(
      (row, idx) =>
        `<tr class="${idx % 2 === 1 ? 'ac-odd' : ''}">${row
          .map((cell, i) => `<td class="${cellClass(i === 0)}">${escapeHtml(String(cell ?? '')) || '&nbsp;'}</td>`)
          .join('')}</tr>`,
    )
    .join('')}</tbody>`;

  const compactCss = compact
    ? `
    .ac-th-sm{padding:4px 5px;font-size:10px;}
    .ac-td-sm{padding:3px 4px;font-size:10px;}
    .ac-td-name{min-width:210px;text-align:right;padding:4px 10px;}`
    : '';

  return `
  <style>
    .ac-th{padding:9px 12px;border:1.5px solid #64748b;background-color:#1e293b;color:#ffffff;font-weight:900;white-space:nowrap;text-align:center;}
    .ac-td{padding:8px 12px;border:1.5px solid #94a3b8;text-align:center;font-weight:700;white-space:nowrap;}${compactCss}
    .ac-odd{background-color:#f8fafc;}
  </style>
  <table class="ac-tbl" style="width:100%;border-collapse:collapse;font-size:${compact ? '11px' : '12.5px'};direction:rtl;">${thead}${tbody}</table>`;
}

/**
 * يفحص إن كان canvas الناتج من الالتقاط فارغًا فعليًا (أبعاد صفرية أو أبيض
 * بالكامل) حتى لا تُكتب ملفات PDF بيضاء بصمت. يُصغّر الـ canvas إلى مسبار
 * 64×64 ويقرأ بيانات البكسل؛ وإن تعذّرت القراءة (بيئة بلا رسم فعلي)
 * يُفترض أن المحتوى موجود.
 */
export function canvasHasContent(canvas: HTMLCanvasElement | null | undefined): boolean {
  if (!canvas) return false;
  if (!(canvas.width > 0) || !(canvas.height > 0)) return false;

  try {
    const probe = document.createElement('canvas');
    probe.width = 64;
    probe.height = 64;
    const ctx = probe.getContext && probe.getContext('2d');
    if (!ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getImageData !== 'function') {
      return true;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 64, 64);
    ctx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, 64, 64);
    const { data } = ctx.getImageData(0, 0, 64, 64);
    for (let i = 0; i < data.length; i += 4) {
      // أي بكسل أدكن من الأبيض النقي يعني وجود حبر (نص/حدود/رأس)
      if (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export interface CapturedCanvas {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
}

/**
 * يلتقط عنصر HTML كصورة مع كل الحواجز القائمة ضد الصفحات البيضاء:
 * انتظار الخطوط، الحارس canvasHasContent، إعادة المحاولة بـ skipFonts،
 * ثم السقوط إلى html2canvas، ورمي خطأ واضح إن كانت كل المحاولات فارغة.
 */
export async function captureElementCanvas(
  element: HTMLElement,
  pixelRatio = 2,
): Promise<CapturedCanvas> {
  await waitFontsReady();

  // إتاحة إطارين للرسم حتى يكتمل تخطيط العنصر المُلحق حديثًا
  if (typeof requestAnimationFrame === 'function') {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }

  const docWidth = element.scrollWidth || 1200;
  const docHeight = element.scrollHeight || 800;

  const pixelRatioToUse = Math.max(1, pixelRatio);
  const captureOptions = {
    pixelRatio: pixelRatioToUse,
    backgroundColor: '#ffffff',
    width: docWidth,
    height: docHeight,
    style: {
      margin: '0',
      border: 'none',
      borderRadius: '0',
      boxShadow: 'none',
      // الحاوية مركونة خارج الشاشة (left:-10000px) — تنسخ html-to-image
      // الأنماط المحسوبة إلى النسخة، فبدون هذه الإزاحة تُرسم النسخة خارج
      // viewBox وتأتي الصفحات بيضاء. إعادة التموضع ترسمها عند 0,0.
      position: 'relative',
      left: '0',
      top: '0',
      transform: 'none',
    },
  };

  async function captureViaHtml2Canvas(): Promise<HTMLCanvasElement> {
    const { default: html2canvasFallback } = await import('html2canvas');
    return html2canvasFallback(element, {
      scale: pixelRatioToUse,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
      width: docWidth,
      windowWidth: docWidth,
      onclone: (_doc: Document, clonedEl: HTMLElement) => {
        if (clonedEl !== element) {
          clonedEl.style.position = 'relative';
          clonedEl.style.left = '0';
          clonedEl.style.top = '0';
          clonedEl.style.transform = 'none';
        }
      },
    });
  }

  let canvas: HTMLCanvasElement;
  try {
    canvas = await toCanvas(element, captureOptions);
    if (!canvasHasContent(canvas)) {
      // التقاط أبيض (عنصر خارج الشاشة لم يُرسم داخل viewBox) — المحاولة بـ
      // skipFonts ثم الرسّام البديل
      const retry = await toCanvas(element, { ...captureOptions, skipFonts: true });
      if (canvasHasContent(retry)) {
        canvas = retry;
      } else {
        canvas = await captureViaHtml2Canvas();
      }
    }
  } catch {
    try {
      canvas = await toCanvas(element, { ...captureOptions, skipFonts: true });
      if (!canvasHasContent(canvas)) canvas = await captureViaHtml2Canvas();
    } catch {
      canvas = await captureViaHtml2Canvas();
    }
  }

  if (!canvasHasContent(canvas)) {
    throw new Error('فشل التقاط محتوى كشف التصدير (النتيجة فارغة/بيضاء) — يرجى إعادة المحاولة');
  }

  return { canvas, cssWidth: docWidth, cssHeight: docHeight };
}

/** يضيف canvas كصفحة كاملة داخل مستند PDF (يتولى fit ضمن مساحة المحتوى). */
function addCanvasPage(
  pdf: jsPDF,
  canvas: HTMLCanvasElement,
  orientation: 'portrait' | 'landscape',
  isFirst: boolean,
): void {
  const { contentW, contentH } = pageMetrics(orientation);
  if (!isFirst) pdf.addPage('a4', orientation);

  let drawW = contentW;
  let drawH = (canvas.height / canvas.width) * contentW;
  if (drawH > contentH) {
    // صف أطول من مساحة الصفحة (صف واحد ضخم) — تصغير متناسب بدل القص
    const scale = contentH / drawH;
    drawW *= scale;
    drawH = contentH;
  }
  pdf.addImage(
    canvas.toDataURL('image/png'),
    'PNG',
    A4_MARGIN_MM + (contentW - drawW) / 2,
    A4_MARGIN_MM,
    drawW,
    drawH,
  );
}

/**
 * يلتقط عنصر HTML ويحوّله إلى PDF (A4) مع ترقيم تلقائي للصفحات.
 *
 * التقطيع مراعٍ لحدود الصفوف: عند تمرير `pageBreaksPx` (إزاحات CSS من
 * أعلى العنصر لأسفل كل صف/كتلة) لا يُقص أي سطر في منتصفه — تنتهي الصفحة
 * عند آخر حدّ صف كامل يتسع له، ويُكمل الباقي في الصفحة التالية.
 */
export async function renderElementToPdfBlob(
  element: HTMLElement,
  orientation: 'portrait' | 'landscape' = 'portrait',
  pixelRatio = 2,
  pageBreaksPx: number[] = [],
): Promise<Blob> {
  const { canvas, cssWidth } = await captureElementCanvas(element, pixelRatio);

  const { contentW, contentH } = pageMetrics(orientation);
  const pxPerPage = Math.floor((contentH * canvas.width) / contentW);

  // حدود الصفوف بوحدات بكسل الـ canvas (مقاسة بوحدات CSS)
  const ratio = canvas.width / Math.max(1, cssWidth);
  const boundaries = Array.from(
    new Set(
      pageBreaksPx
        .map((b) => Math.round(b * ratio))
        .filter((b) => b > 0 && b < canvas.height),
    ),
  ).sort((a, b) => a - b);

  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const imgTotalHeightMm = (canvas.height * contentW) / canvas.width;

  if (imgTotalHeightMm <= contentH) {
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', A4_MARGIN_MM, A4_MARGIN_MM, contentW, imgTotalHeightMm);
    return pdf.output('blob') as Blob;
  }

  let offsetY = 0;
  let pageIndex = 0;
  while (offsetY < canvas.height) {
    let sliceEnd = offsetY + pxPerPage;
    if (sliceEnd >= canvas.height) {
      sliceEnd = canvas.height;
    } else if (boundaries.length > 0) {
      // آخر حدّ صف كامل داخل هذه الصفحة — لا قص في منتصف سطر أبدًا
      const fit = boundaries.filter((b) => b > offsetY && b <= sliceEnd).pop();
      if (fit) {
        sliceEnd = fit;
      } else {
        // لا حدّ يتسع داخل الصفحة (صف أطول من صفحة كاملة) — نتجاوز للحد التالي
        const next = boundaries.find((b) => b > offsetY);
        if (next) sliceEnd = Math.min(next, canvas.height);
      }
    }

    const sliceHeightPx = Math.max(1, sliceEnd - offsetY);

    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = canvas.width;
    pageCanvas.height = sliceHeightPx;
    const ctx = pageCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      ctx.drawImage(canvas, 0, offsetY, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);
    }

    addCanvasPage(pdf, pageCanvas, orientation, pageIndex === 0);

    offsetY = sliceEnd;
    pageIndex += 1;
  }

  return pdf.output('blob') as Blob;
}

// ─── توليد كشوف كاملة بصفحات محسوبة (لا يُقطع أي صف) ──────────────────────

export interface SheetSection {
  /** عنوان فرعي قبل الجدول (مثل اسم الشهر في كشف الحضور السنوي) */
  heading?: string;
  headers: string[];
  rows: (string | number)[][];
}

export interface SheetRenderOptions {
  title: string;
  subtitle?: string;
  sections: SheetSection[];
  widthPx: number;
  orientation: 'portrait' | 'landscape';
  /** دقة الالتقاط (الافتراضي 2)؛ استخدم 1 للكشوف العريضة لتقليل الذاكرة */
  pixelRatio?: number;
}

interface SectionMeasure {
  headingH: number;
  theadH: number;
  /** ارتفاع كل صف على حدة (قد تتفاوت الصفوف في المحتوى الطويل) */
  rowHs: number[];
}

const TITLE_BLOCK_HTML = (title: string, subtitle?: string) => `
  <div data-sheet-title style="border-bottom:2.5px solid #1e293b;padding-bottom:12px;margin-bottom:18px;display:flex;justify-content:space-between;align-items:center;gap:16px;">
    <h1 style="font-size:20px;font-weight:900;color:#0f172a;margin:0;">${escapeHtml(title)}</h1>
    <span style="font-size:11px;font-weight:800;color:#64748b;">${escapeHtml(subtitle || '')}</span>
  </div>`;

const CONTINUATION_HTML = (title: string) => `
  <div data-sheet-continuation style="font-size:13px;font-weight:900;color:#334155;border-bottom:2px solid #cbd5e1;padding-bottom:8px;margin-bottom:14px;">
    تابع — ${escapeHtml(title)}
  </div>`;

const FOOTER_HTML = `
  <div data-sheet-footer style="margin-top:28px;padding-top:16px;border-top:2px solid #cbd5e1;display:flex;justify-content:space-around;text-align:center;">
    <div style="width:30%;"><p style="font-size:12px;font-weight:800;color:#334155;margin:0 0 32px;">معلم / مربي الفصل</p><div style="border-bottom:1.5px dashed #94a3b8;width:80%;margin:0 auto;"></div></div>
    <div style="width:30%;"><p style="font-size:12px;font-weight:800;color:#334155;margin:0 0 32px;">مدير الأكاديمية والختم الرسمي</p><div style="border-bottom:1.5px dashed #94a3b8;width:80%;margin:0 auto;"></div></div>
  </div>`;

function sectionHtml(section: SheetSection, compact?: boolean, wideFirst?: boolean): string {
  const heading = section.heading
    ? `<div data-sheet-heading style="margin:14px 0 8px;font-size:15px;font-weight:900;color:#1e293b;">${escapeHtml(section.heading)}</div>`
    : '';
  return `${heading}${buildTableHtml(section.headers, section.rows, { compact, wideFirst })}`;
}

/**
 * يجمع ترويسة + أقسام جداول في PDF متعدد الصفحات، محسوبًا الصفوف قبل
 * الالتقاط: تُقاس ارتفاعات الصفوف فعليًا من الـ DOM، ثم تُوزع على صفحات
 * A4 بحيث لا يبدأ صف جديد إلا عند نهاية صف كامل، مع تكرار رأس الجدول
 * في كل صفحة. الالتقاط يتم صفحةً صفحة (canvas صغير لكل صفحة) مع كل
 * الحواجز القائمة ضد الصفحات البيضاء.
 */
export async function renderSheetToPdfBlob(options: SheetRenderOptions): Promise<Blob> {
  const { title, subtitle, sections, widthPx, orientation } = options;
  const pixelRatio = options.pixelRatio ?? 2;
  const compact = sections.some((s) => s.headers.length > 10);
  const wideFirst = compact;

  const { contentW, contentH } = pageMetrics(orientation);
  // ارتفاع مساحة محتوى الصفحة بوحدات CSS بكسل لعرض الحاوية المختار
  const pageH = Math.floor((contentH / contentW) * widthPx);
  const PAD = 24; // padding الحاوية الرأسي
  const usable = pageH - PAD * 2 - 10;

  // ── 1) قياس ارتفاعات العناصر من DOM ───────────────────────────────────
  await waitFontsReady();

  const measures: SectionMeasure[] = [];
  let titleH = 0;
  let contH = 0;

  // قياس بكل الصفوف فعليًا — الارتفاعات قد تتفاوت ولا يصح افتراض تساويها
  const measureHandle = withHiddenContainer(widthPx, (container) => {
    container.innerHTML = `${TITLE_BLOCK_HTML(title, subtitle)}${CONTINUATION_HTML(title)}${sections
      .map((s) => sectionHtml(s, compact, wideFirst))
      .join('')}${FOOTER_HTML}`;
  });
  try {
    const rectOf = (el: Element | null) => (el ? (el as HTMLElement).getBoundingClientRect().height : 0);
    titleH = rectOf(measureHandle.element.querySelector('[data-sheet-title]'));
    contH = rectOf(measureHandle.element.querySelector('[data-sheet-continuation]'));
    const tables = measureHandle.element.querySelectorAll('table');
    tables.forEach((tbl) => {
      const theadH = rectOf(tbl.querySelector('thead tr'));
      const rowHs = Array.from(tbl.querySelectorAll('tbody tr')).map((tr) => rectOf(tr));
      const headingEl = tbl.previousElementSibling?.matches('[data-sheet-heading]')
        ? tbl.previousElementSibling
        : null;
      measures.push({
        headingH: rectOf(headingEl),
        theadH,
        rowHs,
      });
    });
  } finally {
    measureHandle.dispose();
  }

  // ── 2) توزيع الصفوف على الصفحات (لا قص في منتصف صف) ────────────────────
  interface Slice {
    sec: number;
    from: number;
    to: number;
  }
  const pages: Slice[][] = [];
  let curPage: Slice[] = [];
  let used = 0;
  // سعة الصفحة الأولى تُخصم منها ترويسة العنوان؛ صفحات الاستمرار تُخصم
  // منها ترويسة «تابع —» المتكررة في كل صفحة
  let cap = usable - titleH;
  const sectionsOnPage = new Set<number>();

  for (let s = 0; s < sections.length; s += 1) {
    const { rows } = sections[s];
    const m = measures[s] || { headingH: 0, theadH: 0, rowHs: [] };

    if (rows.length === 0) {
      // قسم بلا صفوف — يظهر عنوانه ورأس جدوله فقط
      const extra = m.headingH + m.theadH;
      if (curPage.length > 0 && used + extra > cap) {
        pages.push(curPage);
        curPage = [];
        used = 0;
        cap = usable - contH;
        sectionsOnPage.clear();
      }
      curPage.push({ sec: s, from: 0, to: 0 });
      used += extra;
      sectionsOnPage.add(s);
      continue;
    }

    let i = 0;
    while (i < rows.length) {
      const firstOnPage = !sectionsOnPage.has(s);
      const extra = firstOnPage ? m.headingH + m.theadH : 0;
      const rowH = m.rowHs[i] ?? 0;

      if (curPage.length > 0 && used + extra + rowH > cap) {
        pages.push(curPage);
        curPage = [];
        used = 0;
        cap = usable - contH;
        sectionsOnPage.clear();
        continue; // أعد المحاولة على الصفحة الجديدة (firstOnPage يعود صحيحًا)
      }

      const last = curPage[curPage.length - 1];
      if (last && last.sec === s) {
        last.to = i + 1;
        used += rowH;
      } else {
        curPage.push({ sec: s, from: i, to: i + 1 });
        used += extra + rowH;
        sectionsOnPage.add(s);
      }
      i += 1;
    }
  }
  if (curPage.length > 0) pages.push(curPage);

  // في بيئة بلا تخطيط فعلي (jsdom) تكون القياسات صفرًا → صفحة واحدة بكل الصفوف
  if (pages.length === 0) pages.push([]);

  // ── 3) التقاط كل صفحة وإضافتها للمستند ────────────────────────────────
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });

  for (let p = 0; p < pages.length; p += 1) {
    const slices = pages[p];
    const body = slices
      .map((slice) => {
        const section = sections[slice.sec];
        const rows = section.rows.slice(slice.from, slice.to);
        return sectionHtml({ ...section, rows }, compact, wideFirst);
      })
      .join('');

    const head = p === 0 ? TITLE_BLOCK_HTML(title, subtitle) : CONTINUATION_HTML(title);
    const foot = p === pages.length - 1 ? FOOTER_HTML : '';

    const handle = withHiddenContainer(widthPx, (container) => {
      container.innerHTML = `${head}${body}${foot}`;
    });
    try {
      const { canvas } = await captureElementCanvas(handle.element, pixelRatio);
      addCanvasPage(pdf, canvas, orientation, p === 0);
    } finally {
      handle.dispose();
    }
  }

  return pdf.output('blob') as Blob;
}
