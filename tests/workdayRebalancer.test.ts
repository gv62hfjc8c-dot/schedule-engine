import test from "node:test";
import assert from "node:assert/strict";
import {rebalanceWorkday,rebalanceShiftLength} from "../src/workdayRebalancer";
import {certifySchedule,type CertificationInput} from "../src/certifySchedule";
import {enumerateCivilDays,resolvePlanningPeriod,civilDayOfWeek} from "../src/schedulePeriods";
import {assignmentMinutes,type WorkAssignment} from "../src/workAssignments";
import type {TeamRoster} from "../src/team";
import type {WeeklyOpeningHours} from "../src/operatingHours";
import {reconcilePlannedRest,validatePlannedRest} from "../src/plannedRest";

const A="1a2b3c4d-3333-4444-8aaa-123456789abc";
const B="1a2b3c4d-3333-4444-8aaa-123456789abd";
const C="1a2b3c4d-3333-4444-8aaa-123456789abe";
const D="1a2b3c4d-3333-4444-8aaa-123456789abf";
const period={mode:"monthly" as const,year:2027,month:1};
const opening:WeeklyOpeningHours={days:[
  "monday","tuesday","wednesday","thursday","friday","saturday","sunday",
].map((day,i)=>({day:day as WeeklyOpeningHours["days"][number]["day"],
  intervals:i===6?[{start:"14:00",end:"19:00"}]:
    [{start:"08:30",end:"19:00"}]}))};

function setup(fixedSunday=false){
  const team:TeamRoster={members:[
    {id:A,name:"Pessoa A",active:true,weeklyDaysOff:2,
      ...(fixedSunday?{fixedDaysOff:["sunday" as const]}:{})},
    {id:B,name:"Pessoa B",active:true},
    {id:C,name:"Pessoa C",active:true},
    {id:D,name:"Pessoa D",active:true},
  ]};
  const assignments:WorkAssignment[]=[];
  for(const date of enumerateCivilDays(resolvePlanningPeriod(period))){
    const weekDay=civilDayOfWeek(date);
    if(weekDay===6){
      for(const id of [B,C,D])
        assignments.push({memberId:id,date,start:"14:00",end:"19:00"});
      continue;
    }
    for(const id of [B,C])
      assignments.push({memberId:id,date,start:"08:30",end:"19:00",
        mealBreak:{start:"13:00",end:"14:00"}});
    assignments.push({memberId:D,date,start:"12:00",end:"16:00"});
    if(weekDay<5)
      assignments.push({memberId:A,date,start:"09:00",end:"18:00",
        mealBreak:{start:"12:00",end:"13:00"}});
  }
  const certification:Omit<CertificationInput,"candidateAssignments">={
    period,team,openingHours:opening,mealBreakPolicy:"v3",
    hoursPolicy:"rolling28",planningStartDate:"2027-01-01",
  };
  assert.equal(certifySchedule({...certification,candidateAssignments:assignments})
    .status,"valid","a base de regressão deve ser previamente certificada");
  return {assignments,certification};
}
function cycleMinutes(assignments:readonly WorkAssignment[],memberId=A){
  return assignments.filter(a=>a.memberId===memberId &&
    a.date>="2027-01-04"&&a.date<"2027-02-01")
    .reduce((sum,a)=>sum+assignmentMinutes(a),0);
}
function untouchedColleagues(before:readonly WorkAssignment[],
  after:readonly WorkAssignment[]){
  assert.deepEqual(after.filter(a=>a.memberId!==A),
    before.filter(a=>a.memberId!==A)
      .sort((a,b)=>a.date.localeCompare(b.date)||a.memberId.localeCompare(b.memberId)));
}
test("PR102: trabalhar no domingo força turno integral e compensa até 160h noutros dias",()=>{
  const base=setup();
  assert.equal(cycleMinutes(base.assignments),9600);
  const old=JSON.stringify(base.assignments);
  const result=rebalanceWorkday({...base,date:"2027-01-10",memberId:A,works:true});
  assert.equal(result.ok,true,result.ok?"":result.message);
  if(!result.ok)return;
  assert.equal(cycleMinutes(result.assignments),9600);
  const sunday=result.assignments.find(a=>a.memberId===A&&a.date==="2027-01-10");
  assert.deepEqual(sunday,{memberId:A,date:"2027-01-10",
    start:"14:00",end:"19:00"});
  assert.equal(result.periodKind,"28d");
  assert.ok(result.changes.length>=2);
  assert.ok(result.changes.some(c=>c.before&&c.after===null),
    "uma folga adicional tem de ser deslocada na mesma semana");
  assert.equal(result.beforeMinutes,9600);
  assert.equal(result.afterMinutes,9600);
  assert.equal(certifySchedule({...base.certification,
    candidateAssignments:result.assignments}).status,"valid");
  untouchedColleagues(base.assignments,result.assignments);
  const oldRest=[{
    memberId:A,weekStart:"2027-01-04",
    daysWithoutWork:["2027-01-09","2027-01-10"],
    fullWeekendOff:true,
  }];
  const updatedRest=reconcilePlannedRest(oldRest,result.assignments);
  assert.equal(updatedRest[0].daysWithoutWork.includes("2027-01-10"),false);
  assert.equal(updatedRest[0].fullWeekendOff,false);
  assert.ok(validatePlannedRest(updatedRest,2027,1,result.assignments));
  assert.equal(JSON.stringify(base.assignments),old,"entrada não foi modificada");
});

