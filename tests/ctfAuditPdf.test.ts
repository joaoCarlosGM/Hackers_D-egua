import { describe, expect, it } from "vitest";
import { buildAuditPdf, type ExportRound } from "../src/ctfAuditPdf";

const report:ExportRound={
 round:{id:"rid",title:"CTF 01 - Poraquê",assessment_kind:"official",state:"ended",
 started_at:"2026-11-27T15:00:00Z",ends_at:"2026-11-27T16:00:00Z",exported_at:"2026-11-27T17:00:00Z"},
 teams:[{
  team_id:"tid",public_name:"BotoByte",class_id:"cid",class_name:"Poraquê",
  excluded_at:null,score:null,score_reason:null,audited_at:null,
  time:{total_seconds:120,time_source:"last_command",first_command_at:"2026-11-27T15:01:00Z",
   last_command_at:"2026-11-27T15:03:00Z",delivered:[1],correct:[],
   challenge_times:[]},
  submissions:[{challenge:1,accepted:false,submitted_at:"2026-11-27T15:02:00Z"},
   {challenge:1,accepted:true,submitted_at:"2026-11-27T15:03:00Z"}],
  writeups:[{challenge:1,content:{command:"ls -la",reason:"Evidencia",evidence:"FLAG{nao_exportar}"},
   submitted_at:"2026-11-27T15:03:00Z",flag_accepted:true}],
  events:[{kind:"terminal_event",at:"2026-11-27T15:01:00Z",detail:{command:"ls -la"}},
   {kind:"writeup_saved",at:"2026-11-27T15:03:00Z",detail:{challenge_no:1}}]
 }]
};
describe("CTF audit PDF",()=>{
 it("creates PDF with verifiable team name, flags outcome and duration",()=>{
  const bytes=buildAuditPdf(report,report.teams);
  const view=Array.from(bytes,byte=>String.fromCharCode(byte)).join("");
  expect(view.startsWith("%PDF-1.4")).toBe(true);
  expect(view).toContain("BotoByte");
  expect(view).toContain("CORRETA");
  expect(view).toContain("INCORRETA");
  expect(view).toContain("00:02:00");
  expect(view).toContain("ls -la");
  expect(view).not.toContain("FLAG{nao_exportar}");
  expect(view).toContain("%%EOF");
  expect(view).toMatch(/\/Type \/Page /);
 });
 it("isolates selection of one team in the report",()=>{
  const second={...report.teams[0],team_id:"t2",public_name:"Outra Dupla"};
  const grouped={...report,teams:[...report.teams,second]};
  const bytes=buildAuditPdf(grouped,[grouped.teams[0]]);
  const text=Array.from(bytes,byte=>String.fromCharCode(byte)).join("");
  expect(text).toContain("BotoByte");
  expect(text).not.toContain("Outra Dupla");
 });
});
