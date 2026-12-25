import type { QuestionGenerateDomainKey } from "@/lib/openaiGeneratedQuestions";
import { isQuestionGenerateDomainKey } from "@/lib/openaiGeneratedQuestions";

export const DAILY_QUIZ_DOMAIN_OPTIONS: Array<{ key: QuestionGenerateDomainKey; label: string }> = [
  { key: "anatomy", label: "解剖" },
  { key: "physiology", label: "生理" },
  { key: "acoustics", label: "音響" },
  { key: "psychoacoustics", label: "聴覚心理" },
  { key: "audiometry", label: "聴力検査" },
  { key: "screening_audiometry", label: "聴力検査スクリーニング" },
  { key: "hearing_aids", label: "補聴器" },
  { key: "cochlea_implant", label: "人工内耳" },
  { key: "evoked", label: "電気生理" },
  { key: "vestibular", label: "前庭" },
  { key: "disease", label: "病気・統合" },
  { key: "information_support", label: "情報保障" },
  { key: "development", label: "療育・発達" },
  { key: "pediatric_hearing_exam", label: "小児聴覚検査" },
  { key: "pediatric_hearing_loss", label: "小児難聴" },
];

export type DailyQuizSettings = {
  enabled: boolean;
  question_count: number;
  domain_mode: "rotate" | "fixed";
  domain_key: string | null;
  domain_keys: string[];
};

export type DailyQuizRow = {
  id: string;
  quiz_date: string;
  domain_key: string | null;
  question_ids: string[];
  question_count: number;
  status: "ready" | "failed";
  error_message: string | null;
  created_by: "cron" | "teacher";
  created_at: string;
};

export type DailyQuizAttemptRow = {
  user_id: string;
  quiz_date: string;
  correct_count: number;
  answered_count: number;
  completed_at: string;
};

/** 日本時間の今日（YYYY-MM-DD） */
export function todayJstDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function clampDailyQuizCount(n: unknown): number {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v)) return 5;
  return Math.min(Math.max(v, 3), 10);
}

export function normalizeDomainKeys(raw: unknown): QuestionGenerateDomainKey[] {
  if (!Array.isArray(raw)) return [];
  const out: QuestionGenerateDomainKey[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const k = String(item ?? "").trim();
    if (!isQuestionGenerateDomainKey(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

export function dailyQuizDomainLabel(key: string | null | undefined): string {
  if (!key) return "領域指定なし";
  return DAILY_QUIZ_DOMAIN_OPTIONS.find((d) => d.key === key)?.label ?? key;
}

/** その日の出題領域。rotate なら日付で巡回する。 */
export function pickDomainForDate(
  settings: DailyQuizSettings,
  quizDate: string
): QuestionGenerateDomainKey | null {
  if (settings.domain_mode === "fixed") {
    const k = (settings.domain_key ?? "").trim();
    return isQuestionGenerateDomainKey(k) ? k : null;
  }
  const pool =
    normalizeDomainKeys(settings.domain_keys).length > 0
      ? normalizeDomainKeys(settings.domain_keys)
      : DAILY_QUIZ_DOMAIN_OPTIONS.map((d) => d.key);
  if (pool.length === 0) return null;
  const [y, m, d] = quizDate.split("-").map((x) => Number(x));
  const utc = Date.UTC(y, (m || 1) - 1, d || 1);
  const dayIndex = Math.floor(utc / 86_400_000);
  return pool[((dayIndex % pool.length) + pool.length) % pool.length] ?? null;
}

export function defaultDailyQuizSettings(): DailyQuizSettings {
  return {
    enabled: false,
    question_count: 5,
    domain_mode: "rotate",
    domain_key: null,
    domain_keys: [],
  };
}
