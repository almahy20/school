-- ==============================================================================
-- إصلاح مشكلة تسليم الاختبار بدرجة صفر (0)
-- مبني على المخطط الفعلي لقاعدة البيانات:
--   - exam_attempts تستخدم started_at / completed_at (لا يوجد created_at).
--   - students تستخدم العمود name.
--   - يضمن وجود أعمدة المحاولات وسبب التسليم التلقائي بأمان (idempotent).
--   - يوحّد submit_exam_attempt بتوقيع واحد (7 معاملات مع DEFAULT NULL لـ p_auto_submit_reason).
--   - يحسّن check_exam_answer_matches ليشمل:
--       * true_false: صح/صواب/1/true و خطأ/غلط/0/false
--       * multiple_choice: النص مباشرة أو بالتطبيع العربي أو بالرمز/الفهرس (أ/ب/ج/د أو 0/1/2/3)
--       * fill_blank: الأرقام العربية/الفارسية، التطبيع العربي، البدائل، تسامح حرف واحد
--   - يعيد تصحيح المحاولات السابقة (بما فيها محاولات الصف الخامس المتضررة).
-- ==============================================================================

SET search_path TO public;

-- ─────────────────────────────────────────────────────────────────────────────
-- 0) ضمان وجود الأعمدة والقيد الصحيح للمحاولات (آمن عند التكرار)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.electronic_exams
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.exam_attempts
  ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.exam_attempts
  ADD COLUMN IF NOT EXISTS auto_submit_reason TEXT;

ALTER TABLE public.exam_attempts DROP CONSTRAINT IF EXISTS exam_attempts_unique_student;

