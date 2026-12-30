import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const calendarScheduler = readFileSync(new URL("../src/CalendarScheduler.tsx", import.meta.url), "utf8");
const teamEditor = readFileSync(new URL("../src/TeamEditor.tsx", import.meta.url), "utf8");

test("A interface não apresenta linguagem de desenvolvimento", () => {
  for (const forbidden of [
    "Fundação V2", "Base visual", "Fechar demonstração",
    "Abrir demonstração", "Explorar a nova base",
    "Primeiro conceito", "Próxima etapa",
    "Ainda não implementado", "Não introduzas credenciais reais",
  ]) {
    assert.equal(app.includes(forbidden), false,
      "Texto interno não pode aparecer na interface: " + forbidden);
  }
});

test("A autenticação não simula uma sessão nem armazena credenciais", () => {
  assert.match(app, /onSubmit=\{handleSignIn\}/);
  assert.match(app, /event\.preventDefault\(\)/);
  assert.match(app, /setSignInError\(true\)/);
  // Check ONLY the login component: configuration now offers explicit local backup.
  const login=app.slice(app.indexOf("function WelcomePage()"),
    app.indexOf("function Shell("));
  assert.equal(login.includes("localStorage"), false);
  assert.equal(login.includes("sessionStorage"), false);
  assert.equal(login.includes("document.cookie"), false);
  assert.equal(login.includes("fetch("), false);
});

