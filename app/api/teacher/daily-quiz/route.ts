import { NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabaseAdmin";
import { requireTeacherFromBearer } from "@/lib/requireTeacherFromBearer";
import {
  clampDailyQuizCount,
  defaultDailyQuizSettings,
  normalizeDomainKeys,
  todayJstDateKey,
  type DailyQuizRow,
  type DailyQuizSettings,
} from "@/lib/dailyQuiz";
import { generateDailyQuiz, loadDailyQuizSettings } from "@/lib/dailyQuizGenerate";
import { isQuestionGenerateDomainKey } from "@/lib/openaiGeneratedQuestions";

export const runtime = "nodejs";
export const maxDuration = 60;

type SettingsBody = {
  enabled?: boolean;
  question_count?: number;
  domain_mode?: string;
  domain_key?: string | null;
  domain_keys?: string[];
};

export async function GET(req: Request) {
  const auth = await requireTeacherFromBearer(req);
  if (!auth.ok) return auth.response;

  const admin = createSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "server_misconfigured" }, { status: 503 });
  }

  let settings: DailyQuizSettings;
  try {
    settings = await loadDailyQuizSettings(admin);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        error: "settings_unavailable",
        message: message + " data/SUPABASE_daily_quiz.sql を実行してください。",
      },
      { status: 500 }
    );
  }

  const { data: quizzes, error: quizErr } = await admin
    .from("daily_quizzes")
    .select("id,quiz_date,domain_key,question_ids,question_count,status,error_message,created_by,created_at")
    .order("quiz_date", { ascending: false })
    .limit(21);
  if (quizErr) {
    return NextResponse.json({ error: "quiz_list_failed", message: quizErr.message }, { status: 500 });
  }

  const dates = ((quizzes ?? []) as DailyQuizRow[]).map((q) => q.quiz_date);
  const attemptCountByDate: Record<string, number> = {};
  if (dates.length > 0) {
    const { data: attempts, error: attErr } = await admin
      .from("daily_quiz_attempts")
      .select("quiz_date")
      .in("quiz_date", dates);
    if (attErr) {
      return NextResponse.json({ error: "attempt_list_failed", message: attErr.message }, { status: 500 });
    }
    for (const row of attempts ?? []) {
      const d = String((row as { quiz_date: string }).quiz_date);
      attemptCountByDate[d] = (attemptCountByDate[d] ?? 0) + 1;
    }
  }

  return NextResponse.json({
    today: todayJstDateKey(),
    settings,
    quizzes: quizzes ?? [],
    attemptCountByDate,
  });
}

export async function PUT(req: Request) {
  const auth = await requireTeacherFromBearer(req);
  if (!auth.ok) return auth.response;

  const admin = createSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "server_misconfigured" }, { status: 503 });
  }

  let body: SettingsBody;
  try {
    body = (await req.json()) as SettingsBody;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const current = await loadDailyQuizSettings(admin).catch(() => defaultDailyQuizSettings());
  const domainMode = body.domain_mode === "fixed" ? "fixed" : body.domain_mode === "rotate" ? "rotate" : current.domain_mode;
  const domainKeyRaw = body.domain_key == null ? current.domain_key : String(body.domain_key).trim();
  const domainKey =
    domainKeyRaw && isQuestionGenerateDomainKey(domainKeyRaw) ? domainKeyRaw : domainMode === "fixed" ? current.domain_key : null;

  const next: DailyQuizSettings = {
    enabled: typeof body.enabled === "boolean" ? body.enabled : current.enabled,
    question_count: body.question_count == null ? current.question_count : clampDailyQuizCount(body.question_count),
    domain_mode: domainMode,
    domain_key: domainMode === "fixed" ? domainKey : null,
    domain_keys: body.domain_keys ? normalizeDomainKeys(body.domain_keys) : current.domain_keys,
  };

  if (next.domain_mode === "fixed" && !next.domain_key) {
    return NextResponse.json(
      { error: "domain_required", message: "領域を固定する場合は領域を選んでください。" },
      { status: 400 }
    );
  }

  const { error } = await admin.from("daily_quiz_settings").upsert({
    id: 1,
    enabled: next.enabled,
    question_count: next.question_count,
    domain_mode: next.domain_mode,
    domain_key: next.domain_key,
    domain_keys: next.domain_keys,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    return NextResponse.json(
      {
        error: "settings_save_failed",
        message: error.message + " data/SUPABASE_daily_quiz.sql を実行してください。",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, settings: next });
}

export async function POST(req: Request) {
  const auth = await requireTeacherFromBearer(req);
  if (!auth.ok) return auth.response;

  const admin = createSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "server_misconfigured" }, { status: 503 });
  }

  let force = false;
  try {
    const body = (await req.json().catch(() => ({}))) as { force?: boolean };
    force = !!body.force;
  } catch {
    force = false;
  }

  const result = await generateDailyQuiz({
    admin,
    createdBy: "teacher",
    force,
    requireEnabled: false,
  });

  if (!result.ok) {
    return NextResponse.json(result, { status: 500 });
  }
  return NextResponse.json(result);
}
