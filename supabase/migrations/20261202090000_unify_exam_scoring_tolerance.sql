-- ==============================================================================
-- Migration: 20261202090000_unify_exam_scoring_tolerance.sql
-- Purpose  : توحيد التصحيح بين السيرفر وشاشة المراجعة في الواجهة
--
-- المشكلة (شكوى: الطالب أعاد الاختبار وكل الإجابات ظاهرة صحيحة لكن الدرجة 90 من 100):
--   الدرجة الرسمية تُحسب داخل دالة check_exam_answer_matches على السيرفر، بينما
--   شاشة "التصحيح التفصيلي" تعيد الحساب في الواجهة بدالة isExamAnswerCorrect
--   الأكثر تسامحاً. الفروق المكتشفة عملياً (مُختبرة على السيرفر الحالي):
--     1) الأرقام العربية (٠-٩ / ۰-۹) لا تُحوَّل لأرقام إنجليزية — أي إجابة تحتوي
--        رقماً عربياً (مثل ١٩٧٣) تُحسب خطأ على السيرفر وتظهر صحيحة في الواجهة.
--        السبب: محارف الأرقام العربية في translate() القديمة فُسدت عند تطبيق
--        المايقريشن (ترميز)، فصارت لا تطابق شيئاً.
--     2) الفاصل "|" للإجابات البديلة: الواجهة تقبله والسيرفر يقبل فقط / ، ,
--     3) تسامح خطأ إملائي بحرف واحد (Levenshtein ≤ 1) للكلمات ≥ 5 أحرف:
--        الواجهة تقبله والسيرفر لا.
--     4) بدائل fill_blank المسجلة داخل options: الواجهة تعتبرها إجابات مقبولة
--        والسيرفر يتجاهلها.
--   النتيجة: طالب يحل كل شيء "صحيحاً" ظاهرياً ويخسر درجة سؤال على السيرفر.
--
-- الإصلاح:
--   1) إعادة كتابة normalize_arabic_answer بمعرّفات Unicode (U&'\....') بحيث لا
--      يتأثر التطبيق بترميز الملف مرة أخرى.
--   2) إعادة كتابة check_exam_answer_matches: أرقام عربية، فاصل |، تسامح خطأ
--      حرف واحد، وقبول بدائل options لأسئلة أكمل الفراغ — مطابقة للواجهة تماماً.
--   3) submit_exam_attempt يعيد is_correct لكل سؤال كي تعرض الواجهة حكم السيرفر
--      نفسه (لا إعادة حساب محلية) + تمرير options للمطابقة.
--   4) recalculate_exam_scores بنفس المنطق، ثم إعادة تصحيح كل المحاولات الحالية
--      لتصحيح درجات متضررة مثل حالة الطالب المذكور.
-- ==============================================================================

SET search_path TO public;

