"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import Link from "next/link";
import { CohortRankSummary } from "../components/CohortRankSummary";
import { DailyQuizHomeCard } from "../components/DailyQuizHomeCard";
import { HomeAnnouncement } from "../components/HomeAnnouncement";
import { isStudentProfileComplete } from "../lib/profileComplete";
import { fetchProfileRow } from "../lib/fetchProfileRow";
import {
  AFFILIATION_PRESETS,
  GRADE_OPTIONS,
  mapAffiliationToForm,
  normalizeGradeFromDb,
} from "../lib/profileFieldOptions";
import { isEmailUniversityDomain, normalizeSignupEmail } from "../lib/allowedSignUpEmails";
import {
  EMAIL_RATE_LIMIT_MESSAGE,
  formatLoginErrorMessage,
  isEmailRateLimitError,
} from "../lib/formatAuthLoginError";
import { formatSupabaseError, supabaseProfileErrorHints } from "../lib/supabasePolicyHint";
import type { QuestionSetCount } from "../types";

const QUESTION_SET_COUNTS: QuestionSetCount[] = [5, 10, 20, 30, 40, 50];

type DomainKey =
  | "all"
  | "hearing_disability"
  | "acoustics_group"
  | "anatomy"
  | "physiology"
  | "acoustics"
  | "psychoacoustics"
  | "audiometry"
  | "screening_audiometry"
  | "hearing_aids"
  | "cochlea_implant"
  | "evoked"
  | "vestibular"
  | "disease"
  | "information_support"
  | "development"
  | "pediatric_hearing_exam"
  | "pediatric_hearing_loss"
  | "deafblind";

function normalizeDomainKey(raw: string | null | undefined): DomainKey {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v || v === "all") return "all";
  if (v === "hearing_disability") return "hearing_disability";
  if (v === "acoustics_group") return "acoustics_group";
  if (v === "acoustics" || v === "psychoacoustics") return v as "acoustics" | "psychoacoustics";
  if (
    [
      "anatomy",
      "physiology",
      "audiometry",
      "screening_audiometry",
      "hearing_aids",
      "cochlea_implant",
      "evoked",
      "vestibular",
      "disease",
      "information_support",
      "development",
      "pediatric_hearing_exam",
      "pediatric_hearing_loss",
      "deafblind",
    ].includes(v)
  ) {
    return v as DomainKey;
  }
  return "hearing_disability";
}

const DOMAIN_OPTIONS: Array<{ key: DomainKey; label: string }> = [
  { key: "all", label: "全領域（ランダム）" },
  { key: "hearing_disability", label: "聴覚障害学（音響・聴覚心理以外）" },
  { key: "acoustics_group", label: "音響学（音響・聴覚心理）" },
  { key: "anatomy", label: "解剖（anatomy）" },
  { key: "physiology", label: "生理（physiology）" },
  { key: "acoustics", label: "音響（acoustics）" },
  { key: "psychoacoustics", label: "聴覚心理（psychoacoustics）" },
  { key: "audiometry", label: "聴力検査（audiometry）" },
  { key: "screening_audiometry", label: "聴力検査スクリーニング（screening audiometry）" },
  { key: "hearing_aids", label: "補聴器（hearing_aids）" },
  { key: "cochlea_implant", label: "人工内耳（cochlea implant）" },
  { key: "evoked", label: "電気生理（evoked）" },
  { key: "vestibular", label: "前庭（vestibular）" },
  { key: "disease", label: "病気・統合問題（disease）" },
  { key: "information_support", label: "情報保障（information support）" },
  { key: "development", label: "療育・発達（development）" },
  { key: "pediatric_hearing_exam", label: "小児聴覚検査（pediatric hearing）" },
  { key: "pediatric_hearing_loss", label: "小児難聴（pediatric hearing loss）" },
  { key: "deafblind", label: "視覚聴覚二重障害（deafblind）" },
];

const HEARING_DISABILITY_SUBDOMAIN_KEYS: DomainKey[] = [
  "anatomy",
  "physiology",
  "audiometry",
  "screening_audiometry",
  "hearing_aids",
  "cochlea_implant",
  "evoked",
  "vestibular",
  "disease",
  "information_support",
  "development",
  "pediatric_hearing_exam",
  "pediatric_hearing_loss",
  "deafblind",
];

const ACOUSTICS_SUBDOMAIN_KEYS: DomainKey[] = ["acoustics", "psychoacoustics"];

