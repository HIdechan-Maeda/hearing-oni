import type { SupabaseClient } from "@supabase/supabase-js";
import type { QuestionGenerateDomainKey } from "@/lib/openaiGeneratedQuestions";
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

type QuestionPickRow = {
  id: string;
  stem: string | null;
  choice_a: string | null;
  choice_b: string | null;
  choice_c: string | null;
  choice_d: string | null;
  choice_e: string | null;
  answer: string | null;
  tags_raw: string | null;
  difficulty: string | null;
};

export type GenerateDailyQuizResult =
  | { ok: true; skipped: boolean; quiz: DailyQuizRow }
  | { ok: false; error: string; message: string };

const QUESTIONS_PAGE = 1000;
const RECENT_QUIZ_DAYS = 14;

/** 基本修行と同じ tags_raw 照合（トークン完全一致） */
const DOMAIN_KEYWORDS: Record<QuestionGenerateDomainKey, string[]> = {
  anatomy: ["anatomy", "解剖", "解剖学", "anatomical"],
  physiology: ["physiology", "生理", "生理学", "physiological", "phisiology"],
  acoustics: ["acoustics", "onkyo"],
  psychoacoustics: ["psychoacoustics"],
  audiometry: ["audiometry"],
  screening_audiometry: ["screening audiometry"],
  hearing_aids: ["hearing_aids", "hearing_aid", "補聴器"],
  cochlea_implant: ["cochlea implant", "cochlear implant", "人工内耳"],
  evoked: ["evoked", "abr", "assr"],
  vestibular: ["vestibular"],
  information_support: ["information_support", "情報保障", "information"],
  development: ["development"],
  pediatric_hearing_exam: ["pediatric hearing", "小児聴覚検査", "pediatric_hearing_exam"],
  pediatric_hearing_loss: ["pediatric hearing loss", "pediatric_hearing_loss"],
  disease: ["desease", "disease", "byouki", "病気", "complex", "統合"],
};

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

function isNonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

