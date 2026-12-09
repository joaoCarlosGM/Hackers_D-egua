import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import Results from "./Results";
import ClassManagement from "./ClassManagement";
import AdminNavigation, { type AdminSection } from "./AdminNavigation";
import CtfReviewBrowser from "./CtfReviewBrowser";
import CtfReviewAudit from "./CtfReviewAudit";
import CtfAuditedScoresPreview, { type AuditedCtfSuggestion } from "./CtfAuditedScoresPreview";
import CtfOfficialAdmin from "./CtfOfficialAdmin";
import TeamManagement from "./TeamManagement";
import AdminAccessManagement from "./AdminAccessManagement";
import AttendanceManagement from "./AttendanceManagement";
import ActivityAccuracy, { calculateActivityAccuracy } from "./ActivityAccuracy";
import ScoreCalculator from "./ScoreCalculator";
import { brandAssets } from "./Brand";
import "./admin-attendance.css";
import {
  assessmentDraftKey,
  blankAssessmentFields,
  clearAssessmentDraft,
  readAssessmentDraft,
  writeAssessmentDraft,
  type AssessmentFields,
} from "./assessmentDraft";
import ActivityPreview from "./ActivityPreview";
import { rpc, supabase, type Class } from "./api";
import {
  activityLink,
  csv,
  download,
  newQuestion,
  type DraftQuestion,
} from "./utils";

