import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  generateQuestionsWithOpenAI,
  loadExampleQuestionsForGeneration,
  normalizeAnswerForDb,
  validateGeneratedDraft,
  type GeneratedQuestionDraft,
  type QuestionGenerateDomainKey,
} from "@/lib/openaiGeneratedQuestions";
import {
  clampDailyQuizCount,
  defaultDailyQuizSettings,
  pickDomainForDate,
  todayJstDateKey,
  type DailyQuizRow,
  type DailyQuizSettings,
} from "@/lib/dailyQuiz";

type SettingsRow = {
  enabled: boolean;
  question_count: number;
  domain_mode: string;
  domain_key: string | null;
  domain_keys: string[] | null;
};

export type GenerateDailyQuizResult =
  | { ok: true; skipped: boolean; quiz: DailyQuizRow }
  | { ok: false; error: string; message: string };

function asSettings(row: SettingsRow | null): DailyQuizSettings {
  const base = defaultDailyQuizSettings();
  if (!row) return base;
  return {
    enabled: !!row.enabled,
    question_count: clampDailyQuizCount(row.question_count),
    domain_mode: row.domain_mode === "fixed" ? "fixed" : "rotate",
    domain_key: row.domain_key,
    domain_keys: Array.isArray(row.domain_keys) ? row.domain_keys : [],
  };
}

function tagForDailyQuiz(quizDate: string, domainKey: QuestionGenerateDomainKey | null, existing: string | null): string {
  const parts = ["daily_quiz", quizDate];
  if (domainKey) parts.push(domainKey);
  const extra = (existing ?? "").trim();
  if (extra) parts.push(extra);
  return parts.join(", ");
}

async function generateValidatedDrafts(opts: {
  admin: SupabaseClient;
  domainKey: QuestionGenerateDomainKey | null;
  count: number;
}): Promise<GeneratedQuestionDraft[]> {
  const accepted: GeneratedQuestionDraft[] = [];
  for (let attempt = 0; attempt < 2 && accepted.length < opts.count; attempt += 1) {
    const need = opts.count - accepted.length;
    const loaded = await loadExampleQuestionsForGeneration(opts.admin, {
      domainKey: opts.domainKey,
      tagsRawContains: null,
      contentKeywordQuery: null,
      sampleSize: 4,
      fetchPool: 1200,
    });
    if (loaded.examples.length === 0) {
      throw new Error("参考にする既存問題が取得できませんでした。");
    }
    const drafts = await generateQuestionsWithOpenAI({
      examples: loaded.examples,
      domainKey: opts.domainKey,
      tagsRawOutputHint: opts.domainKey,
      topicFocus: null,
      count: need,
    });
    for (const draft of drafts) {
      const v = validateGeneratedDraft(draft);
      if (!v.ok) continue;
      accepted.push({ ...draft, answer: normalizeAnswerForDb(draft) });
      if (accepted.length >= opts.count) break;
    }
  }
  return accepted;
}

export async function loadDailyQuizSettings(admin: SupabaseClient): Promise<DailyQuizSettings> {
  const { data, error } = await admin
    .from("daily_quiz_settings")
    .select("enabled,question_count,domain_mode,domain_key,domain_keys")
    .eq("id", 1)
    .maybeSingle<SettingsRow>();
  if (error) throw new Error(error.message);
  return asSettings(data);
}

/**
 * 指定日（省略時は日本時間の今日）の小テストを作成する。
 * 既に ready なら再作成しない。force のときは failed を作り直す。
 */
