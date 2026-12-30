import {certifySchedule,type CertificationInput,type CertificationIssue} from "./certifySchedule";
import {validateTeamRoster,type TeamMember} from "./team";
import {validateWeeklyOpeningHours,type WeeklyOpeningHours} from "./operatingHours";
import {
  addCivilDays,civilDayOfWeek,enumerateCivilDays,inRange,
  resolvePlanningPeriod,type DateRange,
} from "./schedulePeriods";
import {shortOpeningDays} from "./shortOpenings";
import {validateManualNonWorkExceptions,type ManualNonWorkException} from "./manualNonWorkExceptions";
import {
  mealDayOptions,V3_MAX_CONTINUOUS_WORK_MINUTES,
} from "./mealBreaks";
import {
  assignmentMinutes,clockMinutes,effectiveWorkIntervals,
  validateWorkAssignment,isWithinOpeningHours,type WorkAssignment,
} from "./workAssignments";

/**
 * PR102 experiment: one person's workday presence is an immutable decision
 * for this edit. Rebalance only that person's assignments INSIDE the editable
 * month (normally a complete 28-day block). All colleagues and adjacent
 * months are read-only. Independent certification makes the final decision.
 *
 * The 160h/28d reference is a scheduling objective, not payroll/legal proof.
 * Failing to find a viable solution must never change the user's schedule.
 */
export interface WorkdayRebalanceInput {
  date:string;
  memberId:string;
  works:boolean;
  assignments:readonly WorkAssignment[];
  certification:Omit<CertificationInput,"candidateAssignments">;
  /** User decisions during this editing session; auto-swaps are not locked. */
  lockedWorkdays?:Readonly<Record<string,boolean>>;
}
export interface WorkdayChange {
  date:string;
  before:WorkAssignment|null;
  after:WorkAssignment|null;
}
export interface WorkdayRebalanceSuccess {
  ok:true;
  assignments:WorkAssignment[];
  changes:WorkdayChange[];
  period:DateRange;
  targetMinutes:number;
  beforeMinutes:number;
  afterMinutes:number;
  manualNonWorkExceptions:ManualNonWorkException[];
  periodKind:"28d"|"partial";
}
export type WorkdayRebalanceResult=WorkdayRebalanceSuccess | {
  ok:false;
  message:string;
  issues?:CertificationIssue[];
};

interface Choice {assignment:WorkAssignment|null; minutes:number; cost:number}
interface Node {cost:number;previous:Node|null;choice:Choice|null}
const STEP=15;
const MIN_NORMAL_MINUTES=180;
const MAX_STATES=1000;
const CYCLE_REFERENCE_MINUTES=9600;
const LIMIT_PATTERNS=10;
const same=(a:WorkAssignment|null,b:WorkAssignment|null)=>
  JSON.stringify(a)===JSON.stringify(b);

function workdayPeriod(month:DateRange,date:string):{
  range:DateRange;kind:"28d"|"partial";
}{
  const firstMonday=addCivilDays(month.start,(7-civilDayOfWeek(month.start))%7);
  const cycleEnd=addCivilDays(firstMonday,28);
  if(cycleEnd<=month.endExclusive){
    if(date>=firstMonday && date<cycleEnd)
      return {range:{start:firstMonday,endExclusive:cycleEnd},kind:"28d"};
    if(date<firstMonday)
      return {range:{start:month.start,endExclusive:firstMonday},kind:"partial"};
    return {range:{start:cycleEnd,endExclusive:month.endExclusive},kind:"partial"};
  }
  // 28-day months beginning on non-Monday have no complete civil-week cycle.
  return {range:{start:month.start,endExclusive:month.endExclusive},kind:"partial"};
}