test("PR102: retirar o domingo reequilibra e conserva decisão explicitamente bloqueada",()=>{
  const base=setup();
  const first=rebalanceWorkday({...base,date:"2027-01-10",memberId:A,works:true});
  assert.equal(first.ok,true);
  if(!first.ok)return;
  const second=rebalanceWorkday({
    ...base,assignments:first.assignments,date:"2027-01-17",
    memberId:A,works:true,lockedWorkdays:{[A+"|2027-01-10"]:true},
  });
  assert.equal(second.ok,true,second.ok?"":second.message);
  if(!second.ok)return;
  assert.ok(second.assignments.some(a=>a.memberId===A&&a.date==="2027-01-10"),
    "uma decisão anterior não pode ser desfeita pela reotimização");
  assert.equal(cycleMinutes(second.assignments),9600);
  const removed=rebalanceWorkday({
    ...base,assignments:second.assignments,date:"2027-01-10",
    memberId:A,works:false,lockedWorkdays:{[A+"|2027-01-10"]:true,
      [A+"|2027-01-17"]:true},
  });
  assert.equal(removed.ok,true,removed.ok?"":removed.message);
  if(!removed.ok)return;
  assert.equal(removed.assignments.some(a=>a.memberId===A&&
    a.date==="2027-01-10"),false);
  assert.ok(removed.assignments.some(a=>a.memberId===A&&a.date==="2027-01-17"));
  assert.equal(removed.changes.some(c=>c.before===null&&c.after!==null),false,
    "retirar o domingo não pode criar um novo dia de trabalho");
  assert.equal(cycleMinutes(removed.assignments),9600);
  assert.deepEqual(removed.manualNonWorkExceptions,
    [{memberId:A,date:"2027-01-10"}]);
  assert.equal(certifySchedule({...base.certification,
    candidateAssignments:removed.assignments,
    manualNonWorkExceptions:removed.manualNonWorkExceptions}).status,"valid");
  assert.ok(certifySchedule({...base.certification,
    candidateAssignments:removed.assignments}).issues.some(issue=>
      issue.code==="WEEKLY_DAYS_OFF_MISMATCH"),
    "retirar a exceção explícita volta a tornar o descanso extra inválido");
});

test("PR102: descanso fixo e falha de cobertura impedem alterações sem criar horários inválidos",()=>{
  const fixed=setup(true);
  const blocked=rebalanceWorkday({...fixed,date:"2027-01-10",
    memberId:A,works:true});
  assert.equal(blocked.ok,false);
  const base=setup();
  const original=JSON.stringify(base.assignments);
  // Construct a CERTIFIED day with B as the only opener (08:30–09:00)
  // and closer (18:00–19:00). The base fixture had A covering D's meal
  // interval, so removing D was legitimately feasible, not a coverage gap.
  const uniqueCover=base.assignments.map(assignment=>
    assignment.date==="2027-01-04"&&assignment.memberId===C
      ?{...assignment,start:"09:00",end:"18:00",
        mealBreak:{start:"12:00",end:"13:00"}}
      :assignment);
  assert.equal(certifySchedule({...base.certification,
    candidateAssignments:uniqueCover}).status,"valid",
    "a prova de falha deve partir de uma proposta sem conflitos");
  const coverageGap=rebalanceWorkday({...base,assignments:uniqueCover,
    date:"2027-01-04",memberId:B,works:false});
  assert.equal(coverageGap.ok,false,"não pode retirar a única cobertura");
  if(!coverageGap.ok)assert.match(coverageGap.message,/sem cobertura/);
  const noReplacement=rebalanceWorkday({...base,date:"2027-01-09",
    memberId:A,works:false});
  assert.equal(noReplacement.ok,false,"ausência já existente não é uma nova edição");
  assert.equal(JSON.stringify(base.assignments),original);
});

