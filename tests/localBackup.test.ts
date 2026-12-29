import test from "node:test";
import assert from "node:assert/strict";
import {exportLocalBackup,restoreLocalBackup} from "../src/localBackup";
import {saveCompanyDraft,loadCompanyDraft} from "../src/companyDraftRepository";
import {saveTeamDraft,loadTeamDraft} from "../src/teamDraftRepository";
import {saveOpeningHoursDraft,loadOpeningHoursDraft} from "../src/openingHoursDraftRepository";
import {savePlanningStart,loadPlanningStart} from "../src/planningStartRepository";
import {saveMonthlyDraft,loadMonthlyDraft} from "../src/monthlyScheduleDraftRepository";
import {suggestedWeeklyOpeningHours} from "../src/operatingHours";

function storage(){
  const data=new Map<string,string>();
  return {
    get length(){return data.size;},
    key:(i:number)=>[...data.keys()][i]??null,
    getItem:(k:string)=>data.get(k)??null,
    setItem:(k:string,v:string)=>{data.set(k,v);},
    removeItem:(k:string)=>{data.delete(k);},
  };
}

test("PR100: backup portátil contém apenas chaves do Schedule Engine e restaura propostas V3",()=>{
  const first=storage();
  assert.ok(saveCompanyDraft(first,{name:"Empresa de ensaio"}).ok);
  assert.ok(saveTeamDraft(first,{members:[{
    id:"1a2b3c4d-3333-4444-8aaa-123456789abc",
    name:"Colaborador de ensaio",active:true,
  }]}).ok);
  assert.ok(saveOpeningHoursDraft(first,suggestedWeeklyOpeningHours()).ok);
  assert.ok(savePlanningStart(first,"2027-01-01").ok);
  assert.ok(saveMonthlyDraft(first,2027,1,[],null,undefined,"v3","rolling28").ok);
  first.setItem("third-party-session-token","never export");
  const exported=exportLocalBackup(first,"2026-12-29T00:00:00.000Z");
  assert.ok(exported.ok);
  assert.equal(exported.entryCount,5);
  assert.ok(!exported.fileContent.includes("never export"));
  const restored=storage();
  restored.setItem("third-party-session-token","keep me");
  const result=restoreLocalBackup(restored,exported.fileContent);
  assert.equal(result.ok,true);
  assert.equal(restored.getItem("third-party-session-token"),"keep me");
  assert.equal(loadCompanyDraft(restored).status,"loaded");
  assert.equal(loadTeamDraft(restored).status,"loaded");
  assert.equal(loadOpeningHoursDraft(restored).status,"loaded");
  assert.equal(loadPlanningStart(restored).status,"loaded");
  const month=loadMonthlyDraft(restored,2027,1);
  assert.equal(month.status,"loaded");
  if(month.status==="loaded")assert.equal(month.mealBreakPolicy,"v3");
});

test("PR100: recusa cópia adulterada antes de alterar dados existentes",()=>{
  const current=storage();
  assert.ok(saveCompanyDraft(current,{name:"Empresa preservada"}).ok);
  const old=JSON.stringify([...Array(current.length)].map((_,i)=>current.key(i)));
  const exported=exportLocalBackup(current);
  assert.ok(exported.ok);
  const injected=JSON.parse(exported.fileContent);
  injected.entries.push({key:"GITHUB_CLIENT_SECRET",value:"secret"});
  assert.equal(restoreLocalBackup(current,JSON.stringify(injected)).ok,false);
  const corrupted=JSON.parse(exported.fileContent);
  corrupted.entries[0].value="not JSON";
  assert.equal(restoreLocalBackup(current,JSON.stringify(corrupted)).ok,false);
  assert.equal(JSON.stringify([...Array(current.length)].map((_,i)=>current.key(i))),old);
  const loaded=loadCompanyDraft(current);
  assert.equal(loaded.status,"loaded");
  if(loaded.status==="loaded")assert.equal(loaded.company.name,"Empresa preservada");
});