function coversOpening(
  day:string,opening:WeeklyOpeningHours,others:readonly WorkAssignment[],
  candidate:WorkAssignment|null
):boolean {
  const intervals=opening.days[civilDayOfWeek(day)].intervals;
  if(intervals.length===0)return true;
  const pieces=[...others,...(candidate?[candidate]:[])]
    .flatMap(effectiveWorkIntervals).sort((a,b)=>a.start-b.start);
  for(const window of intervals){
    let cursor=clockMinutes(window.start);
    const end=clockMinutes(window.end);
    for(const piece of pieces){
      if(piece.end<=cursor||piece.start>=end)continue;
      if(piece.start>cursor)return false;
      cursor=Math.min(end,Math.max(cursor,piece.end));
      if(cursor>=end)break;
    }
    if(cursor<end)return false;
  }
  return true;
}

function preferredRole(
  member:TeamMember,original:WorkAssignment|null,
  others:readonly WorkAssignment[],functional:boolean
):string|undefined {
  if(!functional)return undefined;
  if(original?.role&&member.qualifiedRoles?.includes(original.role))
    return original.role;
  const roles=member.qualifiedRoles??[];
  // A qualified role with less scheduled coverage is preferred, but this
  // is a SOFT tie-breaker, not a fictional guarantee of 50% presence.
  return [...roles].sort((a,b)=>
    others.filter(s=>s.role===a).length-others.filter(s=>s.role===b).length ||
    a.localeCompare(b))[0];
}

/**
 * Count how much pre-existing unique functional presence a candidate would
 * lose. Functional ratios are SOFT, so this is a quality penalty and never
 * an invented HARD scheduling constraint.
 */
function uniqueRoleSegments(
  original:WorkAssignment|null,others:readonly WorkAssignment[]
):{start:number;end:number}[] {
  if(!original?.role)return [];
  const occupied=others.filter(a=>a.role===original.role)
    .flatMap(effectiveWorkIntervals);
  const segments:{start:number;end:number}[]=[];
  for(const part of effectiveWorkIntervals(original)){
    let begin:number|null=null;
    for(let minute=part.start;minute<part.end;minute++){
      const unique=!occupied.some(p=>p.start<=minute&&minute<p.end);
      if(unique && begin===null)begin=minute;
      if(!unique && begin!==null){
        segments.push({start:begin,end:minute});
        begin=null;
      }
    }
    if(begin!==null)segments.push({start:begin,end:part.end});
  }
  return segments;
}
function lostUniqueRoleMinutes(
  role:string|undefined,candidate:WorkAssignment|null,
  protectedSegments:readonly {start:number;end:number}[]
):number {
  if(protectedSegments.length===0)return 0;
  if(!candidate||candidate.role!==role)
    return protectedSegments.reduce((sum,p)=>sum+p.end-p.start,0);
  const work=effectiveWorkIntervals(candidate);
  let lost=0;
  for(const segment of protectedSegments)
    for(let minute=segment.start;minute<segment.end;minute++)
      if(!work.some(p=>p.start<=minute&&minute<p.end))lost++;
  return lost;
}

