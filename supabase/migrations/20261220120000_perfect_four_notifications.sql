-- ==============================================================================
-- Migration: 20261220120000_perfect_four_notifications.sql
-- Purpose  : توحيد وضبط إشعارات الأحداث الأربعة الأساسية عبر DB Triggers فقط
--            بدون أي تعديل على جداول الربط (student_parents) أو حسابات المستخدمين:
--              1. attendance_alert  -> ولي الأمر عند الغياب/التأخر (عند تغيّر الحالة فعلياً)
--              2. new_grade         -> ولي الأمر عند رصد/تعديل درجة (مع الدرجة العظمى)
--              3. new_exam          -> ولي الأمر عند نشر اختبار جديد (مصدر حقيقة واحد)
--              4. exam_completed    -> المدير عند إنهاء الطالب للاختبار وظهور نتيجته (جديد)
--            + ترقية trigger_push_on_notification_insert لرفع أولوية الكل إلى HIGH (urgent)
--              وتوحيد dedup_key لمنع التكرار تماماً.
-- ==============================================================================

SET search_path TO public, net;

-- ──────────────────────────────────────────────────────────────────────────────
-- 1. ترقية دالة الدفع الفوري (Push Trigger) لدعم exam_completed وأولوية urgent للكل
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.trigger_push_on_notification_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, extensions
AS $$
DECLARE
  v_supabase_url    TEXT := 'https://mecutwhreywjwstirpka.supabase.co';
  v_auth_key        TEXT;
  v_conversation_id TEXT;
  v_url             TEXT;
  v_prefs           JSONB;
  v_pref_key        TEXT;
  v_dedup_key       TEXT;
  v_request_id      BIGINT;
