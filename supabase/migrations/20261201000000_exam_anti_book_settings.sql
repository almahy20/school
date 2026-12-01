-- ==============================================================================
-- Migration: 20261201000000_exam_anti_book_settings.sql
-- Purpose  : Add anti-book-cheating options to electronic_exams:
--            1) question_time_limit_seconds (per-question countdown)
--            2) prevent_backtracking (forbid returning to previous questions)
-- ==============================================================================

SET search_path TO public;

ALTER TABLE public.electronic_exams
  ADD COLUMN IF NOT EXISTS question_time_limit_seconds INTEGER NULL,
  ADD COLUMN IF NOT EXISTS prevent_backtracking BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'electronic_exams_question_time_limit_check'
  ) THEN
    ALTER TABLE public.electronic_exams
      ADD CONSTRAINT electronic_exams_question_time_limit_check
      CHECK (
        question_time_limit_seconds IS NULL
        OR (question_time_limit_seconds >= 10 AND question_time_limit_seconds <= 600)
      );
  END IF;
END $$;
