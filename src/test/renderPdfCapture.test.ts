import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// ─── mocks قبل الاستيراد (jsPDF + toCanvas + html2canvas) ──────────────────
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

const html2canvasSpy = vi.fn();
vi.mock('html2canvas', () => ({
  default: (...args: unknown[]) => html2canvasSpy(...args),
}));

import { renderElementToPdfBlob } from '@/lib/academyExport/renderPdf';

// ─── canvas وهمي يميّز الأبيض عن المحتوى عبر _blank ────────────────────────
function makeCtx() {
  let drawnFrom: any = null;
  return {
    fillStyle: '#ffffff',
    fillRect: vi.fn(),
    drawImage: vi.fn((src: any) => {
      drawnFrom = src;
    }),
    getImageData: vi.fn(() => {
      const data = new Uint8ClampedArray(64 * 64 * 4).fill(255);
      if (drawnFrom && drawnFrom._blank === false) data[0] = 0; // حبر
      return { data };
    }),
  };
}

function makeCanvas(opts: { width: number; height: number; blank: boolean }) {
  return {
    width: opts.width,
    height: opts.height,
    _blank: opts.blank,
    getContext: () => makeCtx(),
    toDataURL: vi.fn(() => 'data:image/png;base64,fake'),
  } as unknown as HTMLCanvasElement;
}

const realCreateElement = document.createElement.bind(document);

describe('renderElementToPdfBlob — التقاط الحاوية خارج الشاشة', () => {
  beforeAll(() => {
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (String(tagName).toLowerCase() === 'canvas') {
        return makeCanvas({ width: 1, height: 1, blank: true }) as HTMLCanvasElement;
      }
      return realCreateElement(tagName);
    }) as typeof document.createElement);
  });

  beforeEach(() => {
    addImageSpy.mockClear();
    addPageSpy.mockClear();
    toCanvasImpl = null;
    html2canvasSpy.mockReset();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('يمرر إزاحة النسخة (position/left/top) إلى toCanvas حتى لا تُرسم النسخة خارج viewBox', async () => {
    toCanvasImpl = vi.fn().mockResolvedValue(makeCanvas({ width: 1000, height: 800, blank: false }));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '800px';

    await renderElementToPdfBlob(element, 'portrait');

    expect(toCanvasImpl).toHaveBeenCalledWith(
      element,
      expect.objectContaining({
        style: expect.objectContaining({
          position: 'relative',
          left: '0',
          top: '0',
          transform: 'none',
        }),
      }),
    );
    expect(addImageSpy).toHaveBeenCalledTimes(1);
    expect(html2canvasSpy).not.toHaveBeenCalled();
  });

  it('يسقط إلى html2canvas عندما يأتي canvas أبيض من toCanvas بدل كتابة PDF أبيض', async () => {
    toCanvasImpl = vi.fn().mockResolvedValue(makeCanvas({ width: 1000, height: 800, blank: true }));
    html2canvasSpy.mockResolvedValue(makeCanvas({ width: 1000, height: 800, blank: false }));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '800px';

    const blob = await renderElementToPdfBlob(element, 'portrait');

    expect(blob).toBe(outputBlob);
    expect(html2canvasSpy).toHaveBeenCalledTimes(1);
    expect(addImageSpy).toHaveBeenCalledTimes(1);
  });

  it('يرمي خطأ واضحًا إذا كانت كل محاولات الالتقاط فارغة/بيضاء', async () => {
    toCanvasImpl = vi.fn().mockResolvedValue(makeCanvas({ width: 1000, height: 800, blank: true }));
    html2canvasSpy.mockResolvedValue(makeCanvas({ width: 1000, height: 800, blank: true }));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '800px';

    await expect(renderElementToPdfBlob(element, 'portrait')).rejects.toThrow(/فشل التقاط/);
    expect(html2canvasSpy).toHaveBeenCalled();
  });
});
