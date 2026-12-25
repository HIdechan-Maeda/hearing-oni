"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "../lib/supabaseClient";
import { dailyQuizDomainLabel, todayJstDateKey, type DailyQuizRow } from "../lib/dailyQuiz";

type Props = {
  enabled: boolean;
};

/** ホーム用: 今日の小テストへの導線 */
export function DailyQuizHomeCard({ enabled }: Props) {
  const [quiz, setQuiz] = useState<DailyQuizRow | null>(null);
  const [done, setDone] = useState(false);
  const [score, setScore] = useState<string>("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      const today = todayJstDateKey();
      const { data: u } = await supabase.auth.getUser();
      if (!u.user || cancelled) return;

      const { data, error } = await supabase
        .from("daily_quizzes")
        .select("id,quiz_date,domain_key,question_ids,question_count,status,error_message,created_by,created_at")
        .eq("quiz_date", today)
        .eq("status", "ready")
        .maybeSingle<DailyQuizRow>();
      if (cancelled) return;
      if (error || !data) {
        setQuiz(null);
        setReady(true);
        return;
      }
      setQuiz(data);

      const { data: attempt } = await supabase
        .from("daily_quiz_attempts")
        .select("correct_count,answered_count")
        .eq("user_id", u.user.id)
        .eq("quiz_date", today)
        .maybeSingle<{ correct_count: number; answered_count: number }>();
      if (cancelled) return;
      if (attempt) {
        setDone(true);
        setScore(`${attempt.correct_count} / ${attempt.answered_count}`);
      } else {
        setDone(false);
        setScore("");
      }
      setReady(true);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  if (!enabled || !ready || !quiz) return null;

  return (
    <div
      style={{
        marginBottom: 16,
        padding: 16,
        borderRadius: 14,
        background: "linear-gradient(135deg, #eef8f1 0%, #ffffff 100%)",
        border: "1px solid #9dccb0",
        boxShadow: "0 4px 16px rgba(20, 90, 50, 0.08)",
      }}
    >
      <h2 style={{ margin: "0 0 8px", fontSize: 15, fontWeight: 700, color: "#0b315b" }}>今日の小テスト</h2>
      <p style={{ margin: "0 0 10px", fontSize: 13, color: "#243a52", lineHeight: 1.5 }}>
        {quiz.quiz_date} ／ {dailyQuizDomainLabel(quiz.domain_key)} ／ {quiz.question_count} 問
        {done ? ` ／ 結果 ${score}` : ""}
      </p>
      <Link
        href="/daily-quiz"
        className="btn-primary-solid"
        style={{
          display: "inline-block",
          textDecoration: "none",
          textAlign: "center",
          padding: "10px 18px",
          fontSize: 14,
        }}
      >
        {done ? "結果を見る" : "小テストを受ける"}
      </Link>
    </div>
  );
}
