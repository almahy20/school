import JSZip from 'jszip';
import type { SupabaseClient } from '@supabase/supabase-js';
import { renderSheetToPdfBlob, type SheetSection } from './renderPdf';

// ────────────────────────────────────────────────────────────────────────────
// تجميع أرشيف "تصدير بيانات الأكاديمية": ZIP يحوي PDFs
//   grades/<اسم-الفصل>.pdf      — كشف درجات لكل فصل
//   rosters/<اسم-الفصل>.pdf     — كشف أسماء طلاب الفصل وأرقام أولياء أمورهم
//   attendance/<اسم-الفصل>.pdf  — كشف حضور/غياب شهري أو سنوي لكل فصل
//   statistics.pdf              — إحصائيات الأكاديمية
// ────────────────────────────────────────────────────────────────────────────

export type ExportPeriod = 'monthly' | 'yearly';

export interface ExportIncludes {
  grades: boolean;
  statistics: boolean;
  roster: boolean;
  attendance: boolean;
}

export interface ExportAcademyArchiveOptions {
  supabase: SupabaseClient;
  schoolId: string;
  period: ExportPeriod;
  month?: number;
  year: number;
  includes: ExportIncludes;
}

export interface ExportAcademyArchiveResult {
  blob: Blob;
  fileName: string;
}

interface ExportClassRow {
  id: string;
  name: string;
}

interface ExportStudentRow {
  id: string;
  name: string;
  class_id: string | null;
  parent_phone: string | null;
  classes?: { name: string } | null;
}

interface ExportGradeRow {
  student_id: string;
  score: string | null;
  subject: string | null;
  term: string | null;
  date: string | null;
}

interface ExportAttendanceRow {
  student_id: string;
  status: string | null;
  date: string | null;
}

interface ExportData {
  classes: ExportClassRow[];
  students: ExportStudentRow[];
  parentNamesByStudent: Map<string, string>;
  parentPhonesByStudent: Map<string, string>;
  grades: ExportGradeRow[];
  attendance: ExportAttendanceRow[];
  teacherCount: number;
}

