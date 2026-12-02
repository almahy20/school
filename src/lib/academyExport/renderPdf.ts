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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

/**
 * مولّد جدول RTL بسيط بستايلات inline (نفس روح printableSheet في
 * CardGradesExportModal: خط Cairo وحدود خفيفة وصف رأس داكن).
 */
export function buildTableHtml(headers: string[], rows: (string | number)[][]): string {
  const headCell = (text: string) =>
    `<th style="padding:9px 12px;border:1.5px solid #64748b;background-color:#1e293b;color:#ffffff;font-weight:900;white-space:nowrap;text-align:center;">${escapeHtml(String(text))}</th>`;
  const bodyCell = (text: string | number) =>
    `<td style="padding:8px 12px;border:1.5px solid #94a3b8;text-align:center;font-weight:700;white-space:nowrap;">${escapeHtml(String(text ?? '—'))}</td>`;

  const thead = `<thead><tr>${headers.map(headCell).join('')}</tr></thead>`;
  const tbody = `<tbody>${rows
    .map(
      (row, idx) =>
        `<tr style="background-color:${idx % 2 === 1 ? '#f8fafc' : '#ffffff'};">${row
          .map(bodyCell)
          .join('')}</tr>`,
    )
    .join('')}</tbody>`;

  return `<table style="width:100%;border-collapse:collapse;font-size:12.5px;direction:rtl;">${thead}${tbody}</table>`;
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

/**
 * يلتقط عنصر HTML كصورة PNG عالية الدقة ويدرجه في PDF (A4) مع ترقيم
 * تلقائي للصفحات، ثم يرجع الـ PDF كـ Blob جاهز للإضافة داخل أرشيف ZIP.
 */
export async function renderElementToPdfBlob(
  element: HTMLElement,
  orientation: 'portrait' | 'landscape' = 'portrait',
  pixelRatio = 2,
): Promise<Blob> {
  if (document.fonts && (document.fonts as FontFaceSet).ready) {
    try {
      await (document.fonts as FontFaceSet).ready;
    } catch {
      /* تجاهل — استمرار الالتقاط بدون انتظار الخطوط */
    }
  }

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

  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 8;
  const contentWidth = pageWidth - margin * 2;
  const contentHeight = pageHeight - margin * 2;
  const imgTotalHeightMm = (canvas.height * contentWidth) / canvas.width;

  if (imgTotalHeightMm <= contentHeight) {
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', margin, margin, contentWidth, imgTotalHeightMm);
  } else {
    const pxPerPage = Math.floor((contentHeight * canvas.width) / contentWidth);
    let offsetY = 0;
    let pageIndex = 0;
    while (offsetY < canvas.height) {
      const sliceHeightPx = Math.max(1, Math.min(pxPerPage, canvas.height - offsetY));

      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeightPx;
      const ctx = pageCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(canvas, 0, offsetY, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);
      }

      if (pageIndex > 0) pdf.addPage('a4', orientation);
      const sliceHeightMm = (sliceHeightPx * contentWidth) / canvas.width;
      pdf.addImage(pageCanvas.toDataURL('image/png'), 'PNG', margin, margin, contentWidth, sliceHeightMm);

      offsetY += sliceHeightPx;
      pageIndex += 1;
    }
  }

  return pdf.output('blob') as Blob;
}

export interface SheetRenderOptions {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number)[][];
  widthPx: number;
  orientation: 'portrait' | 'landscape';
  /** دقة الالتقاط (الافتراضي 2)؛ استخدم 1 للكشوف الطويلة لتقليل استهلاك الذاكرة */
  pixelRatio?: number;
}

/**
 * يجمع ترويسة + جدول في صفحة HTML مخفية ثم يحوّلها إلى PDF Blob.
 */
export async function renderSheetToPdfBlob(options: SheetRenderOptions): Promise<Blob> {
  const handle = withHiddenContainer(options.widthPx, (container) => {
    container.innerHTML = `
      <div style="border-bottom:2.5px solid #1e293b;padding-bottom:12px;margin-bottom:18px;display:flex;justify-content:space-between;align-items:center;gap:16px;">
        <h1 style="font-size:20px;font-weight:900;color:#0f172a;margin:0;">${escapeHtml(options.title)}</h1>
        <span style="font-size:11px;font-weight:800;color:#64748b;">${escapeHtml(options.subtitle || '')}</span>
      </div>
      ${buildTableHtml(options.headers, options.rows)}
      <div style="margin-top:28px;padding-top:16px;border-top:2px solid #cbd5e1;display:flex;justify-content:space-around;text-align:center;">
        <div style="width:30%;"><p style="font-size:12px;font-weight:800;color:#334155;margin:0 0 32px;">معلم / مربي الفصل</p><div style="border-bottom:1.5px dashed #94a3b8;width:80%;margin:0 auto;"></div></div>
        <div style="width:30%;"><p style="font-size:12px;font-weight:800;color:#334155;margin:0 0 32px;">مدير الأكاديمية والختم الرسمي</p><div style="border-bottom:1.5px dashed #94a3b8;width:80%;margin:0 auto;"></div></div>
      </div>
    `;
  });

  try {
    return await renderElementToPdfBlob(handle.element, options.orientation, options.pixelRatio);
  } finally {
    handle.dispose();
  }
}
