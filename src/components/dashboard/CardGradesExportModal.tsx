import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { useBranding } from '@/hooks/queries/useBranding';
import { useClassStudents } from '@/hooks/queries/useStudents';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import {
  FileDown,
  Loader2,
  School,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface SubjectTemplate {
  id: string;
  subject: string;
  score_type?: 'numeric' | 'text';
  max_score?: number;
  created_at?: string;
}

const ABSENT_VALUES = new Set(['غائب', 'غ', 'غياب', 'absent']);

function isAbsentScore(val?: string | null): boolean {
  if (!val) return false;
  return ABSENT_VALUES.has(val.trim().toLowerCase());
}

interface CardGradesExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  className: string;
  folderName: string;
  subjects: SubjectTemplate[];
}

export function CardGradesExportModal({
  isOpen,
  onClose,
  classId,
  className,
  folderName,
  subjects,
}: CardGradesExportModalProps) {
  const { user } = useAuth();
  const { data: branding } = useBranding();

  // Fixed to A4 Landscape for consistent printable PDF output
  const [showSchoolHeader, setShowSchoolHeader] = useState(true);
  const [showLogo] = useState(true);
  const [showTotals, setShowTotals] = useState(true);
  const [showPercentage, setShowPercentage] = useState(true);
  const [showSignatures, setShowSignatures] = useState(true);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Reuse unified class students cache (0ms if already loaded) and fetch only grades
  const {
    data: classStudentsData = [],
    isLoading: studentsLoading,
    error: studentsError,
    refetch: refetchStudents,
  } = useClassStudents(isOpen ? classId : null);

  const studentIds = useMemo(() => classStudentsData.map(s => s.id), [classStudentsData]);

  const {
    data: classGradesData = [],
    isLoading: gradesLoading,
    error: gradesError,
    refetch: refetchGrades,
  } = useQuery({
    queryKey: ['card-matrix-grades', classId, folderName, user?.schoolId, studentIds],
    queryFn: async () => {
      if (!user?.schoolId || studentIds.length === 0) return [];
      const { data, error: gErr } = await supabase
        .from('grades')
        .select('id, student_id, score, exam_template_id, subject, term, date')
        .eq('school_id', user.schoolId)
        .in('student_id', studentIds);
      if (gErr) throw gErr;
      return data || [];
    },
    enabled: isOpen && !!(user?.schoolId && classId) && studentIds.length > 0,
  });

  const students = useMemo(() => {
    const byStudent = new Map<string, any[]>();
    classGradesData.forEach((g: any) => {
      const arr = byStudent.get(g.student_id) || [];
      arr.push(g);
      byStudent.set(g.student_id, arr);
    });
    return classStudentsData.map(s => ({
      ...s,
      grades: byStudent.get(s.id) || [],
    }));
  }, [classStudentsData, classGradesData]);

  const isLoading = (studentsLoading && classStudentsData.length === 0) || (gradesLoading && classGradesData.length === 0 && studentIds.length > 0);
  const error = studentsError || gradesError;
  const refetch = async () => {
    await Promise.all([refetchStudents(), refetchGrades()]);
  };

  // Determine each subject's exam date (from recorded grades date, or template created_at)
  const subjectExamDates = useMemo(() => {
    const map = new Map<string, string>();
    subjects.forEach(subj => {
      let resolvedDate = '';
      for (const st of students) {
        const list = Array.isArray(st.grades) ? st.grades : [];
        const match = list.find((g: any) =>
          (g.exam_template_id === subj.id || (!g.exam_template_id && g.subject === subj.subject && g.term === folderName)) &&
          g.date
        );
        if (match?.date) {
          resolvedDate = String(match.date).slice(0, 10);
          break;
        }
      }
      if (!resolvedDate && subj.created_at) {
        resolvedDate = String(subj.created_at).slice(0, 10);
      }
      if (resolvedDate) {
        map.set(subj.id, resolvedDate);
      }
    });
    return map;
  }, [subjects, students, folderName]);

  const uniqueExamDates = useMemo(() => {
    return Array.from(new Set(subjectExamDates.values())).filter(Boolean);
  }, [subjectExamDates]);

  // Fetch attendance records for the exam dates so absent/present status appears when no grade was entered
  const { data: attendanceRecords = [] } = useQuery({
    queryKey: ['card-matrix-attendance', classId, uniqueExamDates, user?.schoolId],
    queryFn: async () => {
      if (!user?.schoolId || !classId || uniqueExamDates.length === 0) return [];
      const { data, error: attErr } = await supabase
        .from('attendance')
        .select('student_id, date, status')
        .eq('school_id', user.schoolId)
        .eq('class_id', classId)
        .in('date', uniqueExamDates);
      if (attErr) return [];
      return data || [];
    },
    enabled: isOpen && !!(user?.schoolId && classId) && uniqueExamDates.length > 0,
  });

  const attendanceMap = useMemo(() => {
    const map = new Map<string, string>();
    attendanceRecords.forEach((rec: any) => {
      if (rec.student_id && rec.date) {
        map.set(`${rec.student_id}_${String(rec.date).slice(0, 10)}`, rec.status);
      }
    });
    return map;
  }, [attendanceRecords]);

  // Check if any subjects are numeric to calculate totals
  const hasNumericSubjects = useMemo(() => {
    return subjects.some(s => s.score_type !== 'text');
  }, [subjects]);

  const totalMaxScore = useMemo(() => {
    return subjects.reduce((acc, s) => {
      if (s.score_type !== 'text') {
        return acc + (Number(s.max_score) || 100);
      }
      return acc;
    }, 0);
  }, [subjects]);

  // Transform into full matrix data
  const matrixData = useMemo(() => {
    return students.map(student => {
      const studentGradesList = Array.isArray(student.grades) ? student.grades : [];

      let totalNumericScore = 0;
      let hasAnyNumericGrade = false;
      let hasAnyAbsent = false;

      const subjectScores = subjects.map(subj => {
        const gradeRecord = studentGradesList.find((g: any) =>
          g.exam_template_id === subj.id ||
          (!g.exam_template_id && g.subject === subj.subject && (g.term === folderName))
        );

        const rawScore = gradeRecord ? String(gradeRecord.score).trim() : '';
        const examDate = subjectExamDates.get(subj.id) || '';
        const attendanceStatus = examDate ? (attendanceMap.get(`${student.id}_${examDate}`) || null) : null;
        const absent = isAbsentScore(rawScore) || (rawScore === '' && attendanceStatus === 'absent');

        if (absent) {
          hasAnyAbsent = true;
        }

        if (subj.score_type !== 'text' && rawScore !== '' && !absent) {
          const num = Number(rawScore);
          if (!isNaN(num)) {
            totalNumericScore += num;
            hasAnyNumericGrade = true;
          }
        }

        return {
          subjectId: subj.id,
          subjectName: subj.subject,
          scoreType: subj.score_type || 'text',
          maxScore: subj.max_score || 100,
          score: absent ? 'غائب' : rawScore,
          isAbsent: absent,
          attendanceStatus,
        };
      });

      const percentage = hasNumericSubjects && totalMaxScore > 0 && hasAnyNumericGrade
        ? Math.round((totalNumericScore / totalMaxScore) * 100)
        : null;

      let generalEvaluation = hasAnyAbsent ? 'غائب' : 'لم يُرصد';
      if (percentage !== null) {
        if (percentage >= 90) generalEvaluation = 'ممتاز';
        else if (percentage >= 80) generalEvaluation = 'جيد جداً';
        else if (percentage >= 70) generalEvaluation = 'جيد';
        else if (percentage >= 60) generalEvaluation = 'مقبول';
        else generalEvaluation = 'يحتاج لمتابعة';
      }

      return {
        id: student.id,
        name: student.name,
        subjectScores,
        totalNumericScore: hasAnyNumericGrade ? totalNumericScore : (hasAnyAbsent ? 'غائب' : 'لم يُرصد'),
        percentage: percentage !== null ? `${percentage}%` : (hasAnyAbsent ? 'غائب' : 'لم يُرصد'),
        generalEvaluation,
      };
    });
  }, [students, subjects, folderName, hasNumericSubjects, totalMaxScore, subjectExamDates, attendanceMap]);

  // Direct A4 Landscape PDF download without opening browser print dialog
  const handleExportPdf = async () => {
    const reportElement = document.getElementById('card-grades-printable-doc');
    if (!reportElement) {
      toast.error('تعذر العثور على الكشف لتصديره');
      return;
    }

    setIsExportingPdf(true);
    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      const canvas = await html2canvas(reportElement, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
      });

      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = pdf.internal.pageSize.getWidth(); // 297mm
      const pageHeight = pdf.internal.pageSize.getHeight(); // 210mm
      const margin = 8;
      const contentWidth = pageWidth - margin * 2;
      const contentHeight = pageHeight - margin * 2;
      const imgTotalHeightMm = (canvas.height * contentWidth) / canvas.width;

      if (imgTotalHeightMm <= contentHeight) {
        const imgData = canvas.toDataURL('image/png');
        pdf.addImage(imgData, 'PNG', margin, margin, contentWidth, imgTotalHeightMm);
      } else {
        const pxPerPage = Math.floor((contentHeight * canvas.width) / contentWidth);
        let offsetY = 0;
        let pageIndex = 0;

        while (offsetY < canvas.height) {
          const sliceHeightPx = Math.min(pxPerPage, canvas.height - offsetY);
          const pageCanvas = document.createElement('canvas');
          pageCanvas.width = canvas.width;
          pageCanvas.height = sliceHeightPx;
          const ctx = pageCanvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
            ctx.drawImage(
              canvas,
              0,
              offsetY,
              canvas.width,
              sliceHeightPx,
              0,
              0,
              canvas.width,
              sliceHeightPx,
            );
          }

          if (pageIndex > 0) {
            pdf.addPage();
          }
          const sliceHeightMm = (sliceHeightPx * contentWidth) / canvas.width;
          pdf.addImage(pageCanvas.toDataURL('image/png'), 'PNG', margin, margin, contentWidth, sliceHeightMm);

          offsetY += sliceHeightPx;
          pageIndex += 1;
        }
      }

      const safeFileName = `كشف_درجات_${folderName}_${className}.pdf`.replace(/[/\\?%*:|"<>]/g, '_');
      pdf.save(safeFileName);
      toast.success('تم تحميل ملف PDF بنجاح 📄');
    } catch (err) {
      console.error('PDF export error:', err);
      toast.error('حدث خطأ أثناء إنشاء ملف PDF');
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent
        className="max-w-6xl max-h-[92vh] flex flex-col p-0 overflow-hidden bg-slate-50 border-slate-200 text-right rounded-[32px]"
        dir="rtl"
      >
        <DialogTitle className="sr-only">تصدير كشف درجات الطلاب</DialogTitle>

        {/* Modal Top Header & Actions */}
        <div className="p-5 sm:p-6 bg-white border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0 shadow-xs">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 shadow-inner">
              <FileDown className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-black text-slate-900">تصدير كشف الدرجات</h2>
                <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100 border-indigo-200 font-bold text-xs">
                  {folderName}
                </Badge>
              </div>
              <div className="flex items-center gap-2 mt-1 flex-wrap">
                <span className="text-xs text-slate-400 font-bold">
                  {className} • {subjects.length} مواد دراسية • {students.length} طالب • A4 أفقي
                </span>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5 flex-wrap justify-end">
            <Button
              onClick={handleExportPdf}
              disabled={isExportingPdf || isLoading || students.length === 0}
              className="h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs gap-2 shadow-md transition-all"
            >
              {isExportingPdf ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  جاري تصدير PDF...
                </>
              ) : (
                <>
                  <FileDown className="w-4 h-4" />
                  تصدير كـ PDF
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Settings Bar */}
        <div className="px-6 py-3 bg-slate-100/90 border-b border-slate-200 flex items-center justify-between gap-4 flex-wrap text-xs font-bold text-slate-600 shrink-0">
          <div className="flex items-center gap-5 flex-wrap">
            {/* Toggle options */}
            <div className="flex items-center gap-2">
              <Switch checked={showSchoolHeader} onCheckedChange={setShowSchoolHeader} id="hdr" />
              <label htmlFor="hdr" className="cursor-pointer text-slate-700 select-none">ترويسة المدرسة</label>
            </div>

            {hasNumericSubjects && (
              <>
                <div className="flex items-center gap-2">
                  <Switch checked={showTotals} onCheckedChange={setShowTotals} id="tot" />
                  <label htmlFor="tot" className="cursor-pointer text-slate-700 select-none">المجموع</label>
                </div>
                <div className="flex items-center gap-2">
                  <Switch checked={showPercentage} onCheckedChange={setShowPercentage} id="pct" />
                  <label htmlFor="pct" className="cursor-pointer text-slate-700 select-none">النسبة والتقدير</label>
                </div>
              </>
            )}

            <div className="flex items-center gap-2">
              <Switch checked={showSignatures} onCheckedChange={setShowSignatures} id="sig" />
              <label htmlFor="sig" className="cursor-pointer text-slate-700 select-none">التوقيعات والختم</label>
            </div>
          </div>
        </div>

        {/* Modal Scrollable Document Preview */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-200/60 flex justify-center">
          <QueryStateHandler
            loading={isLoading}
            error={error}
            data={students}
            onRetry={refetch}
            loadingMessage="جاري تجميع درجات جميع المواد..."
            isEmpty={students.length === 0}
            emptyMessage="لا يوجد طلاب في هذا الفصل."
          >
            {/* The Exact Printable Container */}
            <div
              id="card-grades-printable-doc"
              className="bg-white rounded-2xl shadow-xl p-6 sm:p-8 text-slate-900 mx-auto transition-all border border-slate-200 w-full max-w-[1100px]"
              style={{ fontFamily: "'Cairo', 'Segoe UI', Tahoma, sans-serif" }}
            >
              {/* Header */}
              {showSchoolHeader && (
                <div style={{ borderBottom: '2.5px solid #1e293b', paddingBottom: '16px', marginBottom: '20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px' }}>
                  {/* Right: School & Class Info */}
                  <div style={{ flex: '1 1 0%', textAlign: 'right' }}>
                    <h1 style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a', margin: '0 0 6px 0' }}>
                      {branding?.name || 'إدارة المدرسة'}
                    </h1>
                    <div style={{ display: 'inline-block', backgroundColor: '#f1f5f9', padding: '4px 12px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', fontWeight: 800, color: '#334155' }}>
                      الفصل: {className}
                    </div>
                  </div>

                  {/* Center: Month / Folder Title in Large Font without "الكارت" */}
                  <div style={{ flex: '2 1 0%', textAlign: 'center', padding: '0 8px' }}>
                    <h2 style={{ fontSize: '26px', fontWeight: 900, color: '#1e1b4b', margin: '0 0 4px 0', letterSpacing: '-0.3px', lineHeight: 1.25 }}>
                      {folderName}
                    </h2>
                    <p style={{ fontSize: '13px', fontWeight: 700, color: '#64748b', margin: 0 }}>
                      كشف رصد وتقييم درجات الطلاب الرسمي
                    </p>
                  </div>

                  {/* Left: Logo & Date */}
                  <div style={{ flex: '1 1 0%', textAlign: 'left', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                    {showLogo && branding?.logo_url ? (
                      <img
                        src={branding.logo_url}
                        alt="شعار المدرسة"
                        style={{ height: '56px', width: '56px', objectFit: 'contain', borderRadius: '10px', border: '1px solid #e2e8f0' }}
                      />
                    ) : (
                      <div style={{ height: '48px', width: '48px', borderRadius: '12px', backgroundColor: '#f1f5f9', border: '1px solid #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                        <School className="w-6 h-6" />
                      </div>
                    )}
                    <span style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8' }}>
                      تاريخ الإصدار: {new Date().toLocaleDateString('ar-SA')}
                    </span>
                  </div>
                </div>
              )}

              {/* Matrix Table */}
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', direction: 'rtl' }}>
                <thead>
                  <tr style={{ backgroundColor: '#1e293b', color: '#ffffff' }}>
                    <th style={{ padding: '10px 6px', width: '36px', textAlign: 'center', border: '1.5px solid #64748b', backgroundColor: '#1e293b', color: '#ffffff', fontWeight: 900 }}>
                      <span style={{ color: '#ffffff' }}>م</span>
                    </th>
                    <th style={{ padding: '10px 12px', textAlign: 'right', minWidth: '160px', border: '1.5px solid #64748b', backgroundColor: '#1e293b', color: '#ffffff', fontWeight: 900 }}>
                      <span style={{ color: '#ffffff' }}>اسم الطالب</span>
                    </th>
                    {subjects.map(s => (
                      <th
                        key={s.id}
                        style={{
                          padding: '10px 6px',
                          textAlign: 'center',
                          border: '1.5px solid #64748b',
                          minWidth: '85px',
                          backgroundColor: '#1e293b',
                          color: '#ffffff',
                        }}
                      >
                        <div className="th-subject-name" style={{ color: '#ffffff', fontWeight: 900, fontSize: '13px', lineHeight: 1.3 }}>
                          {s.subject}
                        </div>
                        {s.score_type !== 'text' && (
                          <div className="th-subject-score" style={{ fontSize: '11px', fontWeight: 700, color: '#93c5fd', marginTop: '2px' }}>
                            ({s.max_score || 100})
                          </div>
                        )}
                      </th>
                    ))}
                    {hasNumericSubjects && showTotals && (
                      <th className="total-header" style={{ padding: '10px 6px', textAlign: 'center', border: '1.5px solid #64748b', minWidth: '70px', backgroundColor: '#312e81', color: '#ffffff', fontWeight: 900 }}>
                        <div style={{ color: '#ffffff', fontWeight: 900 }}>المجموع</div>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#c7d2fe', marginTop: '2px' }}>({totalMaxScore})</div>
                      </th>
                    )}
                    {hasNumericSubjects && showPercentage && (
                      <>
                        <th style={{ padding: '10px 6px', textAlign: 'center', border: '1.5px solid #64748b', minWidth: '65px', backgroundColor: '#1e1b4b', color: '#ffffff', fontWeight: 900 }}>
                          <span style={{ color: '#ffffff' }}>النسبة</span>
                        </th>
                        <th style={{ padding: '10px 6px', textAlign: 'center', border: '1.5px solid #64748b', minWidth: '80px', backgroundColor: '#0f172a', color: '#ffffff', fontWeight: 900 }}>
                          <span style={{ color: '#ffffff' }}>التقدير</span>
                        </th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody style={{ fontWeight: 700, color: '#0f172a' }}>
                  {matrixData.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={idx % 2 === 1 ? 'bg-zebra' : ''}
                      style={{ backgroundColor: idx % 2 === 1 ? '#f8fafc' : '#ffffff' }}
                    >
                      <td style={{ padding: '6px', textAlign: 'center', color: '#64748b', border: '1.5px solid #94a3b8' }}>
                        {idx + 1}
                      </td>
                      <td className="student-name-cell" style={{ padding: '6px 12px', textAlign: 'right', fontWeight: 800, border: '1.5px solid #94a3b8' }}>
                        {row.name}
                      </td>
                      {row.subjectScores.map(scoreItem => {
                        let badgeClass = '';
                        if (scoreItem.isAbsent) badgeClass = 'badge-absent';
                        else if (scoreItem.score === 'ممتاز') badgeClass = 'badge-excellent';
                        else if (scoreItem.score === 'جيد جداً') badgeClass = 'badge-very-good';
                        else if (scoreItem.score === 'جيد') badgeClass = 'badge-good';
                        else if (scoreItem.score === 'مجتاز') badgeClass = 'badge-pass';
                        else if (scoreItem.score === 'غير مجتاز' || scoreItem.score === 'ضعيف') badgeClass = 'badge-fail';

                        return (
                          <td
                            key={scoreItem.subjectId}
                            style={{ padding: '6px', textAlign: 'center', border: '1.5px solid #94a3b8' }}
                          >
                            {scoreItem.isAbsent ? (
                              <span
                                className="badge-absent"
                                style={{
                                  backgroundColor: '#ffe4e6',
                                  color: '#be123c',
                                  fontWeight: 800,
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-block',
                                }}
                              >
                                غائب
                              </span>
                            ) : scoreItem.score === '' ? (
                              <span
                                className="badge-ungraded"
                                style={{
                                  color: '#64748b',
                                  fontWeight: 700,
                                  fontSize: '10.5px',
                                  display: 'inline-block',
                                  lineHeight: 1.25,
                                }}
                              >
                                لم يُرصد
                                {(scoreItem.attendanceStatus === 'present' || scoreItem.attendanceStatus === 'late') && (
                                  <span
                                    className="attendance-sub"
                                    style={{
                                      display: 'block',
                                      fontSize: '9px',
                                      color: '#059669',
                                      fontWeight: 800,
                                    }}
                                  >
                                    (حاضر)
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span className={badgeClass}>
                                {scoreItem.score}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      {hasNumericSubjects && showTotals && (
                        <td className="total-cell" style={{ padding: '6px', textAlign: 'center', fontWeight: 900, backgroundColor: '#eef2ff', color: '#1e1b4b', border: '1.5px solid #94a3b8' }}>
                          {row.totalNumericScore}
                        </td>
                      )}
                      {hasNumericSubjects && showPercentage && (
                        <>
                          <td className="pct-cell" style={{ padding: '6px', textAlign: 'center', fontWeight: 900, color: '#4338ca', border: '1.5px solid #94a3b8' }}>
                            {row.percentage}
                          </td>
                          <td style={{ padding: '6px', textAlign: 'center', border: '1.5px solid #94a3b8' }}>
                            <span
                              className={cn(
                                row.generalEvaluation === 'ممتاز' ? 'badge-excellent' :
                                row.generalEvaluation === 'جيد جداً' ? 'badge-very-good' :
                                row.generalEvaluation === 'جيد' ? 'badge-good' :
                                row.generalEvaluation === 'مقبول' ? 'badge-pass' :
                                row.generalEvaluation === 'غائب' ? 'badge-absent' :
                                row.generalEvaluation === 'لم يُرصد' ? 'badge-ungraded' : ''
                              )}
                            >
                              {row.generalEvaluation}
                            </span>
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Signatures & Accreditation */}
              {showSignatures && (
                <div className="signatures-block" style={{ marginTop: '30px', paddingTop: '20px', borderTop: '2px solid #cbd5e1', display: 'flex', justifyContent: 'space-around', textAlign: 'center' }}>
                  <div className="sig-col" style={{ width: '30%', textAlign: 'center' }}>
                    <p style={{ fontSize: '12px', fontWeight: 800, color: '#334155', margin: 0 }}>معلم / مربي الفصل</p>
                    <div className="sig-line" style={{ marginTop: '40px', borderBottom: '1.5px dashed #94a3b8', width: '80%', margin: '40px auto 0' }} />
                  </div>
                  <div className="sig-col" style={{ width: '30%', textAlign: 'center' }}>
                    <p style={{ fontSize: '12px', fontWeight: 800, color: '#334155', margin: 0 }}>وكيل الشؤون التعليمية</p>
                    <div className="sig-line" style={{ marginTop: '40px', borderBottom: '1.5px dashed #94a3b8', width: '80%', margin: '40px auto 0' }} />
                  </div>
                  <div className="sig-col" style={{ width: '30%', textAlign: 'center' }}>
                    <p style={{ fontSize: '12px', fontWeight: 800, color: '#334155', margin: 0 }}>مدير المدرسة والختم الرسمي</p>
                    <div className="sig-line" style={{ marginTop: '40px', borderBottom: '1.5px dashed #94a3b8', width: '80%', margin: '40px auto 0' }} />
                  </div>
                </div>
              )}
            </div>
          </QueryStateHandler>
        </div>
      </DialogContent>
    </Dialog>
  );
}
