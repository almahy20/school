-- ==============================================================================
-- Migration: 20261221120000_fix_unlink_parent_and_exam_notifications.sql
-- Purpose  :
--   1. Fix student-parent unlinking regression introduced in
--      20260916000000_fix_parent_student_auto_heal_and_phone_sync.sql:
--      restore DELETE FROM public.student_parents inside
--      sync_student_parent_by_phone() and sync_parent_students_by_phone()
--      when a phone number is cleared or changed (using public.phones_match).
--   2. Clean up stale student_parents links where student.parent_phone is
--      empty/NULL or no longer matches the linked parent's profiles.phone.
--   3. Guarantee exam_attempts.auto_submit_reason exists before
--      notify_admin_exam_completed() reads it, and notify both approved
--      admins and the exam's teacher on completion (deduplicated).
--   4. Add lightweight lookup index for notification dedup_key checks.
-- ==============================================================================

SET search_path TO public;

-- ──────────────────────────────────────────────────────────────────────────────
-- 1. Restore unlinking on students.parent_phone change / clear / DELETE
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sync_student_parent_by_phone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_phone text;
  v_new_phone text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_old_phone := NULLIF(trim(OLD.parent_phone), '');
    v_new_phone := NULL;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_phone := NULLIF(trim(OLD.parent_phone), '');
    v_new_phone := NULLIF(trim(NEW.parent_phone), '');
  ELSE
    v_old_phone := NULL;
    v_new_phone := NULLIF(trim(NEW.parent_phone), '');
  END IF;

  -- Remove stale links when parent_phone is cleared, deleted, or changed
  IF TG_OP = 'UPDATE' AND (
    (v_old_phone IS NOT NULL AND v_new_phone IS NULL)
    OR (v_old_phone IS NOT NULL AND v_new_phone IS NOT NULL AND NOT public.phones_match(v_old_phone, v_new_phone))
  ) THEN
    DELETE FROM public.student_parents sp
    WHERE sp.student_id = NEW.id
      AND sp.parent_id IN (
        SELECT p.id
        FROM public.profiles p
        WHERE p.phone IS NOT NULL
          AND trim(p.phone) <> ''
          AND public.phones_match(v_old_phone, p.phone)
          AND (v_new_phone IS NULL OR NOT public.phones_match(v_new_phone, p.phone))
      );
  END IF;

  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.student_parents WHERE student_id = OLD.id;
    RETURN OLD;
  END IF;

  -- Create link for matching parent accounts when a phone is set
  IF v_new_phone IS NOT NULL THEN
    INSERT INTO public.student_parents (school_id, student_id, parent_id)
    SELECT
      NEW.school_id,
      NEW.id,
      p.id
    FROM public.profiles p
    JOIN public.user_roles r ON r.user_id = p.id AND r.role = 'parent'
    WHERE p.phone IS NOT NULL
      AND trim(p.phone) <> ''
      AND public.phones_match(v_new_phone, p.phone)
    ON CONFLICT (student_id, parent_id) DO UPDATE
      SET school_id = EXCLUDED.school_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_sync_student_parent_by_phone ON public.students;
CREATE TRIGGER tr_sync_student_parent_by_phone
  AFTER INSERT OR UPDATE OF parent_phone ON public.students
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_student_parent_by_phone();

-- ──────────────────────────────────────────────────────────────────────────────
-- 2. Keep student_parents in sync when a parent's profiles.phone changes/clears
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sync_parent_students_by_phone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_phone text;
  v_new_phone text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old_phone := NULLIF(trim(OLD.phone), '');
  ELSE
    v_old_phone := NULL;
  END IF;
  v_new_phone := NULLIF(trim(NEW.phone), '');

  -- Remove links matching the old phone that no longer match the new phone
  IF TG_OP = 'UPDATE' AND (
    (v_old_phone IS NOT NULL AND v_new_phone IS NULL)
    OR (v_old_phone IS NOT NULL AND v_new_phone IS NOT NULL AND NOT public.phones_match(v_old_phone, v_new_phone))
  ) THEN
    DELETE FROM public.student_parents sp
    WHERE sp.parent_id = NEW.id
      AND sp.student_id IN (
        SELECT s.id
        FROM public.students s
        WHERE s.parent_phone IS NOT NULL
          AND trim(s.parent_phone) <> ''
          AND public.phones_match(v_old_phone, s.parent_phone)
          AND (v_new_phone IS NULL OR NOT public.phones_match(v_new_phone, s.parent_phone))
      );
  END IF;

  IF v_new_phone IS NOT NULL THEN
    INSERT INTO public.student_parents (school_id, student_id, parent_id)
    SELECT
      s.school_id,
      s.id,
      NEW.id
    FROM public.students s
    WHERE s.parent_phone IS NOT NULL
      AND trim(s.parent_phone) <> ''
      AND public.phones_match(s.parent_phone, v_new_phone)
    ON CONFLICT (student_id, parent_id) DO UPDATE
      SET school_id = EXCLUDED.school_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_sync_parent_students_by_phone ON public.profiles;
CREATE TRIGGER tr_sync_parent_students_by_phone
  AFTER INSERT OR UPDATE OF phone ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_parent_students_by_phone();

-- ──────────────────────────────────────────────────────────────────────────────
-- 3. One-time cleanup of stale/orphaned links
-- ──────────────────────────────────────────────────────────────────────────────
-- (a) Students whose parent_phone was cleared to NULL or empty
DELETE FROM public.student_parents sp
USING public.students s
WHERE sp.student_id = s.id
  AND (s.parent_phone IS NULL OR trim(s.parent_phone) = '');