export async function generateDailyQuiz(opts: {
  admin: SupabaseClient;
  quizDate?: string;
  createdBy: "cron" | "teacher";
  force?: boolean;
  requireEnabled?: boolean;
}): Promise<GenerateDailyQuizResult> {
  const quizDate = opts.quizDate ?? todayJstDateKey();
  let settings: DailyQuizSettings;
  try {
    settings = await loadDailyQuizSettings(opts.admin);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      error: "settings_unavailable",
      message:
        msg +
        " data/SUPABASE_daily_quiz.sql を Supabase の SQL Editor で実行してください。",
    };
  }

  if (opts.requireEnabled && !settings.enabled) {
    return { ok: false, error: "disabled", message: "毎日の小テスト自動作成はオフです。" };
  }

  const { data: existing, error: existErr } = await opts.admin
    .from("daily_quizzes")
    .select("id,quiz_date,domain_key,question_ids,question_count,status,error_message,created_by,created_at")
    .eq("quiz_date", quizDate)
    .maybeSingle<DailyQuizRow>();
  if (existErr) {
    return { ok: false, error: "quiz_lookup_failed", message: existErr.message };
  }
  if (existing?.status === "ready" && !opts.force) {
    return { ok: true, skipped: true, quiz: existing };
  }
  if (existing && opts.force) {
    const { error: delAttemptErr } = await opts.admin.from("daily_quiz_attempts").delete().eq("quiz_date", quizDate);
    if (delAttemptErr) {
      return { ok: false, error: "quiz_replace_failed", message: delAttemptErr.message };
    }
    const { error: delErr } = await opts.admin.from("daily_quizzes").delete().eq("quiz_date", quizDate);
    if (delErr) {
      return { ok: false, error: "quiz_replace_failed", message: delErr.message };
    }
  } else if (existing?.status === "failed") {
    const { error: delErr } = await opts.admin.from("daily_quizzes").delete().eq("quiz_date", quizDate);
    if (delErr) {
      return { ok: false, error: "quiz_replace_failed", message: delErr.message };
    }
  }

  const domainKey = pickDomainForDate(settings, quizDate);
  const count = settings.question_count;

  let drafts: GeneratedQuestionDraft[];
  try {
    drafts = await generateValidatedDrafts({ admin: opts.admin, domainKey, count });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await opts.admin.from("daily_quizzes").upsert(
      {
        quiz_date: quizDate,
        domain_key: domainKey,
        question_ids: [],
        question_count: 0,
        status: "failed",
        error_message: message,
        created_by: opts.createdBy,
      },
      { onConflict: "quiz_date" }
    );
    return { ok: false, error: "generate_failed", message };
  }

  if (drafts.length === 0) {
    const message = "検証を通った問題がありませんでした。";
    await opts.admin.from("daily_quizzes").upsert(
      {
        quiz_date: quizDate,
        domain_key: domainKey,
        question_ids: [],
        question_count: 0,
        status: "failed",
        error_message: message,
        created_by: opts.createdBy,
      },
      { onConflict: "quiz_date" }
    );
    return { ok: false, error: "no_valid_questions", message };
  }

  const rows = drafts.map((draft) => ({
    id: `ai-${randomUUID()}`,
    stem: draft.stem,
    choice_a: draft.choice_a,
    choice_b: draft.choice_b,
    choice_c: draft.choice_c,
    choice_d: draft.choice_d,
    choice_e: draft.choice_e,
    answer: draft.answer,
    explain: draft.explain,
    tags_raw: tagForDailyQuiz(quizDate, domainKey, draft.tags_raw),
  }));

  const { error: insErr } = await opts.admin.from("questions_core").insert(rows);
  if (insErr) {
    return { ok: false, error: "insert_failed", message: insErr.message };
  }

  const quizInsert = {
    quiz_date: quizDate,
    domain_key: domainKey,
    question_ids: rows.map((r) => r.id),
    question_count: rows.length,
    status: "ready" as const,
    error_message: drafts.length < count ? `希望 ${count} 問のうち ${drafts.length} 問を作成しました。` : null,
    created_by: opts.createdBy,
  };

  const { data: saved, error: quizErr } = await opts.admin
    .from("daily_quizzes")
    .insert(quizInsert)
    .select("id,quiz_date,domain_key,question_ids,question_count,status,error_message,created_by,created_at")
    .single<DailyQuizRow>();
  if (quizErr || !saved) {
    return { ok: false, error: "quiz_save_failed", message: quizErr?.message ?? "保存に失敗しました。" };
  }

  return { ok: true, skipped: false, quiz: saved };
}