BEGIN
  -- احترام تفضيلات الإشعارات للمستخدم (كتم الإشعارات الخارجية أو الفئة)
  SELECT notification_prefs INTO v_prefs
  FROM public.profiles
  WHERE id = NEW.user_id;

  IF v_prefs IS NOT NULL THEN
    IF COALESCE((v_prefs->>'muted')::boolean, false) THEN
      RETURN NEW;
    END IF;

    v_pref_key := CASE NEW.type
      WHEN 'attendance_alert'         THEN 'attendance'
      WHEN 'new_grade'                THEN 'grades'
      WHEN 'new_exam'                 THEN 'grades'
      WHEN 'exam_completed'           THEN 'grades'
      WHEN 'new_fee'                  THEN 'fees'
      WHEN 'fee_payment'              THEN 'fees'
      WHEN 'broadcast_message'        THEN 'messages'
      WHEN 'teacher_message'          THEN 'messages'
      WHEN 'conversation_new_message' THEN 'messages'
      WHEN 'conversation_admin_reply' THEN 'messages'
      WHEN 'class_chat_message'       THEN 'messages'
      ELSE 'system'
    END;

    IF v_prefs ? v_pref_key AND COALESCE((v_prefs->>v_pref_key)::boolean, true) = false THEN
      RETURN NEW;
    END IF;
  END IF;

  v_auth_key := public.get_vault_secret('SUPABASE_SERVICE_ROLE_KEY');
  IF v_auth_key IS NULL OR v_auth_key = '' THEN
    v_auth_key := public.get_vault_secret('SERVICE_ROLE_JWT');
  END IF;
  IF v_auth_key IS NULL OR v_auth_key = '' THEN
    v_auth_key := public.get_vault_secret('SERVICE_ROLE_KEY');
  END IF;
  IF v_auth_key IS NULL OR v_auth_key = '' THEN
    v_auth_key := public.get_vault_secret('service_role_key');
  END IF;

  IF v_auth_key IS NULL OR v_auth_key = '' THEN
    INSERT INTO public.push_trigger_errors (notification_id, user_id, error_code, error_message)
    VALUES (
      NEW.id,
      NEW.user_id,
      'NO_SECRETS',
      'No valid service_role_key found in Supabase Vault. Check secrets: SUPABASE_SERVICE_ROLE_KEY, SERVICE_ROLE_JWT'
    )
    ON CONFLICT DO NOTHING;
    RETURN NEW;
  END IF;

  v_url := COALESCE(
    NEW.metadata->>'url',
    CASE NEW.type
      WHEN 'conversation_new_message'  THEN '/conversations'
      WHEN 'conversation_admin_reply'  THEN '/conversations'
      WHEN 'class_chat_message'        THEN '/conversations'
      WHEN 'teacher_message'           THEN '/messages'
      WHEN 'broadcast_message'         THEN '/messages'
      WHEN 'new_exam'                  THEN '/exams'
      WHEN 'exam_completed'            THEN '/classes'
      ELSE '/notifications'
    END
  );

  v_conversation_id := COALESCE(
    NEW.metadata->>'conversation_id',
    NEW.metadata->>'room_id',
    NULL
  );

  v_dedup_key := COALESCE(
    NEW.metadata->>'dedup_key',
    CASE
      WHEN NEW.type IN ('conversation_new_message', 'conversation_admin_reply') AND (NEW.metadata ? 'message_id')
        THEN 'conv-msg-' || (NEW.metadata->>'message_id')
      WHEN NEW.type IN ('broadcast_message', 'teacher_message') AND (NEW.metadata ? 'message_id')
        THEN 'msg-' || (NEW.metadata->>'message_id')
      WHEN NEW.type = 'new_exam' AND (NEW.metadata ? 'exam_id')
        THEN 'exam-' || (NEW.metadata->>'exam_id')
      WHEN NEW.type = 'exam_completed' AND (NEW.metadata ? 'attempt_id')
        THEN 'exam-attempt-' || (NEW.metadata->>'attempt_id')
      WHEN NEW.type = 'attendance_alert' AND (NEW.metadata ? 'student_id') AND (NEW.metadata ? 'date')
        THEN 'attendance-' || (NEW.metadata->>'student_id') || '-' || (NEW.metadata->>'date') || '-' || COALESCE(NEW.metadata->>'status', 'absent')
      WHEN NEW.type = 'new_grade' AND (NEW.metadata ? 'grade_id')
        THEN 'grade-' || (NEW.metadata->>'grade_id') || '-' || COALESCE(NEW.metadata->>'score', '')
      ELSE NULL
    END
  );

  BEGIN
    SELECT net.http_post(
      url                  := v_supabase_url || '/functions/v1/send-push-notification',
      body                 := jsonb_build_object(
        'user_id',         NEW.user_id,
        'title',           COALESCE(NEW.title, 'تنبيه جديد'),
        'body',            COALESCE(NEW.message, 'لديك تنبيه جديد'),
        'url',             v_url,
        'type',            COALESCE(NEW.type, 'general'),
        'notification_id', NEW.id,
        'dedup_key',       v_dedup_key,
        'conversation_id', v_conversation_id,
        'room_id',         NEW.metadata->>'room_id',
        'urgent',          (NEW.type IN (
                              'conversation_new_message',
                              'conversation_admin_reply',
                              'class_chat_message',
                              'teacher_message',
                              'broadcast_message',
                              'attendance_alert',
                              'new_exam',
                              'new_grade',
                              'exam_completed'
                            ))
      ),
      params               := '{}'::jsonb,
      headers              := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || v_auth_key,
        'apikey',        v_auth_key
      ),
      timeout_milliseconds := 30000
    ) INTO v_request_id;

    INSERT INTO public.push_delivery_log (
      notification_id, user_id, pg_net_request_id, target_user_id, queued_at
    ) VALUES (
      NEW.id, NEW.user_id, v_request_id, NEW.user_id, NOW()
    ) ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.push_trigger_errors (notification_id, user_id, error_code, error_message)
    VALUES (NEW.id, NEW.user_id, 'HTTP_POST_EXCEPTION', SQLERRM)
    ON CONFLICT DO NOTHING;
  END;

  RETURN NEW;
END;
$$;

-- ──────────────────────────────────────────────────────────────────────────────
-- 2. إشعار غياب / تأخر الطالب -> ولي الأمر (فقط عند تغيّر الحالة الفعلي)
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_attendance_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id    UUID;
  v_student_name TEXT;
  v_status_ar    TEXT;
  v_title        TEXT;
  v_school_id    UUID;
  v_dedup_key    TEXT;
