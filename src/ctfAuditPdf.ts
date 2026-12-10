import { classifyAuditCommands, type AuditEvent } from "./ctfAuditGrouping";

export type InstructorFlagComparison={
 team_id:string;team_name:string;challenge:number;expected_flag:string;
 attempts:{submission_id:number;submitted_flag:string|null;accepted:boolean;submitted_at:string;record_state:"exact"|"legacy_unavailable"}[];
};
export type ExportSubmission={challenge:number;accepted:boolean;submitted_at:string};
export type ExportWriteup={challenge:number;content:Record<string,unknown>;submitted_at:string;flag_accepted:boolean|null};
export type ExportTime={total_seconds:number|null;time_source:"completed_writeups"|"last_command"|"unavailable";first_command_at:string|null;last_command_at:string|null;delivered:number[];correct:number[];challenge_times:{challenge:number;seconds:number|null;started_at:string|null;submitted_at:string;flag_accepted:boolean|null}[]};
export type ExportTeam={team_id:string;public_name:string;class_id:string;class_name:string;excluded_at:string|null;score:Record<string,number>|null;score_reason:string|null;audited_at:string|null;time:ExportTime|null;submissions:ExportSubmission[];writeups:ExportWriteup[];events:AuditEvent[]};
export type ExportRound={round:{id:string;title:string;assessment_kind:string;state:string;started_at:string|null;ends_at:string|null;exported_at:string};teams:ExportTeam[];flag_comparisons?:InstructorFlagComparison[]};

