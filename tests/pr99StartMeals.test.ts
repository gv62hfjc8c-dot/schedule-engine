import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {generateSchedule} from "../src/generateSchedule";
import {assignmentMinutes} from "../src/workAssignments";
import type {TeamRoster} from "../src/team";
import type {WeeklyOpeningHours} from "../src/operatingHours";
import {mealShiftOptions,V3_MAX_CONTINUOUS_WORK_MINUTES} from "../src/mealBreaks";
import {certifySchedule} from "../src/certifySchedule";
import {savePlanningStart,loadPlanningStart} from "../src/planningStartRepository";
import {saveMonthlyDraft} from "../src/monthlyScheduleDraftRepository";
import type {WorkAssignment} from "../src/workAssignments";
import {suggestedWeeklyOpeningHours} from "../src/operatingHours";

const id="1a2b3c4d-3333-4444-8aaa-123456789abc";
const minutes=(value:string)=>{const [h,m]=value.split(":").map(Number);return h*60+m;};
function januaryInput(){
  const opening=suggestedWeeklyOpeningHours();
  for(const day of opening.days)day.intervals=[{start:"08:30",end:"19:00"}];
  return {
    period:{mode:"monthly" as const,year:2027,month:1},
    team:{members:[{id,name:"Colaborador",active:true}]},
    openingHours:opening,
    candidateAssignments:[] as WorkAssignment[],
    mealBreakPolicy:"v3" as const,
    hoursPolicy:"rolling28" as const,
  };
}

test("PR99: primeiro mês explícito não inventa dezembro como folga ou trabalho",()=>{
  const base=januaryInput();
  const unknown=certifySchedule(base);
  assert.ok(unknown.issues.some(i=>i.code==="CONTEXT_INCOMPLETE" &&
    i.missingDates?.includes("2026-12-28")));
  const initial=certifySchedule({...base,planningStartDate:"2027-01-01"});
  assert.ok(!initial.issues.some(i=>i.code==="CONTEXT_INCOMPLETE"));
  const first=initial.weeks.find(w=>w.weekStart==="2026-12-28");
  assert.ok(first);
  assert.equal(first.complete,false);
  assert.equal(first.differenceMinutes,null);
  assert.ok(initial.issues.some(i=>i.code==="OPENING_UNCOVERED"),
    "a exceção de contexto nunca esconde uma falta de cobertura");
  const invalid=certifySchedule({...base,planningStartDate:"2027-01-15"});
  assert.ok(invalid.issues.some(i=>i.code==="INVALID_PLANNING_START"),
    "a primeira data não pode estar depois do mês que se pretende certificar");
});

test("PR99: opções V3 têm no máximo cinco horas efetivas em cada bloco",()=>{
  const opening=[{start:510,end:1140}];
  const options=mealShiftOptions(id,"2027-01-04",opening,570,510,
    V3_MAX_CONTINUOUS_WORK_MINUTES);
  assert.ok(options.length>0);
  for(const x of options){
    assert.ok(minutes(x.assignment.mealBreak!.start)-minutes(x.assignment.start)<=300);
    assert.ok(minutes(x.assignment.end)-minutes(x.assignment.mealBreak!.end)<=300);
  }
  assert.ok(mealShiftOptions(id,"2027-01-04",opening,570,510)
    .some(x=>minutes(x.assignment.mealBreak!.start)-minutes(x.assignment.start)>300 ||
      minutes(x.assignment.end)-minutes(x.assignment.mealBreak!.end)>300),
    "o legado V2 mantém a semântica antiga até migração explícita");
});

test("PR99: certificador V3 rejeita pausa tardia independentemente da cobertura",()=>{
  const base=januaryInput();
  const assignment:WorkAssignment={
    memberId:id,date:"2027-01-04",start:"08:30",end:"19:00",
    mealBreak:{start:"17:30",end:"18:30"},
  };
  const result=certifySchedule({...base,planningStartDate:"2027-01-01",
    candidateAssignments:[assignment]});
  assert.equal(result.status,"invalid");
  assert.ok(result.issues.some(i=>i.code==="MEAL_BREAK_WORK_STRETCH_EXCESS"));
  const legacy=certifySchedule({...base,planningStartDate:"2027-01-01",
    mealBreakPolicy:"v2",candidateAssignments:[assignment]});
  assert.ok(!legacy.issues.some(i=>i.code==="MEAL_BREAK_WORK_STRETCH_EXCESS"));
});