export default function HomePage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [msg, setMsg] = useState<string>("");
  /** ログイン画面の成功・案内（緑表示） */
  const [loginInfoMsg, setLoginInfoMsg] = useState<string>("");
  const [resendBusy, setResendBusy] = useState(false);

  const [domain, setDomain] = useState<DomainKey>("all");
  const [nickname, setNickname] = useState<string>("");
  /** プルダウン値: 北海道医療大学 | その他 | 未選択 */
  const [affiliation, setAffiliation] = useState<string>("");
  const [affiliationOther, setAffiliationOther] = useState<string>("");
  const [grade, setGrade] = useState<string>("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [questionCount, setQuestionCount] = useState<QuestionSetCount>(10);
  const [includeKeywords, setIncludeKeywords] = useState<string>("");
  const [excludeKeywords, setExcludeKeywords] = useState<string>("");
  const [isTeacher, setIsTeacher] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const prevUserEmailRef = useRef<string | null>(null);
  /** loadProfile の非同期完了が保存より後に来て古い値で上書きしないよう世代で無効化 */
  const profileFetchGenerationRef = useRef(0);

  useEffect(() => {
    const savedDomain = window.localStorage.getItem("hearing_oni_domain");
    if (savedDomain) setDomain(normalizeDomainKey(savedDomain));

    const savedCount = window.localStorage.getItem("hearing_oni_qcount");
    if (savedCount && QUESTION_SET_COUNTS.map(String).includes(savedCount)) {
      setQuestionCount(Number(savedCount) as QuestionSetCount);
    }
    const savedIncludeKeywords = window.localStorage.getItem("hearing_oni_include_keywords");
    if (savedIncludeKeywords) setIncludeKeywords(savedIncludeKeywords);
    const savedExcludeKeywords = window.localStorage.getItem("hearing_oni_exclude_keywords");
    if (savedExcludeKeywords) setExcludeKeywords(savedExcludeKeywords);

    const sp = new URLSearchParams(window.location.search);
    if (sp.get("needsProfile") === "1") {
      setMsg("先にニックネーム・所属・学年を登録してください。");
    }
    if (sp.get("profileError") === "1") {
      setMsg("プロフィールの取得に失敗しました。Supabase に affiliation / grade カラムを追加済みか確認してください。");
    }

    const getSession = async () => {
      const { data } = await supabase.auth.getSession();
      setUserEmail(data.session?.user.email ?? null);
    };
    getSession();

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user.email ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // ログイン中はプロフィールを取得
  useEffect(() => {
    if (!userEmail) {
      prevUserEmailRef.current = null;
      setNickname("");
      setAffiliation("");
      setAffiliationOther("");
      setGrade("");
      setIsTeacher(false);
      setProfileLoaded(false);
      return;
    }
    const userChanged = prevUserEmailRef.current !== userEmail;
    prevUserEmailRef.current = userEmail;

    const loadProfile = async () => {
      // ログイン先が変わったときだけ「読み込み中」に戻す（毎回 false にすると保存直後にフォームが消えて値が戻るように見える）
      if (userChanged) setProfileLoaded(false);
      setMsg("");
      const gen = ++profileFetchGenerationRef.current;
      const { data: userData } = await supabase.auth.getUser();
      if (gen !== profileFetchGenerationRef.current) return;
      if (!userData.user) return;
      const user = userData.user;

      let { data: profile, error: fetchErr } = await fetchProfileRow(user.id);
      if (gen !== profileFetchGenerationRef.current) return;

      if (fetchErr && !profile) {
        if (gen !== profileFetchGenerationRef.current) return;
        setMsg("プロフィール取得エラー: " + fetchErr.message + supabaseProfileErrorHints(fetchErr.message));
        setProfileLoaded(true);
        return;
      }

      if (!profile) {
        const { error: upErr } = await supabase.from("profiles").upsert(
          {
            user_id: user.id,
            email: user.email ?? "",
          },
          { onConflict: "user_id" }
        );
        if (gen !== profileFetchGenerationRef.current) return;
        if (upErr) {
          setMsg(
            "プロフィール初期化エラー: " + formatSupabaseError(upErr) + supabaseProfileErrorHints(upErr.message)
          );
          setProfileLoaded(true);
          return;
        }
        const again = await fetchProfileRow(user.id);
        if (gen !== profileFetchGenerationRef.current) return;
        if (again.error && !again.data) {
          setMsg(
            "プロフィール取得エラー: " + again.error.message + supabaseProfileErrorHints(again.error.message)
          );
          setProfileLoaded(true);
          return;
        }
        profile = again.data;
      } else if ((profile.email ?? "") !== (user.email ?? "")) {
        const { error: updErr } = await supabase
          .from("profiles")
          .update({ email: user.email ?? "" })
          .eq("user_id", user.id);
        if (updErr) {
          console.error(updErr);
        }
        if (gen !== profileFetchGenerationRef.current) return;
      }

      if (gen !== profileFetchGenerationRef.current) return;
      const role = profile?.role ?? "";
      setIsTeacher(role.trim().toLowerCase() === "teacher");

      setNickname((profile?.name ?? "").trim());
      const { affiliation: affSel, affiliationOther: affOther } = mapAffiliationToForm(profile?.affiliation);
      setAffiliation(affSel);
      setAffiliationOther(affOther);
      setGrade(normalizeGradeFromDb(profile?.grade));
      setProfileLoaded(true);
    };
    loadProfile();
  }, [userEmail]);

  const effectiveAffiliation =
    affiliation === "その他" ? affiliationOther.trim() : affiliation.trim();
  const effectiveGrade = grade.trim();

  const studentProfileOk = isStudentProfileComplete(
    isTeacher ? "teacher" : null,
    nickname.trim(),
    effectiveAffiliation,
    effectiveGrade
  );

  const saveStudentProfile = async () => {
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return;
    const { data: roleRow } = await supabase
      .from("profiles")
      .select("role")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if ((roleRow?.role ?? "").trim().toLowerCase() === "teacher") {
      setMsg("");
      return;
    }
    const n = nickname.trim();
    const a = effectiveAffiliation;
    const g = effectiveGrade;
    if (!n || !a || !g) {
      setMsg("ニックネーム・所属・学年をすべて入力してください。");
      return;
    }
    if (!affiliation) {
      setMsg("所属を選択してください。");
      return;
    }
    if (affiliation === "その他" && !affiliationOther.trim()) {
      setMsg("「所属」でその他を選んだ場合は、所属名を入力してください。");
      return;
    }
    setProfileSaving(true);
    setMsg("");
    const { error } = await supabase.from("profiles").upsert(
      {
        user_id: userData.user.id,
        email: userData.user.email ?? "",
        name: n,
        affiliation: a,
        grade: g,
      },
      { onConflict: "user_id" }
    );
    setProfileSaving(false);
    if (error) {
      setMsg("プロフィール保存エラー: " + formatSupabaseError(error) + supabaseProfileErrorHints(error.message));
      return;
    }
    // 保存完了後に遅れて終わる loadProfile が古い行で上書きしないよう世代を進める
    profileFetchGenerationRef.current += 1;
    const { data: refreshed, error: refErr } = await fetchProfileRow(userData.user.id);
    if (refErr || !refreshed) {
      setMsg(
        "保存は完了しましたが、再取得に失敗しました。表示が古い場合はページを再読み込みしてください。" +
          (refErr ? `（${refErr.message}${supabaseProfileErrorHints(refErr.message)}）` : "")
      );
      return;
    }
    setNickname((refreshed.name ?? "").trim());
    const affForm = mapAffiliationToForm(refreshed.affiliation);
    setAffiliation(affForm.affiliation);
    setAffiliationOther(affForm.affiliationOther);
    setGrade(normalizeGradeFromDb(refreshed.grade));
    setMsg("保存しました。学習メニューから問題に進めます。");
  };

  useEffect(() => {
    window.localStorage.setItem("hearing_oni_domain", domain);
  }, [domain]);

  useEffect(() => {
    window.localStorage.setItem("hearing_oni_qcount", String(questionCount));
  }, [questionCount]);

  useEffect(() => {
    window.localStorage.setItem("hearing_oni_include_keywords", includeKeywords);
  }, [includeKeywords]);

  useEffect(() => {
    window.localStorage.setItem("hearing_oni_exclude_keywords", excludeKeywords);
  }, [excludeKeywords]);

  const signIn = async () => {
    setMsg("");
    setLoginInfoMsg("");
    const normalizedEmail = normalizeSignupEmail(email.trim());
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      setMsg("メールアドレスを入力してください。");
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
    if (error) setMsg(formatLoginErrorMessage(error));
  };

  /** 本登録用メールの再送（メール確認が済んでいないとログインできない場合向け） */
  const resendSignupConfirmation = async () => {
    setMsg("");
    setLoginInfoMsg("");
    const normalizedEmail = normalizeSignupEmail(email.trim());
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      setMsg("メールアドレスを入力してください。");
      return;
    }
    setResendBusy(true);
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: normalizedEmail,
      options: origin ? { emailRedirectTo: `${origin}/` } : undefined,
    });
    setResendBusy(false);
    if (error) {
      const em = error.message ?? "";
      if (isEmailRateLimitError(em)) {
        setMsg(EMAIL_RATE_LIMIT_MESSAGE);
      } else if (em.toLowerCase().includes("rate") || em.toLowerCase().includes("seconds")) {
        setMsg("再送は短時間に繰り返せません。しばらく待ってから再度お試しください。");
      } else {
        setMsg("再送に失敗しました: " + em);
      }
      return;
    }
    setLoginInfoMsg(
      "確認メールを再送しました。受信トレイと迷惑メールを確認し、メール内のリンクで本登録を完了してからログインしてください。"
    );
  };

  const signUp = async () => {
    setMsg("");
    setLoginInfoMsg("");
    const trimmed = email.trim();
    const normalizedEmail = normalizeSignupEmail(trimmed);
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      setMsg("メールアドレスを入力してください。");
      return;
    }
    if (!password) {
      setMsg("パスワードを入力してください。");
      return;
    }

    let allowed = isEmailUniversityDomain(normalizedEmail);
    if (!allowed) {
      try {
        const res = await fetch("/api/signup/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: normalizedEmail }),
        });
        const j = (await res.json()) as {
          allowed?: boolean;
          hint?: string;
          error?: string;
        };
        if (res.status === 503) {
          setMsg(
            "登録可否を確認できませんでした（サーバー設定）。管理者に SUPABASE_SERVICE_ROLE_KEY の設定を依頼してください。"
          );
          return;
        }
        if (j.error === "lookup_failed") {
          setMsg(
            "登録可否の確認中にエラーが発生しました（許可リストの参照）。しばらくしてから再度お試しください。繰り返す場合は担当教員に連絡してください。"
          );
          return;
        }
        allowed = j.allowed === true;
      } catch {
        setMsg("登録可否の確認に失敗しました。通信環境を確認してください。");
        return;
      }
    }
    if (!allowed) {
      setMsg(
        "新規登録は学内メール（@hoku-iryo-u.ac.jp）、または管理者が許可したメールアドレスのみ利用できます。学外メールの方は担当教員に依頼し、許可後に再度お試しください。"
      );
      return;
    }

    const origin = typeof window !== "undefined" ? window.location.origin : "";
    try {
      const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalizedEmail,
          password,
          redirectTo: origin ? `${origin}/` : undefined,
        }),
      });
      const j = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        hint?: string;
        warning?: string;
      };
      if (res.status === 503 || j.error === "server_misconfigured") {
        setMsg(
          j.hint ??
            "登録処理を開始できませんでした（サーバー設定）。管理者に SUPABASE_SERVICE_ROLE_KEY の設定を依頼してください。"
        );
        return;
      }
      if (j.error === "lookup_failed") {
        setMsg(
          "登録可否の確認中にエラーが発生しました（許可リストの参照）。しばらくしてから再度お試しください。繰り返す場合は担当教員に連絡してください。"
        );
        return;
      }
      if (j.error === "not_allowed") {
        setMsg(
          "新規登録は学内メール（@hoku-iryo-u.ac.jp）、または管理者が許可したメールアドレスのみ利用できます。学外メールの方は担当教員に依頼し、許可後に再度お試しください。"
        );
        return;
      }
      if (!j.ok) {
        setMsg(j.message ?? "新規登録に失敗しました。通信環境を確認してください。");
        return;
      }
      if (j.warning === "confirmation_email_maybe_failed") {
        setLoginInfoMsg(
          j.message ??
            "アカウントは作成されましたが、確認メールの送信に失敗した可能性があります。「確認メール再送」を試してください。"
        );
        return;
      }
      setLoginInfoMsg("仮登録しました。届いたメール内のリンクで本登録を完了してから、ログインしてください。");
    } catch {
      setMsg("新規登録に失敗しました。通信環境を確認してください。");
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const sessionHref = useMemo(() => {
    const params = new URLSearchParams();
    if (domain !== "all") params.set("domain", domain);
    params.set("count", String(questionCount));
    if (includeKeywords.trim()) params.set("include", includeKeywords.trim());
    if (excludeKeywords.trim()) params.set("exclude", excludeKeywords.trim());
    const q = params.toString();
    return q ? `/session?${q}` : "/session";
  }, [domain, questionCount, includeKeywords, excludeKeywords]);

  const oniSessionHref = useMemo(() => {
    const params = new URLSearchParams();
    params.set("mode", "oni");
    params.set("count", String(questionCount));
    if (domain !== "all") params.set("domain", domain);
    if (includeKeywords.trim()) params.set("include", includeKeywords.trim());
    if (excludeKeywords.trim()) params.set("exclude", excludeKeywords.trim());
    return `/session?${params.toString()}`;
  }, [domain, questionCount, includeKeywords, excludeKeywords]);

  const recentWrongHref = "/session?mode=recent_wrong&count=10";

  const showStudentGate = userEmail && profileLoaded && !isTeacher && !studentProfileOk;

  return (
    <main className="app-shell">
      <HomeAnnouncement />
      {!userEmail ? (
        <section className="glass-panel glass-panel--narrow">
          <div style={{ textAlign: "center", marginBottom: 22 }}>
            <img
              src="/choukaku-oni-512.png"
              alt="聴覚の鬼ロゴ"
              style={{ width: 88, height: 88, borderRadius: 22, marginBottom: 10, boxShadow: "0 8px 24px rgba(0,40,100,0.15)" }}
            />
            <h1 style={{ margin: 0, fontSize: 26, color: "#0b315b", letterSpacing: "0.04em" }}>聴覚・音響の鬼</h1>
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "#243a52", lineHeight: 1.5 }}>
              学内メールで新規登録してからログインしてください。
              <br />
              <span style={{ fontSize: 12 }}>浪人生など学外メールは、担当教員から許可されたアドレスのみ新規登録できます。</span>
            </p>
          </div>

          <label style={{ display: "block", marginTop: 8, color: "#1a2030", fontSize: 13, fontWeight: 600 }}>
            Email（学内メール／許可されたメール）
          </label>
          <input
            className="input-elegant"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="student@hoku-iryo-u.ac.jp"
          />

          <label style={{ display: "block", marginTop: 12, color: "#1a2030", fontSize: 13, fontWeight: 600 }}>Password</label>
          <input
            className="input-elegant"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="password"
          />

          <div style={{ display: "flex", gap: 12, marginTop: 20, flexWrap: "wrap" }}>
            <button type="button" onClick={signIn} className="btn-primary-solid" style={{ flex: 1, minWidth: 120 }}>
              ログイン
            </button>
            <button type="button" onClick={signUp} className="btn-accent-outline" style={{ flex: 1, minWidth: 120 }}>
              新規登録
            </button>
          </div>

          <p style={{ marginTop: 14, fontSize: 12, color: "#243a52", lineHeight: 1.55 }}>
            <b>新規登録できない</b>と出る場合：学外メールは、担当教員が許可するまで登録できません。学内メール（@hoku-iryo-u.ac.jp）の表記ミスがないか確認してください。「既に登録されています」は、<b>過去に同じメールで登録済み</b>です（ログインか、確認メール再送を試してください）。
          </p>
          <p style={{ marginTop: 10, fontSize: 12, color: "#243a52", lineHeight: 1.55 }}>
            登録済みなのにログインできない場合は、<b>仮登録メールのリンクで本登録がまだ</b>のことが多いです。届いたメールのリンクを開いてから再度お試しください。
          </p>
          <button
            type="button"
            onClick={resendSignupConfirmation}
            disabled={resendBusy}
            className="btn-accent-outline"
            style={{ marginTop: 10, width: "100%", fontSize: 13, opacity: resendBusy ? 0.7 : 1 }}
          >
            {resendBusy ? "送信中…" : "確認メールを再送する（メールアドレス欄の宛先へ）"}
          </button>

          {loginInfoMsg && (
            <p style={{ color: "#0a6b3c", marginTop: 12, whiteSpace: "pre-wrap", fontSize: 14 }}>{loginInfoMsg}</p>
          )}
          {msg && <p style={{ color: "#b00", marginTop: 12, whiteSpace: "pre-wrap", fontSize: 14 }}>{msg}</p>}
        </section>
      ) : !profileLoaded ? (
        <section className="glass-panel glass-panel--narrow" style={{ textAlign: "center" }}>
          <p style={{ margin: 0, fontSize: 16, color: "#1a2030" }}>プロフィールを読み込み中です…</p>
        </section>
      ) : showStudentGate ? (
        <section className="glass-panel glass-panel--gate">
          <h1 style={{ marginTop: 0, fontSize: 22 }}>プロフィール登録（必須）</h1>
          <p style={{ marginTop: 0, fontSize: 14, color: "#1a1a1a" }}>
            成績・学習状況の管理のため、以下を入力してから学習を開始してください。
          </p>
          <p style={{ fontSize: 13, color: "#243a52", lineHeight: 1.5 }}>
            登録後はホームに<strong>ランキング</strong>（同じ所属・学年のグループ内順位）が表示されます。
          </p>
          <p style={{ fontSize: 13, color: "#1a1a1a" }}>ログイン中：<b>{userEmail}</b></p>

          <label style={{ display: "block", marginTop: 14, color: "#1a2030", fontWeight: 600, fontSize: 13 }}>ニックネーム</label>
          <input
            className="input-elegant"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="例: 山田"
            maxLength={50}
          />

          <label style={{ display: "block", marginTop: 12, color: "#1a2030", fontWeight: 600, fontSize: 13 }}>所属</label>
          <select
            className="input-elegant"
            value={affiliation}
            onChange={(e) => {
              setAffiliation(e.target.value);
              if (e.target.value !== "その他") setAffiliationOther("");
            }}
            style={{ marginBottom: 8 }}
          >
            <option value="">選択してください</option>
            {AFFILIATION_PRESETS.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          {affiliation === "その他" && (
            <input
              className="input-elegant"
              value={affiliationOther}
              onChange={(e) => setAffiliationOther(e.target.value)}
              placeholder="所属を入力（例: ○○大学 ○○学科）"
              maxLength={120}
            />
          )}

          <label style={{ display: "block", marginTop: 12, color: "#1a2030", fontWeight: 600, fontSize: 13 }}>学年</label>
          <select className="input-elegant" value={grade} onChange={(e) => setGrade(e.target.value)}>
            <option value="">選択してください</option>
            {GRADE_OPTIONS.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={saveStudentProfile}
            disabled={profileSaving}
            className="btn-primary-solid"
            style={{ marginTop: 18, width: "100%", opacity: profileSaving ? 0.7 : 1 }}
          >
            {profileSaving ? "保存中..." : "登録して学習を始める"}
          </button>
          <button onClick={signOut} type="button" className="btn-logout-soft" style={{ marginTop: 12, maxWidth: "100%" }}>
            ログアウト
          </button>

          {msg && (
            <p style={{ color: msg.includes("保存しました") ? "#0a0" : "#b00", marginTop: 12, whiteSpace: "pre-wrap" }}>{msg}</p>
          )}
        </section>
      ) : (
        <section className="glass-panel glass-panel--home">
          <h1 style={{ marginTop: 0, marginBottom: 6, fontSize: 26, color: "#0b315b", letterSpacing: "0.02em" }}>
            聴覚・音響の鬼
          </h1>
          <p style={{ marginTop: 0, marginBottom: 16, fontSize: 14, color: "#1a1a1a" }}>
            ログイン中：<b style={{ color: "#111" }}>{userEmail}</b>
            {isTeacher && (
              <span style={{ marginLeft: 8, fontSize: 13, color: "#0b4f9c", fontWeight: 600 }}>（教師）</span>
            )}
          </p>

          {!isTeacher && profileLoaded && studentProfileOk && (
            <div
              style={{
                marginTop: 12,
                marginBottom: 12,
                padding: 12,
                borderRadius: 12,
                background: "#f0f7ff",
                border: "1px solid #c5ddf5",
                fontSize: 14,
                color: "#000",
              }}
            >
              <div>
                <b>ニックネーム</b>：{nickname}
              </div>
              <div>
                <b>所属</b>：{effectiveAffiliation}
              </div>
              <div>
                <b>学年</b>：{effectiveGrade}
              </div>
              <p style={{ margin: "8px 0 0", fontSize: 12, color: "#243a52" }}>
                変更する場合は下の欄を編集し「プロフィールを更新」を押してください。
              </p>
            </div>
          )}

          {!isTeacher && profileLoaded && studentProfileOk && <DailyQuizHomeCard enabled />}

          {!isTeacher && profileLoaded && studentProfileOk && <CohortRankSummary enabled />}

          {!isTeacher && profileLoaded && (
            <div style={{ marginTop: 8, marginBottom: 10 }}>
              <label style={{ display: "block", color: "#1a2030", marginBottom: 6, fontWeight: 600, fontSize: 13 }}>ニックネーム</label>
              <input
                className="input-elegant"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={50}
              />
              <label style={{ display: "block", color: "#1a2030", marginTop: 10, marginBottom: 6, fontWeight: 600, fontSize: 13 }}>所属</label>
              <select
                className="input-elegant"
                value={affiliation}
                onChange={(e) => {
                  setAffiliation(e.target.value);
                  if (e.target.value !== "その他") setAffiliationOther("");
                }}
                style={{ marginBottom: 8 }}
              >
                <option value="">選択してください</option>
                {AFFILIATION_PRESETS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              {affiliation === "その他" && (
                <input
                  className="input-elegant"
                  value={affiliationOther}
                  onChange={(e) => setAffiliationOther(e.target.value)}
                  placeholder="所属を入力"
                  maxLength={120}
                  style={{ marginBottom: 8 }}
                />
              )}
              <label style={{ display: "block", color: "#1a2030", marginTop: 10, marginBottom: 6, fontWeight: 600, fontSize: 13 }}>学年</label>
              <select className="input-elegant" value={grade} onChange={(e) => setGrade(e.target.value)}>
                <option value="">選択してください</option>
                {GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={saveStudentProfile}
                disabled={profileSaving}
                className="btn-primary-solid"
                style={{ marginTop: 12, width: "100%", maxWidth: 320, opacity: profileSaving ? 0.7 : 1 }}
              >
                {profileSaving ? "保存中..." : "プロフィールを更新"}
              </button>
            </div>
          )}

          <div
            style={{
              marginTop: 8,
              marginBottom: 20,
              padding: 16,
              borderRadius: 14,
              background: "linear-gradient(180deg, #f8fbff 0%, #ffffff 100%)",
              border: "1px solid #d0e3f7",
              boxShadow: "0 4px 14px rgba(11, 79, 156, 0.06)",
            }}
          >
            <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 700, color: "#0b315b" }}>出題の設定</h2>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", color: "#0b315b", marginBottom: 6, fontSize: 13, fontWeight: 600 }}>領域</label>
              <select
                className="input-elegant"
                value={domain}
                onChange={(e) => setDomain(e.target.value as DomainKey)}
              >
                <option value="all">全領域（ランダム）</option>
                <optgroup label="大項目：聴覚障害学">
                  {DOMAIN_OPTIONS.filter((d) => HEARING_DISABILITY_SUBDOMAIN_KEYS.includes(d.key)).map((d) => (
                    <option key={d.key} value={d.key}>{d.label}</option>
                  ))}
                </optgroup>
                <optgroup label="大項目：音響学">
                  {DOMAIN_OPTIONS.filter((d) => ACOUSTICS_SUBDOMAIN_KEYS.includes(d.key)).map((d) => (
                    <option key={d.key} value={d.key}>{d.label}</option>
                  ))}
                </optgroup>
              </select>
            </div>
            <div>
              <label style={{ display: "block", color: "#0b315b", marginBottom: 6, fontSize: 13, fontWeight: 600 }}>1セットの出題数</label>
              <select
                className="input-elegant"
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value) as QuestionSetCount)}
              >
                {QUESTION_SET_COUNTS.map((n) => (
                  <option key={n} value={n}>
                    {n}問
                  </option>
                ))}
              </select>
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={{ display: "block", color: "#0b315b", marginBottom: 6, fontSize: 13, fontWeight: 600 }}>
                問題文・選択肢に含めるキーワード（カンマ区切り、OR）
              </label>
              <input
                className="input-elegant"
                value={includeKeywords}
                onChange={(e) => setIncludeKeywords(e.target.value)}
                placeholder="例: 人工内耳, ABR"
              />
            </div>
            <div style={{ marginTop: 12 }}>
              <label style={{ display: "block", color: "#0b315b", marginBottom: 6, fontSize: 13, fontWeight: 600 }}>
                問題文・選択肢から除外するキーワード（カンマ区切り）
              </label>
              <input
                className="input-elegant"
                value={excludeKeywords}
                onChange={(e) => setExcludeKeywords(e.target.value)}
                placeholder="例: 病理, 腫瘍"
              />
            </div>
            {(includeKeywords.trim() || excludeKeywords.trim()) && (
              <div
                style={{
                  marginTop: 12,
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid #c5ddf5",
                  background: "#f0f7ff",
                  color: "#0b315b",
                  fontSize: 12,
                  lineHeight: 1.55,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 4 }}>検索条件を適用中</div>
                {includeKeywords.trim() && <div>含める: {includeKeywords.trim()}</div>}
                {excludeKeywords.trim() && <div>除外: {excludeKeywords.trim()}</div>}
                <div style={{ marginTop: 4 }}>
                  下の「基本修行」「試練モード」を押すと、この検索条件で問題が出題されます。
                </div>
              </div>
            )}
            <div
              style={{
                marginTop: 12,
                padding: 10,
                borderRadius: 10,
                border: "1px solid #d0e3f7",
                background: "#ffffff",
              }}
            >
              <div style={{ color: "#0b315b", fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                キーワード検索で問題を作成
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Link
                  href={sessionHref}
                  className="link-pill"
                  style={{
                    pointerEvents: includeKeywords.trim() || excludeKeywords.trim() ? "auto" : "none",
                    opacity: includeKeywords.trim() || excludeKeywords.trim() ? 1 : 0.5,
                  }}
                >
                  この条件で基本修行を開始
                </Link>
                <Link
                  href={oniSessionHref}
                  className="link-pill"
                  style={{
                    pointerEvents: includeKeywords.trim() || excludeKeywords.trim() ? "auto" : "none",
                    opacity: includeKeywords.trim() || excludeKeywords.trim() ? 1 : 0.5,
                  }}
                >
                  この条件で試練を開始
                </Link>
              </div>
              {!includeKeywords.trim() && !excludeKeywords.trim() && (
                <p style={{ margin: "8px 0 0", fontSize: 12, color: "#1a1a1a" }}>
                  先に「含める」または「除外」にキーワードを入力してください。
                </p>
              )}
            </div>
          </div>

          <h2 style={{ margin: "0 0 6px", fontSize: 15, fontWeight: 700, color: "#0b315b" }}>学習メニュー</h2>
          {!isTeacher && (
            <p style={{ margin: "0 0 12px", fontSize: 12, color: "#243a52", lineHeight: 1.45 }}>
              <strong>ランキング</strong>は所属・学年が同じ受講生同士の順位です（下のカードまたは先頭の「ランキング」）。
            </p>
          )}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(158px, 1fr))",
              gap: 10,
              marginBottom: 16,
            }}
          >
            {!isTeacher && (
              <Link href="/ranking" className="menu-card menu-card--ranking">
                ランキング
                <span style={{ display: "block", fontSize: 11, fontWeight: 500, opacity: 0.9, marginTop: 4 }}>
                  所属・学年グループ
                </span>
              </Link>
            )}
            {!isTeacher && (
              <Link href="/daily-quiz" className="menu-card menu-card--daily-quiz">
                今日の小テスト
                <span style={{ display: "block", fontSize: 11, fontWeight: 500, opacity: 0.9, marginTop: 4 }}>
                  毎日更新
                </span>
              </Link>
            )}
            <Link href={sessionHref} className="menu-card">基本修行</Link>
            <Link href={oniSessionHref} className="menu-card menu-card--oni">試練モード</Link>
            <Link href={recentWrongHref} className="menu-card">直近1週間の間違い</Link>
            <Link href="/review" className="menu-card">復習キュー</Link>
            <Link href="/logs" className="menu-card">日々の学習成果</Link>
            <Link href="/dashboard" className="menu-card">正答率グラフ</Link>
            {isTeacher && (
              <Link href="/teacher" className="menu-card menu-card--wide">
                教師ダッシュボード
              </Link>
            )}
          </div>

          <button onClick={signOut} type="button" className="btn-logout-soft">
            ログアウト
          </button>

          {msg && !showStudentGate && (
            <p style={{ color: msg.includes("保存しました") ? "#0a0" : "#b00", marginTop: 12, whiteSpace: "pre-wrap" }}>{msg}</p>
          )}
        </section>
      )}
    </main>
  );
}
