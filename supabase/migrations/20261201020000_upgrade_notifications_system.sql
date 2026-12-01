-- ==============================================================================
-- Migration: 20261201020000_upgrade_notifications_system.sql
-- Purpose  :
--   1. Allow authenticated users to delete their own notifications (fix 403).
--   2. Add `platform` column to `push_subscriptions` to distinguish web vs android_fcm.
--   3. Expand `profiles.notification_prefs` default with `fees` & `muted`.
--   4. Make `trigger_push_on_notification_insert()` honor `profiles.notification_prefs`
--      so muted / disabled categories keep in-app notifications without noisy Push.
-- ==============================================================================

SET search_path TO public;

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
SET search_path = public
AS $$
DECLARE
  v_supabase_url    TEXT := 'https://mecutwhreywjwstirpka.supabase.co';
  v_auth_key        TEXT;
  v_conversation_id TEXT;
  v_url             TEXT;
  v_prefs           JSONB;
  v_pref_key        TEXT;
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
      ELSE '/notifications'
    END
  );

  v_conversation_id := COALESCE(
    NEW.metadata->>'conversation_id',
    NEW.metadata->>'room_id',
    NULL
  );

  BEGIN
    PERFORM net.http_post(
      url     := v_supabase_url || '/functions/v1/send-push-notification',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || v_auth_key,
        'apikey',        v_auth_key
      ),
      body := jsonb_build_object(
        'user_id',         NEW.user_id,
        'title',           COALESCE(NEW.title, 'تنبيه جديد'),
        'body',            COALESCE(NEW.message, 'لديك تنبيه جديد'),
        'url',             v_url,
        'type',            COALESCE(NEW.type, 'general'),
        'notification_id', NEW.id,
        'conversation_id', v_conversation_id,
        'urgent',          (NEW.type IN (
                              'conversation_new_message',
                              'conversation_admin_reply',
                              'class_chat_message',
                              'teacher_message',
                              'broadcast_message',
                              'attendance_alert'
                            ))
      )
    );
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.push_trigger_errors (notification_id, user_id, error_code, error_message)
    VALUES (NEW.id, NEW.user_id, 'HTTP_POST_EXCEPTION', SQLERRM)
    ON CONFLICT DO NOTHING;
  END;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