-- (b) Links where both phones exist but no longer match
DELETE FROM public.student_parents sp
USING public.students s, public.profiles p
WHERE sp.student_id = s.id
  AND sp.parent_id = p.id
  AND s.parent_phone IS NOT NULL AND trim(s.parent_phone) <> ''
  AND p.phone IS NOT NULL AND trim(p.phone) <> ''
  AND NOT public.phones_match(s.parent_phone, p.phone);

-- ──────────────────────────────────────────────────────────────────────────────
-- 4. Ensure exam_attempts.auto_submit_reason exists & re-apply exam_completed trigger
--    (notifies approved school admins + the exam's teacher, deduplicated)
-- ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.exam_attempts
  ADD COLUMN IF NOT EXISTS auto_submit_reason TEXT;

CREATE OR REPLACE FUNCTION public.notify_admin_exam_completed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recipient_id UUID;
  v_student_name TEXT;
  v_exam_title   TEXT;
  v_exam_subject TEXT;
  v_exam_teacher UUID;
  v_school_id    UUID;
  v_class_id     UUID;
  v_score_text   TEXT;
  v_reason_note  TEXT;
  v_dedup_key    TEXT;
  v_target_url   TEXT;
BEGIN
  IF NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.completed_at IS NOT NULL
     AND OLD.score IS NOT DISTINCT FROM NEW.score
     AND OLD.total_score IS NOT DISTINCT FROM NEW.total_score THEN
    RETURN NEW;
  END IF;

  SELECT s.name, s.school_id
  INTO v_student_name, v_school_id
  FROM public.students s
  WHERE s.id = NEW.student_id
  LIMIT 1;

  SELECT ee.title, ee.subject, COALESCE(ee.school_id, v_school_id), ee.class_id, ee.teacher_id
  INTO v_exam_title, v_exam_subject, v_school_id, v_class_id, v_exam_teacher
  FROM public.electronic_exams ee
  WHERE ee.id = NEW.exam_id
  LIMIT 1;

  IF v_school_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_score_text := COALESCE(NEW.score::text, '0') || ' / ' || COALESCE(NEW.total_score::text, '0');
  v_reason_note := CASE NEW.auto_submit_reason
    WHEN 'intentional_exit' THEN ' (تم التسليم تلقائياً بسبب الخروج من الاختبار)'
    WHEN 'max_violations'   THEN ' (تم التسليم تلقائياً لتجاوز مخالفات النزاهة)'
    ELSE ''
  END;

  v_dedup_key := 'exam-attempt-' || NEW.id::text || '-' || COALESCE(NEW.score::text, '0');
  v_target_url := CASE
    WHEN v_class_id IS NOT NULL THEN '/classes/' || v_class_id::text
    ELSE '/students/' || NEW.student_id::text
  END;

  FOR v_recipient_id IN
    SELECT DISTINCT uid
    FROM (
      SELECT ur.user_id AS uid
      FROM public.user_roles ur
      WHERE ur.school_id = v_school_id
        AND ur.role = 'admin'
        AND COALESCE(ur.approval_status, 'approved') = 'approved'
      UNION
      SELECT v_exam_teacher AS uid
      WHERE v_exam_teacher IS NOT NULL
    ) recipients
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_recipient_id
        AND n.type = 'exam_completed'
        AND n.metadata->>'dedup_key' = v_dedup_key
    ) THEN
      INSERT INTO public.notifications (user_id, school_id, type, title, message, metadata)
      VALUES (
        v_recipient_id,
        v_school_id,
        'exam_completed',
        'انتهى طالب من الاختبار: ' || COALESCE(v_student_name, ''),
        'أنهى الطالب ' || COALESCE(v_student_name, '') ||
        ' اختبار "' || COALESCE(v_exam_title, '') || '"' ||
        CASE WHEN v_exam_subject IS NOT NULL AND v_exam_subject <> '' THEN ' (' || v_exam_subject || ')' ELSE '' END ||
        ' وحصل على نتيجة ' || v_score_text || v_reason_note,
        jsonb_build_object(
          'attempt_id',         NEW.id,
          'exam_id',            NEW.exam_id,
          'student_id',         NEW.student_id,
          'class_id',           v_class_id,
          'score',              NEW.score,
          'total_score',        NEW.total_score,
          'auto_submit_reason', NEW.auto_submit_reason,
          'dedup_key',          v_dedup_key,
          'url',                v_target_url
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_admin_exam_completed error (SQLSTATE %): %', SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_notify_admin_exam_completed ON public.exam_attempts;
CREATE TRIGGER tr_notify_admin_exam_completed
  AFTER INSERT OR UPDATE OF completed_at, score, total_score ON public.exam_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_admin_exam_completed();

-- ──────────────────────────────────────────────────────────────────────────────
-- 5. Performance index for notification dedup lookups & conversation listing
-- ──────────────────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_notifications_dedup_lookup
  ON public.notifications (user_id, type, (metadata->>'dedup_key'))
  WHERE metadata ? 'dedup_key';

CREATE INDEX IF NOT EXISTS idx_conversation_messages_conv_active_created
  ON public.conversation_messages (conversation_id, created_at DESC)
  WHERE deleted_by_admin = false;

-- Permissions
REVOKE EXECUTE ON FUNCTION public.sync_student_parent_by_phone() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_parent_students_by_phone() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_admin_exam_completed() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.sync_student_parent_by_phone() TO service_role;
GRANT  EXECUTE ON FUNCTION public.sync_parent_students_by_phone() TO service_role;
GRANT  EXECUTE ON FUNCTION public.notify_admin_exam_completed() TO service_role;

NOTIFY pgrst, 'reload schema';
