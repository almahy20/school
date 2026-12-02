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

let toCanvasImpl: ((...args: unknown[]) => unknown) | null = null;
vi.mock('html-to-image', () => ({
  toCanvas: (...args: unknown[]) => (toCanvasImpl as any)(...args),
}));

import { renderElementToPdfBlob } from '@/lib/academyExport/renderPdf';

// ─── بيئة canvas (jsdom بلا تنفيذ 2d) ─────────────────────────────────────
function makeMockCanvas(width: number, height: number) {
  return {
    width,
    height,
    getContext: () => ({
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    }),
    toDataURL: vi.fn(() => 'data:image/png;base64,fake'),
  } as unknown as HTMLCanvasElement;
}

const realCreateElement = document.createElement.bind(document);

// أبعاد A4 المستخدمة في renderPdf (هامش 8mm، portrait)
const CONTENT_W_MM = 194;
const CONTENT_H_MM = 281;

function sliceHeightsPx(canvasWidth: number): number[] {
  return addImageSpy.mock.calls.map((call) => {
    const heightMm = call[5] as number;
    return Math.round((heightMm * canvasWidth) / CONTENT_W_MM);
  });
}

describe('renderElementToPdfBlob — تقطيع الصفحات', () => {
  beforeAll(() => {
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (String(tagName).toLowerCase() === 'canvas') {
        return makeMockCanvas(1, 1) as HTMLCanvasElement;
      }
      return realCreateElement(tagName);
    }) as typeof document.createElement);
  });

  beforeEach(() => {
    addImageSpy.mockClear();
    addPageSpy.mockClear();
    toCanvasImpl = null;
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('يقطّع canvas أطول من صفحة A4 إلى عدة صفحات', async () => {
    // مصدر 1000×4000px: الارتفاع المكافئ ~776mm > 281mm (A4 portrait)
    toCanvasImpl = vi.fn().mockResolvedValue(makeMockCanvas(1000, 4000));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '4000px';

    const blob = await renderElementToPdfBlob(element, 'portrait');

    expect(blob).toBe(outputBlob);

    // pxPerPage = floor(281 * 1000 / 194) = 1448 → 3 صفحات (4000 / 1448)
    const expectedPxPerPage = Math.floor((CONTENT_H_MM * 1000) / CONTENT_W_MM);
    const expectedPages = Math.ceil(4000 / expectedPxPerPage);
    expect(expectedPages).toBe(3);

    expect(addImageSpy).toHaveBeenCalledTimes(expectedPages);
    expect(addPageSpy).toHaveBeenCalledTimes(expectedPages - 1);
  });

  it('لا يقطّع أي صف في منتصفه عند حدود الصفحات (التقطيع عند حدود الصفوف فقط)', async () => {
    // مصدر 1200×4000px — صفوف بارتفاع 300px لكل منها (حدود عند 300..3900)
    toCanvasImpl = vi.fn().mockResolvedValue(makeMockCanvas(1200, 4000));

    const element = realCreateElement('div');
    element.style.width = '1200px';
    element.style.height = '4000px';

    const rowBoundaries: number[] = [];
    for (let b = 300; b < 4000; b += 300) rowBoundaries.push(b);

    await renderElementToPdfBlob(element, 'portrait', 2, rowBoundaries);

    const pxPerPage = Math.floor((CONTENT_H_MM * 1200) / CONTENT_W_MM); // 1738
    // 1738 يسقط بين حدود 1500 و1800 — الصفحة يجب أن تنتهي عند 1500 لا 1738
    expect(pxPerPage % 300).not.toBe(0);

    const heights = sliceHeightsPx(1200);
    expect(heights.length).toBe(3);

    // نهايات الشرائح: كل صفحة (عدا الأخيرة) تنتهي عند حدّ صف كامل — لا سطر مقصوص أبدًا
    let acc = 0;
    const ends = heights.map((h) => (acc += h));
    ends.slice(0, -1).forEach((end) => {
      expect(end % 300).toBe(0);
    });
    expect(ends[ends.length - 1]).toBe(4000);
    // الشرائح تغطي الارتفاع كله
    expect(heights.reduce((a, b) => a + b, 0)).toBe(4000);
    // لم تُستخدم سعة الصفحة الكاملة (1738) — دليل أن القص تم عند حدود الصفوف
    expect(heights).not.toContain(pxPerPage);
  });

  it('لا يقطّع canvas ضمن صفحة واحدة', async () => {
    toCanvasImpl = vi.fn().mockResolvedValue(makeMockCanvas(1000, 1000));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '1000px';

    await renderElementToPdfBlob(element, 'portrait');

    expect(addImageSpy).toHaveBeenCalledTimes(1);
    expect(addPageSpy).not.toHaveBeenCalled();
  });
});