-- ── 0) مساعد: هل المسافة بين النصين ≤ 1 تعديل (Levenshtein ≤ 1)؟ ─────────────
CREATE OR REPLACE FUNCTION public.answer_distance_le1(p_a TEXT, p_b TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_a TEXT := COALESCE(p_a, '');
  v_b TEXT := COALESCE(p_b, '');
  v_la INT;
  v_lb INT;
  v_i INT := 1;
  v_j INT := 1;
  v_diff INT := 0;
BEGIN
  v_la := length(v_a);
  v_lb := length(v_b);
  IF abs(v_la - v_lb) > 1 THEN RETURN FALSE; END IF;

  -- نفس الطول: اختلاف موضع واحد على الأكثر
  IF v_la = v_lb THEN
    FOR v_i IN 1..v_la LOOP
      IF substr(v_a, v_i, 1) <> substr(v_b, v_i, 1) THEN
        v_diff := v_diff + 1;
        IF v_diff > 1 THEN RETURN FALSE; END IF;
      END IF;
    END LOOP;
    RETURN TRUE;
  END IF;

  -- فرق حرف واحد: تحقق أن الأطول هو الأقصر مع إدخال حرف واحد (مؤشران)
  v_diff := 0;
  WHILE v_i <= v_la AND v_j <= v_lb LOOP
    IF substr(v_a, v_i, 1) = substr(v_b, v_j, 1) THEN
      v_i := v_i + 1;
      v_j := v_j + 1;
    ELSE
      v_diff := v_diff + 1;
      IF v_diff > 1 THEN RETURN FALSE; END IF;
      IF v_la > v_lb THEN v_i := v_i + 1; ELSE v_j := v_j + 1; END IF;
    END IF;
  END LOOP;
  RETURN TRUE;
END;
$$;

-- ── 1) توحيد النص العربي — بمعرّفات Unicode صريحة لا تتأثر بالترميز ─────────
CREATE OR REPLACE FUNCTION public.normalize_arabic_answer(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_res TEXT;
  -- الأرقام العربية المشرقية (٠-٩) والفارسية (۰-۹) -> 0-9
  v_digits_from TEXT := U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9';
  v_digits_to   TEXT := '01234567890123456789';
BEGIN
  IF p_text IS NULL THEN RETURN ''; END IF;
  v_res := trim(lower(p_text));

  v_res := translate(v_res, v_digits_from, v_digits_to);

  -- إزالة التشكيل والتنوين والتطويل
  v_res := regexp_replace(v_res, U&'[\064B-\065F\0670\0640]', '', 'g');
  -- إزالة الأحرف غير المرئية
  v_res := regexp_replace(v_res, U&'[\200B-\200D\FEFF]', '', 'g');
  -- توحيد الهمزات والألف: أ إ آ ٱ ء -> ا
  v_res := regexp_replace(v_res, U&'[\0623\0625\0622\0671\0621]', U&'\0627', 'g');
  -- توحيد الياء والألف المقصورة والنبرة والياء الفارسية -> ي
  v_res := regexp_replace(v_res, U&'[\0649\0626\06CC]', U&'\064A', 'g');
  -- التاء المربوطة -> ه
  v_res := regexp_replace(v_res, U&'\0629', U&'\0647', 'g');
  -- الواو المهموزة -> و
  v_res := regexp_replace(v_res, U&'\0624', U&'\0648', 'g');
  -- الكاف الفارسية -> ك
  v_res := regexp_replace(v_res, U&'\06A9', U&'\0643', 'g');
  -- تقليص المسافات
  v_res := regexp_replace(v_res, '\s+', ' ', 'g');

  RETURN trim(v_res);
END;
$$;

GRANT EXECUTE ON FUNCTION public.normalize_arabic_answer(TEXT) TO authenticated, service_role, anon;

-- ── 2) المطابقة الذكية — مطابقة تماماً لمنطق الواجهة ────────────────────────
-- إسقاط النسخة القديمة ذات 3 معاملات أولاً لتفادي تعارض overload
-- (PostgREST يعيد 300 Multiple Choices عند وجود أكثر من نسخة مطابقة للاسم)
DROP FUNCTION IF EXISTS public.check_exam_answer_matches(TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.check_exam_answer_matches(
  p_given    TEXT,
  p_correct  TEXT,
  p_qtype    TEXT,
  p_options  JSONB DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits_from TEXT := U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9';
  v_digits_to   TEXT := '01234567890123456789';
  v_sep_regex   TEXT := '\s*[/|,' || U&'\060C' || ']\s*';
  v_norm_given   TEXT;
  v_norm_correct TEXT;
  v_stripped_given   TEXT;
  v_stripped_correct TEXT;
  v_alt          TEXT;
  v_opt          TEXT;
  v_opt_part     TEXT;
  v_i            INT;
BEGIN
  IF p_given IS NULL OR trim(p_given) = '' THEN RETURN FALSE; END IF;
  IF p_correct IS NULL OR trim(p_correct) = '' THEN RETURN FALSE; END IF;

  -- أ) الاختيار من متعدد وصح/خطأ: مقارنة مباشرة مع توحيد الأرقام العربية
  IF p_qtype IN ('multiple_choice', 'true_false') THEN
    RETURN translate(lower(trim(p_given)),  v_digits_from, v_digits_to)
         = translate(lower(trim(p_correct)), v_digits_from, v_digits_to);
  END IF;

  -- ب) أكمل الفراغ: تسامح كامل
  v_norm_given       := public.normalize_arabic_answer(p_given);
  v_norm_correct     := public.normalize_arabic_answer(p_correct);
  v_stripped_given   := replace(v_norm_given, ' ', '');
  v_stripped_correct := replace(v_norm_correct, ' ', '');

  -- مطابقة مباشرة
  IF v_norm_given = v_norm_correct OR v_stripped_given = v_stripped_correct THEN
    RETURN TRUE;
  END IF;

  -- تسامح خطأ إملائي بحرف واحد للكلمات الطويلة (نفس شرط الواجهة: ≥ 5 أحرف)
  IF length(v_stripped_given) >= 5 AND length(v_stripped_correct) >= 5 THEN
    IF public.answer_distance_le1(v_stripped_given, v_stripped_correct) THEN
      RETURN TRUE;
    END IF;
  END IF;

  -- ج) البدائل المتعددة في الإجابة النموذجية: فاصل / أو | أو ، أو ,
  FOREACH v_alt IN ARRAY regexp_split_to_array(p_correct, v_sep_regex)
  LOOP
    IF trim(v_alt) <> '' THEN
      DECLARE
        v_norm_alt      TEXT := public.normalize_arabic_answer(v_alt);
        v_stripped_alt  TEXT := replace(v_norm_alt, ' ', '');
      BEGIN
        IF v_norm_given = v_norm_alt OR v_stripped_given = v_stripped_alt THEN
          RETURN TRUE;
        END IF;
        IF length(v_stripped_given) >= 5 AND length(v_stripped_alt) >= 5
           AND public.answer_distance_le1(v_stripped_given, v_stripped_alt) THEN
          RETURN TRUE;
        END IF;
      END;
    END IF;
  END LOOP;

  -- د) البدائل المسجلة داخل options (سلوك الواجهة نفسه لأسئلة أكمل الفراغ)
  IF p_options IS NOT NULL AND jsonb_typeof(p_options) = 'array' THEN
    FOR v_i IN 0..(jsonb_array_length(p_options) - 1)
    LOOP
      IF jsonb_typeof(p_options->v_i) = 'string' THEN
        v_opt := trim(p_options->>v_i);
        IF v_opt <> '' THEN
          FOREACH v_opt_part IN ARRAY regexp_split_to_array(v_opt, v_sep_regex)
          LOOP
            IF trim(v_opt_part) <> '' THEN
              DECLARE
                v_norm_opt     TEXT := public.normalize_arabic_answer(v_opt_part);
                v_stripped_opt TEXT := replace(v_norm_opt, ' ', '');
              BEGIN
                IF v_norm_given = v_norm_opt OR v_stripped_given = v_stripped_opt THEN
                  RETURN TRUE;
                END IF;
                IF length(v_stripped_given) >= 5 AND length(v_stripped_opt) >= 5
                   AND public.answer_distance_le1(v_stripped_given, v_stripped_opt) THEN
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

