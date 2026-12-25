import { NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabaseAdmin";
import { generateDailyQuiz } from "@/lib/dailyQuizGenerate";

export const runtime = "nodejs";
export const maxDuration = 30;

function cronAuthorized(req: Request): boolean {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;
  const auth = req.headers.get("authorization") ?? "";
  return auth === `Bearer ${secret}`;
}

/** Vercel Cron から毎日呼ばれる。設定がオンのときだけ questions_core から今日の小テストを選ぶ。 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "server_misconfigured" }, { status: 503 });
  }

  const result = await generateDailyQuiz({
    admin,
    createdBy: "cron",
    requireEnabled: true,
  });

  if (!result.ok) {
    const status = result.error === "disabled" ? 200 : 500;
    return NextResponse.json(result, { status });
  }
  return NextResponse.json(result);
}