function optionsForDay(
  date:string,member:TeamMember,opening:WeeklyOpeningHours,
  original:WorkAssignment|null,others:readonly WorkAssignment[],
  willWork:boolean,policy:"v2"|"v3",functional:boolean,
  isShort:boolean,maxChangeMinutes=Infinity
):Choice[] {
  const roleSegments=uniqueRoleSegments(original,others);
  if(!willWork)return coversOpening(date,opening,others,null)
    ?[{assignment:null,minutes:0,cost:(original?20000:0)+
      lostUniqueRoleMinutes(original?.role,null,roleSegments)*30}]:[];
  const weekday=opening.days[civilDayOfWeek(date)];
  if(weekday.intervals.length===0 ||
    member.fixedDaysOff?.includes(weekday.day))return [];
  const windows=weekday.intervals.map(w=>({
    start:clockMinutes(w.start),end:clockMinutes(w.end),
  }));
  const totalOpen=windows.reduce((sum,w)=>sum+w.end-w.start,0);
  const role=preferredRole(member,original,others,functional);
  if(functional&&!role)return [];
  const roleAdd=(a:WorkAssignment):WorkAssignment=>
    role===undefined?a:{...a,role};
  const baselineMinutes=original?assignmentMinutes(original):0;
  const bestByMinutes=new Map<number,Choice>();
  const minutesToTry=isShort?[totalOpen]:Array.from({
    length:Math.ceil(totalOpen/STEP),
  },(_,index)=>(index+1)*STEP).filter(v=>v>=MIN_NORMAL_MINUTES &&
    v<=totalOpen && (!original ||
      Math.abs(v-baselineMinutes)<=maxChangeMinutes));
  if(original && !minutesToTry.includes(baselineMinutes))
    minutesToTry.push(baselineMinutes);
  const maxContinuous=policy==="v3"?V3_MAX_CONTINUOUS_WORK_MINUTES:undefined;
  for(const minutes of minutesToTry){
    let best:Choice|null=null;
    const raw=mealDayOptions(member.id,date,windows,minutes,isShort,
      maxContinuous);
    if(original && minutes===baselineMinutes)raw.unshift(original);
    for(const candidate of raw){
      const decorated=roleAdd(candidate);
      if(!coversOpening(date,opening,others,decorated))continue;
      const actual=assignmentMinutes(decorated);
      if(actual!==minutes)continue;
      const untouched=original!==null && same(original,decorated);
      const changeCost=untouched?0:
        (original?3000:20000)+
        Math.abs(minutes-baselineMinutes)*4+
        (original?Math.abs(clockMinutes(decorated.start)-
          clockMinutes(original.start)):0)+
        // Avoid producing additional very long days where alternatives exist.
        Math.max(0,minutes-540)*20+
        lostUniqueRoleMinutes(original?.role,decorated,roleSegments)*30;
      const option={assignment:decorated,minutes,cost:changeCost};
      if(!best || option.cost<best.cost ||
        (option.cost===best.cost &&
          (option.assignment!.start<best.assignment!.start ||
            (option.assignment!.start===best.assignment!.start &&
              JSON.stringify(option.assignment)<JSON.stringify(best.assignment)))))
        best=option;
    }
    if(best)bestByMinutes.set(minutes,best);
  }
  return [...bestByMinutes.values()].sort((a,b)=>a.cost-b.cost||
    a.minutes-b.minutes);
}

function solveTotal(options:readonly Choice[][],goal:number):{
  choices:Choice[];cost:number;
}|null{
  let states=new Map<number,Node>([[0,{cost:0,previous:null,choice:null}]]);
  for(const day of options){
    const next=new Map<number,Node>();
    for(const [total,prior] of states)
      for(const choice of day){
        const sum=total+choice.minutes;
        if(sum>goal)continue;
        const cost=prior.cost+choice.cost;
        const current=next.get(sum);
        if(!current||cost<current.cost)
          next.set(sum,{cost,previous:prior,choice});
      }
    if(next.size>MAX_STATES)return null;
    states=next;
    if(states.size===0)return null;
  }
  let node=states.get(goal);
  if(!node)return null;
  const cost=node.cost;
  const choices:Choice[]=[];
  while(node.choice){
    choices.push(node.choice);
    node=node.previous!;
  }
  choices.reverse();
  return {choices,cost};
}
function dayKey(memberId:string,date:string):string {
  return memberId+"|"+date;
}

