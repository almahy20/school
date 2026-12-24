import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useMemo } from 'react';
import { logger } from '@/utils/logger';
import { getAuthToken } from '@/utils/getAuthToken';
import { buildArabicSearchPatterns, matchesArabic } from '@/utils/arabicSearch';

export interface Parent {
  id: string; // user_id
  full_name: string;
  phone: string;
  school_id: string | null;
  created_at: string;
  /** آخر ظهور للحساب — يُجلب مع بيانات ولي الأمر بدلاً من استعلام منفصل */
  last_seen?: string | null;
  approval_status?: string;
  user_role_id?: string;
  children?: { id: string; name: string; class_name?: string }[];
}

async function getFunctionErrorMessage(error: unknown, fallback: string) {
  const response = (error as { context?: Response })?.context;
  if (!response) return (error as Error)?.message || fallback;
  try {
    const payload = await response.clone().json();
    return payload?.error || payload?.message || (error as Error)?.message || fallback;
  } catch {
    try {
      const text = await response.clone().text();
      return text || (error as Error)?.message || fallback;
    } catch {
      return (error as Error)?.message || fallback;
    }
  }
}

/** Helper: invoke admin-users edge function with valid auth token */
async function invokeAdminUsers(body: object) {
  const token = await getAuthToken();
  return supabase.functions.invoke('admin-users', {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function fetchAllParents(schoolId?: string | null): Promise<Parent[]> {
  if (!schoolId) return [];

  // ✅ Parallelized Execution: Run ALL queries concurrently in ONE roundtrip (Zero Waterfall)
  const [userRolesRes, classesRes, linksRes, studentsRes, profilesRes] = await Promise.all([
    supabase
      .from('user_roles')
      .select('user_id, id, approval_status, role, school_id')
      .eq('role', 'parent')
      .or(`school_id.eq.${schoolId},school_id.is.null`),
    supabase.from('classes').select('id, name').eq('school_id', schoolId).limit(200),
    supabase
      .from('student_parents')
      .select('parent_id, student_id, students(id, name, class_id)')
      .eq('school_id', schoolId),
    supabase
      .from('students')
      .select('id, name, class_id, parent_phone')
      .eq('school_id', schoolId)
      .not('parent_phone', 'is', null)
      .limit(2000),
    supabase
      .from('profiles')
      .select('id, full_name, phone, email, school_id, created_at, last_seen')
      .or(`school_id.eq.${schoolId},school_id.is.null`)
      .order('full_name'),
  ]);

  if (userRolesRes.error) throw userRolesRes.error;
  if (profilesRes.error) throw profilesRes.error;
  const userRoles = userRolesRes.data || [];
  const profilesRaw = profilesRes.data || [];
  if (userRoles.length === 0 || profilesRaw.length === 0) return [];

  const userRolesMap = new Map<string, any>();
  userRoles.forEach(ur => userRolesMap.set(ur.user_id, ur));

  const classMap = new Map<string, string>();
  (classesRes.data || []).forEach((c: any) => classMap.set(c.id, c.name));

  const links = linksRes.data || [];
  const studentsByPhone = studentsRes.data || [];

  // Group links by parent_id for O(1) lookup
  const linksByParent = new Map<string, any[]>();
  links.forEach((l: any) => {
    if (!linksByParent.has(l.parent_id)) linksByParent.set(l.parent_id, []);
    linksByParent.get(l.parent_id)!.push(l);
  });

  // Group students by normalized phone (last 10 digits) for O(1) lookup
  const studentsByPhoneMap = new Map<string, any[]>();
  studentsByPhone.forEach((s: any) => {
    const raw = s.parent_phone?.trim();
    if (raw) {
      const digits = raw.replace(/\D/g, '');
      const key = digits.length >= 10 ? digits.slice(-10) : digits;
      if (key) {
        if (!studentsByPhoneMap.has(key)) studentsByPhoneMap.set(key, []);
        studentsByPhoneMap.get(key)!.push(s);
      }
    }
  });

  const data = (profilesRaw as any[])
    .filter((profile) => userRolesMap.has(profile.id))
    .map((profile) => {
      const roleRecord = userRolesMap.get(profile.id);
      const parentLinks = linksByParent.get(profile.id) || [];
      const linkedStudents = parentLinks.map((l: any) => l.students).filter(Boolean);

      const profileDigits = profile.phone ? profile.phone.replace(/\D/g, '') : '';
      const lookupKey = profileDigits.length >= 10 ? profileDigits.slice(-10) : profileDigits;
      const phoneStudents = lookupKey ? (studentsByPhoneMap.get(lookupKey) || []) : [];

      // Combine & deduplicate
      const studentMap = new Map<string, any>();
      linkedStudents.forEach((s: any) => studentMap.set(s.id, s));
      phoneStudents.forEach((s: any) => studentMap.set(s.id, s));

      return {
        ...profile,
        approval_status: roleRecord?.approval_status || 'approved',
        user_role_id: roleRecord?.id,
        children: Array.from(studentMap.values()).map((s: any) => ({
          id: s.id,
          name: s.name,
          class_name: classMap.get(s.class_id) || 'بدون فصل',
        })),
      };
    }) as Parent[];

  // Auto-heal missing links in background
  try {
    const missingLinks: any[] = [];
    data.forEach((p) => {
      const parentLinks = linksByParent.get(p.id) || [];
      const existingStudentIds = new Set(parentLinks.map((l: any) => l.student_id));
      (p.children || []).forEach((c) => {
        if (!existingStudentIds.has(c.id)) {
          missingLinks.push({
            school_id: schoolId,
            student_id: c.id,
            parent_id: p.id,
          });
        }
      });
    });

    if (missingLinks.length > 0) {
      supabase.from('student_parents').upsert(missingLinks, { onConflict: 'student_id,parent_id' }).then();
    }
  } catch { /* ignore background heal errors */ }

  return data;
}

// ─── useAllParents Hook (Parallelized cached fetch for the school) ──────────
export function useAllParents(options?: { enabled?: boolean }) {
  const { user, session } = useAuth();
  const schoolId = user?.schoolId;

  return useQuery({
    queryKey: ['parents', 'all', schoolId],
    queryFn: () => fetchAllParents(schoolId),
    enabled: !!(session && schoolId) && (options?.enabled ?? true),
    placeholderData: keepPreviousData,
    staleTime: 3 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

// ─── useParents Hook (Instant in-memory 0ms search & filter) ────────────────
export function useParents(page = 1, pageSize = 15, search = '', status = 'الكل') {
  const allParentsQuery = useAllParents();
  const allParents = useMemo(() => allParentsQuery.data || [], [allParentsQuery.data]);

  const filteredData = useMemo(() => {
    if (!allParents.length) return { data: [], count: 0 };

    const cleanSearch = search.trim();
    const cleanPhone = cleanSearch.replace(/\D/g, '');

    const filtered = allParents.filter((parent) => {
      // 1. Status Filter
      if (status !== 'الكل') {
        const isApproved = parent.approval_status === 'approved';
        if (status === 'معتمد' && !isApproved) return false;
        if (status === 'معلق' && isApproved) return false;
      }

      // 2. Instant Arabic Search & Phone Match
      if (cleanSearch) {
        const nameMatch = matchesArabic(parent.full_name, cleanSearch);
        const phoneMatch = cleanPhone.length >= 3 && Boolean(parent.phone && parent.phone.includes(cleanPhone));
        const childMatch = Boolean(parent.children && parent.children.some(c => matchesArabic(c.name, cleanSearch)));
        if (!nameMatch && !phoneMatch && !childMatch) return false;
      }

      return true;
    });

    const from = (page - 1) * pageSize;
    const to = from + pageSize;
    const paginated = filtered.slice(from, to);

    return {
      data: paginated,
      count: filtered.length,
    };
  }, [allParents, page, pageSize, search, status]);

  return {
    ...allParentsQuery,
    data: filteredData,
  };
}

export interface PendingParent {
  id: string;
  full_name: string;
  phone: string;
  created_at: string;
  user_role_id?: string;
  approval_status?: string;
  children_count?: number;
}

export function usePendingParents(limit = 100) {
  const { user, session } = useAuth();

  return useQuery({
    queryKey: ['pending-parents', user?.schoolId, limit],
    queryFn: async () => {
      if (!user?.schoolId) return [];

      const { data: rolesData, error: rolesError } = await supabase
        .from('user_roles')
        .select('id, user_id, created_at, approval_status')
        .or(`school_id.eq.${user.schoolId},school_id.is.null`)
        .eq('role', 'parent')
        .eq('approval_status', 'pending')
        .limit(limit);

      if (rolesError) throw rolesError;
      if (!rolesData || rolesData.length === 0) return [];

      const userIds = rolesData.map((r: any) => r.user_id).filter(Boolean);
      const profilesMap = new Map<string, any>();

      if (userIds.length > 0) {
        const { data: profilesData, error: profilesError } = await supabase
          .from('profiles')
          .select('id, full_name, phone')
          .in('id', userIds);

        if (!profilesError && profilesData) {
          profilesData.forEach((p: any) => profilesMap.set(p.id, p));
        }
      }

      return rolesData.map((r: any) => {
        const profile = profilesMap.get(r.user_id);
        return {
          id: r.user_id,
          user_role_id: r.id,
          full_name: profile?.full_name || 'غير معروف',
          phone: profile?.phone || 'غير مسجل',
          created_at: r.created_at,
          approval_status: r.approval_status,
        };
      }) as PendingParent[];
    },
    enabled: !!session && !!user?.schoolId,
    staleTime: 60 * 1000,
  });
}

export function useParent(id: string | undefined | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['parent', id],
    queryFn: async () => {
      if (!id) return null;
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, phone, email, school_id, created_at, last_seen')
        .eq('id', id)
        .maybeSingle();
      if (error && error.code !== 'PGRST116') throw error;
      return data as Parent;
    },
    initialData: () => {
      if (!id) return undefined;
      const allQueries = queryClient.getQueriesData<Parent[]>({ queryKey: ['parents', 'all'] });
      for (const [, list] of allQueries) {
        if (Array.isArray(list)) {
          const match = list.find((p) => p.id === id);
          if (match) return match;
        }
      }
      return undefined;
    },
    initialDataUpdatedAt: () => {
      const queries = queryClient.getQueryCache().findAll({ queryKey: ['parents', 'all'] });
      let latest = 0;
      for (const q of queries) {
        if (q.state.dataUpdatedAt > latest) latest = q.state.dataUpdatedAt;
      }
      return latest;
    },
    enabled: !!id,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export const useParentDetails = useParent;

// ✅ FIX: Removed useAdminParentChildren — it was identical to useParentChildrenBasic
//    and was dead code (exported but never imported/used anywhere in the project).
//    useParentChildrenBasic covers the same functionality with the same query pattern.

export function useParentChildrenBasic(
  parentId: string | undefined | null,
  /**
   * هاتف ولي الأمر القادم من useParent (نفس صف profiles).
   * تمريره يمنع استعلاماً مكرراً لنفس الصف.
   * undefined = لم تُحمَّل بيانات ولي الأمر بعد ⇒ لا نُشغّل الاستعلام انتظاراً لها.
   */
  parentPhone?: string | null,
  options?: { includeCurriculum?: boolean },
) {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const includeCurriculum = options?.includeCurriculum ?? true;

  return useQuery({
    queryKey: ['parent-children-basic', parentId, user?.schoolId, includeCurriculum ? 'full' : 'lite'],
    queryFn: async () => {
      if (!parentId || !user?.schoolId) return [];

      // بناء صيغ الهاتف للبحث بالتوازي مع روابط student_parents
      const variants = new Set<string>();
      if (parentPhone) {
        const rawPhone = parentPhone.trim();
        const digits = rawPhone.replace(/\D/g, '');
        if (rawPhone) variants.add(rawPhone);
        if (digits) variants.add(digits);
        if (digits.length >= 9) {
          const last10 = digits.slice(-10);
          variants.add(last10);
          variants.add(`0${last10}`);
          variants.add(`20${last10}`);
          variants.add(`+20${last10}`);
        }
      }

      // 1 & 2. جلب روابط student_parents والبحث بالهاتف بالتوازي في جولة واحدة
      const [linksRes, phoneStudentsRes] = await Promise.all([
        supabase
          .from('student_parents')
          .select('student_id, students(id, name, class_id)')
          .eq('parent_id', parentId),
        variants.size > 0
          ? supabase
              .from('students')
              .select('id, name, class_id, parent_phone')
              .eq('school_id', user.schoolId)
              .in('parent_phone', Array.from(variants))
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const links = linksRes.data || [];
      const linkedIds = links.map((l: any) => l.student_id).filter(Boolean);
      const studentMap = new Map<string, any>();

      links.forEach((l: any) => {
        if (l.students) {
          studentMap.set(l.students.id, l.students);
        }
      });

      const missingIds = linkedIds.filter(id => !studentMap.has(id));
      if (missingIds.length > 0) {
        const { data: missingStudents } = await supabase
          .from('students')
          .select('id, name, class_id, parent_phone')
          .in('id', missingIds);
        (missingStudents || []).forEach(s => studentMap.set(s.id, s));
      }

      (phoneStudentsRes.data || []).forEach((s: any) => {
        if (!studentMap.has(s.id)) {
          studentMap.set(s.id, s);
        }
      });

      const allStudents = Array.from(studentMap.values());
      if (allStudents.length === 0) return [];

      // 3. جلب فصول الأبناء فقط أولاً لتحديد المناهج المطلوبة بدلاً من تحميل مناهج المدرسة بالكامل
      const classIds = Array.from(new Set(allStudents.map(s => s.class_id).filter(Boolean)));
      const classes = classIds.length > 0
        ? (await supabase.from('classes').select('id, name, curriculum_id').in('id', classIds)).data || []
        : [];

      const curriculumIds = includeCurriculum
        ? Array.from(new Set(classes.map((c: any) => c.curriculum_id).filter(Boolean)))
        : [];

      let curriculums: any[] = [];
      let subjects: any[] = [];
      if (includeCurriculum && curriculumIds.length > 0) {
        const [currRes, subjRes] = await Promise.all([
          supabase.from('curriculums').select('id, name').in('id', curriculumIds),
          supabase.from('curriculum_subjects').select('id, curriculum_id, subject_name').in('curriculum_id', curriculumIds),
        ]);
        curriculums = currRes.data || [];
        subjects = subjRes.data || [];
      }

      return allStudents.map((s: any) => {
        const studentClass = classes.find((c: any) => c.id === s.class_id);
        const studentCurriculum = curriculums.find((curr: any) => curr.id === studentClass?.curriculum_id);
        const studentCurriculumSubjects = subjects.filter((sub: any) => sub.curriculum_id === studentCurriculum?.id);

        return {
          id: s.id,
          name: s.name,
          class_name: studentClass?.name || 'بدون فصل',
          curriculum: studentCurriculum
            ? {
                name: studentCurriculum.name,
                subjects: studentCurriculumSubjects.map((sub: any) => ({
                  subject_name: sub.subject_name,
                })),
              }
            : null,
        };
      });
    },
    initialData: () => {
      if (!parentId) return undefined;
      const allQueries = queryClient.getQueriesData<Parent[]>({ queryKey: ['parents', 'all'] });
      for (const [, list] of allQueries) {
        if (Array.isArray(list)) {
          const match = list.find((p) => p.id === parentId);
          if (match?.children) {
            return match.children.map((c) => ({
              id: c.id,
              name: c.name,
              class_name: c.class_name,
              curriculum: null,
            }));
          }
        }
      }
      return undefined;
    },
    initialDataUpdatedAt: () => {
      if (includeCurriculum) return 0;
      const queries = queryClient.getQueryCache().findAll({ queryKey: ['parents', 'all'] });
      let latest = 0;
      for (const q of queries) {
        if (q.state.dataUpdatedAt > latest) latest = q.state.dataUpdatedAt;
      }
      return latest;
    },
    enabled: !!session && !!(parentId && user?.schoolId) && parentPhone !== undefined,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

export function useParentAction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ userId, userRoleId, status }: { userId?: string; userRoleId?: string; status: 'approved' | 'rejected' }) => {
      if (!userId && !userRoleId) throw new Error('Missing parent user id');

      const body = userId
        ? { action: 'update_status', userId, data: { status } }
        : { action: 'update_status_by_role_id', data: { userRoleId, status } };

      const { data, error } = await invokeAdminUsers(body);
      if (error) throw new Error(await getFunctionErrorMessage(error, 'Failed to update parent status'));
      if (!data?.success) throw new Error(data?.error || 'Failed to update parent status');
    },
    onSuccess: (_, variables) => {
      toast.success(`تم ${variables.status === 'approved' ? 'قبول' : 'رفض'} ولي الأمر`);
      queryClient.invalidateQueries({ queryKey: ['parents'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['parent-children'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'], exact: false });
    },
  });
}

export function useUpdateParent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, ...data }: Partial<Parent> & { id: string }) => {
      const { data: result, error } = await invokeAdminUsers({
        action: 'update_profile',
        userId: id,
        data,
      });
      if (error) throw new Error(error.message || 'Failed to update parent');
      if (!result?.success) throw new Error(result?.error || 'Failed to update parent');
    },
    onSuccess: (_, variables) => {
      toast.success('تم تحديث بيانات ولي الأمر');
      queryClient.invalidateQueries({ queryKey: ['parents'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['parent', variables.id] });
      // ✅ FIX: Reduced invalidation cascade — removed 'students' and 'admin-stats'
      //    which are unrelated to a parent profile update, and merged parent-children keys
      queryClient.invalidateQueries({ queryKey: ['parent-children-basic'], exact: false });
    },
  });
}

export function useDeleteParent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (parentId: string) => {
      logger.log('[Delete Parent] Using Edge Function for:', parentId);

      const { data, error } = await invokeAdminUsers({
        action: 'delete',
        userId: parentId,
      });

      logger.log('[Delete Parent] Response:', { data, error });

      if (error) {
        logger.error('[Delete Parent] Function error:', error);
        throw new Error(error.message || 'فشل في حذف ولي الأمر');
      }

      if (!data?.success) {
        logger.error('[Delete Parent] Unsuccessful:', data);
        throw new Error(data?.error || 'فشل في حذف ولي الأمر');
      }

      logger.log('[Delete Parent] Success!');
      return parentId;
    },
    onSuccess: () => {
      // ✅ FIX: Reduced invalidation — removed parent-children (already covered by removeQueries)
      //    and child-full-details (unrelated to parent deletion)
      queryClient.removeQueries({
        predicate: (query) =>
          query.queryKey[0] === 'parents' ||
          query.queryKey[0] === 'parent-detail' ||
          query.queryKey[0] === 'parent-children-basic',
      });
      queryClient.invalidateQueries({ queryKey: ['parents'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['students'], exact: false });
    },
  });
}