test("PR99: geração mensal com equipa anonimizada preserva cobertura com refeições V3",()=>{
  const sample=JSON.parse(readFileSync(new URL("./fixtures/pr96-november-anonymized.json",import.meta.url),"utf8")) as {
    team:TeamRoster;openingHours:WeeklyOpeningHours;
  };
  const result=generateSchedule({
    period:{mode:"monthly",year:2027,month:1},
    team:sample.team,openingHours:sample.openingHours,
    mealBreakPolicy:"v3",hoursPolicy:"rolling28",
    planningStartDate:"2027-01-01",
  });
  assert.equal(result.status,"valid",JSON.stringify(result.certification.issues));
  assert.ok(result.candidateAssignments.length>100);
  for(const a of result.candidateAssignments){
    if(!a.mealBreak)continue;
    assert.ok(minutes(a.mealBreak.start)-minutes(a.start)<=300);
    assert.ok(minutes(a.end)-minutes(a.mealBreak.end)<=300);
    assert.ok(assignmentMinutes(a)>240);
  }
  assert.ok(!result.certification.issues.some(i=>i.code==="CONTEXT_INCOMPLETE"));
});

test("PR99: regressão de janeiro com nove membros anonimizados",()=>{
  // Same structural constraints as the January scenario; no real names or IDs.
  const source=JSON.parse(readFileSync(
    new URL("./fixtures/pr96-november-anonymized.json",import.meta.url),
    "utf8",
  )) as {openingHours:WeeklyOpeningHours};
  const traits=[
    {roles:["checkout","sales"],off:1,fixed:"wednesday",extra:0},
    {roles:["sales"],off:1,fixed:"saturday",extra:0},
    {roles:["sales"],off:1,fixed:"monday",extra:1},
    {roles:["checkout"],off:2,fixed:"monday",extra:1},
    {roles:["sales"],off:2,fixed:"friday",extra:1},
    {roles:["checkout"],off:2,fixed:"friday",extra:1},
    {roles:["checkout"],off:2,fixed:"tuesday",extra:1},
    {roles:["sales"],off:2,fixed:"wednesday",extra:1},
    {roles:["checkout"],off:2,fixed:"monday",extra:1},
  ] as const;
  const team:TeamRoster={members:traits.map((t,i)=>({
    id:"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"),
    name:"Colaborador "+String(i+1),active:true,
    qualifiedRoles:[...t.roles],
    weeklyDaysOff:t.off,fixedDaysOff:[t.fixed],
    weekendRest:{minimumWeekdayDaysOffOnFullWeekend:t.extra},
  }))};
  const result=generateSchedule({
    period:{mode:"monthly",year:2027,month:1},
    team,openingHours:source.openingHours,
    mealBreakPolicy:"v3",hoursPolicy:"rolling28",
    planningStartDate:"2027-01-01",
  });
  assert.equal(result.status,"valid",JSON.stringify(result.certification.issues));
  assert.equal(result.certification.issues.length,0);
  assert.equal(result.dailyStaffing?.daysBelowTarget,0);
  for(const a of result.candidateAssignments){
    if(!a.mealBreak)continue;
    assert.ok(minutes(a.mealBreak.start)-minutes(a.start)<=300);
    assert.ok(minutes(a.end)-minutes(a.mealBreak.end)<=300);
  }
  const cycle=result.candidateAssignments.filter(a=>
    a.date>="2027-01-04"&&a.date<"2027-02-01");
  for(const member of team.members)
    assert.equal(cycle.filter(a=>a.memberId===member.id)
      .reduce((sum,a)=>sum+assignmentMinutes(a),0),9600);
});

test("PR99: data explícita persiste e ficheiros V3 rejeitam blocos longos",()=>{
  const store=new Map<string,string>();
  const storage={
    getItem:(k:string)=>store.get(k)??null,
    setItem:(k:string,v:string)=>{store.set(k,v);},
  };
  assert.deepEqual(loadPlanningStart(storage),{status:"empty",date:null});
  assert.equal(savePlanningStart(storage,"2027-02-30").ok,false);
  assert.equal(savePlanningStart(storage,"2027-01-01").ok,true);
  assert.deepEqual(loadPlanningStart(storage),{status:"loaded",date:"2027-01-01"});
  const bad:WorkAssignment={memberId:id,date:"2027-01-04",
    start:"08:30",end:"19:00",mealBreak:{start:"17:30",end:"18:30"}};
  const save=saveMonthlyDraft(storage,2027,1,[bad],null,undefined,"v3");
  assert.equal(save.ok,false);
});