-- ── 3) submit_exam_attempt — تمرير options + إرجاع is_correct لكل سؤال ──────
ALTER TABLE public.exam_attempts
  ADD COLUMN IF NOT EXISTS auto_submit_reason TEXT;

DROP FUNCTION IF EXISTS public.submit_exam_attempt(UUID, UUID, UUID, JSONB, INT, INT);
DROP FUNCTION IF EXISTS public.submit_exam_attempt(UUID, UUID, UUID, JSONB, INT, INT, TEXT);

CREATE OR REPLACE FUNCTION public.submit_exam_attempt(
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
  v_question         RECORD;
  v_score            INT := 0;
  v_total            INT := 0;
  v_given            TEXT;
  v_correct          TEXT;
  v_is_correct       BOOLEAN;
  v_questions_json   JSONB := '[]'::JSONB;
  v_question_obj     JSONB;
  v_attempt_id       UUID;
  v_school_id        UUID;
  v_effective_parent UUID := p_parent_id;
  v_max_attempts     INT := 1;
  v_granted          INT := 0;
  v_last_number      INT := 0;
  v_attempt_number   INT := 1;
  v_auto_reason      TEXT;
BEGIN
  v_auto_reason := CASE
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

  SELECT COUNT(*)::int INTO v_granted
  FROM public.exam_retake_grants
  WHERE exam_id = p_exam_id AND student_id = p_student_id;

  v_max_attempts := COALESCE(v_max_attempts, 1) + COALESCE(v_granted, 0);

  IF v_effective_parent IS NULL THEN
    v_effective_parent := auth.uid();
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
    INSERT INTO public.student_parents (student_id, parent_id, school_id)
    VALUES (p_student_id, v_effective_parent, v_school_id)
    ON CONFLICT (student_id, parent_id) DO NOTHING;
  END IF;

  SELECT COALESCE(MAX(attempt_number), 0)
  INTO   v_last_number
  FROM   public.exam_attempts
  WHERE  exam_id = p_exam_id AND student_id = p_student_id;

  IF v_last_number >= v_max_attempts THEN
    RAISE EXCEPTION 'لقد استنفذ الطالب جميع المحاولات المسموح بها لهذا الاختبار (%)', v_max_attempts;
  END IF;

  v_attempt_number := v_last_number + 1;

  FOR v_question IN
    SELECT
      id, question_type, question_text, options, correct_answer, order_index
    FROM public.exam_questions
    WHERE exam_id = p_exam_id
    ORDER BY order_index ASC
  LOOP
    v_total := v_total + 1;
    v_given   := COALESCE((p_answers->>(v_question.id::TEXT)), '');
    v_correct := COALESCE(v_question.correct_answer, '');

    v_is_correct := public.check_exam_answer_matches(
      v_given, v_correct, v_question.question_type, v_question.options
    );

    IF v_is_correct THEN
      v_score := v_score + 1;
    END IF;

    v_question_obj := jsonb_build_object(
      'id',             v_question.id,
      'question_type',  v_question.question_type,
      'question_text',  v_question.question_text,
      'options',        v_question.options,
      'correct_answer', v_question.correct_answer,
      'order_index',    v_question.order_index,
      'is_correct',     v_is_correct
    );
    v_questions_json := v_questions_json || jsonb_build_array(v_question_obj);
  END LOOP;

  INSERT INTO public.exam_attempts (
    exam_id, student_id, parent_id, answers, score, total_score,
    time_spent_seconds, tab_switches_count, auto_submit_reason, attempt_number,
    started_at, completed_at
  ) VALUES (
    p_exam_id, p_student_id, v_effective_parent, p_answers, v_score, v_total,
    p_time_spent_seconds, p_tab_switches_count, v_auto_reason, v_attempt_number,
    NOW(), NOW()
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

-- ── 4) recalculate_exam_scores — بنفس المنطق الجديد (مع options) ────────────
CREATE OR REPLACE FUNCTION public.recalculate_exam_scores(p_exam_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempt        RECORD;
  v_question       RECORD;
  v_score          INT;
  v_total          INT;
  v_updated_count  INT := 0;
BEGIN
  SELECT COUNT(*) INTO v_total
  FROM public.exam_questions
  WHERE exam_id = p_exam_id;

  FOR v_attempt IN
    SELECT id, answers
    FROM public.exam_attempts
    WHERE exam_id = p_exam_id
  LOOP
    v_score := 0;

    FOR v_question IN
      SELECT id, correct_answer, question_type, options
      FROM public.exam_questions
      WHERE exam_id = p_exam_id
    LOOP
      IF public.check_exam_answer_matches(
           COALESCE((v_attempt.answers->>(v_question.id::TEXT)), ''),
           COALESCE(v_question.correct_answer, ''),
           v_question.question_type,
           v_question.options
         ) THEN
        v_score := v_score + 1;
      END IF;
    END LOOP;

    UPDATE public.exam_attempts
    SET score = v_score, total_score = v_total
    WHERE id = v_attempt.id;

    v_updated_count := v_updated_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'exam_id',          p_exam_id,
    'total_questions',  v_total,
    'attempts_updated', v_updated_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.recalculate_exam_scores(UUID) TO authenticated, service_role;

-- ── 5) إعادة تصحيح كل المحاولات الحالية بالمنطق الموحد ─────────────────────
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id FROM public.electronic_exams LOOP
    PERFORM public.recalculate_exam_scores(r.id);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
