-- 毎日の小テスト（教師設定・日次セット・受講記録）
-- 前提: private.is_teacher()（data/SUPABASE_fix_is_teacher_private_schema.sql）
-- Supabase SQL Editor でこのファイルを 1 行目から末尾まで実行する。

CREATE TABLE IF NOT EXISTS public.daily_quiz_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  question_count integer NOT NULL DEFAULT 5 CHECK (question_count BETWEEN 3 AND 10),
  domain_mode text NOT NULL DEFAULT 'rotate' CHECK (domain_mode IN ('rotate', 'fixed')),
  domain_key text,
  domain_keys text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.daily_quiz_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.daily_quizzes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_date date NOT NULL UNIQUE,
  domain_key text,
  question_ids text[] NOT NULL DEFAULT '{}',
  question_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'failed')),
  error_message text,
  created_by text NOT NULL DEFAULT 'cron' CHECK (created_by IN ('cron', 'teacher')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS daily_quizzes_date_idx
  ON public.daily_quizzes (quiz_date DESC);

CREATE TABLE IF NOT EXISTS public.daily_quiz_attempts (
  user_id uuid NOT NULL,
  quiz_date date NOT NULL,
  correct_count integer NOT NULL DEFAULT 0,
  answered_count integer NOT NULL DEFAULT 0,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, quiz_date)
);

COMMENT ON TABLE public.daily_quiz_settings IS '毎日の小テスト自動出題の設定（1行のみ）';
COMMENT ON TABLE public.daily_quizzes IS '日付ごとの小テスト。question_ids は既存の questions_core.id';
COMMENT ON TABLE public.daily_quiz_attempts IS '受講生ごとの日次小テスト完了記録';

ALTER TABLE public.daily_quiz_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_quiz_attempts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.daily_quiz_settings TO authenticated;
GRANT SELECT ON public.daily_quizzes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.daily_quiz_attempts TO authenticated;
GRANT ALL ON public.daily_quiz_settings TO service_role;
GRANT ALL ON public.daily_quizzes TO service_role;
GRANT ALL ON public.daily_quiz_attempts TO service_role;

DROP POLICY IF EXISTS "daily_quiz_settings_teacher_select" ON public.daily_quiz_settings;
DROP POLICY IF EXISTS "daily_quiz_settings_teacher_insert" ON public.daily_quiz_settings;
DROP POLICY IF EXISTS "daily_quiz_settings_teacher_update" ON public.daily_quiz_settings;
DROP POLICY IF EXISTS "daily_quizzes_select_ready" ON public.daily_quizzes;
DROP POLICY IF EXISTS "daily_quizzes_select_teacher" ON public.daily_quizzes;
DROP POLICY IF EXISTS "daily_quiz_attempts_select_own" ON public.daily_quiz_attempts;
DROP POLICY IF EXISTS "daily_quiz_attempts_insert_own" ON public.daily_quiz_attempts;
DROP POLICY IF EXISTS "daily_quiz_attempts_update_own" ON public.daily_quiz_attempts;
DROP POLICY IF EXISTS "daily_quiz_attempts_select_teacher" ON public.daily_quiz_attempts;

CREATE POLICY "daily_quiz_settings_teacher_select"
  ON public.daily_quiz_settings FOR SELECT TO authenticated
  USING ((SELECT private.is_teacher()));

CREATE POLICY "daily_quiz_settings_teacher_insert"
  ON public.daily_quiz_settings FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_teacher()));

CREATE POLICY "daily_quiz_settings_teacher_update"
  ON public.daily_quiz_settings FOR UPDATE TO authenticated
  USING ((SELECT private.is_teacher()))
  WITH CHECK ((SELECT private.is_teacher()));

-- 学生: 公開済み（ready）のセットだけ読める
CREATE POLICY "daily_quizzes_select_ready"
  ON public.daily_quizzes FOR SELECT TO authenticated
  USING (status = 'ready' OR (SELECT private.is_teacher()));

CREATE POLICY "daily_quiz_attempts_select_own"
  ON public.daily_quiz_attempts FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "daily_quiz_attempts_insert_own"
  ON public.daily_quiz_attempts FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "daily_quiz_attempts_update_own"
  ON public.daily_quiz_attempts FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "daily_quiz_attempts_select_teacher"
  ON public.daily_quiz_attempts FOR SELECT TO authenticated
  USING ((SELECT private.is_teacher()));