CREATE UNIQUE INDEX IF NOT EXISTS exam_attempts_unique_attempt
  ON public.exam_attempts (exam_id, student_id, attempt_number);

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) مساعد: هل فرق النصين ≤ 1 تعديل؟ (Levenshtein ≤ 1)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.answer_distance_le1(p_a TEXT, p_b TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_a TEXT := COALESCE(p_a, '');
  v_b TEXT := COALESCE(p_b, '');
  v_la INT; v_lb INT;
  v_i INT := 1; v_j INT := 1;
  v_diff INT := 0;
BEGIN
  v_la := length(v_a);
  v_lb := length(v_b);
  IF abs(v_la - v_lb) > 1 THEN RETURN FALSE; END IF;

  IF v_la = v_lb THEN
    FOR v_i IN 1..v_la LOOP
      IF substr(v_a, v_i, 1) <> substr(v_b, v_i, 1) THEN
        v_diff := v_diff + 1;
        IF v_diff > 1 THEN RETURN FALSE; END IF;
      END IF;
    END LOOP;
    RETURN TRUE;
  END IF;

  v_diff := 0;
  WHILE v_i <= v_la AND v_j <= v_lb LOOP
    IF substr(v_a, v_i, 1) = substr(v_b, v_j, 1) THEN
      v_i := v_i + 1; v_j := v_j + 1;
    ELSE
      v_diff := v_diff + 1;
      IF v_diff > 1 THEN RETURN FALSE; END IF;
      IF v_la > v_lb THEN v_i := v_i + 1; ELSE v_j := v_j + 1; END IF;
    END IF;
  END LOOP;
  RETURN TRUE;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) تطبيع النص العربي (بمعرّفات Unicode صريحة لتجنب مشاكل الترميز)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.normalize_arabic_answer(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_res TEXT;
  v_from TEXT := U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9';
  v_to   TEXT := '01234567890123456789';
BEGIN
  IF p_text IS NULL THEN RETURN ''; END IF;
  v_res := trim(lower(p_text));
  v_res := translate(v_res, v_from, v_to);
  -- إزالة التشكيل والتطويل
  v_res := regexp_replace(v_res, U&'[\064B-\065F\0670\0640]', '', 'g');
  -- إزالة المحارف غير المرئية وعلامات الاتجاه
  v_res := regexp_replace(v_res, U&'[\200B-\200F\202A-\202E\2066-\2069\FEFF]', '', 'g');
  -- توحيد الهمزات والألف
  v_res := regexp_replace(v_res, U&'[\0623\0625\0622\0671\0621]', U&'\0627', 'g');
  -- توحيد الياء والألف المقصورة والنبرة
  v_res := regexp_replace(v_res, U&'[\0649\0626\06CC]', U&'\064A', 'g');
  -- التاء المربوطة -> هاء
  v_res := regexp_replace(v_res, U&'\0629', U&'\0647', 'g');
  -- الواو المهموزة -> واو
  v_res := regexp_replace(v_res, U&'\0624', U&'\0648', 'g');
  -- الكاف الفارسية -> كاف
  v_res := regexp_replace(v_res, U&'\06A9', U&'\0643', 'g');
  -- إزالة علامات الترقيم الطرفية/الشائعة
  v_res := regexp_replace(v_res, U&'[.\061F?!:\003B\0022\0027\00AB\00BB]', '', 'g');
  -- توحيد المسافات
  v_res := regexp_replace(v_res, '\s+', ' ', 'g');
  RETURN trim(v_res);
END;
$$;

GRANT EXECUTE ON FUNCTION public.normalize_arabic_answer(TEXT) TO authenticated, service_role, anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) المطابقة الذكية (توقيع واحد موحد يدعم الاختيارات والصح والخطأ وأكمل)
-- ─────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.check_exam_answer_matches(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.check_exam_answer_matches(
  p_given   TEXT,
  p_correct TEXT,
  p_qtype   TEXT,
  p_options JSONB DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_from   TEXT := U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9';
  v_to     TEXT := '01234567890123456789';
  v_sep    TEXT := '\s*[/|,' || U&'\060C' || ']\s*';
  v_ng TEXT; v_nc TEXT; v_sg TEXT; v_sc TEXT;
  v_raw_g TEXT; v_raw_c TEXT;
  v_tf_g TEXT; v_tf_c TEXT;
  v_alt TEXT; v_opt TEXT; v_part TEXT; v_i INT;
  v_opt_idx INT := NULL;
  v_resolved_opt TEXT;
  v_is_literal_opt BOOLEAN := FALSE;
BEGIN
  IF p_given IS NULL OR trim(p_given) = '' THEN RETURN FALSE; END IF;
  IF p_correct IS NULL OR trim(p_correct) = '' THEN RETURN FALSE; END IF;

  v_raw_g := regexp_replace(translate(lower(trim(p_given)), v_from, v_to), '\s+', ' ', 'g');
  v_raw_c := regexp_replace(translate(lower(trim(p_correct)), v_from, v_to), '\s+', ' ', 'g');

  -- 1) صح / خطأ: قبول true/false بالإضافة إلى صح/صواب/1 و خطأ/غلط/0
  IF p_qtype = 'true_false' THEN
    IF v_raw_g = v_raw_c THEN RETURN TRUE; END IF;

    v_tf_g := CASE
      WHEN v_raw_g IN ('true', 't', '1', 'yes', U&'\0635\062D', U&'\0635\0648\0627\0628', U&'\0646\0639\0645') THEN 'true'
      WHEN v_raw_g IN ('false', 'f', '0', 'no', U&'\062E\0637\0623', U&'\062E\0637\0627', U&'\063A\0644\0637', U&'\0644\0627') THEN 'false'
      ELSE v_raw_g
    END;
    v_tf_c := CASE
      WHEN v_raw_c IN ('true', 't', '1', 'yes', U&'\0635\062D', U&'\0635\0648\0627\0628', U&'\0646\0639\0645') THEN 'true'
      WHEN v_raw_c IN ('false', 'f', '0', 'no', U&'\062E\0637\0623', U&'\062E\0637\0627', U&'\063A\0644\0637', U&'\0644\0627') THEN 'false'
      ELSE v_raw_c
    END;
    RETURN v_tf_g = v_tf_c;
  END IF;

  -- 2) الاختيار من متعدد: مقارنة مباشرة + تطبيع عربي + دعم تخزين الفهرس/الحرف في correct_answer
  IF p_qtype = 'multiple_choice' THEN
    IF v_raw_g = v_raw_c THEN RETURN TRUE; END IF;

    v_ng := public.normalize_arabic_answer(p_given);
    v_nc := public.normalize_arabic_answer(p_correct);
    IF v_ng <> '' AND v_ng = v_nc THEN RETURN TRUE; END IF;

    -- إن كانت الإجابة النموذجية مخزنة كفهرس (0..5 أو 1..6) أو حرف (أ..و / A..F)
    -- وليست مطابقة حرفياً لأحد نصّي الخيارات نفسها
    IF p_options IS NOT NULL AND jsonb_typeof(p_options) = 'array' AND jsonb_array_length(p_options) > 0 THEN
      FOR v_i IN 0..(jsonb_array_length(p_options) - 1) LOOP
        IF lower(trim(COALESCE(p_options->>v_i, ''))) = v_raw_c THEN
          v_is_literal_opt := TRUE;
          EXIT;
        END IF;
      END LOOP;

      IF NOT v_is_literal_opt THEN
        v_opt_idx := CASE trim(p_correct)
          WHEN '0' THEN 0
          WHEN '1' THEN 1
          WHEN '2' THEN 2
          WHEN '3' THEN 3
          WHEN '4' THEN 4
          WHEN '5' THEN 5
          WHEN U&'\0623' THEN 0
          WHEN U&'\0627' THEN 0
          WHEN U&'\0628' THEN 1
          WHEN U&'\062C' THEN 2
          WHEN U&'\062F' THEN 3
          WHEN U&'\0647\0640' THEN 4
          WHEN U&'\0647' THEN 4
          WHEN U&'\0648' THEN 5
          ELSE NULL
        END;

        IF v_opt_idx IS NULL THEN
          v_opt_idx := CASE lower(trim(p_correct))
            WHEN 'a' THEN 0
            WHEN 'b' THEN 1
            WHEN 'c' THEN 2
            WHEN 'd' THEN 3
            WHEN 'e' THEN 4
            WHEN 'f' THEN 5
            ELSE NULL
          END;
        END IF;

        IF v_opt_idx IS NOT NULL AND v_opt_idx >= 0 AND v_opt_idx < jsonb_array_length(p_options) THEN
          v_resolved_opt := COALESCE(p_options->>v_opt_idx, '');
          IF v_resolved_opt <> '' THEN
            IF v_raw_g = regexp_replace(translate(lower(trim(v_resolved_opt)), v_from, v_to), '\s+', ' ', 'g')
               OR v_ng = public.normalize_arabic_answer(v_resolved_opt) THEN
              RETURN TRUE;
            END IF;
          END IF;
        END IF;
      END IF;
    END IF;

    RETURN FALSE;
  END IF;

  -- 3) أكمل الفراغ: تسامح لغوي عربي
  v_ng := public.normalize_arabic_answer(p_given);
  v_nc := public.normalize_arabic_answer(p_correct);
  v_sg := replace(v_ng, ' ', '');
  v_sc := replace(v_nc, ' ', '');

  IF v_ng = v_nc OR v_sg = v_sc THEN RETURN TRUE; END IF;
  IF length(v_sg) >= 5 AND length(v_sc) >= 5 AND public.answer_distance_le1(v_sg, v_sc) THEN
    RETURN TRUE;
  END IF;

  -- بدائل مفصولة بـ / أو | أو ، أو ,
  FOREACH v_alt IN ARRAY regexp_split_to_array(p_correct, v_sep) LOOP
    IF trim(v_alt) <> '' THEN
      DECLARE
        v_na TEXT := public.normalize_arabic_answer(v_alt);
        v_sa TEXT := replace(v_na, ' ', '');
      BEGIN
        IF v_ng = v_na OR v_sg = v_sa THEN RETURN TRUE; END IF;
        IF length(v_sg) >= 5 AND length(v_sa) >= 5 AND public.answer_distance_le1(v_sg, v_sa) THEN
          RETURN TRUE;
        END IF;
      END;
    END IF;
  END LOOP;

  -- بدائل مخزّنة داخل options
  IF p_options IS NOT NULL AND jsonb_typeof(p_options) = 'array' THEN
    FOR v_i IN 0..(jsonb_array_length(p_options) - 1) LOOP
      IF jsonb_typeof(p_options->v_i) = 'string' THEN
        v_opt := trim(p_options->>v_i);
        IF v_opt <> '' THEN
          FOREACH v_part IN ARRAY regexp_split_to_array(v_opt, v_sep) LOOP
            IF trim(v_part) <> '' THEN
              DECLARE
                v_no TEXT := public.normalize_arabic_answer(v_part);
                v_so TEXT := replace(v_no, ' ', '');
              BEGIN
                IF v_ng = v_no OR v_sg = v_so THEN RETURN TRUE; END IF;
                IF length(v_sg) >= 5 AND length(v_so) >= 5 AND public.answer_distance_le1(v_sg, v_so) THEN
                  RETURN TRUE;
                END IF;
              END;
            END IF;
          END LOOP;
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN FALSE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_exam_answer_matches(TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role, anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) الدالة الموحدة: submit_exam_attempt (توقيع واحد بـ 7 معاملات مع DEFAULT NULL)
-- ─────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.submit_exam_attempt(UUID, UUID, UUID, JSONB, INT, INT);
DROP FUNCTION IF EXISTS public.submit_exam_attempt(UUID, UUID, UUID, JSONB, INT, INT, TEXT);