export function rebalanceWorkday(input:WorkdayRebalanceInput):WorkdayRebalanceResult {
  const {date,memberId,works,assignments}=input;
  let month:ReturnType<typeof resolvePlanningPeriod>;
  try{
    if(input.certification.period.mode!=="monthly")throw Error("monthly required");
    month=resolvePlanningPeriod(input.certification.period);
    if(!inRange(date,month))throw Error("outside month");
  }catch{return {ok:false,message:"Seleciona uma data do mês editável."};}
  const parsedTeam=validateTeamRoster(input.certification.team);
  const parsedHours=validateWeeklyOpeningHours(input.certification.openingHours);
  if(!parsedTeam.valid||!parsedHours.valid)
    return {ok:false,message:"Verifica primeiro a configuração da equipa e do funcionamento."};
  const member=parsedTeam.value.members.find(m=>m.id===memberId&&m.active);
  if(!member)return {ok:false,message:"O colaborador não está ativo nesta equipa."};
  const policy=input.certification.mealBreakPolicy;
  if(policy!=="v2"&&policy!=="v3")
    return {ok:false,message:"Esta edição exige uma proposta com pausas integradas V2 ou V3."};
  const baseline=certifySchedule({...input.certification,
    candidateAssignments:assignments});
  if(baseline.status!=="valid")
    return {ok:false,message:"Corrige os conflitos da proposta antes de recalcular os dias de trabalho.",
      issues:baseline.issues};

  const source=assignments.filter(a=>a.memberId===memberId);
  if(source.some(a=>source.filter(b=>b.date===a.date).length>1))
    return {ok:false,message:"O colaborador tem mais de um turno no mesmo dia."};
  const current=source.find(a=>a.date===date)??null;
  if(Boolean(current)===works)
    return {ok:false,message:"Esse estado já está atribuído ao colaborador."};
  const openingDay=parsedHours.value.days[civilDayOfWeek(date)];
  if(works && openingDay.intervals.length===0)
    return {ok:false,message:"A empresa está encerrada nesse dia. Configura primeiro uma exceção de funcionamento."};
  if(works && member.fixedDaysOff?.includes(openingDay.day))
    return {ok:false,message:"Este dia é um descanso fixo do colaborador e não pode ser atribuído automaticamente."};
  if(!works && !coversOpening(date,parsedHours.value,
      assignments.filter(a=>a.memberId!==memberId&&a.date===date),null))
    return {ok:false,message:"Retirar esta pessoa deixaria o funcionamento sem cobertura. É necessário alterar também outro colaborador; nenhum horário foi modificado."};
  const locked=input.lockedWorkdays??{};
  const scope=workdayPeriod(month,date);
  const range=scope.range;
  const dates=enumerateCivilDays(range);
  const originalByDate=new Map(source.map(s=>[s.date,s]));
  const totalBefore=dates.reduce((sum,d)=>{
    const shift=originalByDate.get(d);
    return sum+(shift?assignmentMinutes(shift):0);
  },0);
  const target=scope.kind==="28d"?CYCLE_REFERENCE_MINUTES:totalBefore;
  const dayOfWeek=civilDayOfWeek(date);
  const weekStart=addCivilDays(date,-dayOfWeek);
  const selectedWeek=dates.filter(day=>day>=weekStart &&
    day<addCivilDays(weekStart,7));
  const alternatives=selectedWeek.filter(otherDate=>{
    if(otherDate===date || locked[dayKey(memberId,otherDate)]!==undefined)
      return false;
    const original=originalByDate.has(otherDate);
    if(original===!works)return false;
    const weekday=parsedHours.value.days[civilDayOfWeek(otherDate)];
    if(!works&&(weekday.intervals.length===0 ||
      member.fixedDaysOff?.includes(weekday.day)))return false;
    return true;
  });
  const workedWeekDates=new Set(source.filter(a=>
    selectedWeek.includes(a.date)).map(a=>a.date));
  const currentDaysOff=7-workedWeekDates.size;
  // Adding a day while the member already has explicit extra rest should
  // consume that allowance instead of needlessly removing another shift.
  const mustSwap=works && member.weeklyDaysOff!==undefined &&
    selectedWeek.length===7 &&
    currentDaysOff<=member.weeklyDaysOff;
  // An explicit manual no-work day is recorded as a limited exception to
  // the exact weekly count, not a global relaxation of the HARD rule.
  // Removing a shift must NEVER silently create a new workday elsewhere.
  // Adding a day may swap an existing workday to respect exact weekly rest.
  const swaps=works && mustSwap?alternatives.slice(0,LIMIT_PATTERNS):[null];
  const existingExceptions=validateManualNonWorkExceptions(
    input.certification.manualNonWorkExceptions,month,assignments);
  if(existingExceptions===null)
    return {ok:false,message:"As exceções manuais existentes são inválidas. Não foi alterado nenhum turno."};
  const nextRaw=existingExceptions.filter(e=>!(e.memberId===memberId&&e.date===date));
  if(!works)nextRaw.push({memberId,date});
  const manualNonWorkExceptions=validateManualNonWorkExceptions(
    nextRaw,month,assignments.filter(a=>!(a.memberId===memberId&&a.date===date)));
  if(manualNonWorkExceptions===null)
    return {ok:false,message:
      "Este dia pertence a uma semana de fronteira ou não pode ser registado como exceção manual. O horário não foi alterado."};
  if(swaps.length===0)
    return {ok:false,message:works
      ?"Não existe outro dia de trabalho substituível nesta semana sem contrariar os descansos definidos."
      :"Não existe um dia livre elegível na mesma semana para compensar a retirada deste turno."};

  const short=shortOpeningDays(parsedHours.value);
  const othersByDate=new Map<string,WorkAssignment[]>();
  for(const entry of assignments){
    if(entry.memberId===memberId)continue;
    const arr=othersByDate.get(entry.date)??[];
    arr.push(entry);othersByDate.set(entry.date,arr);
  }
  const functional=input.certification.functionalCoveragePolicy==="qualified50";
  const fixedStatus=new Map<string,boolean>();
  for(const day of dates){
    if(day===date)fixedStatus.set(day,works);
    else if(locked[dayKey(memberId,day)]!==undefined)
      fixedStatus.set(day,locked[dayKey(memberId,day)]);
  }
  let winner:{assignments:WorkAssignment[];cost:number;changes:WorkdayChange[]}|null=null;
  let firstIssues:CertificationIssue[]|undefined;
  for(const swapDate of swaps){
    const desired=new Map(fixedStatus);
    if(swapDate!==null)desired.set(swapDate,!works);
    const options:Choice[][]=[];
    let impossible=false;
    for(const day of dates){
      const original=originalByDate.get(day)??null;
      const isWorking=desired.get(day)??Boolean(original);
      const choices=optionsForDay(day,member,parsedHours.value,original,
        othersByDate.get(day)??[],isWorking,policy,functional,
        short.has(civilDayOfWeek(day)));
      if(choices.length===0){impossible=true;break;}
      options.push(choices);
    }
    if(impossible)continue;
    const solved=solveTotal(options,target);
    if(!solved)continue;
    const modified=dates.map((day,i)=>solved.choices[i].assignment)
      .filter((shift):shift is WorkAssignment=>shift!==null);
    const untouched=assignments.filter(a=>a.memberId!==memberId ||
      !inRange(a.date,range));
    const proposal=[...untouched,...modified].sort((a,b)=>
      a.date.localeCompare(b.date)||a.memberId.localeCompare(b.memberId));
    const certification=certifySchedule({...input.certification,
      manualNonWorkExceptions,candidateAssignments:proposal});
    if(certification.status!=="valid"){
      firstIssues??=certification.issues;
      continue;
    }
    const changes:WorkdayChange[]=dates.flatMap((day,i)=>{
      const before=originalByDate.get(day)??null;
      const after=solved.choices[i].assignment;
      return same(before,after)?[]:[{date:day,before,after}];
    });
    const candidate={assignments:proposal,cost:solved.cost,changes};
    if(!winner||candidate.cost<winner.cost)
      winner=candidate;
  }
  if(!winner)return {
    ok:false,
    message:!works && firstIssues?.some(i=>i.code==="WEEKLY_DAYS_OFF_MISMATCH")
      ?"A configuração atual exige um número exato de folgas por semana. Retirar este turno sem criar outro dia de trabalho aumentaria as folgas e violaria essa regra. O horário não foi alterado."
      :firstIssues?.length
        ?"A compensação proposta não respeita todas as regras obrigatórias. Nenhum horário foi alterado."
        :!works
          ?"Não há capacidade suficiente nos dias já trabalhados para compensar estas horas sem acrescentar outro turno. Nenhum dia de trabalho foi criado."
          :"Não é possível atingir o objetivo de horas neste período sem alterar outros colaboradores, períodos protegidos ou regras obrigatórias.",
    ...(firstIssues?{issues:firstIssues}:{}),
  };
  return {
    ok:true,assignments:winner.assignments,changes:winner.changes,
    period:range,periodKind:scope.kind,
    targetMinutes:target,beforeMinutes:totalBefore,afterMinutes:target,
    manualNonWorkExceptions,
  };
}

