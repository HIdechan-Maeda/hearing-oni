"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import {
  DAILY_QUIZ_DOMAIN_OPTIONS,
  dailyQuizDomainLabel,
  type DailyQuizRow,
  type DailyQuizSettings,
} from "@/lib/dailyQuiz";

async function teacherToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export default function TeacherDailyQuizPage() {
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [today, setToday] = useState("");
  const [settings, setSettings] = useState<DailyQuizSettings | null>(null);
  const [quizzes, setQuizzes] = useState<DailyQuizRow[]>([]);
  const [attemptCountByDate, setAttemptCountByDate] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    setMsg("");
    const token = await teacherToken();
    if (!token) {
      setMsg("ログインしてください。");
      setLoading(false);
      return;
    }
    const res = await fetch("/api/teacher/daily-quiz", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
      today?: string;
      settings?: DailyQuizSettings;
      quizzes?: DailyQuizRow[];
      attemptCountByDate?: Record<string, number>;
    };
    if (!res.ok) {
      setMsg(body.message || body.error || "読み込みに失敗しました。");
      setLoading(false);
      return;
    }
    setToday(body.today ?? "");
    setSettings(body.settings ?? null);
    setQuizzes(body.quizzes ?? []);
    setAttemptCountByDate(body.attemptCountByDate ?? {});
    setLoading(false);
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  const saveSettings = async () => {
    if (!settings) return;
    setSaving(true);
    setMsg("");
    const token = await teacherToken();
    if (!token) {
      setSaving(false);
      setMsg("再ログインしてください。");
      return;
    }
    const res = await fetch("/api/teacher/daily-quiz", {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string; settings?: DailyQuizSettings };
    setSaving(false);
    if (!res.ok) {
      setMsg(body.message || body.error || "保存に失敗しました。");
      return;
    }
    if (body.settings) setSettings(body.settings);
    setMsg("設定を保存しました。");
  };

  const generateNow = async (force: boolean) => {
    setGenerating(true);
    setMsg("");
    const token = await teacherToken();
    if (!token) {
      setGenerating(false);
      setMsg("再ログインしてください。");
      return;
    }
    const res = await fetch("/api/teacher/daily-quiz", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ force }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
      skipped?: boolean;
      quiz?: DailyQuizRow;
    };
    setGenerating(false);
    if (!res.ok) {
      setMsg(body.message || body.error || "出題セットの作成に失敗しました。");
      return;
    }
    setMsg(body.skipped ? "今日の小テストはすでにあります。" : "今日の小テストを questions_core から選びました。");
    await load();
  };

  const todayQuiz = quizzes.find((q) => q.quiz_date === today);

  return (
    <main className="teacher-dashboard">
      <p style={{ marginBottom: 12 }}>
        <Link href="/teacher">← 教師ダッシュボード</Link>
      </p>
      <h1>毎日の小テスト</h1>
      <p style={{ fontSize: 13, color: "#1a2d42", lineHeight: 1.55, maxWidth: 720 }}>
        毎日、<code>questions_core</code> から小テスト問題を選び、学生ホームに「今日の小テスト」として出します。
        自動出題には Vercel の Cron と環境変数 <code>CRON_SECRET</code> が必要です。初回は{" "}
        <code>data/SUPABASE_daily_quiz.sql</code> を Supabase で実行してください。
      </p>

      {loading && <p>読み込み中…</p>}
      {msg && <p style={{ color: msg.includes("しました") ? "#0a0" : "#b00", whiteSpace: "pre-wrap" }}>{msg}</p>}

      {settings && (
        <section style={{ marginTop: 16, padding: 16, borderRadius: 12, background: "#fff", border: "1px solid #c5ddf5" }}>
          <h2 style={{ fontSize: 16, marginTop: 0 }}>自動出題の設定</h2>
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
            />
            毎日、自動で小テストを出題する
          </label>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>問題数</div>
            <select
              className="input-elegant"
              value={settings.question_count}
              onChange={(e) => setSettings({ ...settings, question_count: Number(e.target.value) })}
            >
              {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                <option key={n} value={n}>
                  {n}問
                </option>
              ))}
            </select>
          </div>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>領域</div>
            <select
              className="input-elegant"
              value={settings.domain_mode}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  domain_mode: e.target.value === "fixed" ? "fixed" : "rotate",
                })
              }
            >
              <option value="rotate">日替わり（領域を巡回）</option>
              <option value="fixed">毎日同じ領域</option>
            </select>
          </div>
          {settings.domain_mode === "fixed" && (
            <div style={{ marginBottom: 12 }}>
              <select
                className="input-elegant"
                value={settings.domain_key ?? ""}
                onChange={(e) => setSettings({ ...settings, domain_key: e.target.value || null })}
              >
                <option value="">選択</option>
                {DAILY_QUIZ_DOMAIN_OPTIONS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {settings.domain_mode === "rotate" && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>巡回する領域（未選択なら全領域）</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {DAILY_QUIZ_DOMAIN_OPTIONS.map((d) => {
                  const checked = settings.domain_keys.includes(d.key);
                  return (
                    <label key={d.key} style={{ fontSize: 13, display: "flex", gap: 4, alignItems: "center" }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...settings.domain_keys, d.key]
                            : settings.domain_keys.filter((k) => k !== d.key);
                          setSettings({ ...settings, domain_keys: next });
                        }}
                      />
                      {d.label}
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          <button type="button" onClick={() => void saveSettings()} disabled={saving} style={{ padding: "8px 16px" }}>
            {saving ? "保存中..." : "設定を保存"}
          </button>
        </section>
      )}

      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 16 }}>今日の小テスト（{today || "—"}）</h2>
        {todayQuiz ? (
          <p style={{ fontSize: 14 }}>
            状態: <strong>{todayQuiz.status === "ready" ? "公開中" : "失敗"}</strong>
            {" ／ "}
            {dailyQuizDomainLabel(todayQuiz.domain_key)}
            {" ／ "}
            {todayQuiz.question_count} 問
            {" ／ "}
            受験 {attemptCountByDate[todayQuiz.quiz_date] ?? 0} 名
            {todayQuiz.error_message ? ` ／ ${todayQuiz.error_message}` : ""}
          </p>
        ) : (
          <p style={{ fontSize: 14 }}>まだ出題されていません。</p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" onClick={() => void generateNow(false)} disabled={generating} style={{ padding: "8px 16px" }}>
            {generating ? "選んでいます..." : "今日の小テストを今すぐ選ぶ"}
          </button>
          {todayQuiz?.status === "ready" && (
            <button type="button" onClick={() => void generateNow(true)} disabled={generating} style={{ padding: "8px 16px" }}>
              作り直す
            </button>
          )}
        </div>
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 16 }}>最近の出題履歴</h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 520, fontSize: 13 }}>
            <thead>
              <tr style={{ background: "#f5f5f5" }}>
                <th style={{ textAlign: "left", padding: 6 }}>日付</th>
                <th style={{ textAlign: "left", padding: 6 }}>領域</th>
                <th style={{ textAlign: "right", padding: 6 }}>問題数</th>
                <th style={{ textAlign: "left", padding: 6 }}>状態</th>
                <th style={{ textAlign: "right", padding: 6 }}>受験者</th>
                <th style={{ textAlign: "left", padding: 6 }}>作成</th>
              </tr>
            </thead>
            <tbody>
              {quizzes.map((q) => (
                <tr key={q.id}>
                  <td style={{ padding: 6, borderBottom: "1px solid #eee" }}>{q.quiz_date}</td>
                  <td style={{ padding: 6, borderBottom: "1px solid #eee" }}>{dailyQuizDomainLabel(q.domain_key)}</td>
                  <td style={{ padding: 6, borderBottom: "1px solid #eee", textAlign: "right" }}>{q.question_count}</td>
                  <td style={{ padding: 6, borderBottom: "1px solid #eee" }}>{q.status === "ready" ? "公開" : "失敗"}</td>
                  <td style={{ padding: 6, borderBottom: "1px solid #eee", textAlign: "right" }}>
                    {attemptCountByDate[q.quiz_date] ?? 0}
                  </td>
                  <td style={{ padding: 6, borderBottom: "1px solid #eee" }}>{q.created_by === "cron" ? "自動" : "手動"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
