import { useState } from "react";
import { assessmentPointsFromRatios } from "./ranking";
import "./score-calculator.css";

const lessons = [
  {title:"Atividade 02",module:1,maximum:8},
  {title:"Atividade 03",module:1,maximum:10},
  {title:"Atividade 04",module:1,maximum:10},
  {title:"Atividade 05",module:1,maximum:10},
  ...Array.from({length:3},(_,i)=>({title:`Módulo 2 · Atividade ${i+1}`,module:2,maximum:10})),
  ...Array.from({length:3},(_,i)=>({title:`Módulo 3 · Atividade ${i+1}`,module:3,maximum:10})),
];

function formatNumber(value: number) {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

export default function ScoreCalculator() {
  // Empty fields represent assessments that have not yet been applied.
  // Enter 0 for an eligible assessment not delivered.
  const [grades, setGrades] = useState<string[]>(Array(10).fill(""));
  const [ctfs, setCtfs] = useState<string[]>(["0", "0", "0"]);
  const [expanded, setExpanded] = useState(false);
  const [makeupGrade, setMakeupGrade] = useState("");
  const ratios = grades.flatMap((grade, index) => grade.trim() === "" ? [] :
    [Number(grade) / lessons[index].maximum]);
  const invalidGrades = grades.some((grade, index) => grade.trim() !== "" &&
    (!Number.isFinite(Number(grade)) || Number(grade) < 0 || Number(grade) > lessons[index].maximum));
  const invalidMakeup = makeupGrade.trim() !== "" && (!Number.isFinite(Number(makeupGrade)) || Number(makeupGrade) < 0 || Number(makeupGrade) > 10);
  const ctfLimits = [200, 250, 350];
  const invalidCtfs = ctfs.some((value, index) => value.trim() === "" ||
    !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > ctfLimits[index]);
  const valid = !invalidGrades && !invalidCtfs && !invalidMakeup;
  const assessment = assessmentPointsFromRatios(ratios);
  const ctfPoints = ctfs.reduce((total, n) => total + (Number(n) || 0), 0);
  const total = assessment.points + ctfPoints;
  function editGrade(index: number, value: string) {
    setGrades(previous => previous.map((grade, i) => i === index ? value : grade));
  }
  function editCtf(index: number, value: string) {
    setCtfs(previous => previous.map((score, i) => i === index ? value : score));
  }
  return (
    <section className="score-calculator" aria-label="Calculadora de pontos">
      <div className="score-calculator-intro">
        <p className="eyebrow">SIMULAÇÃO · SEM ALTERAR NOTAS</p>
        <h1>Calculadora de pontos</h1>
        <p>O aproveitamento é da sua dupla, não da média da turma. Novo planejamento: 4 atividades no Módulo 1, 3 no Módulo 2 e 3 no Módulo 3. Cada atividade compõe até 20 dos 200 pontos (20%) do curso. Os CTFs representam até 800 pontos (80%). As notas existentes e o ranking histórico congelado não são recalculados por esta simulação.</p>
      </div>
      <div className="score-calculator-layout">
        <section className="card score-calculator-form">
          <h2>Atividades avaliativas</h2>
          <p className="muted">Informe a nota original: a Atividade 02 continua valendo 8 e todas as outras valem 10. As quatro avaliações do Módulo 1 já existem. Deixe futuras atividades sem nota em branco e use 0 para uma avaliação aplicada e não entregue.</p>
          <div className="score-calculator-fields">
            {lessons.map((lesson, index) => ({ ...lesson, index })).filter(({ index }) => expanded || index < 4).map(({ title, maximum, index }) => (
              <label className="score-calculator-grade" key={index}>
                <span>{title}</span>
                <span className="score-calculator-input">
                  <input type="number" min={0} max={maximum} step="0.01"
                    value={grades[index]} placeholder="—" inputMode="decimal"
                    aria-label={`Nota ${title}`}
                    onChange={event => editGrade(index, event.target.value)}/>
                  <span>/ {maximum}</span>
                </span>
              </label>
            ))}
          </div>
          <button type="button" onClick={() => setExpanded(!expanded)}>
            {expanded ? "Mostrar somente Módulo 1" : "Exibir todas as 10 atividades"}
          </button>
          <div className="score-calculator-makeup">
            <h2>Recuperação de nota</h2>
            <p className="muted">Uma recuperação por módulo, com 20 questões e nota máxima de 10. O bônus de recuperação é contabilizado no ranking apenas quando a dupla é elegível por falta, sem alterar a média das atividades regulares.</p>
            <label className="score-calculator-grade">
              <span>Nota da recuperação</span>
              <span className="score-calculator-input">
                <input type="number" min={0} max={10} step="0.01" inputMode="decimal"
                  value={makeupGrade} placeholder="—" aria-label="Nota da recuperação"
                  onChange={event => setMakeupGrade(event.target.value)} />
                <span>/ 10</span>
              </span>
            </label>
            {makeupGrade.trim() !== "" && !invalidMakeup && (
              <p>Seu aproveitamento na recuperação: <strong>{formatNumber(Number(makeupGrade) * 10)}%</strong>.</p>
            )}
          </div>
          <h2>CTFs</h2>
          <div className="score-calculator-fields">
            {ctfLimits.map((limit, index) => (
              <label className="score-calculator-grade" key={index}>
                <span>{`CTF ${index + 1}`}</span>
                <span className="score-calculator-input">
                  <input type="number" min={0} max={limit} step="1"
                    inputMode="numeric" value={ctfs[index]}
                    aria-label={`Pontos CTF ${index + 1}`}
                    onChange={event => editCtf(index, event.target.value)}/>
                  <span>/ {limit}</span>
                </span>
              </label>
            ))}
          </div>
          {!valid && <p role="alert" className="error">Confira os valores. As notas e os CTFs precisam respeitar os limites indicados, inclusive a recuperação de 0 a 10.</p>}
          <button type="button" onClick={() => {setGrades(Array(10).fill(""));setCtfs(["0","0","0"]);setMakeupGrade("");}}>
            Limpar simulação
          </button>
        </section>
        <aside className="card score-calculator-results" aria-live="polite">
          <h2>Resultado simulado</h2>
          <div className="score-calculator-total">{valid ? formatNumber(total) : "—"} <small>/ 1.000 pontos</small></div>
          <dl>
            <div><dt>Atividades</dt><dd>{valid ? formatNumber(assessment.points) : "—"} / 200</dd></div>
            <div><dt>Aproveitamento médio</dt><dd>{valid && ratios.length ? formatNumber(assessment.average * 100) + "%" : "—"}</dd></div>
            <div><dt>Aproveitamento arredondado</dt><dd>{valid && ratios.length ? assessment.band + "%" : "—"}</dd></div>
            <div><dt>CTFs</dt><dd>{valid ? formatNumber(ctfPoints) : "—"} / 800</dd></div>
            <div><dt>Atividades informadas</dt><dd>{ratios.length} / 10</dd></div>
            <div><dt>Recuperação (informativa)</dt><dd>{makeupGrade.trim() !== "" && !invalidMakeup ? `${formatNumber(Number(makeupGrade))}/10` : "Não informada"}</dd></div>
          </dl>
          <p className="muted">Simulação do novo currículo: média das atividades informadas arredondada para múltiplos de 5%; pontos = 200 × (atividades informadas / 10) × (aproveitamento arredondado / 100). São 10 atividades regulares (4/3/3), cada uma com contribuição proporcional até 20 pontos. Recuperações e atividades arquivadas não ocupam vagas. Esta é a distribuição pedagógica, não uma reconstrução do ranking congelado.</p>
          <p className="muted">Exceção histórica: a pontuação já publicada para as três primeiras atividades foi congelada; a Aula 05 também preserva sua contribuição anterior. Apenas atividades futuras seguem a nova escala de 20 pontos. Portanto, a simulação curricular pode diferir do ranking histórico, que permanece limitado a 200 pontos em atividades. Os limites por CTF são metas pedagógicas.</p>
        </aside>
      </div>
    </section>
  );
}