CREATE FUNCTION public.submit_exam_attempt(
  p_exam_id            UUID,
  p_student_id         UUID,
  p_parent_id          UUID,
  p_answers            JSONB,
  p_time_spent_seconds INT,
  p_tab_switches_count INT DEFAULT 0,
  p_auto_submit_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q                RECORD;
  v_score            INT := 0;
  v_total            INT := 0;
  v_given            TEXT;
  v_correct          TEXT;
  v_is_correct       BOOLEAN;
  v_questions_json   JSONB := '[]'::JSONB;
  v_attempt_id       UUID;
  v_school_id        UUID;
  v_effective_parent UUID := COALESCE(p_parent_id, auth.uid());
  v_safe_answers     JSONB := COALESCE(p_answers, '{}'::JSONB);
  v_max_attempts     INT := 1;
  v_granted          INT := 0;
  v_last_number      INT := 0;
  v_attempt_number   INT := 1;
  v_reason           TEXT;
BEGIN
  v_reason := CASE
    WHEN p_auto_submit_reason IN ('intentional_exit', 'max_violations') THEN p_auto_submit_reason
    ELSE NULL
  END;

  SELECT school_id, COALESCE(max_attempts, 1)
  INTO   v_school_id, v_max_attempts
  FROM   public.electronic_exams
  WHERE  id = p_exam_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الاختبار غير موجود';
  END IF;

  IF v_effective_parent IS NULL THEN
    SELECT parent_id INTO v_effective_parent
    FROM public.student_parents
    WHERE student_id = p_student_id
    LIMIT 1;
  END IF;

  IF v_effective_parent IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_effective_parent) THEN
      INSERT INTO public.profiles (id, role, school_id, full_name, created_at, updated_at)
      VALUES (v_effective_parent, 'parent', v_school_id, 'ولي أمر', NOW(), NOW())
      ON CONFLICT (id) DO NOTHING;
    END IF;
    IF p_student_id IS NOT NULL THEN
      INSERT INTO public.student_parents (student_id, parent_id, school_id)
      VALUES (p_student_id, v_effective_parent, v_school_id)
      ON CONFLICT (student_id, parent_id) DO NOTHING;
    END IF;
  END IF;

  -- عدد المحاولات الإضافية الممنوحة (نتجاهلها بأمان إن لم يوجد الجدول)
  IF to_regclass('public.exam_retake_grants') IS NOT NULL THEN
    EXECUTE 'SELECT COUNT(*)::int FROM public.exam_retake_grants WHERE exam_id = $1 AND student_id = $2'
      INTO v_granted USING p_exam_id, p_student_id;
  END IF;
  v_max_attempts := COALESCE(v_max_attempts, 1) + COALESCE(v_granted, 0);

  SELECT COALESCE(MAX(attempt_number), 0)
  INTO   v_last_number
  FROM   public.exam_attempts
  WHERE  exam_id = p_exam_id AND student_id = p_student_id;

  IF v_last_number >= v_max_attempts THEN
    RAISE EXCEPTION 'لقد استنفذ الطالب جميع المحاولات المسموح بها لهذا الاختبار (%)', v_max_attempts;
  END IF;
  v_attempt_number := v_last_number + 1;

  -- ── التصحيح على السيرفر (المصدر الرسمي للدرجة) ──
  FOR v_q IN
    SELECT id, question_type, question_text, options, correct_answer, order_index
    FROM public.exam_questions
    WHERE exam_id = p_exam_id
    ORDER BY order_index ASC
  LOOP
    v_total := v_total + 1;
    v_given   := COALESCE(v_safe_answers->>(v_q.id::TEXT), '');
    v_correct := COALESCE(v_q.correct_answer, '');

    v_is_correct := public.check_exam_answer_matches(
      v_given, v_correct, v_q.question_type, v_q.options
    );
    IF v_is_correct THEN v_score := v_score + 1; END IF;

    v_questions_json := v_questions_json || jsonb_build_array(jsonb_build_object(
      'id',             v_q.id,
      'question_type',  v_q.question_type,
      'question_text',  v_q.question_text,
      'options',        v_q.options,
      'correct_answer', v_q.correct_answer,
      'order_index',    v_q.order_index,
      'is_correct',     v_is_correct
    ));
  END LOOP;

  INSERT INTO public.exam_attempts (
    exam_id, student_id, parent_id, answers, score, total_score,
    time_spent_seconds, tab_switches_count, auto_submit_reason,
    attempt_number, started_at, completed_at
  ) VALUES (
    p_exam_id, p_student_id, v_effective_parent, v_safe_answers, v_score, v_total,
    p_time_spent_seconds, p_tab_switches_count, v_reason,
    v_attempt_number, NOW(), NOW()
  )
  RETURNING id INTO v_attempt_id;

  RETURN jsonb_build_object(
    'attempt_id',             v_attempt_id,
    'attempt_number',         v_attempt_number,
    'max_attempts',           v_max_attempts,
    'attempts_remaining',     GREATEST(v_max_attempts - v_attempt_number, 0),
    'score',                  v_score,
    'total_score',            v_total,
    'questions',              v_questions_json,
    'questions_with_answers', v_questions_json
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_exam_attempt(UUID, UUID, UUID, JSONB, INT, INT, TEXT)
  TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) إعادة حساب الدرجات (للمحاولات القديمة) — بنفس منطق التصحيح
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.recalculate_exam_scores(p_exam_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempt RECORD;
  v_q       RECORD;
  v_given   TEXT;
  v_correct TEXT;
  v_score   INT;
  v_total   INT;
  v_count   INT := 0;
BEGIN
  SELECT COUNT(*) INTO v_total
  FROM public.exam_questions WHERE exam_id = p_exam_id;

  FOR v_attempt IN
    SELECT id, answers FROM public.exam_attempts WHERE exam_id = p_exam_id
  LOOP
    v_score := 0;
    FOR v_q IN
      SELECT id, correct_answer, question_type, options
      FROM public.exam_questions WHERE exam_id = p_exam_id
    LOOP
      v_given   := COALESCE((v_attempt.answers->>(v_q.id::TEXT)), '');
      v_correct := COALESCE(v_q.correct_answer, '');
      IF public.check_exam_answer_matches(v_given, v_correct, v_q.question_type, v_q.options) THEN
        v_score := v_score + 1;
      END IF;
    END LOOP;

    UPDATE public.exam_attempts
    SET score = v_score, total_score = v_total
    WHERE id = v_attempt.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('exam_id', p_exam_id, 'total_questions', v_total, 'attempts_updated', v_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.recalculate_exam_scores(UUID) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) إعادة تصحيح كل المحاولات الحالية فوراً (لإنصاف من ظهرت درجته 0)
-- ─────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id FROM public.electronic_exams LOOP
    PERFORM public.recalculate_exam_scores(r.id);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