/**
 * Resize ONE existing shift and compensate its changed minutes only across
 * the employee's OTHER EXISTING workdays. Never adds a workday or edits a
 * colleague. A user-resized bar is a fixed decision for this operation.
 */
export interface ShiftLengthRebalanceInput {
  original:WorkAssignment;
  resized:WorkAssignment;
  assignments:readonly WorkAssignment[];
  certification:Omit<CertificationInput,"candidateAssignments">;
}
export function rebalanceShiftLength(
  input:ShiftLengthRebalanceInput,
):WorkdayRebalanceResult {
  const {original,resized,assignments}=input;
  if(original.date!==resized.date ||
    original.memberId!==resized.memberId ||
    !validateWorkAssignment(resized))
    return {ok:false,message:"O redimensionamento tem dados inválidos."};
  let month:ReturnType<typeof resolvePlanningPeriod>;
  try{
    if(input.certification.period.mode!=="monthly")throw Error("monthly");
    month=resolvePlanningPeriod(input.certification.period);
    if(!inRange(original.date,month))throw Error("outside");
  }catch{return {ok:false,message:"O turno não pertence ao mês editável."};}
  const parsedTeam=validateTeamRoster(input.certification.team);
  const parsedHours=validateWeeklyOpeningHours(input.certification.openingHours);
  if(!parsedTeam.valid||!parsedHours.valid)
    return {ok:false,message:"A configuração da equipa ou do funcionamento não é válida."};
  const member=parsedTeam.value.members.find(m=>
    m.id===original.memberId&&m.active);
  if(!member)
    return {ok:false,message:"O colaborador não está ativo."};
  const policy=input.certification.mealBreakPolicy;
  if(policy!=="v2"&&policy!=="v3")
    return {ok:false,message:"Redimensionar turnos exige pausas V2/V3."};
  if(!isWithinOpeningHours(resized,parsedHours.value))
    return {ok:false,message:"A nova entrada ou saída ultrapassa o funcionamento da empresa."};
  if(assignmentMinutes(resized)===assignmentMinutes(original))
    return {ok:false,message:"Este movimento não altera a duração do trabalho."};
  if(!assignments.some(a=>same(a,original)))
    return {ok:false,message:"Este turno já foi alterado. Seleciona a barra atual."};
  const baseline=certifySchedule({...input.certification,
    candidateAssignments:assignments});
  if(baseline.status!=="valid")
    return {ok:false,message:"A proposta atual tem conflitos; corrige-os antes de ajustar a duração.",
      issues:baseline.issues};

  const others=assignments.filter(a=>
    a.memberId!==original.memberId&&a.date===original.date);
  // A change of entry/exit may invalidate the old meal position under V3.
  // Search valid ONE-HOUR embedded meal placements automatically, keeping
  // the user-requested entry/exit fixed. Never split the shift in two.
  const dayWindows=parsedHours.value.days[civilDayOfWeek(original.date)]
    .intervals.map(i=>({start:clockMinutes(i.start),end:clockMinutes(i.end)}));
  const shortDay=shortOpeningDays(parsedHours.value)
    .has(civilDayOfWeek(original.date));
  const possibleResized=mealDayOptions(
    original.memberId,original.date,dayWindows,assignmentMinutes(resized),
    shortDay,policy==="v3"?V3_MAX_CONTINUOUS_WORK_MINUTES:undefined
  ).filter(a=>a.start===resized.start&&a.end===resized.end)
    .map(a=>original.role===undefined?a:{...a,role:original.role})
    .filter(a=>coversOpening(original.date,parsedHours.value,others,a));
  const mealDistance=(a:WorkAssignment)=>
    original.mealBreak&&a.mealBreak
      ?Math.abs(clockMinutes(a.mealBreak.start)-
        clockMinutes(original.mealBreak.start)):0;
  possibleResized.sort((a,b)=>mealDistance(a)-mealDistance(b)||
    JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if(possibleResized.length===0)
    return {ok:false,message:
      "Este redimensionamento não permite uma pausa V3 válida e cobertura contínua. Experimenta 15 minutos no sentido contrário ou ajusta outro turno."};
  // Functional 50% is a SOFT quality objective, never a rejection condition.
  const scope=workdayPeriod(month,original.date);
  const dates=enumerateCivilDays(scope.range);
  const memberAssignments=assignments.filter(a=>a.memberId===original.memberId);
  const byDate=new Map(memberAssignments.map(a=>[a.date,a]));
  const beforeMinutes=dates.reduce((sum,date)=>{
    const a=byDate.get(date);
    return sum+(a?assignmentMinutes(a):0);
  },0);
  const target=scope.kind==="28d"?CYCLE_REFERENCE_MINUTES:beforeMinutes;
  const requiredCompensation=Math.abs(target-(beforeMinutes-
    assignmentMinutes(original)+assignmentMinutes(resized)));
  const short=shortOpeningDays(parsedHours.value);
  const otherByDay=new Map<string,WorkAssignment[]>();
  for(const a of assignments.filter(a=>a.memberId!==original.memberId)){
    const group=otherByDay.get(a.date)??[];
    group.push(a);otherByDay.set(a.date,group);
  }
  const functional=input.certification.functionalCoveragePolicy==="qualified50";
  const choices:Choice[][]=[];
  for(const date of dates){
    const shift=byDate.get(date)??null;
    const colleagues=otherByDay.get(date)??[];
    if(date===original.date){
      choices.push([{assignment:possibleResized[0],
        minutes:assignmentMinutes(resized),cost:0}]);
      continue;
    }
    const variants=optionsForDay(date,member,parsedHours.value,shift,
      colleagues,shift!==null,policy,functional,
      short.has(civilDayOfWeek(date)),requiredCompensation);
    if(variants.length===0)
      return {ok:false,message:"Não existem turnos alternativos válidos nos dias já trabalhados."};
    choices.push(variants);
  }
  const solved=solveTotal(choices,target);
  if(!solved)return {ok:false,message:
    scope.kind==="28d"
      ?"Não foi possível compensar as horas nos turnos já existentes e manter 160h no ciclo; nenhum novo dia foi criado."
      :"O período é parcial e não dispõe de turnos existentes suficientes para compensar a diferença."};
  const dayIndex=dates.indexOf(original.date);
  const untouched=assignments.filter(a=>
    a.memberId!==original.memberId||!inRange(a.date,scope.range));
  let firstIssues:CertificationIssue[]|undefined;
  for(const mealAdjusted of possibleResized){
    const choicesForCandidate=solved.choices.map((choice,index)=>
      index===dayIndex?mealAdjusted:choice.assignment)
      .filter((shift):shift is WorkAssignment=>shift!==null);
    const result=[...untouched,...choicesForCandidate].sort((a,b)=>
      a.date.localeCompare(b.date)||a.memberId.localeCompare(b.memberId));
    const cert=certifySchedule({...input.certification,
      candidateAssignments:result});
    if(cert.status!=="valid"){
      firstIssues??=cert.issues;
      continue;
    }
    const changes:WorkdayChange[]=dates.flatMap((date,index)=>{
      const before=byDate.get(date)??null;
      const after=index===dayIndex?mealAdjusted:solved.choices[index].assignment;
      return same(before,after)?[]:[{date,before,after}];
    });
    return {ok:true,assignments:result,changes,
      period:scope.range,periodKind:scope.kind,
      targetMinutes:target,beforeMinutes,afterMinutes:target,
      manualNonWorkExceptions:validateManualNonWorkExceptions(
        input.certification.manualNonWorkExceptions,month,assignments)??[]};
  }
  return {ok:false,message:
    "Não foi possível redimensionar e reposicionar a pausa sem violar uma regra obrigatória. Os turnos não foram alterados.",
    ...(firstIssues?{issues:firstIssues}:{}),
  };
}