test("Layout adapta-se a desktop, tablet e telemóvel sem largura fixa da página", () => {
  assert.match(styles, /grid-template-columns:\s*minmax\(0,\s*1\.08fr\)/);
  assert.match(styles, /@media\s*\(max-width:\s*1020px\)/);
  assert.match(styles, /@media\s*\(max-width:\s*880px\)/);
  assert.match(styles, /@media\s*\(max-width:\s*620px\)/);
  assert.match(styles, /@media\s*\(max-width:\s*460px\)/);
  assert.match(styles, /grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(styles, /min-width:\s*320px/);
  assert.match(styles, /prefers-reduced-motion:\s*reduce/);
});

test("A interface distingue ausência de horário e folga", () => {
  assert.match(calendarScheduler, /sem turnos registados não corresponde automaticamente a uma folga/);
});

test("O calendário mostra geração real, certificação e guarda sem validação manual", () => {
  assert.match(app, /<CalendarScheduler\s*\/>/);
  assert.match(calendarScheduler, /Gerar horário/);
  assert.match(calendarScheduler, /Guardar proposta/);
  assert.match(calendarScheduler, /generateSchedule\(/);
  assert.match(calendarScheduler, /saveMonthlyDraftToBrowser\(/);
  assert.match(calendarScheduler, /certificationForSaved\(/);
  assert.doesNotMatch(calendarScheduler, /Validar horário/);
  assert.match(calendarScheduler, /calendar-assignment-count/);
  assert.match(calendarScheduler, /day-work-item/);
});

test("O calendário gera automaticamente, sem seletor de intervalos de entradas",()=>{
  assert.doesNotMatch(calendarScheduler,/schedule-start-spacing/);
  assert.doesNotMatch(calendarScheduler,/startSpacingMinutes/);
  assert.doesNotMatch(calendarScheduler,/30 em 30 minutos/);
  assert.doesNotMatch(calendarScheduler,/60 em 60 minutos/);
  assert.match(calendarScheduler,/O motor distribui automaticamente os turnos/);
  assert.match(calendarScheduler,/generateSchedule\(\{/);
});


test("Folgas semanais e rotação opcional configuram-se na mesma página Equipa",()=>{
  assert.match(teamEditor,/id="team-weekly-days-off"/);
  assert.match(teamEditor,/name="weeklyDaysOff"/);
  assert.match(teamEditor,/Por definir \(sem regra adicional\)/);
  assert.match(teamEditor,/id="team-fixed-rest"/);
  assert.match(teamEditor,/name="fixedRest"/);
  assert.match(teamEditor,/id="team-weekend-rotation"/);
  assert.match(teamEditor,/name="weekendRotation"/);
  assert.match(teamEditor,/team-weekend-weekday-rest/);
  assert.doesNotMatch(teamEditor,/type="date"/);
  assert.doesNotMatch(calendarScheduler,/Adicionar folga/);
  assert.match(calendarScheduler,
    /sem turnos registados não corresponde automaticamente a uma folga/);
});

test("O calendário pode filtrar por colaborador sem alterar geração ou gravação",()=>{
  assert.match(calendarScheduler,/id="schedule-member-filter"/);
  assert.match(calendarScheduler,/Ver horário de/);
  assert.match(calendarScheduler,/Toda a equipa/);
  assert.match(calendarScheduler,/calendarScheduleView\(data,selectedMemberId\)/);
  assert.match(calendarScheduler,/calendar-member-shifts/);
  assert.match(calendarScheduler,/calendar-member-empty/);
  assert.match(calendarScheduler,/selectedMemberId=\{selectedMemberId\}/);
  assert.match(calendarScheduler,/onSelectMember=\{setSelectedMemberId\}/);
  assert.match(calendarScheduler,/selectedMemberId!==null && data.length>0/);
  assert.match(calendarScheduler,/view\.totalMinutes/);
  assert.match(calendarScheduler,/view\.workingDays/);
  assert.match(calendarScheduler,/O filtro mostra apenas este colaborador/);
  // Both certification and persistence must still receive ALL assignments.
  assert.match(calendarScheduler,/year,month,candidates,revision/);
  assert.match(calendarScheduler,/certificationForSaved\(currentSources,year,month,\s*candidates,\[\],preview\?"v3":savedPolicy\?\?"v2",hoursPolicy,activeFunctionalPolicy,\s*manualEdit\?\.manualNonWorkExceptions\?\?\(preview\?\[\]:savedNonWorkExceptions\)\)/);
  assert.match(calendarScheduler,/hoursPolicy:"rolling28"/);
  assert.match(calendarScheduler,/calculateRolling28Day\(/);
  assert.match(calendarScheduler,/manualEdit\?\.assignments\?\?preview\?\.candidateAssignments/);
  assert.match(calendarScheduler,/moveTimelineAssignment\(/);
  assert.match(calendarScheduler,/undoTimelineEdit\(/);
  assert.match(calendarScheduler,/currentReport\.status==="invalid"/);
  assert.doesNotMatch(calendarScheduler,/saveMonthlyDraftToBrowser\(\s*year,month,view/);
});


test("Um único turno contém a pausa, sem criar dois turnos de trabalho",()=>{
  assert.match(calendarScheduler,/mealBreakPolicy:"v3"/);
  assert.match(calendarScheduler,/year,month,candidates,revision/);
  assert.match(calendarScheduler,/undefined,preview\?"v3":savedPolicy\?\?"v2"/);
  assert.match(calendarScheduler,/item\.assignment\.mealBreak/);
  assert.match(calendarScheduler,/Turno \{item\.assignment\.start\}/);
  assert.match(calendarScheduler,/h de trabalho efetivo/);
  assert.match(calendarScheduler,/Pausa para refeição/);
  assert.match(calendarScheduler,/gapStart/);
  assert.doesNotMatch(calendarScheduler,/name="mealDuration"/);
});

test("O equilíbrio diário é interno e não aumenta a configuração empresarial",()=>{
  assert.doesNotMatch(app,/opening-staffing-enabled/);
  assert.doesNotMatch(app,/opening-staffing-percent/);
  assert.doesNotMatch(app,/dailyStaffingTargetPercent/);
  assert.doesNotMatch(calendarScheduler,/schedule-staffing-overview/);
  assert.match(calendarScheduler,/schedule-rotation-staffing-summary/);
  assert.match(calendarScheduler,/referência interna, não obrigatória/);
  assert.match(calendarScheduler,/staffingReport\.daysBelowTarget/);
});

test("Exportação de diagnóstico fica no calendário e nunca altera a proposta",()=>{
  assert.match(calendarScheduler,/Exportar diagnóstico/);
  assert.match(calendarScheduler,/onClick=\{exportDiagnostic\}/);
  assert.match(calendarScheduler,/buildScheduleDiagnostic\(/);
  assert.match(calendarScheduler,/diagnosticFileName\(year,month\)/);
  assert.match(calendarScheduler,/URL\.createObjectURL\(blob\)/);
  assert.match(calendarScheduler,/link\.download=/);
  assert.match(calendarScheduler,/const currentSources=loadSources\(year,month\)/);
  assert.match(calendarScheduler,/generationInputSnapshot:/);
  assert.match(calendarScheduler,/Inclui nomes e horários/);
  assert.doesNotMatch(app,/exportDiagnostic/);
});


test("PR94: ficha da equipa distingue capacidade de função de posto escalado",()=>{
  assert.match(teamEditor,/className="team-role-catalog"/);
  assert.match(teamEditor,/id="team-new-role"/);
  assert.match(teamEditor,/addOperationalRole/);
  assert.match(teamEditor,/removeOperationalRole/);
  assert.match(teamEditor,/className="team-qualified-roles"/);
  assert.match(teamEditor,/name="qualifiedRoles"/);
  assert.match(teamEditor,/type="checkbox"/);
  assert.match(teamEditor,/Funções: \{roleDescription\(member\.qualifiedRoles,roleCatalog\)\}/);
  assert.match(teamEditor,/sem presumir competências/);
  assert.match(teamEditor,/apenas um posto durante cada turno/);
  assert.match(teamEditor,/setSelectedRoles\(\[\.\.\.\(member\.qualifiedRoles\?\?\[\]\)\]\)/); 
});


test("PR94: o mês mostra os 50% como objetivo SOFT e não como cobertura HARD",()=>{
  assert.match(calendarScheduler,/import \{analyzeFunctionalCapacity\}/);
  assert.match(calendarScheduler,/minimumPercent:50/);
  assert.match(calendarScheduler,/Distância à meta no mês completo/);
  assert.match(calendarScheduler,/Horas-pessoa da meta teórica/);
  assert.match(calendarScheduler,/Horas efetivas escaladas na abertura/);
  assert.match(calendarScheduler,/Diferença mínima para atingir a meta/);
  assert.match(calendarScheduler,/Diferença com os dias atuais/);
  assert.match(calendarScheduler,/simultaneousDeficitMinutes/);
  assert.match(calendarScheduler,/observedRoleGapMinutes/);
  assert.match(calendarScheduler,/não torna o horário inválido/);
  assert.match(calendarScheduler,/não significa falta obrigatória/);
  assert.match(calendarScheduler,/activeFunctionalPolicy==="qualified50"/);
});


test("PR94: zero pessoas numa função aparece como prioridade SOFT mensal",()=>{
  assert.match(calendarScheduler,/capacityAnalysis\.emptyRoleMinutes/);
  assert.match(calendarScheduler,/role\.emptyMinutes/);
  assert.match(calendarScheduler,/Dias com alguma função sem ninguém/);
  assert.match(calendarScheduler,/sem qualquer\s+colaborador efetivamente ao serviço/);
  assert.match(calendarScheduler,/não um novo erro HARD/);
});