test("PR102: recusa recalcular propostas de origem inválida ou datas fora do mês",()=>{
  const base=setup();
  assert.equal(rebalanceWorkday({...base,date:"2027-02-01",
    memberId:A,works:true}).ok,false);
  // The original test removed D only, but A still covered that interval.
  // Remove ALL colleagues that can open or close on Jan 4, leaving only
  // A (09:00–18:00) against 08:30–19:00 opening hours.
  const invalid=base.assignments.filter(a=>
    a.date!=="2027-01-04"||a.memberId===A);
  const invalidCertificate=certifySchedule({...base.certification,
    candidateAssignments:invalid});
  assert.equal(invalidCertificate.status,"invalid");
  assert.ok(invalidCertificate.issues.some(i=>i.code==="OPENING_UNCOVERED"),
    "a entrada deve ter realmente uma violação HARD");
  const attempt=rebalanceWorkday({...base,assignments:invalid,
    date:"2027-01-10",memberId:A,works:true});
  assert.equal(attempt.ok,false);
  if(!attempt.ok)assert.match(attempt.message,/Corrige os conflitos/);
});

test("PR102: retirar domingo compensa só em dias já trabalhados, sem inventar turnos",()=>{
  const base=setup();
  const team:TeamRoster={members:(base.certification.team as TeamRoster)
    .members.map(m=>m.id===A?{...m,weeklyDaysOff:undefined}:m)};
  const original=base.assignments.map(a=>
    a.memberId===A&&a.date==="2027-01-04"
      ?{memberId:A,date:"2027-01-04",start:"09:00",end:"12:00"}:a);
  original.push({memberId:A,date:"2027-01-10",start:"14:00",end:"19:00"});
  const certification={...base.certification,team};
  assert.equal(cycleMinutes(original),9600);
  assert.equal(certifySchedule({...certification,
    candidateAssignments:original}).status,"valid");
  const daysBefore=new Set(original.filter(a=>a.memberId===A).map(a=>a.date));
  const result=rebalanceWorkday({assignments:original,certification,
    date:"2027-01-10",memberId:A,works:false});
  assert.equal(result.ok,true,result.ok?"":result.message);
  if(!result.ok)return;
  assert.equal(cycleMinutes(result.assignments),9600);
  const daysAfter=new Set(result.assignments.filter(a=>a.memberId===A)
    .map(a=>a.date));
  assert.deepEqual([...daysAfter].sort(),
    [...daysBefore].filter(d=>d!=="2027-01-10").sort());
  assert.equal(result.changes.some(c=>c.before===null&&c.after!==null),false,
    "não pode nascer um turno novo num dia anteriormente sem trabalho");
  untouchedColleagues(original,result.assignments);
  assert.equal(certifySchedule({...certification,
    candidateAssignments:result.assignments}).status,"valid");
});

test("PR102: redimensionar pela extremidade compensa noutros turnos existentes",()=>{
  const base=setup();
  const original=base.assignments.find(a=>a.memberId===A&&
    a.date==="2027-01-04")!;
  const resized={...original,start:"08:45"};
  const result=rebalanceShiftLength({...base,original,resized});
  assert.equal(result.ok,true,result.ok?"":result.message);
  if(!result.ok)return;
  assert.equal(cycleMinutes(result.assignments),9600);
  assert.ok(result.assignments.some(a=>a.memberId===A&&
    a.date===original.date&&a.start==="08:45"));
  assert.equal(result.changes.some(c=>c.before===null||c.after===null),false);
  assert.ok(result.changes.some(c=>c.date!==original.date));
  untouchedColleagues(base.assignments,result.assignments);
  assert.equal(certifySchedule({...base.certification,
    candidateAssignments:result.assignments}).status,"valid");
});

test("PR102: prolongar a jornada reposiciona automaticamente a pausa V3",()=>{
  const base=setup();
  const original=base.assignments.find(a=>a.memberId===A&&
    a.date==="2027-01-04")!;
  assert.deepEqual(original.mealBreak,{start:"12:00",end:"13:00"});
  const resized={...original,end:"18:15"};
  const result=rebalanceShiftLength({...base,original,resized});
  assert.equal(result.ok,true,result.ok?"":result.message);
  if(!result.ok)return;
  const fixed=result.assignments.find(a=>a.memberId===A&&
    a.date==="2027-01-04")!;
  assert.equal(fixed.end,"18:15");
  assert.ok(fixed.mealBreak!.start>"12:00",
    "a refeição deve ser deslocada para não ultrapassar 5h após a pausa");
  assert.ok(fixed.mealBreak!.end<="13:15");
  assert.equal(cycleMinutes(result.assignments),9600);
  assert.equal(certifySchedule({...base.certification,
    candidateAssignments:result.assignments}).status,"valid");
  untouchedColleagues(base.assignments,result.assignments);
});

test("PR102: redimensionar nunca altera um domingo curto para turno parcial",()=>{
  const base=setup();
  const added=rebalanceWorkday({...base,date:"2027-01-10",memberId:A,
    works:true});
  assert.equal(added.ok,true);
  if(!added.ok)return;
  const original=added.assignments.find(a=>a.memberId===A&&
    a.date==="2027-01-10")!;
  const partial={...original,start:"15:00"};
  const result=rebalanceShiftLength({assignments:added.assignments,
    certification:base.certification,original,resized:partial});
  assert.equal(result.ok,false);
});
