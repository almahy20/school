-- ==============================================================================
-- Migration: 20261201020000_upgrade_notifications_system.sql
-- Purpose  :
--   1. Allow authenticated users to delete their own notifications (fix 403).
--   2. Add `platform` column to `push_subscriptions` to distinguish web vs android_fcm.
--   3. Expand `profiles.notification_prefs` default with `fees` & `muted`.
--   4. Make `trigger_push_on_notification_insert()` honor `profiles.notification_prefs`
--      so muted / disabled categories keep in-app notifications without noisy Push.
-- ==============================================================================

SET search_path TO public, net;

-- 1. Support platform tagging on push_subscriptions (web | android_fcm)
ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'web';

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_platform
  ON public.push_subscriptions(user_id, platform);

-- 2. Update default notification preferences schema cleanly
ALTER TABLE public.profiles
  ALTER COLUMN notification_prefs
  SET DEFAULT '{"attendance": true, "grades": true, "messages": true, "fees": true, "system": true, "muted": false}'::jsonb;

-- 3. Fix notif_delete policy so users can delete their own notifications
DROP POLICY IF EXISTS "notif_delete" ON public.notifications;
CREATE POLICY "notif_delete" ON public.notifications
  FOR DELETE TO authenticated
  USING (
    get_auth_is_super_admin()
    OR user_id = (SELECT auth.uid())
    OR (school_id = get_auth_school_id() AND get_auth_role() = 'admin')
  );

-- 4. Preference-aware Push Trigger (skips noisy remote Push if muted/category off)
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
  -- Respect user's notification_prefs for external push delivery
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
                              'new_exam'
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

-- 5. Notify class parents automatically when an electronic exam is published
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

REVOKE EXECUTE ON FUNCTION public.notify_published_exam() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.notify_published_exam() TO service_role;

-- 6. Allow school admins to initiate direct 2-way conversations with parents in their school
DROP POLICY IF EXISTS "conv_admin_insert" ON public.conversations;
CREATE POLICY "conv_admin_insert" ON public.conversations
  FOR INSERT TO authenticated
  WITH CHECK (
    get_auth_is_super_admin()
    OR (school_id = get_auth_school_id() AND get_auth_role() = 'admin')
  );

-- 7. Backfill profiles.last_seen from real auth.users.last_sign_in_at for existing accounts
UPDATE public.profiles p
SET last_seen = u.last_sign_in_at
FROM auth.users u
WHERE p.id = u.id
  AND u.last_sign_in_at IS NOT NULL
  AND (p.last_seen IS NULL OR u.last_sign_in_at > p.last_seen);

NOTIFY pgrst, 'reload schema';
