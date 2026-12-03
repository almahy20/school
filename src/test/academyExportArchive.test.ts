import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

// ─── mocks: jszip + renderPdf (نلتقط نداءات الكشوف بدل PDF حقيقي) ───────────

const zipStore = vi.hoisted(() => ({ instances: [] as { files: Record<string, Blob> }[] }));

vi.mock('jszip', () => ({
  default: class MockJSZip {
    files: Record<string, Blob> = {};
    constructor() {
      zipStore.instances.push(this as unknown as { files: Record<string, Blob> });
    }
    file(name: string, blob: Blob) {
      this.files[name] = blob;
      return this;
    }
    async generateAsync() {
      return new Blob(['zip'], { type: 'application/zip' });
    }
  },
}));

const renderSheetMock = vi.hoisted(() =>
  vi.fn(async (options: { title: string; sections: { rows: (string | number)[][] }[] }) => {
    void options;
    return new Blob(['pdf'], { type: 'application/pdf' });
  }),
);

vi.mock('@/lib/academyExport/renderPdf', () => ({
  renderSheetToPdfBlob: renderSheetMock,
}));

import { exportAcademyArchive } from '@/lib/academyExport/buildArchive';

// ─── عميل Supabase وهمي قابل للسلسلة والانتظار ────────────────────────────

function makeFakeSupabase(tables: Record<string, (state: { head: boolean }) => unknown>) {
  const builder = (table: string) => {
    const state = { head: false };
    const q: Record<string, unknown> = {
      select(_cols: string, opts?: { head?: boolean }) {
        if (opts?.head) state.head = true;
        return q;
      },
      eq: () => q,
      gte: () => q,
      lte: () => q,
      order: () => q,
      in: () => q,
      then(onOk: (v: unknown) => unknown, onErr: (e: unknown) => unknown) {
        const result = tables[table] ? tables[table](state) : { data: [], error: null, count: null };
        return Promise.resolve(result).then(onOk, onErr);
      },
    };
    return q;
  };
  return { from: (t: string) => builder(t) } as unknown as SupabaseClient;
}

// ─── بيانات الاختبار ───────────────────────────────────────────────────────
// فصل واحد موجود + طالب يتيم (class_id لفصل محذوف) + طالب بلا class_id

const STUDENTS = [
  { id: 's1', name: 'طالب الفصل', class_id: 'c1', parent_phone: '01000000001', classes: { name: 'فصل الأول' } },
  { id: 's2', name: 'طالب يتيم', class_id: 'cx-deleted', parent_phone: '01000000002', classes: null },
  { id: 's3', name: 'طالب بلا فصل', class_id: null, parent_phone: '01000000003', classes: null },
];

const PARENTS = [
  { id: 'p1', full_name: 'ولي الفصل', phone: '01011111111' },
  { id: 'p2', full_name: 'ولي اليتيم', phone: '01022222222' },
  { id: 'p3', full_name: 'ولي البلا فصل', phone: '01033333333' },
];

// سجلان لنفس الطالب اليتيم في نفس اليوم: الأول حاضر — يجب أن يفوز
const ATTENDANCE = [
  { student_id: 's2', status: 'present', date: '2026-03-01' },
  { student_id: 's2', status: 'absent', date: '2026-03-01' },
  { student_id: 's3', status: 'absent', date: '2026-03-02' },
  { student_id: 's1', status: 'present', date: '2026-03-03' },
];

function buildFakeSupabase() {
  return makeFakeSupabase({
    classes: () => ({ data: [{ id: 'c1', name: 'فصل الأول' }], error: null, count: null }),
    students: () => ({ data: STUDENTS, error: null, count: null }),
    grades: () => ({ data: [], error: null, count: null }),
    attendance: () => ({ data: ATTENDANCE, error: null, count: null }),
    student_parents: () => ({
      data: [
        { student_id: 's1', parent_id: 'p1' },
        { student_id: 's2', parent_id: 'p2' },
        { student_id: 's3', parent_id: 'p3' },
      ],
      error: null,
      count: null,
    }),
    profiles: (state) => {
      if (state.head) return { data: null, error: null, count: 2 };
      return { data: PARENTS, error: null, count: null };
    },
  });
}