function parseTagTokens(tagsRaw: string | null | undefined): string[] {
  if (!tagsRaw) return [];
  return tagsRaw
    .split(/[\s,;，、/|]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function normalizeTagToken(t: string): string {
  return t.normalize("NFKC").trim().toLowerCase();
}

function tokenMatchesKeyword(token: string, keyword: string): boolean {
  return normalizeTagToken(token) === normalizeTagToken(keyword);
}

function consecutiveTokensMatchKeyword(tokens: string[], keyword: string): boolean {
  const parts = keyword
    .split(/\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) return false;
  if (tokens.length < parts.length) return false;
  for (let i = 0; i <= tokens.length - parts.length; i += 1) {
    let ok = true;
    for (let j = 0; j < parts.length; j += 1) {
      if (!tokenMatchesKeyword(tokens[i + j]!, parts[j]!)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function questionMatchesDomain(tagsRaw: string | null, domainKey: QuestionGenerateDomainKey): boolean {
  const keywords = DOMAIN_KEYWORDS[domainKey] ?? [domainKey];
  const tokens = parseTagTokens(tagsRaw);
  if (tokens.length === 0) return false;
  if (domainKey === "pediatric_hearing_exam") {
    const loss =
      consecutiveTokensMatchKeyword(tokens, "pediatric hearing loss") ||
      tokens.some((t) => tokenMatchesKeyword(t, "pediatric_hearing_loss"));
    if (loss) return false;
  }
  return keywords.some((kw) => {
    const kwTrim = kw.trim();
    if (/\s/.test(kwTrim)) return consecutiveTokensMatchKeyword(tokens, kwTrim);
    return tokens.some((t) => tokenMatchesKeyword(t, kwTrim));
  });
}

function fisherYates<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function isOniDifficulty(difficulty: string | null | undefined): boolean {
  const s = (difficulty ?? "").trim();
  if (!s) return false;
  if (s === "鬼") return true;
  return s.toLowerCase() === "oni";
}

function isUsableQuestion(q: QuestionPickRow): boolean {
  return (
    isNonEmpty(q.id) &&
    isNonEmpty(q.stem) &&
    isNonEmpty(q.choice_a) &&
    isNonEmpty(q.choice_b) &&
    isNonEmpty(q.choice_c) &&
    isNonEmpty(q.choice_d) &&
    isNonEmpty(q.choice_e) &&
    isNonEmpty(q.answer) &&
    !isOniDifficulty(q.difficulty)
  );
}

async function loadAllQuestions(admin: SupabaseClient): Promise<QuestionPickRow[]> {
  const out: QuestionPickRow[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await admin
      .from("questions_core")
      .select("id,stem,choice_a,choice_b,choice_c,choice_d,choice_e,answer,tags_raw,difficulty")
      .order("id", { ascending: true })
      .range(from, from + QUESTIONS_PAGE - 1);
    if (error) throw new Error(`questions_core の取得に失敗しました: ${error.message}`);
    const chunk = (data ?? []) as QuestionPickRow[];
    out.push(...chunk);
    if (chunk.length < QUESTIONS_PAGE) break;
    from += QUESTIONS_PAGE;
  }
  return out;
}

async function loadRecentDailyQuizIds(admin: SupabaseClient, quizDate: string): Promise<Set<string>> {
  const { data, error } = await admin
    .from("daily_quizzes")
    .select("quiz_date,question_ids,status")
    .eq("status", "ready")
    .neq("quiz_date", quizDate)
    .order("quiz_date", { ascending: false })
    .limit(RECENT_QUIZ_DAYS);
  if (error) throw new Error(error.message);
  const ids = new Set<string>();
  for (const row of data ?? []) {
    const list = (row as { question_ids?: string[] }).question_ids ?? [];
    for (const id of list) ids.add(id);
  }
  return ids;
}

async function pickQuestionIdsFromTable(opts: {
  admin: SupabaseClient;
  domainKey: QuestionGenerateDomainKey | null;
  count: number;
  quizDate: string;
}): Promise<{ ids: string[]; poolSize: number }> {
  const all = (await loadAllQuestions(opts.admin)).filter(isUsableQuestion);
  const pool = opts.domainKey
    ? all.filter((q) => questionMatchesDomain(q.tags_raw, opts.domainKey!))
    : all;
  if (pool.length === 0) {
    throw new Error(
      opts.domainKey
        ? `questions_core に領域「${opts.domainKey}」の出題できる問題がありません。`
        : "questions_core に出題できる問題がありません。"
    );
  }

  const recent = await loadRecentDailyQuizIds(opts.admin, opts.quizDate);
  const unused = pool.filter((q) => !recent.has(q.id));
  const source = unused.length >= opts.count ? unused : pool;
  const ids = fisherYates(source)
    .slice(0, Math.min(opts.count, source.length))
    .map((q) => q.id);
  return { ids, poolSize: pool.length };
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
 * 指定日（省略時は日本時間の今日）の小テストを、questions_core から選んで作る。
 * 既に ready なら再作成しない。force のときは作り直す。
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
      message: msg + " data/SUPABASE_daily_quiz.sql を Supabase の SQL Editor で実行してください。",
    };
  }

  if (opts.requireEnabled && !settings.enabled) {
    return { ok: false, error: "disabled", message: "毎日の小テスト自動出題はオフです。" };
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

  let picked: { ids: string[]; poolSize: number };
  try {
    picked = await pickQuestionIdsFromTable({
      admin: opts.admin,
      domainKey,
      count,
      quizDate,
    });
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
    return { ok: false, error: "pick_failed", message };
  }

  if (picked.ids.length === 0) {
    const message = "出題できる問題がありませんでした。";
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
    return { ok: false, error: "no_questions", message };
  }

  const quizInsert = {
    quiz_date: quizDate,
    domain_key: domainKey,
    question_ids: picked.ids,
    question_count: picked.ids.length,
    status: "ready" as const,
    error_message:
      picked.ids.length < count
        ? `希望 ${count} 問のうち ${picked.ids.length} 問を questions_core から選びました。`
        : null,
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