const MONTH_NAMES_AR = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function sanitizeFileName(name: string): string {
  return String(name).replace(/[/\\?%*:|"<>]/g, '_').trim() || 'فصل';
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function resolvePeriod(period: ExportPeriod, month: number | undefined, year: number) {
  if (period === 'monthly') {
    if (!month || month < 1 || month > 12) {
      throw new Error('يرجى اختيار شهر صحيح للتصدير الشهري');
    }
    const lastDay = daysInMonth(year, month);
    return {
      startDate: `${year}-${pad2(month)}-01`,
      endDate: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      fileName: `academy-export-${year}-${pad2(month)}.zip`,
      label: `تقرير شهر ${month} / ${year}`,
      months: [month],
    };
  }
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    fileName: `academy-export-${year}.zip`,
    label: `تقرير العام ${year}`,
    months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  };
}

// ─── جلب البيانات (متوازٍ) ─────────────────────────────────────────────────

export async function fetchExportData(
  supabase: SupabaseClient,
  schoolId: string,
  startDate: string,
  endDate: string,
): Promise<ExportData> {
  const [classesRes, studentsRes, gradesRes, attendanceRes, teachersRes] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name, grade_level, school_id, teacher_id')
      .eq('school_id', schoolId)
      .order('name'),
    supabase
      .from('students')
      .select('id, name, class_id, parent_phone, classes(name)')
      .eq('school_id', schoolId)
      .order('name'),
    supabase
      .from('grades')
      .select('student_id, score, subject, term, date')
      .eq('school_id', schoolId)
      .gte('date', startDate)
      .lte('date', endDate),
    supabase
      .from('attendance')
      .select('student_id, status, date')
      .eq('school_id', schoolId)
      .gte('date', startDate)
      .lte('date', endDate)
      // ترتيب ثابت حتى يكون "أول سجل لكل (طالب، يوم)" حتميًا عند التكرار
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('role', 'teacher'),
  ]);

  const classesErr = classesRes.error || studentsRes.error || gradesRes.error || attendanceRes.error || teachersRes.error;
  if (classesErr) {
    throw new Error((classesErr as { message?: string }).message || 'فشل تحميل بيانات الأكاديمية');
  }

  const classes = (classesRes.data || []) as ExportClassRow[];
  const students = (studentsRes.data || []) as ExportStudentRow[];
  const grades = (gradesRes.data || []) as ExportGradeRow[];
  const attendance = (attendanceRes.data || []) as ExportAttendanceRow[];
  const teacherCount = teachersRes.count || 0;

  // روابط أولياء الأمور ثم ملفاتهم الشخصية (بدفعات لتجنب حدود طول URL في PostgREST)
  const IN_BATCH_SIZE = 100;
  function chunk<T>(list: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  const studentIds = students.map((s) => s.id);
  const parentNamesByStudent = new Map<string, string>();
  const parentPhonesByStudent = new Map<string, string>();

  if (studentIds.length > 0) {
    const links: { student_id: string; parent_id: string }[] = [];
    for (const batch of chunk(studentIds, IN_BATCH_SIZE)) {
      const linksRes = await supabase
        .from('student_parents')
        .select('student_id, parent_id')
        .in('student_id', batch);
      if (linksRes.error) {
        throw new Error((linksRes.error as { message?: string }).message || 'فشل تحميل روابط أولياء الأمور');
      }
      links.push(...((linksRes.data || []) as { student_id: string; parent_id: string }[]));
    }

    const parentIds = Array.from(new Set(links.map((l) => l.parent_id))).filter(Boolean);
    const parentsById = new Map<string, { full_name: string | null; phone: string | null }>();

    if (parentIds.length > 0) {
      for (const batch of chunk(parentIds, IN_BATCH_SIZE)) {
        const profilesRes = await supabase
          .from('profiles')
          .select('id, full_name, phone')
          .in('id', batch);
        if (profilesRes.error) {
          throw new Error((profilesRes.error as { message?: string }).message || 'فشل تحميل بيانات أولياء الأمور');
        }
        (profilesRes.data || []).forEach((p: any) => {
          parentsById.set(p.id, { full_name: p.full_name, phone: p.phone });
        });
      }
    }

    links.forEach((l) => {
      const profile = parentsById.get(l.parent_id);
      if (profile?.full_name) parentNamesByStudent.set(l.student_id, profile.full_name);
      if (profile?.phone) parentPhonesByStudent.set(l.student_id, profile.phone);
    });
  }

  return {
    classes,
    students,
    parentNamesByStudent,
    parentPhonesByStudent,
    grades,
    attendance,
    teacherCount,
  };
}

// ─── مساعدات إحصائية ───────────────────────────────────────────────────────

function isNumeric(value: string | null | undefined): value is string {
  if (!value) return false;
  return !Number.isNaN(Number(String(value).trim()));
}

function classAttendanceRate(attendance: ExportAttendanceRow[], studentIds: Set<string>): string {
  let present = 0;
  let absent = 0;
  attendance.forEach((a) => {
    if (!studentIds.has(a.student_id)) return;
    if (a.status === 'present') present += 1;
    else if (a.status === 'absent') absent += 1;
  });
  if (present + absent === 0) return '—';
  return `${Math.round((present / (present + absent)) * 100)}%`;
}

function classAverageGrade(grades: ExportGradeRow[], studentIds: Set<string>): string {
  const numeric = grades.filter(
    (g) => studentIds.has(g.student_id) && isNumeric(g.score),
  );
  if (numeric.length === 0) return '—';
  const avg = numeric.reduce((acc, g) => acc + Number(String(g.score).trim()), 0) / numeric.length;
  return avg.toFixed(1);
}

// ─── بناة ملفات PDF ─────────────────────────────────────────────────────────

async function buildClassGradesPdf(
  cls: ExportClassRow,
  students: ExportStudentRow[],
  data: ExportData,
  periodLabel: string,
): Promise<Blob> {
  const classStudentIds = new Set(students.map((s) => s.id));
  const classGrades = data.grades.filter((g) => classStudentIds.has(g.student_id));

  const subjects = Array.from(new Set(classGrades.map((g) => g.subject).filter(Boolean))) as string[];

  const headers = ['م', 'اسم الطالب', ...(subjects.length > 0 ? subjects : ['الدرجات']), 'المجموع'];
  const rows = students.map((student, idx) => {
    const studentGrades = classGrades.filter((g) => g.student_id === student.id);

    const subjectCells = subjects.length > 0
      ? subjects.map((subject) => {
          const scores = studentGrades
            .filter((g) => g.subject === subject)
            .map((g) => String(g.score ?? '—'));
          return scores.length > 0 ? scores.join(' / ') : '—';
        })
      : [studentGrades.length > 0 ? 'مرصودة' : 'لم تُرصد'];

    const total = studentGrades.reduce(
      (acc, g) => (isNumeric(g.score) ? acc + Number(String(g.score).trim()) : acc),
      0,
    );

    return [idx + 1, student.name, ...subjectCells, studentGrades.length > 0 ? total : '—'];
  });

  const widthPx = Math.max(1000, 420 + subjects.length * 110);

  return renderSheetToPdfBlob({
    title: `كشف درجات فصل: ${cls.name}`,
    subtitle: `${periodLabel} — عدد الطلاب: ${students.length}`,
    sections: [{ headers, rows }],
    widthPx,
    orientation: 'landscape',
  });
}

async function buildStatisticsPdf(data: ExportData, periodLabel: string): Promise<Blob> {
  const allStudentIds = new Set(data.students.map((s) => s.id));
  const overallAttendance = classAttendanceRate(data.attendance, allStudentIds);
  const overallAverage = classAverageGrade(data.grades, allStudentIds);

  const perClassRows = data.classes.map((cls) => {
    const classStudentIds = new Set(
      data.students.filter((s) => s.class_id === cls.id).map((s) => s.id),
    );
    return [
      cls.name,
      classStudentIds.size,
      classAverageGrade(data.grades, classStudentIds),
      classAttendanceRate(data.attendance, classStudentIds),
    ];
  });

  const rows: (string | number)[][] = [
    ['عدد الطلاب', data.students.length],
    ['عدد الفصول', data.classes.length],
    ['عدد المعلمين', data.teacherCount],
    ['معدل الحضور (الفترة)', overallAttendance],
    ['متوسط الدرجات (الفترة)', overallAverage],
    ...perClassRows.map((r) => [
      `فصل: ${r[0]}`,
      `الطلاب: ${r[1]} | متوسط الدرجات: ${r[2]} | معدل الحضور: ${r[3]}`,
    ]),
  ];

  return renderSheetToPdfBlob({
    title: 'إحصائيات الأكاديمية',
    subtitle: periodLabel,
    sections: [{ headers: ['م', 'البند', 'القيمة'], rows: rows.map((r, i) => [i + 1, ...r]) }],
    widthPx: 820,
    orientation: 'portrait',
  });
}

/** كشف أسماء طلاب فصل واحد مع أرقام أولياء أمورهم (ملف لكل فصل داخل rosters/) */
async function buildClassRosterPdf(
  classLabel: string,
  students: ExportStudentRow[],
  data: ExportData,
  periodLabel: string,
): Promise<Blob> {
  const rows = students.map((student, idx) => [
    idx + 1,
    student.name,
    data.parentNamesByStudent.get(student.id) || '—',
    data.parentPhonesByStudent.get(student.id) || student.parent_phone || '—',
  ]);

  return renderSheetToPdfBlob({
    title: `كشف طلاب فصل: ${classLabel}`,
    subtitle: `${periodLabel} — عدد الطلاب: ${students.length}`,
    sections: [{ headers: ['م', 'اسم الطالب', 'اسم ولي الأمر', 'رقم ولي الأمر'], rows }],
    widthPx: 900,
    orientation: 'portrait',
    pixelRatio: 1,
  });
}

// علامات الحضور المختصرة داخل خلايا كشف الغياب
const ATTENDANCE_MARKS: Record<string, string> = {
  present: '✓',
  absent: '✗',
  late: 'ت',
  excused: 'ع',
};

/**
 * كشف حضور/غياب لفصل واحد: صف لكل طالب، عمود لكل يوم من الشهر (أو
 * قسم لكل شهر في التصدير السنوي)، مع ✓/✗ حسب بيانات جدول attendance.
 */
async function buildClassAttendancePdf(
  cls: ExportClassRow,
  students: ExportStudentRow[],
  data: ExportData,
  opts: { months: number[]; year: number; periodLabel: string },
): Promise<Blob> {
  // ترسيب حتمي: أول سجل لكل (طالب، يوم) هو المعتمد — السجلات المكررة
  // (جلسات متعددة بنفس اليوم) تُتجاهل بترتيب (date, created_at, id) الثابت
  // المطبّق في الاستعلام أعلاه.
  const statusByStudentDate = new Map<string, string>();
  data.attendance.forEach((a) => {
    if (!a.date) return;
    const key = `${a.student_id}|${a.date}`;
    if (statusByStudentDate.has(key)) return;
    statusByStudentDate.set(key, String(a.status || ''));
  });

  const sections: SheetSection[] = opts.months.map((month) => {
    const days = daysInMonth(opts.year, month);
    const headers = ['اسم الطالب', ...Array.from({ length: days }, (_, i) => i + 1), '✓', '✗'];

    const rows = students.map((student) => {
      let present = 0;
      let absent = 0;
      const marks: string[] = [];
      for (let day = 1; day <= days; day += 1) {
        const dateStr = `${opts.year}-${pad2(month)}-${pad2(day)}`;
        const status = statusByStudentDate.get(`${student.id}|${dateStr}`) || '';
        if (status === 'present') present += 1;
        else if (status === 'absent') absent += 1;
        marks.push(ATTENDANCE_MARKS[status] || '');
      }
      return [student.name, ...marks, present, absent];
    });

    return {
      heading: `شهر ${MONTH_NAMES_AR[month - 1]} ${opts.year}`,
      headers,
      rows,
    };
  });

  return renderSheetToPdfBlob({
    title: `كشف حضور وغياب فصل: ${cls.name}`,
    subtitle: `${opts.periodLabel} — عدد الطلاب: ${students.length} — ✓ حاضر ✗ غائب ت متأخر ع مستأذ`,
    sections,
    widthPx: 1400,
    orientation: 'landscape',
    pixelRatio: 1,
  });
}

// ─── التجميع النهائي للـ ZIP ───────────────────────────────────────────────

export async function exportAcademyArchive(
  options: ExportAcademyArchiveOptions,
): Promise<ExportAcademyArchiveResult> {
  const { supabase, schoolId, period, month, year, includes } = options;
  const { startDate, endDate, fileName, label, months } = resolvePeriod(period, month, year);

  const data = await fetchExportData(supabase, schoolId, startDate, endDate);

  const zip = new JSZip();

  // الطلاب المغطّون بفصول موجودة فعلاً + مجموعة "بدون فصل" التي تضم
  // الطلاب بلا class_id والطلاب "اليتامى" (class_id يشير لفصل غير موجود/محذوف)
  // حتى لا يختفي أي طالب من الكشوف — الكشف المختلط القديم كان يشملهم.
  const coveredClassIds = new Set(data.classes.map((c) => c.id));
  const unclassedStudents = data.students.filter(
    (s) => !s.class_id || !coveredClassIds.has(s.class_id),
  );
  const UNCLASSED: ExportClassRow = { id: '', name: 'بدون فصل' };

  const classStudentGroups: { cls: ExportClassRow; students: ExportStudentRow[] }[] = [
    ...data.classes.map((cls) => ({
      cls,
      students: data.students.filter((s) => s.class_id === cls.id),
    })),
  ];
  if (unclassedStudents.length > 0) {
    classStudentGroups.push({ cls: UNCLASSED, students: unclassedStudents });
  }

  if (includes.grades) {
    for (const { cls, students } of classStudentGroups) {
      if (students.length === 0) continue;
      const blob = await buildClassGradesPdf(cls, students, data, label);
      zip.file(`grades/${sanitizeFileName(cls.name)}.pdf`, blob);
    }
  }

  if (includes.statistics) {
    zip.file('statistics.pdf', await buildStatisticsPdf(data, label));
  }

  if (includes.roster) {
    for (const { cls, students } of classStudentGroups) {
      if (students.length === 0) continue;
      const blob = await buildClassRosterPdf(cls.name, students, data, label);
      zip.file(`rosters/${sanitizeFileName(cls.name)}.pdf`, blob);
    }
  }

  if (includes.attendance) {
    for (const { cls, students } of classStudentGroups) {
      if (students.length === 0) continue;
      const blob = await buildClassAttendancePdf(cls, students, data, { months, year, periodLabel: label });
      zip.file(`attendance/${sanitizeFileName(cls.name)}.pdf`, blob);
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  return { blob, fileName };
}
