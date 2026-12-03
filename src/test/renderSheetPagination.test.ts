import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// ─── mocks قبل الاستيراد (jsPDF + toCanvas) ────────────────────────────────
const addImageSpy = vi.fn();
const addPageSpy = vi.fn();
const outputBlob = new Blob(['pdf'], { type: 'application/pdf' });

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(function MockJsPDF(this: any, options: any) {
    const landscape = options?.orientation === 'landscape';
    this.internal = {
      pageSize: {
        getWidth: () => (landscape ? 297 : 210),
        getHeight: () => (landscape ? 210 : 297),
      },
    };
    this.addImage = addImageSpy;
    this.addPage = addPageSpy;
    this.output = vi.fn(() => outputBlob);
  }),
}));

const capturedPages: HTMLElement[] = [];

let toCanvasImpl: ((...args: unknown[]) => unknown) | null = null;
vi.mock('html-to-image', () => ({
  toCanvas: (...args: unknown[]) => (toCanvasImpl as any)(...args),
}));

import { renderSheetToPdfBlob } from '@/lib/academyExport/renderPdf';

// ─── بيئة canvas وهمية (jsdom بلا رسم فعلي) ───────────────────────────────

function mockCanvas(width: number, height: number) {
  const ctx = {
    fillStyle: '',
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => {
      const data = new Uint8ClampedArray(64 * 64 * 4).fill(255);
      data[0] = 50; // حبر — canvas غير فارغ
      return { data };
    },
  };
  return {
    width,
    height,
    getContext: () => ctx,
    toDataURL: vi.fn(() => 'data:image/png;base64,fake'),
  } as unknown as HTMLCanvasElement;
}

const realCreateElement = document.createElement.bind(document);

// ─── أبعاد مزيفة للاختبار (getBoundingClientRect) ─────────────────────────
// نعطي ارتفاعات ثابتة معروفة لكل عنصر حتى نتحقق حسابيًا من سعة الصفحات:
//   الترويسة 60، ترويسة «تابع —» 20، رأس الجدول 30، صف عادي 40، صف طويل 100

const ROW_SHORT_H = 40;
const ROW_TALL_H = 100;
const TITLE_H = 60;
const CONT_H = 20;
const THEAD_H = 30;

const isTallRow = (el: Element) => (el.textContent || '').includes('طويل');

const rectSpyHeight = (el: Element): number => {
  const he = el as HTMLElement;
  if (he.hasAttribute?.('data-sheet-title')) return TITLE_H;
  if (he.hasAttribute?.('data-sheet-continuation')) return CONT_H;
  if (he.hasAttribute?.('data-sheet-heading')) return 18;
  if (el.tagName === 'TR') {
    if (el.closest('thead')) return THEAD_H;
    return isTallRow(el) ? ROW_TALL_H : ROW_SHORT_H;
  }
  return 0;
};