type Act = {
  id: string;
  title: string;
  description: string;
  locked_at: string | null;
  revision: number;
  revision_of: string | null;
};
type Session = {
  id: string;
  activity_id: string;
  class_ids: string[];
  published: boolean;
  status: "draft" | "published" | "open" | "closed" | "archived";
  access_code: string;
  time_limit_seconds: number | null;
  allow_backtracking: boolean;
  release_results: boolean;
  ctf_enabled: boolean;
  closes_at: string | null;
  is_recovery?: boolean;
  recovery_module?: string | null;
  recovery_sources?: string[];
  module_number?: number | null;
};
type Attempt = {
  id: string;
  team_id: string;
  activity_session_id: string;
  submission_no: number;
  submitted_at: string | null;
  retry_available: boolean;
};
type Grade = {
  attempt_id: string;
  points: number;
  max_points: number;
  feedback: string;
};
type AdminTeam = {
  id: string;
  public_name: string;
  class_id: string;
  access_code: string;
};
type Member = { team_id: string; position: number; full_name: string };
type Q = {
  id: string;
  activity_id: string;
  prompt: string;
  explanation: string;
  kind: DraftQuestion["kind"];
  points: number;
  position: number;
};
type Option = {
  id: string;
  question_id: string;
  label: string;
  is_correct: boolean;
  position: number;
};
type Answer = { attempt_id: string; question_id: string; option_id: string };
type Data = {
  activities: Act[];
  sessions: Session[];
  attempts: Attempt[];
  grades: Grade[];
  teams: AdminTeam[];
  members: Member[];
  questions: Q[];
  options: Option[];
  answers: Answer[];
};
const empty: Data = {
  activities: [],
  sessions: [],
  attempts: [],
  grades: [],
  teams: [],
  members: [],
  questions: [],
  options: [],
  answers: [],
};
async function rows<T>(table: string, columns = "*"): Promise<T[]> {
  const result: T[] = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await supabase!
      .from(table)
      .select(columns)
      .order("id")
      .range(start, start + 499);
    if (error) throw new Error(error.message);
    result.push(...(data as unknown as T[]));
    if (data.length < 500) return result;
  }
}
export default function Admin({
  classes,
  resultsActivityId,
  onClassesChanged,
  section = "overview",
}: {
  classes: Class[];
  resultsActivityId?: string;
  onClassesChanged?: () => Promise<void>;
  section?: AdminSection;
}) {
  const [identity, setIdentity] = useState<string | null>(null);
  const [role, setRole] = useState("");
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [ctfSuggestion, setCtfSuggestion] = useState<AuditedCtfSuggestion | null>(null);
  const [ctfTeam, setCtfTeam] = useState("");
  const [ctfModule, setCtfModule] = useState("");
  const [ctfTiming, setCtfTiming] = useState<{total_seconds:number|null;official_points:number|null}|null>(null);
  const [ctfTimingLoading, setCtfTimingLoading] = useState(false);
  const [ctfTimingError, setCtfTimingError] = useState("");
  const [ctfRefresh, setCtfRefresh] = useState(0);
  useEffect(() => {
    setCtfTiming(null); setCtfTimingError("");
    if(section!=="ctf" || role!=="admin" || ctfModule!=="1" || !ctfTeam){setCtfTimingLoading(false);return;}
    let cancelled=false;
    setCtfTimingLoading(true);
    void (async()=>{
      try {
        const rounds=await rpc<{id:string;assessment_kind:string;state:string}[]>("ctf1_staff_list_rounds");
        const results=await Promise.all(rounds.filter(r=>r.assessment_kind==="official"&&r.state==="ended").map(r=>rpc<{team_id:string;total_seconds:number|null;official_points:number|null}[]>("ctf1_staff_challenge_results",{p_round:r.id})));
        const matches=results.flat().filter(t=>t.team_id===ctfTeam);
        if(!cancelled)setCtfTiming(matches.find(t=>t.official_points!=null)??matches[0]??null);
      } catch(e){if(!cancelled)setCtfTimingError((e as Error).message);}
      finally{if(!cancelled)setCtfTimingLoading(false);}
    })();
    return()=>{cancelled=true;};
  },[section,role,ctfModule,ctfTeam,ctfRefresh]);
  const [data, setData] = useState<Data>(empty);
  const [editing, setEditing] = useState<Act | null>(null);
  const [questions, setQuestions] = useState<DraftQuestion[]>([newQuestion()]);
  const [draftFields, setDraftFields] = useState<AssessmentFields>(blankAssessmentFields);
  const fieldsRef = useRef(draftFields);
  const questionsRef = useRef(questions);
  const activeDraftKeyRef = useRef("");
  const checkedIdentityRef = useRef<string | null | undefined>(undefined);
  const [draftRecovered, setDraftRecovered] = useState(false);
  const [draftStatus, setDraftStatus] = useState<"saved" | "unavailable" | "idle">("idle");
  const draftKey = identity ? assessmentDraftKey(identity, editing?.id) : "";

  function persistLocal(nextFields: AssessmentFields, nextQuestions: DraftQuestion[]) {
    if (!draftKey || activeDraftKeyRef.current !== draftKey) return;
    setDraftStatus(writeAssessmentDraft(draftKey, nextFields, nextQuestions) ? "saved" : "unavailable");
  }

  function changeFields(patch: Partial<AssessmentFields>) {
    const next = { ...fieldsRef.current, ...patch };
    fieldsRef.current = next;
    setDraftFields(next);
    persistLocal(next, questionsRef.current);
  }

  function updateQuestions(next: DraftQuestion[]) {
    questionsRef.current = next;
    setQuestions(next);
    persistLocal(fieldsRef.current, next);
  }

  function initialEditorContent(activity: Act | null) {
    if (!activity) return { fields: blankAssessmentFields(), questions: [newQuestion()] };
    const session = data.sessions.find((s) => s.activity_id === activity.id);
    const activityQuestions = data.questions
      .filter((q) => q.activity_id === activity.id)
      .sort((a, b) => a.position - b.position)
      .map((q) => ({
        prompt: q.prompt, explanation: q.explanation, kind: q.kind,
        points: q.points,
        options: data.options
          .filter((o) => o.question_id === q.id)
          .sort((a, b) => a.position - b.position)
          .map((o) => ({ label: o.label, is_correct: o.is_correct })),
      }));
    return {
      fields: {
        title: activity.title,
        description: activity.description ?? "",
        classIds: session?.class_ids ?? [],
        timeLimit: session?.time_limit_seconds ? String(session.time_limit_seconds / 60) : "",
        backtracking: session?.allow_backtracking ?? true,
        release: session?.release_results ?? false,
        isRecovery: session?.is_recovery ?? false,
        recoveryModule: session?.recovery_module ?? "",
        recoverySources: session?.recovery_sources ?? [],
        moduleNumber: session?.module_number ?? null,
      },
      questions: activityQuestions.length ? activityQuestions : [newQuestion()],
    };
  }

  // Restoration must precede writes. The identity and activity are part of
  // the storage key, so switching roles or activities cannot mix drafts.
  useEffect(() => {
    if (!identity) {
      activeDraftKeyRef.current = "";
      return;
    }
    const key = assessmentDraftKey(identity, editing?.id);
    activeDraftKeyRef.current = "";
    const original = initialEditorContent(editing);
    const cached = readAssessmentDraft(key);
    const fields = cached?.fields ?? original.fields;
    const restoredQuestions = cached?.questions ?? original.questions;
    fieldsRef.current = fields;
    questionsRef.current = restoredQuestions;
    setDraftFields(fields);
    setQuestions(restoredQuestions);
    setDraftRecovered(!!cached);
    setDraftStatus(cached ? "saved" : "idle");
    if (cached || editing) setEditorExpanded(true);
    activeDraftKeyRef.current = key;
    // Capture base data only when switching account or editing a different
    // activity; periodic assessment refreshes must not erase current typing.
  }, [identity, editing?.id]);

  // Flush again when the browser backgrounds the tab or closes unexpectedly.
  useEffect(() => {
    if (!draftKey) return;
    const flush = () => {
      if (activeDraftKeyRef.current === draftKey)
        writeAssessmentDraft(draftKey, fieldsRef.current, questionsRef.current);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [draftKey]);

  function discardLocalDraft() {
    if (!window.confirm("Descartar as alterações locais não salvas desta atividade?")) return;
    if (draftKey) clearAssessmentDraft(draftKey);
    const original = initialEditorContent(editing);
    fieldsRef.current = original.fields;
    questionsRef.current = original.questions;
    setDraftFields(original.fields);
    setQuestions(original.questions);
    setDraftRecovered(false);
    setDraftStatus("idle");
  }
  const [qr, setQr] = useState<{
    sessionId: string;
    url: string;
    image: string;
    code: string;
    title: string;
  } | null>(null);
  const [preview, setPreview] = useState(false);
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [classFilter, setClassFilter] = useState("");
  const [showArchivedActivities, setShowArchivedActivities] = useState(false);
  const visibleTeams = data.teams.filter(
    (t) => !classFilter || t.class_id === classFilter,
  );
  const visibleAttempts = data.attempts.filter(
    (a) => !classFilter || visibleTeams.some((t) => t.id === a.team_id),
  );
  const visibleSessions = data.sessions.filter(
    (s) => !classFilter || s.class_ids.includes(classFilter),
  );
  useEffect(() => {
    if (classFilter && !classes.some((c) => c.id === classFilter))
      setClassFilter("");
  }, [classes, classFilter]);
  const load = useCallback(async () => {
    const [
      activities,
      sessions,
      attempts,
      grades,
      teams,
      members,
      questions,
      options,
      answers,
    ] = await Promise.all([
      rows<Act>("activities"),
      rows<Session>("activity_sessions"),
      rows<Attempt>("attempts"),
      rows<Grade>("grades"),
      rows<AdminTeam>("teams", "id,public_name,class_id,access_code"),
      rows<Member>("team_members"),
      rows<Q>("questions"),
      rows<Option>("question_options"),
      rows<Answer>("answers"),
    ]);
    setData({
      activities,
      sessions,
      attempts,
      grades,
      teams,
      members,
      questions,
      options,
      answers,
    });
  }, []);
  useEffect(() => {
    let alive = true;
    const check = async (id?: string) => {
      if (!alive) return;
      const nextIdentity = id ?? null;
      if (checkedIdentityRef.current === nextIdentity) return;
      checkedIdentityRef.current = nextIdentity;
      setChecking(true);
      setIdentity(nextIdentity);
      setRole("");
      setData(empty);
      setQr(null);
      try {
        if (id) {
          const { data, error } = await supabase!
            .from("admin_users")
            .select("role")
            .eq("user_id", id)
            .maybeSingle();
          if (error) throw error;
          if (alive) setRole(data?.role ?? "");
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) setChecking(false);
      }
    };
    void supabase!.auth
      .getSession()
      .then(({ data }) => check(data.session?.user.id));
    const { data: listener } = supabase!.auth.onAuthStateChange(
      (event, session) => {
        // On tab focus Supabase may refresh the token. A token refresh is not
        // a logout or change of account; never unmount an unsaved editor.
        if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") return;
        // Defer Supabase queries outside the Auth callback lock.
        setTimeout(() => {
          void check(session?.user.id);
        }, 0);
      },
    );
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    if (!role) return;
    const refresh = () => void load().catch((e) => setError(e.message));
    refresh();
    const channel = supabase!
      .channel("staff-assessment-dashboard")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "assessment_updates" },
        refresh,
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") refresh();
      });
    const timer = setInterval(refresh, 15000);
    addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", refresh);
      void supabase!.removeChannel(channel);
    };
  }, [role, load]);
  async function action(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await action(async () => {
      const { error } = await supabase!.auth.signInWithPassword({
        email: String(f.get("email")),
        password: String(f.get("password")),
      });
      if (error) throw error;
    });
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    await action(async () => {
      if (![1,2,3].includes(Number(draftFields.moduleNumber))) throw new Error("Selecione o módulo 1, 2 ou 3.");
      if (!draftFields.isRecovery && [2,3].includes(Number(draftFields.moduleNumber))) {
        const maximum=questions.reduce((sum,q)=>sum+q.points,0);
        if(maximum!==10)throw new Error("Cada atividade regular dos Módulos 2 e 3 deve somar exatamente 10 pontos originais.");
      }
      if (draftFields.isRecovery) {
        if (questions.length !== 20 || questions.some((q) => q.points !== 1))
          throw new Error("A recuperação exige 20 questões de um ponto interno cada (nota final sobre 10).");
        if (!draftFields.recoveryModule?.trim()) throw new Error("Informe o módulo da recuperação.");
        if (!draftFields.recoverySources?.length) throw new Error("Selecione as atividades encerradas cujas faltas podem ser recuperadas.");
        const { error: recoverySchemaError } = await supabase!.from("activity_sessions").select("is_recovery,recovery_module,module_number").limit(1);
        if (recoverySchemaError) throw new Error("A recuperação ainda não foi ativada no Supabase. Aplique a migration 202611190001_module_recovery.sql antes de salvar.");
      }
      await rpc("save_assessment", {
        p_title: f.get("title"),
        p_description: f.get("description"),
        p_class_ids: f.getAll("class"),
        p_questions: questions,
        p_settings: {
          time_limit_seconds: f.get("time_limit")
            ? Number(f.get("time_limit")) * 60
            : null,
          allow_backtracking: f.get("backtracking") === "on",
          release_results: f.get("release") === "on",
          is_recovery: draftFields.isRecovery ?? false,
          module_number: draftFields.moduleNumber,
          recovery_module: draftFields.isRecovery ? `Módulo ${draftFields.moduleNumber}` : null,
          recovery_sources: draftFields.isRecovery ? (draftFields.recoverySources ?? []) : [],
        },
        p_activity_id: editing?.id ?? null,
      });
      setNotice(
        "Atividade salva como rascunho. Publique e inicie para receber as duplas.",
      );
      if (draftKey) clearAssessmentDraft(draftKey);
      const freshFields = blankAssessmentFields();
      const freshQuestions = [newQuestion()];
      fieldsRef.current = freshFields;
      questionsRef.current = freshQuestions;
      setDraftFields(freshFields);
      setQuestions(freshQuestions);
      setDraftRecovered(false);
      setDraftStatus("idle");
      setEditing(null);
      setEditorExpanded(false);
      form.reset();
      await load();
    });
  }
  function edit(a: Act) {
    // Keep current unsaved fields in their local key. The edit-specific key
    // is restored by the effect, or initialized from the saved activity.
    setEditing(a);
    setEditorExpanded(true);
    setPreview(false);
    setNotice(`Editando ${a.title}. O conteúdo digitado é salvo automaticamente neste navegador.`);
  }
  function changeQuestion(i: number, next: DraftQuestion) {
    updateQuestions(questions.map((q, j) => (i === j ? next : q)));
  }
  function exportAverageGrades() {
    const records = calculateActivityAccuracy(classes, data, classFilter);
    download(
      "medias-por-atividade-privadas.csv",
      csv([
        ["Atividade", "Turma", "Duplas que entregaram", "Questões por atividade",
          "Nota máxima", "Nota média", "Aproveitamento (%)"],
        ...records.map((row) => [
          row.title, row.className, row.submittedTeams, row.questionCount,
          row.maxScore === null ? "" : row.maxScore.toLocaleString("pt-BR", { maximumFractionDigits: 2 }),
          row.averageScore === null ? "" : row.averageScore.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
          row.percent === null ? "" : row.percent.toLocaleString("pt-BR", { maximumFractionDigits: 1 }),
        ]),
      ]),
      "text/csv;charset=utf-8",
    );
  }

  function exportGrades() {
    const records = visibleAttempts.map((a) => {
      const t = data.teams.find((t) => t.id === a.team_id);
      const g = data.grades.find((g) => g.attempt_id === a.id);
      const s = data.sessions.find((s) => s.id === a.activity_session_id);
      return [
        a.id,
        t?.id,
        t?.public_name,
        classes.find((c) => c.id === t?.class_id)?.name,
        ...[1, 2].map(
          (p) =>
            data.members.find((m) => m.team_id === t?.id && m.position === p)
              ?.full_name,
        ),
        data.activities.find((act) => act.id === s?.activity_id)?.title,
        a.submission_no,
        a.submitted_at,
        g?.points,
        g?.max_points,
        g?.feedback,
      ];
    });
    download(
      "notas-privadas.csv",
      csv([
        [
          "Participação UUID",
          "Dupla UUID",
          "Dupla",
          "Turma",
          "Participante 1",
          "Participante 2",
          "Atividade",
          "Tentativa",
          "Entrega",
          "Nota",
          "Máximo",
          "Comentário",
        ],
        ...records,
      ]),
      "text/csv;charset=utf-8",
    );
  }
  if (role && !checking && resultsActivityId)
    return (
      <AdminNavigation section="notas" role={role}>
        <div className="admin-actions-bar">
          <a href="#admin/notas">← Voltar às notas e entregas</a>
          <button className="admin-signout" onClick={() => void supabase!.auth.signOut()}>
            Sair da administração
          </button>
        </div>
        <Results activityId={resultsActivityId} />
      </AdminNavigation>
    );
  return (
    <>
      {!role && (
        <>
          <div className="eyebrow">EQUIPE PEDAGÓGICA</div>
          <h1>Administração</h1>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      {checking ? (
        <p>Verificando autorização…</p>
      ) : !identity ? (
        <div className="admin-auth-layout">
          <form onSubmit={login} className="card admin-login-card">
            <h2>Acesso com Supabase Auth</h2>
            <label>
              E-mail
              <input name="email" type="email" required autoComplete="username" />
            </label>
            <label>
              Senha
              <input name="password" type="password" required autoComplete="current-password" />
            </label>
            <button className="primary" disabled={busy}>Entrar</button>
            <p>Contas precisam de autorização explícita em admin_users.</p>
          </form>
          <a className="admin-boto-shortcut" href="#ranking" aria-label="Boto pixel art Hackers Pai D’égua — abrir ranking público CTF">
            <img src={brandAssets.pixel} alt="Boto pixel art com o nome Hackers Pai D’égua, arte original do projeto" width={1500} height={1500} />
            <span>Ver ranking CTF <span aria-hidden="true">↗</span></span>
          </a>
        </div>
      ) : (
        <>
          {!role ? (
            <>
              <p role="alert">
                Esta conta não está autorizada. Solicite a inclusão do UUID em
                admin_users ao responsável pelo projeto.
              </p>
              <button onClick={() =>
                void action(async () => {
                  const { data: { user }, error: authError } = await supabase!.auth.getUser();
                  if (authError) throw authError;
                  if (!user) throw new Error("Sessão encerrada. Entre novamente.");
                  const { data, error: roleError } = await supabase!.from("admin_users")
                    .select("role").eq("user_id", user.id).maybeSingle();
                  if (roleError) throw roleError;
                  setRole(data?.role ?? "");
                  if (data?.role) setNotice("Autorização reconhecida com sucesso.");
                  else setNotice("Conta autenticada, mas ainda sem autorização. Solicite ao administrador que libere seu e-mail.");
                })
              }>
                Verificar autorização novamente
              </button>
              <button onClick={() => void supabase!.auth.signOut()}>
                Sair da administração
              </button>
            </>
          ) : (
            <AdminNavigation section={section} role={role}>
              <div className="admin-actions-bar">
                <span>Perfil: {role === "admin" ? "Administrador" : "Professor"}</span>
                <button disabled={busy} onClick={() => void action(load)}>
                  Atualizar dados
                </button>
                {(section === "notas" || section === "overview") && (
                  <><button onClick={exportGrades}>Exportar notas CSV (privado)</button>
                  <button onClick={exportAverageGrades}>Exportar médias CSV (privado)</button></>
                )}
                <button
                  className="admin-signout"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      const { error } = await supabase!.auth.signOut();
                      if (error) throw error;
                      setData(empty);
                                      setRole("");
                      setIdentity(null);
                    })
                  }
                >
                  Sair da administração
                </button>
              </div>
              {section === "overview" && (
                <>
                  <div className="admin-overview-lead">
                    <div className="eyebrow">CENTRAL DE AULAS · TEMPO REAL</div>
                    <h2>Organize as atividades, acompanhe as turmas e pontue o CTF.</h2>
                    <p>Escolha um módulo no menu. Cada operação fica no seu espaço, sem perder o acesso ao histórico de avaliações.</p>
                  </div>
                  <div className="admin-metrics" aria-label="Indicadores pedagógicos">
                    {[
                      { label: "Turmas ativas", value: classes.filter((c) => c.status === "active").length },
                      { label: "Duplas cadastradas", value: data.teams.length },
                      { label: "Atividades criadas", value: data.activities.length },
                      { label: "Entregas concluídas", value: data.attempts.filter((a) => !!a.submitted_at).length },
                    ].map((metric) => (
                      <div className="admin-metric" key={metric.label}>
                        <strong>{metric.value}</strong>
                        <span>{metric.label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="admin-quick-actions">
                    <a href="#admin/atividades"><strong>+ Criar uma atividade</strong><span>Múltipla escolha, verdadeiro ou falso e QR Code para a turma.</span></a>
                    <a href="#admin/turmas"><strong>Organizar turmas</strong><span>Gerenciar Poraquê, Pitiú e os demais grupos.</span></a>
                    <a href="#admin/duplas"><strong>Consultar duplas</strong><span>Cadastro permanente, participantes e credenciais.</span></a>
                    <a href="#admin/notas"><strong>Conferir entregas</strong><span>Resultados privados, correções e exportação.</span></a>
                    <a href="#admin/chamada"><strong>Registrar presença</strong><span>Chamada por aluno, turma e data da aula.</span></a>
                    <a href="#admin/ctf-oficial"><strong>CTF 1 oficial</strong><span>Rodada de 1 hora, progresso por dupla e avaliação de 200 pontos.</span></a>
                    <a href="#admin/revisao-ctf"><strong>Revisão Pré-CTF</strong><span>Terminal Linux no navegador, somente professor, sem pontuação.</span></a>
                     <a href="#admin/auditoria-ctf"><strong>Auditoria do terminal do professor</strong><span>Histórico e relatórios formativos, fora do CTF oficial.</span></a>
                    {role === "admin" && <a href="#admin/ctf"><strong>Registrar pontos CTF</strong><span>Classificação pública independente das notas.</span></a>}
                    {role === "admin" && <a href="#admin/usuarios"><strong>Gerenciar acessos</strong><span>Autorizar professores e administradores já cadastrados no Supabase Auth.</span></a>}
                  </div>
                </>
              )}
              {section === "calculadora" && (
                role === "admin"
                  ? <ScoreCalculator />
                  : <p role="alert">A calculadora é exclusiva para administradores.</p>
              )}
              {section === "turmas" && (
                <ClassManagement
                canManage={role === "admin"}
                onChanged={onClassesChanged}
                onInspect={(id) => {
                  setClassFilter(id);
                  location.hash = "#admin/notas";
                }}
              />
              )}
              {(["atividades", "notas", "chamada", "ctf"] as AdminSection[]).includes(section) && (
              <label className="admin-filter">
                Filtrar por turma
                <select
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                >
                  <option value="">Todas as turmas</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.status === "archived" ? " (arquivada)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              )}
              {section === "chamada" && (
                <AttendanceManagement classes={classes} role={role} classFilter={classFilter} />
              )}
              {section === "atividades" && (
                <>
              <details
                className="admin-accordion admin-activity-editor"
                open={editorExpanded}
                onToggle={(e) => setEditorExpanded(e.currentTarget.open)}
              >
                <summary>
                  <span className="admin-accordion-title">
                    <strong>{editing ? "Editar rascunho" : "Cadastrar nova atividade"}</strong>
                    <small>Múltipla escolha, verdadeiro ou falso, publicação e QR Code</small>
                  </span>
                </summary>
                <div className="admin-accordion-body">
              <form key={editing?.id ?? "new"} onSubmit={save} className="card">
                <h2>{editing ? "Editar rascunho" : "Nova atividade"}</h2>
                <div className="assessment-autosave-note" role="status">
                  <strong>Salvamento automático no navegador</strong>
                  <span>
                    {draftStatus === "unavailable"
                      ? "Não foi possível guardar as alterações neste dispositivo. Salve o rascunho antes de sair."
                      : draftRecovered
                        ? "Rascunho local recuperado. Continue de onde parou."
                        : draftStatus === "saved"
                          ? "Alterações guardadas neste dispositivo, mesmo sem clicar em Salvar rascunho."
                          : "O texto será guardado automaticamente enquanto você digita."}
                  </span>
                  <button type="button" onClick={discardLocalDraft} disabled={busy}>Descartar alterações locais</button>
                  <small>Armazenamento local, não substitui o Supabase. Evite deixar rascunhos em computadores compartilhados.</small>
                </div>
                <label>
                  Título
                  <input
                    required
                    minLength={3}
                    maxLength={160}
                    name="title"
                    value={draftFields.title}
                    onChange={(e) => changeFields({ title: e.target.value })}
                  />
                </label>
                <label>
                  Descrição
                  <textarea
                    maxLength={5000}
                    name="description"
                    value={draftFields.description}
                    onChange={(e) => changeFields({ description: e.target.value })}
                  />
                </label>
                <fieldset>
                  <legend>Turmas</legend>
                  {classes
                    .filter(
                      (c) =>
                        c.status === "active" ||
                        (editing &&
                          data.sessions.some(
                            (s) =>
                              s.activity_id === editing.id &&
                              s.class_ids.includes(c.id),
                          )),
                    )
                    .map((c) => (
                      <label className="check" key={c.id}>
                        <input
                          type="checkbox"
                          name="class"
                          value={c.id}
                          checked={draftFields.classIds.includes(c.id)}
                          onChange={(e) => changeFields({
                            classIds: e.target.checked
                              ? [...new Set([...fieldsRef.current.classIds, c.id])]
                              : fieldsRef.current.classIds.filter((id) => id !== c.id),
                          })}
                        />
                        {c.name}
                      </label>
                    ))}
                </fieldset>
                <fieldset>
                  <legend>Organização por módulo</legend>
                  <label>
                    Módulo da atividade
                    <select value={draftFields.moduleNumber ?? ""}
                      required onChange={(event) => changeFields({
                        moduleNumber: event.target.value ? Number(event.target.value) : null,
                        recoveryModule: event.target.value ? `Módulo ${event.target.value}` : "",
                        recoverySources: [],
                      })}>
                      <option value="">Selecione o módulo</option>
                      {[1, 2, 3].map(moduleNumber => (
                        <option key={moduleNumber} value={moduleNumber}>Módulo {moduleNumber}</option>
                      ))}
                    </select>
                  </label>
                  <p className="muted">Novo plano curricular: Módulo 1 com 4 atividades já realizadas; Módulos 2 e 3 com 3 atividades regulares de 10 pontos cada. São 10 atividades, compondo 20% da nota final. Cada módulo mantém seu CTF e recuperação separados.</p>
                </fieldset>
                <fieldset>
                  <legend>Tipo de avaliação</legend>
                  <label className="check">
                    <input type="checkbox" checked={Boolean(draftFields.isRecovery)}
                      onChange={(e) => changeFields({
                        isRecovery: e.target.checked,
                        recoveryModule: e.target.checked && fieldsRef.current.moduleNumber ? `Módulo ${fieldsRef.current.moduleNumber}` : "",
                        recoverySources: e.target.checked ? (fieldsRef.current.recoverySources ?? []) : [],
                        timeLimit: e.target.checked ? "20" : "",
                      })} />
                    Recuperação de nota (uma por módulo, bônus de até 10 pontos)
                  </label>
                  {draftFields.isRecovery && (
                    <>
                      <p className="muted"><strong>{draftFields.moduleNumber ? `Recuperação do Módulo ${draftFields.moduleNumber}` : "Selecione o módulo acima"}</strong></p>
                      <fieldset>
                        <legend>Atividades com faltas cobertas por esta recuperação</legend>
                        {data.sessions.filter((session) =>
                          !session.is_recovery && session.module_number === draftFields.moduleNumber &&
                          (session.status === "closed" || session.status === "archived") &&
                          session.class_ids.some((id) => draftFields.classIds.includes(id)) &&
                          data.activities.some((a) => a.id === session.activity_id && !a.revision_of)
                        ).map((session) => (
                          <label className="check" key={session.id}>
                            <input type="checkbox"
                              checked={(draftFields.recoverySources ?? []).includes(session.id)}
                              onChange={(event) => changeFields({
                                recoverySources: event.target.checked
                                  ? [...new Set([...(fieldsRef.current.recoverySources ?? []), session.id])]
                                  : (fieldsRef.current.recoverySources ?? []).filter(id => id !== session.id),
                              })} />
                            {data.activities.find(a => a.id === session.activity_id)?.title ?? session.id}
                          </label>
                        ))}
                        <p className="muted">A recuperação é liberada apenas para duplas com pelo menos uma ausência nas atividades selecionadas. Atividades ainda abertas não são elegíveis.</p>
                      </fieldset>
                      <p className="muted">Obrigatoriamente 20 questões, cada uma com 1 ponto interno.
                        A nota oficial é convertida para 0–10, com 20 minutos por dupla.
                        A recuperação não altera a média das atividades regulares.
                        Cadastre uma única recuperação por módulo e utilize o QR Code na projeção.</p>
                      <button type="button" onClick={() => {
                        const next = Array.from({ length: 20 }, (_, i) => ({
                          ...(questionsRef.current[i] ?? newQuestion()), points: 1,
                        }));
                        questionsRef.current = next;
                        setQuestions(next);
                        persistLocal(fieldsRef.current, next);
                      }}>Preparar 20 questões de recuperação</button>
                    </>
                  )}
                </fieldset>
                <div className="grid">
                  <label>
                    Cronômetro em minutos (vazio desativa)
                    <input
                      name="time_limit"
                      type="number"
                      disabled={Boolean(draftFields.isRecovery)}
                      min={0.5}
                      max={240}
                      step={0.5}
                      value={draftFields.timeLimit}
                      onChange={(e) => changeFields({ timeLimit: e.target.value })}
                    />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      name="backtracking"
                      checked={draftFields.backtracking}
                      onChange={(e) => changeFields({ backtracking: e.target.checked })}
                    />
                    Permitir voltar às questões anteriores
                  </label>
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    name="release"
                    checked={draftFields.release}
                    onChange={(e) => changeFields({ release: e.target.checked })}
                  />
                  Liberar a própria nota para a dupla após o encerramento
                </label>
                <p>Notas pedagógicas não são convertidas em pontos CTF.</p>
                {questions.map((q, i) => (
                  <fieldset key={i}>
                    <legend>Questão {i + 1}</legend>
                    <label>
                      Enunciado
                      <textarea
                        required
                        maxLength={3000}
                        value={q.prompt}
                        onChange={(e) =>
                          changeQuestion(i, { ...q, prompt: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Explicação opcional (privada durante a atividade)
                      <textarea
                        maxLength={5000}
                        value={q.explanation ?? ""}
                        onChange={(e) =>
                          changeQuestion(i, {
                            ...q,
                            explanation: e.target.value,
                          })
                        }
                      />
                    </label>
                    <div className="grid">
                      <label>
                        Tipo
                        <select
                          value={q.kind}
                          onChange={(e) =>
                            changeQuestion(i, {
                              ...q,
                              kind: e.target.value as DraftQuestion["kind"],
                              options:
                                e.target.value === "true_false"
                                  ? [
                                      { label: "Verdadeiro", is_correct: true },
                                      { label: "Falso", is_correct: false },
                                    ]
                                  : newQuestion().options,
                            })
                          }
                        >
                          <option value="multiple_choice">
                            Múltipla escolha
                          </option>
                          <option value="true_false">
                            Verdadeiro ou falso
                          </option>
                        </select>
                      </label>
                      <label>
                        Pontos
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          required
                          value={q.points}
                          onChange={(e) =>
                            changeQuestion(i, {
                              ...q,
                              points: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                    </div>
                    {q.options.map((o, j) => (
                      <div className="option" key={j}>
                        <input
                          aria-label={`Marcar alternativa ${j + 1} como correta na questão ${i + 1}`}
                          type="radio"
                          name={`correct-${i}`}
                          checked={o.is_correct}
                          onChange={() =>
                            changeQuestion(i, {
                              ...q,
                              options: q.options.map((o, k) => ({
                                ...o,
                                is_correct: k === j,
                              })),
                            })
                          }
                        />
                        <input
                          aria-label={`Texto da alternativa ${j + 1} da questão ${i + 1}`}
                          required
                          maxLength={1000}
                          readOnly={q.kind === "true_false"}
                          value={o.label}
                          onChange={(e) =>
                            changeQuestion(i, {
                              ...q,
                              options: q.options.map((o, k) =>
                                k === j ? { ...o, label: e.target.value } : o,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                    <small>Selecione a alternativa correta no círculo.</small>
                    <div className="toolbar">
                      {q.kind === "multiple_choice" && q.options.length < 5 && (
                        <button
                          type="button"
                          onClick={() =>
                            changeQuestion(i, {
                              ...q,
                              options: [
                                ...q.options,
                                { label: "", is_correct: false },
                              ],
                            })
                          }
                        >
                          Adicionar alternativa
                        </button>
                      )}
                      {i > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...questions];
                            [next[i - 1], next[i]] = [next[i], next[i - 1]];
                            updateQuestions(next);
                          }}
                        >
                          Mover questão para cima
                        </button>
                      )}
                      {i < questions.length - 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...questions];
                            [next[i + 1], next[i]] = [next[i], next[i + 1]];
                            updateQuestions(next);
                          }}
                        >
                          Mover questão para baixo
                        </button>
                      )}
                      {q.kind === "multiple_choice" && q.options.length > 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = q.options.slice(0, -1);
                            if (!next.some((o) => o.is_correct))
                              next[0] = { ...next[0], is_correct: true };
                            changeQuestion(i, { ...q, options: next });
                          }}
                        >
                          Remover última alternativa
                        </button>
                      )}
                      {questions.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateQuestions(questions.filter((_, j) => i !== j))
                          }
                        >
                          Remover questão
                        </button>
                      )}
                    </div>
                  </fieldset>
                ))}
                <div className="toolbar">
                  <button
                    type="button"
                    disabled={questions.length >= 100}
                    onClick={() => updateQuestions([...questions, newQuestion()])}
                  >
                    Adicionar questão
                  </button>
                  <button type="button" onClick={() => setPreview(true)}>
                    Visualizar antes de publicar
                  </button>
                  <button className="primary" disabled={busy}>
                    Salvar rascunho
                  </button>
                  {editing && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(null);
                        
                      }}
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>
              </form>
                </div>
              </details>
              {preview && (
                <ActivityPreview
                  questions={questions}
                  onClose={() => setPreview(false)}
                />
              )}
              <section className="card">
                <h2>Atividades e publicação</h2>
                <label style={{ display: "inline-flex", flexDirection: "row", alignItems: "center", gap: "8px", width: "fit-content", cursor: "pointer" }}>
                  <input type="checkbox" checked={showArchivedActivities}
                    style={{ margin: 0, width: "auto", flex: "none" }}
                    onChange={(e) => setShowArchivedActivities(e.target.checked)} />
                  <span>Exibir atividades arquivadas</span>
                </label>
                {visibleSessions.filter((s) => showArchivedActivities || s.status !== "archived").map((s) => {
                  const a = data.activities.find((a) => a.id === s.activity_id);
                  if (!a) return null;
                  return (
                    <article className="item" key={s.id}>
                      <details className="admin-accordion admin-activity-item">
                        <summary>
                          <span className="admin-accordion-title"><strong>{a.title}</strong>
                            <small>{s.module_number ? `Módulo ${s.module_number} · ` : "Módulo pendente · "}{classes.filter((c) => s.class_ids.includes(c.id)).map((c) => c.name).join(" · ")} · {s.status}</small>
                          </span>
                        </summary>
                        <div className="admin-accordion-body">
                        <label style={{ display: "inline-flex", gap: "8px", alignItems: "center" }}>
                          Módulo
                          <select value={s.module_number ?? ""}
                            aria-label={`Módulo de ${a.title}`}
                            onChange={(e) => {
                              const moduleNumber = Number(e.target.value);
                              if (!moduleNumber) return;
                              void action(async () => {
                                await rpc("assign_assessment_module", {
                                  p_session_id: s.id,
                                  p_module: moduleNumber,
                                });
                                await load();
                              });
                            }}>
                            <option value="">Não classificado</option>
                            {[1,2,3].map(n => <option key={n} value={n}>Módulo {n}</option>)}
                          </select>
                        </label>
                      <p>
                        {classes
                          .filter((c) => s.class_ids.includes(c.id))
                          .map((c) => c.name)
                          .join(" · ")}{" "}
                        ·{" "}
                        {
                          {
                            draft: "Rascunho",
                            published: "Publicada",
                            open: "Aberta",
                            closed: "Encerrada",
                            archived: "Arquivada",
                          }[s.status]
                        }{" "}
                        · revisão {a.revision}{s.is_recovery ? ` · Recuperação ${s.recovery_module ?? ""} · 20 minutos` : ""}
                      </p>
                      <div className="toolbar">
                        {s.status === "draft" && (
                          <button disabled={busy} onClick={() => edit(a)}>
                            Editar rascunho
                          </button>
                        )}
                        <button
                          disabled={busy}
                          onClick={() =>
                            void action(async () => {
                              await rpc("duplicate_assessment", {
                                p_activity_id: a.id,
                              });
                              setNotice(
                                "Revisão criada como rascunho, com novos identificadores e sem alterar as entregas anteriores.",
                              );
                              await load();
                            })
                          }
                        >
                          Duplicar / criar revisão
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => {
                            if (
                              confirm(
                                `Excluir ${a.title}? Atividades com participações devem ser arquivadas.`,
                              )
                            )
                              void action(async () => {
                                await rpc("delete_assessment", {
                                  p_activity_id: a.id,
                                });
                                await load();
                              });
                          }}
                        >
                          Excluir atividade
                        </button>
                        <a href={`#admin/atividades/${a.id}/resultados`}>
                          Resultados e notas
                        </a>
                        {s.status === "draft" && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                await rpc("transition_assessment", {
                                  p_session_id: s.id,
                                  p_status: "published",
                                });
                                await load();
                              })
                            }
                          >
                            Publicar
                          </button>
                        )}
                        {s.status === "published" && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                await rpc("transition_assessment", {
                                  p_session_id: s.id,
                                  p_status: "draft",
                                });
                                await load();
                              })
                            }
                          >
                            Voltar ao rascunho
                          </button>
                        )}
                        {(s.status === "published" ||
                          s.status === "closed") && (
                          <button
                            className="primary"
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                await rpc("transition_assessment", {
                                  p_session_id: s.id,
                                  p_status: "open",
                                  ...(s.is_recovery ? { p_closes_at: new Date(Date.now() + 20 * 60_000).toISOString() } : {}),
                                });
                                const url = activityLink(s.id);
                                setQr({
                                  sessionId: s.id,
                                  url,
                                  image: await QRCode.toDataURL(url, {
                                    width: 360,
                                    errorCorrectionLevel: "M",
                                  }),
                                  code: s.access_code,
                                  title: a.title,
                                });
                                await load();
                              })
                            }
                          >
                            {s.status === "closed"
                              ? "Reabrir atividade"
                              : "Iniciar atividade"}
                          </button>
                        )}
                        {s.status === "open" && (
                          <>
                            <button
                              disabled={busy}
                              onClick={() =>
                                void action(async () => {
                                  await rpc("transition_assessment", {
                                    p_session_id: s.id,
                                    p_status: "closed",
                                  });
                                  await load();
                                })
                              }
                            >
                              Encerrar atividade
                            </button>
                            <button
                              disabled={busy}
                              onClick={() =>
                                void action(async () => {
                                  const url = activityLink(s.id);
                                  setQr({
                                    sessionId: s.id,
                                    url,
                                    image: await QRCode.toDataURL(url, {
                                      width: 360,
                                      errorCorrectionLevel: "M",
                                    }),
                                    code: s.access_code,
                                    title: a.title,
                                  });
                                })
                              }
                            >
                              Projetar código e QR Code
                            </button>
                          </>
                        )}
                        {s.status === "closed" && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                await rpc("transition_assessment", {
                                  p_session_id: s.id,
                                  p_status: "archived",
                                });
                                await load();
                                setNotice("Atividade arquivada. Ela não aparece mais na lista ativa nem na tabela de médias; os dados foram preservados.");
                              })
                            }
                          >
                            Arquivar
                          </button>
                        )}
                        {s.status === "archived" && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              void action(async () => {
                                await rpc("transition_assessment", {
                                  p_session_id: s.id,
                                  p_status: "closed",
                                });
                                await load();
                              })
                            }
                          >
                            Retirar do arquivo
                          </button>
                        )}
                      </div>
              {qr?.sessionId === s.id && (
                <section
                  className="card projection"
                  aria-label="Tela de projeção da atividade"
                >
                  <h2>{qr.title}</h2>
                  <p>Acesse a plataforma e digite o código:</p>
                  <strong className="access-code">{qr.code}</strong>
                  <img
                    className="qr"
                    src={qr.image}
                    alt="QR Code do link da atividade"
                  />
                  <p>
                    <a href={qr.url}>{qr.url}</a>
                  </p>
                  <a download="atividade-qr.png" href={qr.image}>
                    Baixar QR Code
                  </a>
                  <button onClick={() => setQr(null)}>Fechar</button>
                </section>
              )}
                      {s.status === "open" && (
                        <form
                          className="toolbar"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const f = new FormData(e.currentTarget);
                            const close = String(f.get("close"));
                            void action(async () => {
                              await rpc("transition_assessment", {
                                p_session_id: s.id,
                                p_status: "open",
                                p_closes_at: close
                                  ? new Date(close).toISOString()
                                  : null,
                              });
                              await load();
                            });
                          }}
                        >
                          <label>
                            Encerramento (horário local)
                            <input type="datetime-local" name="close" />
                          </label>
                          <button disabled={busy}>
                            Definir prazo (vazio remove)
                          </button>
                        </form>
                      )}
                      {s.closes_at && (
                        <p>
                          Prazo atual:{" "}
                          {new Date(s.closes_at).toLocaleString("pt-BR")}
                        </p>
                      )}
                        </div>
                      </details>
                    </article>
                  );
                })}
              </section>

                </>
              )}
              {section === "notas" && (
              <section className="card">
                <h2 id="class-records" tabIndex={-1}>
                  Entregas e notas privadas
                  {classFilter
                    ? ` · ${classes.find((c) => c.id === classFilter)?.name ?? ""}`
                    : ""}
                </h2>
                <ActivityAccuracy classes={classes} data={data} classFilter={classFilter} />
                {visibleAttempts.length === 0 && (
                  <p>Ainda não há participações.</p>
                )}
                {visibleAttempts.map((a) => {
                  const t = data.teams.find((t) => t.id === a.team_id);
                  const g = data.grades.find((g) => g.attempt_id === a.id);
                  const s = data.sessions.find(
                    (s) => s.id === a.activity_session_id,
                  );
                  return (
                    <article key={a.id} className="item">
                      <h3>
                        {t?.public_name} ·{" "}
                        {
                          data.activities.find(
                            (act) => act.id === s?.activity_id,
                          )?.title
                        }
                      </h3>
                      <p>
                        Tentativa {a.submission_no} ·{" "}
                        {a.submitted_at
                          ? `Entregue em ${new Date(a.submitted_at).toLocaleString("pt-BR")}`
                          : "Em andamento"}{" "}
                        ·{" "}
                        {g
                          ? s?.is_recovery
                            ? `${(g.points * 10 / (g.max_points || 20)).toLocaleString("pt-BR", {maximumFractionDigits:2})} / 10 (recuperação)`
                            : `${g.points} / ${g.max_points} pontos`
                          : "Sem nota"}
                      </p>
                      <p>
                        {data.members
                          .filter((m) => m.team_id === t?.id)
                          .sort((a, b) => a.position - b.position)
                          .map((m) => m.full_name)
                          .join(" e ")}
                      </p>
                      <details>
                        <summary>Respostas</summary>
                        {data.answers
                          .filter((ans) => ans.attempt_id === a.id)
                          .map((ans) => (
                            <p key={ans.question_id}>
                              {
                                data.questions.find(
                                  (q) => q.id === ans.question_id,
                                )?.prompt
                              }
                              :{" "}
                              <strong>
                                {
                                  data.options.find(
                                    (o) => o.id === ans.option_id,
                                  )?.label
                                }
                              </strong>
                            </p>
                          ))}
                      </details>
                      {g && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const f = new FormData(e.currentTarget);
                            void action(async () => {
                              await rpc("adjust_grade", {
                                p_attempt_id: a.id,
                                p_points: Number(f.get("points")),
                                p_feedback: f.get("feedback"),
                              });
                              await load();
                            });
                          }}
                        >
                          <label>
                            Nota
                            <input
                              name="points"
                              type="number"
                              required
                              min={0}
                              max={g.max_points}
                              defaultValue={g.points}
                            />
                          </label>
                          <label>
                            Comentário
                            <textarea
                              name="feedback"
                              maxLength={5000}
                              defaultValue={g.feedback}
                            />
                          </label>
                          <button disabled={busy}>
                            Salvar correção pedagógica
                          </button>
                        </form>
                      )}
                      {a.submitted_at && (
                        <button
                          disabled={busy || a.retry_available}
                          onClick={() =>
                            void action(async () => {
                              await rpc("authorize_retry", {
                                p_attempt_id: a.id,
                              });
                              await load();
                            })
                          }
                        >
                          {a.retry_available
                            ? "Nova entrega autorizada"
                            : "Autorizar nova entrega"}
                        </button>
                      )}
                    </article>
                  );
                })}
              </section>
              )}
              {section === "duplas" && (
                <>
              <TeamManagement
                classes={classes}
                canManage={role === "admin"}
                selectedClassId={classFilter}
                onChanged={load}
              />
                </>
              )}
              {section === "usuarios" && role === "admin" && identity && (
                <AdminAccessManagement currentUserId={identity} />
              )}
              {section === "ctf-oficial" && <CtfOfficialAdmin classes={classes} />}
              {section === "revisao-ctf" && <CtfReviewBrowser />}
               {section === "auditoria-ctf" && <CtfReviewAudit canAccessOfficialCtf={role === "admin"} />}
              {section === "ctf" && role !== "admin" && (
                <p role="alert" className="card">Somente administradores podem ajustar a pontuação do CTF.</p>
              )}
              {section === "ctf" && role === "admin" && <CtfAuditedScoresPreview key={ctfRefresh} onUseSuggestion={(value) => {setCtfTeam(value.teamId);setCtfModule("1");setCtfSuggestion(value);setNotice("Sugestão carregada. Confira os valores e o tempo antes de registrar.");}} />}
              {section === "ctf" && role === "admin" && (
                <form
                  key={ctfSuggestion ? `${ctfSuggestion.roundId}:${ctfSuggestion.teamId}` : "manual"}
                  className="card"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    const eventId = crypto.randomUUID();
                    void action(async () => {
                      const elapsedSeconds = Number(f.get("minutes")) * 60 + Number(f.get("seconds"));
                      if(ctfTimingLoading||ctfTimingError||ctfTiming?.official_points!=null)throw new Error("Verifique a situação do lançamento antes de registrar.");
                      if (!Number.isInteger(elapsedSeconds) || elapsedSeconds <= 0 || elapsedSeconds > 86400)
                        throw new Error("Informe o tempo real de resolução do CTF.");
                      if(ctfSuggestion&&(
                        String(f.get("team"))!==ctfSuggestion.teamId||Number(f.get("module"))!==1
                      ))throw new Error("A sugestão auditada corresponde somente à dupla selecionada e ao Módulo 1. Remova-a para lançar outro resultado.");
                      if(ctfSuggestion&&!window.confirm(`Confirmar lançamento oficial de ${String(f.get("points"))} pontos para ${ctfSuggestion.teamName}, com ${elapsedSeconds} segundos? Esta ação altera o ranking.`))return;
                      await rpc("record_module_ctf", {
                        p_event_id: eventId,
                        p_team_id: f.get("team"),
                        p_module: Number(f.get("module")),
                        p_points: Number(f.get("points")),
                        p_elapsed_seconds: elapsedSeconds,
                        p_reason: f.get("reason"),
                      });
                      form.reset();
                      setCtfSuggestion(null);
                      setCtfTeam("");setCtfModule("");setCtfRefresh(v=>v+1);
                      setNotice(
                        "Resultado CTF do módulo registrado com tempo para desempate. Nenhuma nota pedagógica foi alterada.",
                      );
                    });
                  }}
                >
                  <h2>Registrar pontuação oficial por módulo</h2>
                  {ctfSuggestion&&<p role="status"><strong>Pré-preenchido da auditoria:</strong> {ctfSuggestion.teamName} · {ctfSuggestion.roundTitle} · {ctfSuggestion.score}/200 pontos. Revise o tempo, a pontuação e a justificativa antes de confirmar.</p>}
                  {ctfSuggestion&&<button type="button" onClick={()=>{setCtfSuggestion(null);setCtfTeam("");setCtfModule("");}}>Remover sugestão e preencher manualmente</button>}
                   <p>A prévia acima mostra somente notas auditadas da competição. O lançamento abaixo é uma operação administrativa independente; não ocorre automaticamente.</p>
                  <p className="muted">Cada módulo tem um CTF. O tempo é usado somente no desempate, sem acrescentar ou retirar pontos.</p>
                  <label>Módulo do CTF
                    <select name="module" required value={ctfModule} onChange={e=>{setCtfModule(e.target.value);setCtfTiming(null);}}>
                      <option value="" disabled>Selecione</option>
                      <option value="1">Módulo 1 · máximo 200 pontos</option>
                      <option value="2">Módulo 2 · máximo 250 pontos</option>
                      <option value="3">Módulo 3 · máximo 350 pontos</option>
                    </select>
                  </label>
                  <label>
                    Dupla
                    <select name="team" required value={ctfTeam} onChange={e=>{setCtfTeam(e.target.value);setCtfTiming(null);}}>
                      <option value="">Selecione</option>
                      {visibleTeams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.public_name} ·{" "}
                          {classes.find((c) => c.id === t.class_id)?.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Pontuação conquistada no CTF
                    <input
                      name="points"
                      type="number"
                      required
                      min={0}
                      max={350}
                      key={`points:${ctfTeam}:${ctfModule}:${ctfTiming?.official_points??"pending"}`}
                      defaultValue={ctfTiming?.official_points??ctfSuggestion?.score}
                      readOnly={ctfTiming?.official_points!=null}
                    />
                  </label>
                  <div className="grid">
                    <label>Tempo de resolução — minutos
                      <input name="minutes" type="number" min={0} max={1440} step={1} required key={`min:${ctfTeam}:${ctfModule}:${ctfTiming?.total_seconds??"none"}`} defaultValue={ctfTiming?.total_seconds==null?"":Math.floor(ctfTiming.total_seconds/60)} readOnly={ctfTiming?.official_points!=null} />
                    </label>
                    <label>Tempo de resolução — segundos
                      <input name="seconds" type="number" min={0} max={59} step={1} required key={`sec:${ctfTeam}:${ctfModule}:${ctfTiming?.total_seconds??"none"}`} defaultValue={ctfTiming?.total_seconds==null?"":ctfTiming.total_seconds%60} readOnly={ctfTiming?.official_points!=null} />
                    </label>
                  </div>
                  {ctfTimingLoading&&<p role="status">Consultando tempo e nota oficial…</p>}
                  {ctfTimingError&&<p role="alert">{ctfTimingError}</p>}
                  {ctfTiming?.official_points!=null&&<p role="status" style={{color:"var(--success, #16803c)"}}>✓ Nota já lançada: {ctfTiming.official_points}/200. Pontuação e tempo preservados.</p>}
                  {ctfTeam&&ctfModule==="1"&&!ctfTimingLoading&&!ctfTimingError&&ctfTiming?.total_seconds==null&&<p className="muted">Sem tempo de terminal registrado. Informe apenas um tempo verificado.</p>}
                  <label>
                    Justificativa
                    <input name="reason" required maxLength={500} defaultValue={ctfSuggestion?.reason??""} />
                  </label>
                  <button disabled={busy||ctfTimingLoading||!!ctfTimingError||ctfTiming?.official_points!=null}>Registrar resultado do CTF</button>
                </form>
              )}
            </AdminNavigation>
          )}
        </>
      )}
    </>
  );
}