function safe(value:unknown):string{
 const s=String(value??"").replace(/FLAG\{[^}]*\}/gi,"[FLAG OCULTADA]")
  .replace(/-pass\s+pass:\S+/gi,"[SENHA OCULTADA]")
  .replace(/(?:password|senha|token|credential)\s*[:=]\s*\S+/gi,"[CREDENCIAL OCULTADA]")
  .split("").map(c=>{const code=c.charCodeAt(0);return code<32||code===127?" ":c;}).join("");
 return s;
}
function timestamp(value:string|null|undefined):string{
 if(!value)return "não registrado";
 const t=Date.parse(value);
 return Number.isFinite(t)?new Date(t).toLocaleString("pt-BR",{timeZone:"America/Belem",hour12:false}):"data inválida";
}
function duration(s:number|null|undefined):string{
 if(s==null||!Number.isFinite(s))return "não registrado";
 const v=Math.max(0,Math.floor(s));
 return [Math.floor(v/3600),Math.floor(v%3600/60),v%60].map(n=>String(n).padStart(2,"0")).join(":");
}
type Line={text:string;bold?:boolean;gap?:number};
function linesForTeam(team:ExportTeam,round:ExportRound):Line[]{
 const lines:Line[]=[];
 const add=(text:string,bold=false,gap=0)=>lines.push({text:safe(text),bold,gap});
 // Instructor-only report: flags MUST NOT pass through the student-facing redactor.
 const addStaffFlag=(text:string)=>lines.push({text});
 add("DUPLA: "+team.public_name,true,12);
 add("Turma: "+team.class_name+" | Rodada: "+round.round.title);
 add("ID da dupla: "+team.team_id+" | ID da rodada: "+round.round.id);
 add("Participação: "+(team.excluded_at?"excluída em "+timestamp(team.excluded_at):"mantida"));
 const t=team.time;
 add("TEMPO TOTAL: "+duration(t?.total_seconds),true,9);
 add("Critério: "+(t?.time_source==="completed_writeups"?
 "tempo histórico dos 3 write-ups mantido":t?.time_source==="last_command"?
 "primeiro até o último comando recebido pelo servidor":"sem comandos ou tempo elegível"));
 add("Primeiro comando: "+timestamp(t?.first_command_at));
 add("Último comando: "+timestamp(t?.last_command_at));
 add("Flags corretas: "+(t?.correct?.length??team.submissions.filter(s=>s.accepted).length)+"/3 | Desafios entregues: "+(t?.delivered?.length??team.writeups.length)+"/3");
 add("Pontuação: "+(team.score?Object.values(team.score).filter(x=>typeof x==="number").reduce((a,b)=>a+b,0)+"/200":"não lançada")+" | Auditada em: "+timestamp(team.audited_at));
 if(team.score_reason)add("Justificativa de pontuação: "+team.score_reason);

 add("TENTATIVAS DE FLAGS — CORRETAS E INCORRETAS",true,12);
 if(!team.submissions.length)add("Nenhuma flag submetida.");
 for(const s of team.submissions)add("D"+s.challenge+" | "+timestamp(s.submitted_at)+" | "+(s.accepted?"CORRETA":"INCORRETA"));
 add("FLAGS GERADAS E TEXTO SUBMETIDO — USO RESTRITO DA EQUIPE PEDAGÓGICA",true,12);
 for(const item of (round.flag_comparisons??[]).filter(x=>x.team_id===team.team_id)){
  add("Desafio "+item.challenge+" — resposta esperada:",true,5);
  addStaffFlag(item.expected_flag);
  if(item.attempts.length===0)add("Nenhuma flag foi submetida.");
  for(const attempt of item.attempts){
   add("Envio em "+timestamp(attempt.submitted_at)+": "+(attempt.accepted?"validado":"rejeitado"));
   if(attempt.record_state==="exact"&&attempt.submitted_flag!==null)addStaffFlag("Texto submetido: "+attempt.submitted_flag);
   else add("Texto submetido: indisponível no registro histórico.");
  }
 }
 if(!round.flag_comparisons?.length)add("Comparação não incluída neste relatório.");
 add("WRITE-UPS POR DESAFIO",true,12);
 for(let n=1;n<=3;n++){
  const w=team.writeups.find(x=>x.challenge===n);
  add("Desafio "+n+" — "+(w?"entregue em "+timestamp(w.submitted_at):"não entregue"),true,5);
  if(w){
   for(const field of ["command","reason","evidence"]){
    const fieldName=field==="command"?"Comandos":field==="reason"?"Justificativa":"Evidências";
    add(fieldName+": "+safe(w.content?.[field]??"não informado"));
   }
  }
 }
 add("HISTÓRICO CRONOLÓGICO DOS COMANDOS",true,12);
 const groups=classifyAuditCommands(team.events??[]);
 for(const n of [1,2,3,0]){
  const commands=groups.filter(x=>x.challenge===n);
  add(n===0?"Transição, pós-entrega ou incerteza ("+commands.length+")":
   "Desafio "+n+" ("+commands.length+" comandos)",true,7);
  if(!commands.length)add("Nenhum comando recebido.");
  for(const c of commands){
   const d=c.event.detail as {command?:unknown}|null;
   add(timestamp(c.event.at)+" | "+(c.method==="original"?"Registrado":c.method==="timeline"?"Estimado":"Incerto")+
    " | "+safe(d?.command??""));
  }
 }
 add("OUTROS EVENTOS DE AUDITORIA",true,12);
 const events=(team.events??[]).filter(e=>e.kind!=="terminal_event");
 if(!events.length)add("Nenhum evento adicional.");
 for(const event of events)add(timestamp(event.at)+" | "+event.kind+" | "+JSON.stringify(event.detail));
 add("FIM DO REGISTRO — "+team.public_name,true,15);
 return lines;
}
function normalizeText(s:string):string{
 return s.replace(/[\u2013\u2014]/g,"-").replace(/[\u2018\u2019]/g,"'")
  .replace(/[\u201c\u201d]/g,'"').replace(/\u2022/g,"-")
  .replace(/[^\x20-\xFF]/g,"?");
}
function wordWrap(s:string,max:number):string[]{
 const text=normalizeText(s);
 if(!text)return [""];
 const lines:string[]=[];
 for(const raw of text.split(/\n/)){
  let chunk="";
  for(const token of raw.split(/\s+/)){
   if(!token)continue;
   let word=token;
   while(word.length>max){
    if(chunk){lines.push(chunk);chunk="";}
    lines.push(word.slice(0,max));
    word=word.slice(max);
   }
   if(!word)continue;
   if(!chunk){chunk=word;continue;}
   if(chunk.length+word.length+1>max){lines.push(chunk);chunk=word;}
   else chunk+=" "+word;
  }
  if(chunk)lines.push(chunk);else if(!raw.trim())lines.push("");
 }
 return lines;
}
function escapePdf(s:string):string{
 return s.replace(/\\/g,"\\\\").replace(/\(/g,"\\(").replace(/\)/g,"\\)");
}
function pdfBytes(lines:Line[],heading:string):Uint8Array{
 const PAGE_WIDTH=595,PAGE_HEIGHT=842;
 const allPages:{text:string;bold:boolean;x:number;y:number;size:number}[][]=[];
 let current:typeof allPages[number]=[],y=785;
 const addPage=()=>{
  current=[];allPages.push(current);y=785;
  current.push({text:heading,bold:true,x:42,y:807,size:12});
  current.push({text:"Confidencial - uso pedagógico / auditoria",bold:false,x:42,y:791,size:8});
 };
 addPage();
 for(const line of lines){
  if(line.gap)y-=line.gap;
  const chunks=wordWrap(line.text,line.bold?90:104);
  for(const chunk of chunks){
   if(y<54)addPage();
   current.push({text:chunk,bold:!!line.bold,x:42,y,size:line.bold?10:8.7});
   y-=line.bold?14:12.5;
  }
 }
 const objects:string[]=[];
 function addObj(v:string){objects.push(v);return objects.length;}
 const catalog=addObj("");
 const pages=addObj("");
 const normal=addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
 const bold=addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
 const pageIds:number[]=[];
 for(let p=0;p<allPages.length;p++){
  const ops=allPages[p].map(c=>`BT /F${c.bold?2:1} ${c.size} Tf 1 0 0 1 ${c.x} ${c.y} Tm (${escapePdf(c.text)}) Tj ET`);
  ops.push(`BT /F1 8 Tf 1 0 0 1 42 32 Tm (Página ${p+1} de ${allPages.length}) Tj ET`);
  const stream=ops.join("\n");
  const content=addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  pageIds.push(addObj(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${normal} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
 }
 objects[catalog-1]=`<< /Type /Catalog /Pages ${pages} 0 R >>`;
 objects[pages-1]=`<< /Type /Pages /Kids [${pageIds.map(id=>id+" 0 R").join(" ")}] /Count ${pageIds.length} >>`;
 let out="%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
 const xref=[0];
 for(let i=0;i<objects.length;i++){
  xref.push(out.length);
  out+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;
 }
 const start=out.length;
 out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
 for(let i=1;i<xref.length;i++)out+=String(xref[i]).padStart(10,"0")+" 00000 n \n";
 out+=`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${start}\n%%EOF\n`;
 return Uint8Array.from(out,c=>c.charCodeAt(0)&255);
}
export function buildAuditPdf(report:ExportRound,teams:ExportTeam[]):Uint8Array{
 const selected=[...teams].sort((a,b)=>a.class_name.localeCompare(b.class_name,"pt-BR")||a.public_name.localeCompare(b.public_name,"pt-BR"));
 const lines:Line[]=[
  {text:"RELATÓRIO DE AUDITORIA — CTF 01",bold:true,gap:10},
  {text:"Rodada: "+report.round.title},
  {text:"Tipo: "+(report.round.assessment_kind==="official"?"OFICIAL":"TESTE")+" | Situação: "+report.round.state},
  {text:"Início: "+timestamp(report.round.started_at)+" | Encerramento: "+timestamp(report.round.ends_at)},
  {text:"Extração do servidor: "+timestamp(report.round.exported_at)+" | Total de duplas: "+selected.length},
  {text:"Fonte: auditoria do Supabase, registros de comandos e validação de flags."},
  {text:"CONFIDENCIAL - EXCLUSIVO PARA INSTRUTORES. Contém respostas esperadas de desafios."},
  {text:"Comandos registrados são telemetria do navegador; flags são verificadas pelo servidor."},
  {text:"Respostas antigas não gravadas continuam indisponíveis; não inferir pela redação do write-up."}
 ];
 for(const t of selected)lines.push(...linesForTeam(t,report));
 return pdfBytes(lines,selected.length===1?"Auditoria individual - "+selected[0].public_name:"Auditoria completa - "+report.round.title);
}
export function downloadAuditPdf(report:ExportRound,teams:ExportTeam[],label:string):void{
 const bytes=buildAuditPdf(report,teams);
 const blob=new Blob([new Uint8Array(bytes)],{type:"application/pdf"});
 const url=URL.createObjectURL(blob);
 const a=document.createElement("a");
 a.href=url;a.download="auditoria-ctf-"+label.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9-]+/g,"-").slice(0,90)+".pdf";
 document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),5000);
}
