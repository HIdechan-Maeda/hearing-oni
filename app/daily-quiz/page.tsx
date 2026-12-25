"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "../../lib/supabaseClient";
import { RequireStudentProfile } from "../../components/RequireStudentProfile";
import type { Choice, QuestionCore } from "../../types";
import {
  buildShuffledChoiceRows,
  formatChoicesForLog,
  formatUserFacingCorrectAnswer,
  formatUserPickedDisplay,
  getRequiredAnswerCount,
  isChosenSetCorrect,
  togglePickedChoice,
  type ShuffledChoiceRow,
} from "../../lib/questionChoices";
import { dailyQuizDomainLabel, todayJstDateKey, type DailyQuizRow } from "../../lib/dailyQuiz";

type Stage = "loading" | "quiz" | "feedback" | "done" | "empty";

function nextReviewAt(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d;
}

function DailyQuizPageInner() {
  const [stage, setStage] = useState<Stage>("loading");
  const [msg, setMsg] = useState("");
  const [quiz, setQuiz] = useState<DailyQuizRow | null>(null);
  const [questions, setQuestions] = useState<QuestionCore[]>([]);
  const [idx, setIdx] = useState(0);
  const [selectedChoices, setSelectedChoices] = useState<Choice[]>([]);
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null);
  const [choiceRows, setChoiceRows] = useState<ShuffledChoiceRow[]>([]);
  const [correctCount, setCorrectCount] = useState(0);
  const [alreadyDone, setAlreadyDone] = useState(false);

  const q = questions[idx] ?? null;

  useEffect(() => {
    const load = async () => {
      setMsg("");
      const { data: sess } = await supabase.auth.getSession();
      if (!sess.session) {
        setMsg("ログインしてください。");
        setStage("empty");
        return;
      }
      const today = todayJstDateKey();
      const { data, error } = await supabase
        .from("daily_quizzes")
        .select("id,quiz_date,domain_key,question_ids,question_count,status,error_message,created_by,created_at")
        .eq("quiz_date", today)
        .eq("status", "ready")
        .maybeSingle<DailyQuizRow>();
      if (error) {
        setMsg("小テスト取得エラー: " + error.message);
        setStage("empty");
        return;
      }
      if (!data || !data.question_ids?.length) {
        setMsg("今日の小テストはまだありません。");
        setStage("empty");
        return;
      }
      setQuiz(data);

      const { data: qs, error: qerr } = await supabase
        .from("questions_core")
        .select("id,image_url,stem,choice_a,choice_b,choice_c,choice_d,choice_e,answer,explain,tags_raw")
        .in("id", data.question_ids);
      if (qerr) {
        setMsg("問題取得エラー: " + qerr.message);
        setStage("empty");
        return;
      }
      const map = new Map((qs ?? []).map((row) => [row.id, row as QuestionCore]));
      const ordered = data.question_ids.map((id) => map.get(id)).filter((x): x is QuestionCore => !!x);
      if (ordered.length === 0) {
        setMsg("小テストの問題を読み込めませんでした。");
        setStage("empty");
        return;
      }
      setQuestions(ordered);

      const { data: attempt } = await supabase
        .from("daily_quiz_attempts")
        .select("correct_count,answered_count")
        .eq("user_id", sess.session.user.id)
        .eq("quiz_date", today)
        .maybeSingle<{ correct_count: number; answered_count: number }>();
      if (attempt) {
        setAlreadyDone(true);
        setCorrectCount(attempt.correct_count);
        setStage("done");
        return;
      }

      setChoiceRows(buildShuffledChoiceRows(ordered[0]));
      setStage("quiz");
    };
    void load();
  }, []);

  const requiredSelectCount = useMemo(() => (q ? getRequiredAnswerCount(q) : 1), [q]);

  const submitWithChoices = async (picked: Choice[]) => {
    if (!q) return;
    const ok = isChosenSetCorrect(q, picked);
    setSelectedChoices(picked);
    setIsCorrect(ok);
    if (ok) setCorrectCount((n) => n + 1);
    setStage("feedback");

    const { data: userData } = await supabase.auth.getUser();
    const user = userData.user;
    if (!user) return;

    const { error: logErr } = await supabase.from("logs").insert({
      user_id: user.id,
      question_id: q.id,
      selected: formatChoicesForLog(picked),
      is_correct: ok,
      confidence: null,
      time_spent_sec: 0,
      tags_raw: q.tags_raw ?? "",
      kc_ids_raw: "",
      answered_at: new Date().toISOString(),
    });
    if (logErr) setMsg("ログ保存エラー: " + logErr.message);

    if (!ok) {
      const { error: revErr } = await supabase.from("review_queue").upsert(
        {
          user_id: user.id,
          question_id: q.id,
          reason: "wrong",
          next_review_at: nextReviewAt().toISOString(),
        },
        { onConflict: "user_id,question_id" }
      );
      if (revErr) setMsg((m) => (m ? m + "\n" : "") + "復習キュー保存エラー: " + revErr.message);
    }
  };

  const finishQuiz = async (finalCorrect: number) => {
    const { data: userData } = await supabase.auth.getUser();
    const user = userData.user;
    if (user && quiz) {
      const { error } = await supabase.from("daily_quiz_attempts").upsert(
        {
          user_id: user.id,
          quiz_date: quiz.quiz_date,
          correct_count: finalCorrect,
          answered_count: questions.length,
          completed_at: new Date().toISOString(),
        },
        { onConflict: "user_id,quiz_date" }
      );
      if (error) setMsg("結果保存エラー: " + error.message);
    }
    setStage("done");
  };

  const goNext = () => {
    setMsg("");
    if (idx + 1 >= questions.length) {
      void finishQuiz(correctCount);
      return;
    }
    const nextIdx = idx + 1;
    setIdx(nextIdx);
    setSelectedChoices([]);
    setIsCorrect(null);
    setChoiceRows(buildShuffledChoiceRows(questions[nextIdx]));
    setStage("quiz");
  };

  if (stage === "loading") {
    return (
      <main className="session-page">
        <p>今日の小テストを読み込み中…</p>
      </main>
    );
  }

  if (stage === "empty") {
    return (
      <main className="session-page">
        <p style={{ marginBottom: 12 }}>
          <Link href="/" className="session-back-link">← ホームへ</Link>
        </p>
        <h1 style={{ color: "#0b315b", fontSize: 22 }}>今日の小テスト</h1>
        <p>{msg || "今日の小テストはまだありません。"}</p>
      </main>
    );
  }

  if (stage === "done") {
    return (
      <main className="session-page">
        <p style={{ marginBottom: 12 }}>
          <Link href="/" className="session-back-link">← ホームへ</Link>
        </p>
        <h1 style={{ color: "#0b315b", fontSize: 24 }}>今日の小テスト 完了</h1>
        <p style={{ lineHeight: 1.65 }}>
          {alreadyDone ? "本日分は受験済みです。" : "おつかれさまでした。"}
          <br />
          結果: <strong>{correctCount}</strong> / {questions.length || quiz?.question_count || 0} 問正解
        </p>
        {msg && <p style={{ color: "#b00", whiteSpace: "pre-wrap" }}>{msg}</p>}
        <Link href="/" className="link-pill">ホームへ</Link>
      </main>
    );
  }

  if (!q) return null;

  return (
    <main className="session-page">
      <p style={{ marginBottom: 12 }}>
        <Link href="/" className="session-back-link">← ホームへ</Link>
      </p>
      <h1 style={{ marginBottom: 8, color: "#0b315b", fontSize: 20 }}>今日の小テスト（{questions.length}問）</h1>
      <p style={{ margin: "0 0 12px", fontSize: 13, color: "#1a1a1a" }}>
        {quiz?.quiz_date} ／ {dailyQuizDomainLabel(quiz?.domain_key)} ／ {idx + 1} / {questions.length}
      </p>

      <div
        style={{
          padding: 16,
          borderRadius: 14,
          background: "linear-gradient(145deg, #2a2a2a 0%, #1a1a1a 100%)",
          color: "#fff",
          border: "1px solid #444",
          marginBottom: 14,
        }}
      >
        <div style={{ fontSize: 18, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{q.stem}</div>
      </div>

      {stage === "quiz" && (
        <>
          {requiredSelectCount > 1 ? (
            <p style={{ margin: "0 0 10px", fontSize: 14, color: "#0b315b", fontWeight: 600 }}>
              正解は {requiredSelectCount} つ選んでください
            </p>
          ) : null}
          <div style={{ display: "grid", gap: 10 }}>
            {choiceRows.map((row) => {
              const picked = selectedChoices.includes(row.letter);
              return (
                <button
                  key={`${q.id}-${row.letter}`}
                  type="button"
                  onClick={() => {
                    if (requiredSelectCount === 1) {
                      void submitWithChoices([row.letter]);
                    } else {
                      setSelectedChoices((prev) => togglePickedChoice(prev, row.letter, requiredSelectCount));
                    }
                  }}
                  className="choice-btn"
                  style={
                    requiredSelectCount > 1 && picked
                      ? { boxShadow: "inset 0 0 0 2px #3d9aed", background: "rgba(61,154,237,0.12)" }
                      : undefined
                  }
                >
                  <span style={{ fontWeight: 700, marginRight: 8, color: "#6b90c7" }}>{row.rank}.</span>
                  {row.text}
                </button>
              );
            })}
          </div>
          {requiredSelectCount > 1 ? (
            <button
              type="button"
              className="btn-next"
              style={{ marginTop: 14 }}
              disabled={selectedChoices.length !== requiredSelectCount}
              onClick={() => void submitWithChoices(selectedChoices)}
            >
              解答する（{selectedChoices.length}/{requiredSelectCount}）
            </button>
          ) : null}
        </>
      )}

      {stage === "feedback" && (
        <div style={{ marginTop: 18 }}>
          <p style={{ fontSize: 15, color: "#1a1a1a", lineHeight: 1.65 }}>
            {isCorrect ? "正解" : "不正解"} ／ あなたの解答：{formatUserPickedDisplay(q, selectedChoices)} ／ 正解：
            {formatUserFacingCorrectAnswer(q)}
          </p>
          {q.explain && (
            <p
              style={{
                whiteSpace: "pre-wrap",
                padding: 14,
                borderRadius: 12,
                background: "rgba(255,255,255,0.95)",
                border: "1px solid #d0e3f5",
                color: "#0f1f33",
                lineHeight: 1.65,
              }}
            >
              <b>解説：</b>
              {q.explain}
            </p>
          )}
          {msg && <pre style={{ color: "#b00", whiteSpace: "pre-wrap" }}>{msg}</pre>}
          <button type="button" onClick={goNext} className="btn-next">
            {idx + 1 >= questions.length ? "結果を見る" : "次へ"}
          </button>
        </div>
      )}
    </main>
  );
}

export default function DailyQuizPage() {
  return (
    <RequireStudentProfile>
      <DailyQuizPageInner />
    </RequireStudentProfile>
  );
}