describe('renderSheetToPdfBlob — سعة الصفحات وارتفاعات الصفوف', () => {
  let rectSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    rectSpy = vi
      .spyOn(Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const height = rectSpyHeight(this);
        return { width: 800, height, top: 0, left: 0, right: 800, bottom: height, x: 0, y: 0 } as DOMRect;
      });

    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (String(tagName).toLowerCase() === 'canvas') {
        return mockCanvas(1, 1) as HTMLCanvasElement;
      }
      return realCreateElement(tagName);
    }) as typeof document.createElement);
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    addImageSpy.mockClear();
    addPageSpy.mockClear();
    capturedPages.length = 0;
    toCanvasImpl = vi.fn(async (element: HTMLElement) => {
      capturedPages.push(element);
      return mockCanvas(1000, 800);
    });
  });

  it('يخصم ارتفاع ترويسة «تابع —» من سعة صفحات الاستمرار (لا تمتلئ الصفحة فوق طاقتها)', async () => {
    // 100 صف موحدة الارتفاع 40px — العرض 900px (portrait)
    const widthPx = 900;
    const rows = Array.from({ length: 100 }, (_, i) => [`طالب قصير ${i + 1}`, '—', '—', '—']);

    await renderSheetToPdfBlob({
      title: 'كشف تجريبي',
      sections: [{ headers: ['م', 'اسم الطالب', 'ولي الأمر', 'رقم'], rows }],
      widthPx,
      orientation: 'portrait',
      pixelRatio: 1,
    });

    // pageH = floor(281/194 × 900) = 1303 → usable = 1245
    const usable = Math.floor((281 / 194) * widthPx) - 48 - 10;
    const firstCap = usable - TITLE_H; // 1185
    const contCap = usable - CONT_H; // 1225

    // الصفحة الأولى: 30 (رأس) + n×40 ≤ 1185 → 28 صفًا
    // صفحات الاستمرار: 30 + n×40 ≤ 1225 → 29 صفًا (وليس 30 لو لم تُخصم الترويسة)
    expect(capturedPages).toHaveLength(4);
    const rowCount = capturedPages.map((el) => el.querySelectorAll('tbody tr').length);
    expect(rowCount).toEqual([28, 29, 29, 14]);
    expect(rowCount.reduce((a, b) => a + b, 0)).toBe(100);

    // الصفحات غير الأولى تحمل ترويسة «تابع —»
    expect(capturedPages[0].innerHTML).toContain('data-sheet-title');
    for (let p = 1; p < capturedPages.length; p += 1) {
      expect(capturedPages[p].innerHTML).toContain('data-sheet-continuation');
    }

    // التحقق الحسابي: محتوى كل صفحة لا يتجاوز سعته المخصومة منها الترويسة
    capturedPages.forEach((el, p) => {
      const used = THEAD_H + el.querySelectorAll('tbody tr').length * ROW_SHORT_H;
      expect(used).toBeLessThanOrEqual(p === 0 ? firstCap : contCap);
    });
  });

  it('يقيس ارتفاع كل صف على حدة فلا تُقص الصفوف الأطول من المتوسط', async () => {
    // 60 صفًا: كل سادس صف «طويل» (100px) والباقي 40px — أول وآخر صف قصيران
    // (لو اكتفينا بقياس أول/آخر صف لافترض الكود 40px للجميع وفاضت الصفحات)
    const rows = Array.from({ length: 60 }, (_, i) => {
      const tall = i % 6 === 2;
      return [tall ? `طالب طويل ${i + 1}` : `طالب قصير ${i + 1}`, '—', '—', '—'];
    });

    const widthPx = 900;
    const usable = Math.floor((281 / 194) * widthPx) - 48 - 10;
    const firstCap = usable - TITLE_H;
    const contCap = usable - CONT_H;

    await renderSheetToPdfBlob({
      title: 'كشف تجريبي',
      sections: [{ headers: ['م', 'اسم الطالب', 'ولي الأمر', 'رقم'], rows }],
      widthPx,
      orientation: 'portrait',
      pixelRatio: 1,
    });

    const totalTr = capturedPages.reduce((a, el) => a + el.querySelectorAll('tbody tr').length, 0);
    const totalTall = capturedPages.reduce(
      (a, el) => a + Array.from(el.querySelectorAll('tbody tr')).filter(isTallRow).length,
      0,
    );
    // لا يضيع أي صف — طويلًا كان أم قصيرًا
    expect(totalTr).toBe(60);
    expect(totalTall).toBe(10);

    // كل صفحة تحترم سعتها بقياس الارتفاعات الفعلية (30 رأس + مجموع الصفوف)
    capturedPages.forEach((el, p) => {
      const trs = Array.from(el.querySelectorAll('tbody tr'));
      const used = THEAD_H + trs.reduce((a, tr) => a + (isTallRow(tr) ? ROW_TALL_H : ROW_SHORT_H), 0);
      expect(used).toBeLessThanOrEqual(p === 0 ? firstCap : contCap);
    });
  });
});