function sheetCalls(titlePart: string) {
  return renderSheetMock.mock.calls.filter((c) => String(c[0].title).includes(titlePart));
}

describe('exportAcademyArchive — التغطية والترسيب', () => {
  beforeEach(() => {
    zipStore.instances.length = 0;
    renderSheetMock.mockClear();
  });

  it('الطالب اليتيم (class_id لفصل محذوف) يظهر في كشوف بدون فصل: الدرجات والأسماء والحضور', async () => {
    const result = await exportAcademyArchive({
      supabase: buildFakeSupabase(),
      schoolId: 'sch1',
      period: 'monthly',
      month: 3,
      year: 2026,
      includes: { grades: true, statistics: true, roster: true, attendance: true },
    });

    expect(result.fileName).toBe('academy-export-2026-03.zip');

    const zip = zipStore.instances[0];
    expect(zip).toBeTruthy();
    const fileNames = Object.keys(zip.files);

    // مجموعة «بدون فصل» تُنشأ في كل الكشوف المتاحة
    expect(fileNames).toContain('rosters/بدون فصل.pdf');
    expect(fileNames).toContain('grades/بدون فصل.pdf');
    expect(fileNames).toContain('attendance/بدون فصل.pdf');
    expect(fileNames).toContain('rosters/فصل الأول.pdf');
    expect(fileNames).toContain('attendance/فصل الأول.pdf');
    expect(fileNames).toContain('statistics.pdf');

    // كشف الأسماء «بدون فصل» يضم اليتيم وطالب بلا class_id مع أرقام أولياء أمورهم
    const rosterCalls = sheetCalls('كشف طلاب فصل: بدون فصل');
    expect(rosterCalls).toHaveLength(1);
    const rosterRows = rosterCalls[0][0].sections[0].rows as (string | number)[][];
    const rosterNames = rosterRows.map((r) => r[1]);
    expect(rosterNames).toContain('طالب يتيم');
    expect(rosterNames).toContain('طالب بلا فصل');
    const orphanRow = rosterRows.find((r) => r[1] === 'طالب يتيم');
    expect(orphanRow?.[2]).toBe('ولي اليتيم');
    expect(orphanRow?.[3]).toBe('01022222222');
  });

  it('سجلات الحضور المكررة لنفس الطالب واليوم: أول سجل (date/created_at/id) يفوز بشكل حتمي', async () => {
    await exportAcademyArchive({
      supabase: buildFakeSupabase(),
      schoolId: 'sch1',
      period: 'monthly',
      month: 3,
      year: 2026,
      includes: { grades: false, statistics: false, roster: false, attendance: true },
    });

    const attendanceCalls = sheetCalls('كشف حضور وغياب فصل: بدون فصل');
    expect(attendanceCalls).toHaveLength(1);

    const rows = attendanceCalls[0][0].sections[0].rows as (string | number)[][];
    // 31 يومًا + الاسم + عدد ✓/✗
    const orphanRow = rows.find((r) => r[0] === 'طالب يتيم') as (string | number)[];
    expect(orphanRow).toBeTruthy();
    expect(orphanRow[1]).toBe('✓'); // اليوم الأول: أول سجل (حاضر) هو المعتمد
    expect(orphanRow[32]).toBe(1); // عدد الحضور
    expect(orphanRow[33]).toBe(0); // عدد الغياب — السجل المكرر (غائب) مُتجاهَل

    const noClassRow = rows.find((r) => r[0] === 'طالب بلا فصل') as (string | number)[];
    expect(noClassRow[2]).toBe('✗'); // اليوم الثاني غائب
    expect(noClassRow[33]).toBe(1);
  });
});