BEGIN
  IF NEW.status NOT IN ('absent', 'late') THEN
    RETURN NEW;
  END IF;

  -- لا تُرسل إشعاراً مكرراً عند تعديل الملاحظات دون تغيير الحالة
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  SELECT s.name, COALESCE(NEW.school_id, s.school_id)
  INTO v_student_name, v_school_id
  FROM public.students s
  WHERE s.id = NEW.student_id
  LIMIT 1;

  v_status_ar := CASE WHEN NEW.status = 'absent' THEN 'غائب' ELSE 'متأخر' END;
  v_title     := CASE WHEN NEW.status = 'absent' THEN 'تنبيه غياب طالب' ELSE 'تنبيه تأخر طالب' END;
  v_dedup_key := 'attendance-' || NEW.student_id::text || '-' || NEW.date::text || '-' || NEW.status;

  FOR v_parent_id IN
    SELECT DISTINCT sp.parent_id
    FROM public.student_parents sp
    WHERE sp.student_id = NEW.student_id
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_parent_id
        AND n.type = 'attendance_alert'
        AND n.metadata->>'dedup_key' = v_dedup_key
    ) THEN
      INSERT INTO public.notifications (user_id, school_id, type, title, message, metadata)
      VALUES (
        v_parent_id,
        v_school_id,
        'attendance_alert',
        v_title,
        'نحيطكم علماً بأن الطالب ' || COALESCE(v_student_name, '') || ' مسجل كـ ' || v_status_ar || ' بتاريخ ' || NEW.date::text,
        jsonb_build_object(
          'student_id', NEW.student_id,
          'date',       NEW.date,
          'status',     NEW.status,
          'dedup_key',  v_dedup_key,
          'url',        '/parent/children/' || NEW.student_id::text || '/attendance'
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_attendance_update error (SQLSTATE %): %', SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_notify_attendance ON public.attendance;
CREATE TRIGGER tr_notify_attendance
  AFTER INSERT OR UPDATE OF status ON public.attendance
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_attendance_update();

-- ──────────────────────────────────────────────────────────────────────────────
-- 3. إشعار رصد / تعديل درجة الطالب -> ولي الأمر (مع الدرجة العظمى ومنع التكرار)
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_new_grade()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id    UUID;
  v_student_name TEXT;
  v_school_id    UUID;
  v_score_text   TEXT;
  v_dedup_key    TEXT;
BEGIN
  -- عند التعديل: لا تُرسل إشعاراً إلا إذا تغيّرت الدرجة أو الدرجة العظمى فعلياً
  IF TG_OP = 'UPDATE'
     AND OLD.score IS NOT DISTINCT FROM NEW.score
     AND OLD.max_score IS NOT DISTINCT FROM NEW.max_score THEN
    RETURN NEW;
  END IF;

  SELECT s.name, COALESCE(NEW.school_id, s.school_id)
  INTO v_student_name, v_school_id
  FROM public.students s
  WHERE s.id = NEW.student_id
  LIMIT 1;

  v_score_text := COALESCE(NEW.score::text, '-');
  IF NEW.max_score IS NOT NULL AND NEW.max_score > 0 THEN
    v_score_text := v_score_text || ' / ' || NEW.max_score::text;
  END IF;

  v_dedup_key := 'grade-' || NEW.id::text || '-' || COALESCE(NEW.score::text, '') || '-' || COALESCE(NEW.max_score::text, '');

  FOR v_parent_id IN
    SELECT DISTINCT sp.parent_id
    FROM public.student_parents sp
    WHERE sp.student_id = NEW.student_id
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_parent_id
        AND n.type = 'new_grade'
        AND n.metadata->>'dedup_key' = v_dedup_key
    ) THEN
      INSERT INTO public.notifications (user_id, school_id, type, title, message, metadata)
      VALUES (
        v_parent_id,
        v_school_id,
        'new_grade',
        CASE WHEN TG_OP = 'UPDATE' THEN 'تحديث درجة الطالب' ELSE 'رصد درجة جديدة' END,
        'درجة الطالب ' || COALESCE(v_student_name, '') || ' في مادة ' || COALESCE(NEW.subject, '') || ': ' || v_score_text,
        jsonb_build_object(
          'grade_id',   NEW.id,
          'student_id', NEW.student_id,
          'subject',    NEW.subject,
          'score',      NEW.score,
          'max_score',  NEW.max_score,
          'dedup_key',  v_dedup_key,
          'url',        '/parent/children/' || NEW.student_id::text || '/grades'
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_new_grade error (SQLSTATE %): %', SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_notify_new_grade ON public.grades;
CREATE TRIGGER tr_notify_new_grade
  AFTER INSERT OR UPDATE OF score, max_score ON public.grades
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_new_grade();

-- ──────────────────────────────────────────────────────────────────────────────
-- 4. إشعار نشر اختبار إلكتروني -> ولي الأمر (تأكيد مصدر الحقيقة الواحد)
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_published_exam()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_id UUID;
BEGIN
  IF NEW.status <> 'published' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN
    RETURN NEW;
  END IF;

  FOR v_parent_id IN
    SELECT DISTINCT sp.parent_id
    FROM public.student_parents sp
    JOIN public.students s ON s.id = sp.student_id
    WHERE s.class_id = NEW.class_id
      AND s.school_id = NEW.school_id
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_parent_id
        AND n.type = 'new_exam'
        AND n.metadata->>'exam_id' = NEW.id::text
    ) THEN
      INSERT INTO public.notifications (user_id, school_id, type, title, message, metadata)
      VALUES (
        v_parent_id,
        NEW.school_id,
        'new_exam',
        'اختبار إلكتروني جديد: ' || COALESCE(NEW.title, ''),
        'تم نشر اختبار مادة ' || COALESCE(NEW.subject, '') || ' — يمكن للطالب البدء الآن',
        jsonb_build_object(
          'exam_id',   NEW.id,
          'class_id',  NEW.class_id,
          'url',       '/exams',
          'dedup_key', 'exam-' || NEW.id::text
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_published_exam error (SQLSTATE %): %', SQLSTATE, SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_notify_published_exam ON public.electronic_exams;
CREATE TRIGGER tr_notify_published_exam
  AFTER INSERT OR UPDATE OF status ON public.electronic_exams
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_published_exam();

-- ──────────────────────────────────────────────────────────────────────────────
-- 5. جديد: إشعار المدير عند انتهاء الطالب من الاختبار وظهور نتيجته (exam_completed)
-- ──────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_admin_exam_completed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id     UUID;
  v_student_name TEXT;
  v_exam_title   TEXT;
  v_exam_subject TEXT;
  v_school_id    UUID;
  v_class_id     UUID;
  v_score_text   TEXT;
  v_reason_note  TEXT;
  v_dedup_key    TEXT;
  v_target_url   TEXT;
BEGIN
  -- نُرسل الإشعار فقط عند اكتمال المحاولة (completed_at غير NULL)
  IF NEW.completed_at IS NULL THEN
    RETURN NEW;
  END IF;

  -- عند التعديل: لا تُرسل مجدداً إلا إذا اكتملت الآن أو تغيّرت النتيجة فعلياً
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

  SELECT ee.title, ee.subject, COALESCE(ee.school_id, v_school_id), ee.class_id
  INTO v_exam_title, v_exam_subject, v_school_id, v_class_id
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

  FOR v_admin_id IN
    SELECT DISTINCT ur.user_id
    FROM public.user_roles ur
    WHERE ur.school_id = v_school_id
      AND ur.role = 'admin'
      AND COALESCE(ur.approval_status, 'approved') = 'approved'
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = v_admin_id
        AND n.type = 'exam_completed'
        AND n.metadata->>'dedup_key' = v_dedup_key
    ) THEN
      INSERT INTO public.notifications (user_id, school_id, type, title, message, metadata)
      VALUES (
        v_admin_id,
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

-- الصلاحيات
REVOKE EXECUTE ON FUNCTION public.notify_attendance_update() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_new_grade() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_published_exam() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_admin_exam_completed() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.notify_attendance_update() TO service_role;
GRANT  EXECUTE ON FUNCTION public.notify_new_grade() TO service_role;
GRANT  EXECUTE ON FUNCTION public.notify_published_exam() TO service_role;
GRANT  EXECUTE ON FUNCTION public.notify_admin_exam_completed() TO service_role;

NOTIFY pgrst, 'reload schema';
