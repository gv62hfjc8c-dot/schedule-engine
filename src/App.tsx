import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CalendarScheduler } from "./CalendarScheduler";
import { knownFoundationPath, pageForPath } from "./routes";
import { TeamEditor } from "./TeamEditor";
import { loadTeamDraftFromBrowser } from "./teamDraftRepository";
import { countActiveMembers } from "./team";
import {loadCompanyDraftFromBrowser,saveCompanyDraftToBrowser} from "./companyDraftRepository";
import {loadPlanningStartFromBrowser,savePlanningStartToBrowser} from "./planningStartRepository";
import {exportLocalBackup,restoreLocalBackup} from "./localBackup";
import {disconnectCloudAfterBackupRestore} from "./cloudSync";
import {CloudSyncPanel,CloudSyncBanner} from "./CloudSyncPanel";
import {
  WEEKDAYS as OPERATING_WEEKDAYS,suggestedWeeklyOpeningHours,type Weekday,
} from "./operatingHours";
import {
  loadOpeningHoursDraftFromBrowser,saveOpeningHoursDraftToBrowser,
} from "./openingHoursDraftRepository";

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? "brand brand-compact" : "brand"}>
      <span className="brand-mark" aria-hidden="true">SE</span>
      <span>Schedule Engine</span>
    </div>
  );
}

function WelcomePage() {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [signInError, setSignInError] = useState(false);

  function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // No authentication provider is connected yet. Never simulate a session,
    // store passwords or navigate to a protected screen on submission.
    setSignInError(true);
  }

  return (
    <main className="entry-page">
      <section className="entry-card" aria-label="Schedule Engine">
        <div className="entry-intro">
          <Brand />
          <div className="entry-copy">
            <p className="eyebrow">Planeamento de equipas</p>
            <h1>Horários claros.<br />Decisões com confiança.</h1>
            <p className="intro-description">
              Organiza os horários da tua equipa e acompanha o planeamento
              num único espaço, simples e intuitivo.
            </p>
          </div>
          <div className="entry-benefits">
            <p><span className="teal-dot" aria-hidden="true" /> Calendário organizado</p>
            <p><span className="teal-dot" aria-hidden="true" /> Planeamento de equipas</p>
            <p><span className="teal-dot" aria-hidden="true" /> Informação clara e acessível</p>
          </div>
        </div>

        <div className="entry-access">
          <div className="access-content">
            <p className="eyebrow">Acesso à conta</p>
            <h2>Bem-vindo de volta</h2>
            <p className="access-description">
              Inicia sessão para continuares a gerir os horários da tua equipa.
            </p>
            <form className="login-fields" onSubmit={handleSignIn}>
              <label htmlFor="login-email">Email</label>
              <input id="login-email" name="email" type="email"
                placeholder="nome@empresa.pt" autoComplete="username"
                required onChange={() => setSignInError(false)} />
              <label htmlFor="login-password">Palavra-passe</label>
              <div className="password-input">
                <input id="login-password" name="password"
                  type={passwordVisible ? "text" : "password"}
                  placeholder="Introduz a tua palavra-passe"
                  autoComplete="current-password" required
                  onChange={() => setSignInError(false)} />
                <button type="button" className="password-toggle"
                  onClick={() => setPasswordVisible(visible => !visible)}
                  aria-label={passwordVisible ? "Ocultar palavra-passe" : "Mostrar palavra-passe"}
                  aria-controls="login-password">
                  {passwordVisible ? "Ocultar" : "Mostrar"}
                </button>
              </div>
              {signInError && (
                <p className="form-error" role="alert">
                  Não é possível iniciar sessão de momento.
                </p>
              )}
              <button type="submit" className="button button-primary">
                Entrar no Schedule Engine
              </button>
            </form>
          </div>
        </div>
      </section>
    </main>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const page = pageForPath(window.location.pathname);
  return (
    <div className="workspace-page">
      <header className="workspace-header">
        <div className="workspace-header-inner">
          <a className="brand-link" href="/" aria-label="Schedule Engine — início">
            <Brand compact />
          </a>
          <nav className="workspace-nav" aria-label="Navegação principal">
            <a href="/horarios" aria-current={page === "calendar" ? "page" : undefined}>Calendário</a>
            <a href="/configuracao" aria-current={page === "settings" ? "page" : undefined}>Configuração</a>
            <a href="/" className="home-link">Início</a>
          </nav>
        </div>
      </header>
      <main className="workspace-main"><CloudSyncBanner/>{children}</main>
    </div>
  );
}

function CalendarPage() {
  return (
    <Shell>
      <CalendarScheduler />
    </Shell>
  );
}

/**
 * Landing screen for the future guided setup. It presents only lasting,
 * user-facing content. No steps are marked complete or simulated.
 */
function InitialSetupPage() {
  const [initial] = useState(loadCompanyDraftFromBrowser);
  const [name, setName] = useState(initial.company?.name ?? "");
  const [savedName, setSavedName] = useState(initial.company?.name ?? "");
  const [initialStart] = useState(loadPlanningStartFromBrowser);
  const [startDate,setStartDate] = useState(initialStart.status==="loaded"?initialStart.date:"");
  const [startFeedback,setStartFeedback] = useState<string|null>(null);
  const [feedback, setFeedback] = useState<{
    type:"error"|"success";message:string
  } | null>(() => initial.status==="unavailable"
    ? {type:"error",message:"Não é possível aceder ao armazenamento deste dispositivo."}
    : initial.status==="invalid"
      ? {type:"error",message:"Não foi possível recuperar os dados da empresa. Podes introduzi-los novamente."}
      : null);

  function handleCompanySave(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result=saveCompanyDraftToBrowser({name});
    if (!result.ok) {
      setFeedback({type:"error",message:result.message});
      return;
    }
    setName(result.company.name);
    setSavedName(result.company.name);
    setFeedback({type:"success",message:"Os dados da empresa foram guardados neste dispositivo."});
  }

  function handleStartSave(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result=savePlanningStartToBrowser(startDate);
    setStartFeedback(result.ok
      ?"Data de início guardada. Os dias anteriores não são considerados folgas ou horas a zero."
      :result.message);
  }

  return (
    <Shell>
      <header className="page-heading">
        <div>
          <p className="eyebrow">Configuração inicial</p>
          <h1>Dados da empresa</h1>
          <p>Começa por identificar a organização cujos horários vais gerir.</p>
        </div>
      </header>
      <section className="surface settings-panel" aria-label="Dados da empresa">
        <div className="settings-icon" aria-hidden="true">◷</div>
        <div className="settings-copy">
          <p className="surface-kicker">A tua organização</p>
          <h2>{savedName ? "Identificação da empresa" : "Como se chama a tua empresa?"}</h2>
          <p>O nome será utilizado para identificar a organização no Schedule Engine.</p>
          <form className="company-form" onSubmit={handleCompanySave}>
            <label htmlFor="company-name">Nome da empresa <span aria-hidden="true">*</span></label>
            <input id="company-name" name="companyName" type="text"
              autoComplete="organization" maxLength={120} minLength={2}
              value={name} onChange={event => {
                setName(event.target.value);
                setFeedback(null);
              }} placeholder="Nome da empresa" required />
            <p className="company-field-help">Utiliza o nome pelo qual identificas a tua organização.</p>
            {feedback && (
              <p className={feedback.type==="error" ? "form-error" : "form-success"}
                role={feedback.type==="error" ? "alert" : "status"}>
                {feedback.message}
              </p>
            )}
            {savedName && (
              <a className="text-link" href="/configuracao/funcionamento">
                Definir dias e horários de funcionamento <span aria-hidden="true">→</span>
              </a>
            )}
            <div className="company-actions">
              <button className="button button-primary company-save" type="submit">
                Guardar dados da empresa
              </button>
              <a className="text-link" href="/configuracao">Voltar à configuração</a>
            </div>
          </form>
          <form className="company-form" onSubmit={handleStartSave}>
            <h2>Início do planeamento</h2>
            <p>Define esta data apenas quando começarem a utilizar o Schedule Engine sem histórico anterior. Não transforma dias anteriores em folgas.</p>
            <label htmlFor="planning-start-date">Primeiro dia gerido pelo motor</label>
            <input id="planning-start-date" type="date" required
              value={startDate} onChange={event=>{
                setStartDate(event.target.value);setStartFeedback(null);
              }}/>
            {startFeedback && <p role="status">{startFeedback}</p>}
            <div className="company-actions">
              <button className="button button-primary" type="submit">Guardar início do planeamento</button>
            </div>
          </form>
          <p className="local-storage-note">
            Estes dados ficam guardados apenas neste dispositivo.
          </p>
        </div>
      </section>
    </Shell>
  );
}

interface DayEditor {
  day:Weekday;
  open:boolean;
  start:string;
  end:string;
}

function OperatingHoursPage() {
  const [initial] = useState(loadOpeningHoursDraftFromBrowser);
  const [days,setDays] = useState<DayEditor[]>(() => {
    const week=initial.status==="loaded" ? initial.value : suggestedWeeklyOpeningHours();
    return week.days.map(d=>({
      day:d.day,
      open:d.intervals.length>0,
      start:d.intervals[0]?.start??"09:00",
      end:d.intervals[0]?.end??"18:00",
    }));
  });
  const [saved,setSaved] = useState(initial.status==="loaded");
  const [showSuggestion,setShowSuggestion] = useState(initial.status==="empty");
  const [feedback,setFeedback] = useState<{
    type:"error"|"success";message:string;
  } | null>(() => initial.status==="unavailable"
    ? {type:"error",message:"Não é possível consultar os horários guardados neste dispositivo."}
    : initial.status==="invalid"
      ? {type:"error",message:"Não foi possível recuperar os horários anteriores. Confirma os valores antes de guardar."}
      : null);

  function updateDay(day:Weekday,change:Partial<DayEditor>) {
    setDays(current=>current.map(item=>
      item.day===day ? {...item,...change} : item
    ));
    setSaved(false);
    setShowSuggestion(false);
    setFeedback(null);
  }

  function handleSave(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const weeklyHours={
      days:days.map(d=>({
        day:d.day,
        intervals:d.open?[{start:d.start,end:d.end}]:[],
      })),
    };
    const result=saveOpeningHoursDraftToBrowser(weeklyHours);
    if(!result.ok){
      setFeedback({type:"error",message:result.message});
      setSaved(false);
      return;
    }
    setSaved(true);
    setShowSuggestion(false);
    setFeedback({type:"success",message:"Os horários de funcionamento foram guardados neste dispositivo."});
  }

  return (
    <Shell>
      <header className="page-heading">
        <div>
          <p className="eyebrow">Configuração da empresa</p>
          <h1>Horário de funcionamento</h1>
          <p>Escolhe os dias em que a empresa funciona e as horas de abertura e encerramento.</p>
        </div>
      </header>
      <section className="surface opening-panel" aria-label="Funcionamento semanal">
        <div className="opening-header">
          <div>
            <p className="surface-kicker">Semana habitual</p>
            <h2>Dias e horários</h2>
          </div>
          <span className="detail-state">{saved ? "Horários guardados" : "Alterações por guardar"}</span>
        </div>
        <p className="opening-description">
          Os horários repetem-se semanalmente. Os dias encerrados não têm período de abertura.
        </p>
        {showSuggestion && (
          <p className="opening-suggestion">
            Apresentamos um horário inicial sugerido. Confirma os dias e as horas antes de guardar.
          </p>
        )}
        <form onSubmit={handleSave} className="opening-form">
          <div className="opening-days">
            {OPERATING_WEEKDAYS.map(weekday=>{
              const item=days.find(d=>d.day===weekday.id)!;
              return (
                <div className="opening-day" role="group"
                  aria-label={weekday.label} key={weekday.id}>
                  <label className="opening-toggle">
                    <input type="checkbox" checked={item.open}
                      onChange={event=>updateDay(weekday.id,{open:event.target.checked})}/>
                    <span>{weekday.label}</span>
                  </label>
                  {item.open
                    ? <div className="opening-times">
                        <label htmlFor={"from-"+weekday.id}>
                          Abertura
                          <input id={"from-"+weekday.id} type="time" step={60}
                            value={item.start} required
                            onChange={event=>updateDay(weekday.id,{start:event.target.value})}/>
                        </label>
                        <label htmlFor={"to-"+weekday.id}>
                          Encerramento
                          <input id={"to-"+weekday.id} type="time" step={60}
                            value={item.end} required
                            onChange={event=>updateDay(weekday.id,{end:event.target.value})}/>
                        </label>
                      </div>
                    : <span className="opening-closed">Encerrado</span>}
                </div>
              );
            })}
          </div>
          {feedback && (
            <p className={feedback.type==="error" ? "form-error" : "form-success"}
              role={feedback.type==="error" ? "alert" : "status"}>
              {feedback.message}
            </p>
          )}
          {saved && (
            <a className="text-link" href="/configuracao/equipa">
              Organizar equipa <span aria-hidden="true">→</span>
            </a>
          )}
          <div className="opening-actions">
            <button className="button button-primary opening-save" type="submit">
              Guardar funcionamento
            </button>
            <a className="text-link" href="/configuracao">Ver configuração</a>
          </div>
        </form>
        <p className="local-storage-note">Estes dados ficam guardados apenas neste dispositivo.</p>
      </section>
    </Shell>
  );
}

function TeamPage() {
  return (
    <Shell>
      <header className="page-heading">
        <div>
          <p className="eyebrow">Configuração da empresa</p>
          <h1>Gestão da equipa</h1>
          <p>Adiciona colaboradores e mantém atualizada a lista da tua equipa.</p>
        </div>
      </header>
      <TeamEditor />
    </Shell>
  );
}

function SettingsPage() {
  const [companyDraft] = useState(loadCompanyDraftFromBrowser);
  const [openingDraft] = useState(loadOpeningHoursDraftFromBrowser);
  const [teamDraft] = useState(loadTeamDraftFromBrowser);
  const [planningStart] = useState(loadPlanningStartFromBrowser);
  const [backupMessage,setBackupMessage]=useState<string|null>(null);

  function downloadBackup(){
    const result=exportLocalBackup(window.localStorage);
    if(!result.ok){setBackupMessage(result.message);return;}
    const blob=new Blob([result.fileContent],{type:"application/json;charset=utf-8"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;
    a.download="schedule-engine-backup-"+new Date().toISOString().slice(0,10)+".json";
    document.body.appendChild(a);
    try{a.click();}finally{
      a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
    }
    setBackupMessage("Cópia solicitada. Guarda o JSON em local privado; contém nomes e horários.");
  }
  async function importBackup(file:File){
    if(!window.confirm("Restaurar esta cópia substitui a configuração e TODAS as propostas locais deste navegador. Continuar?"))return;
    try{
      const raw=await file.text();
      const result=restoreLocalBackup(window.localStorage,raw);
      if(!result.ok){setBackupMessage(result.message);return;}
      disconnectCloudAfterBackupRestore();
      window.location.reload();
    }catch{setBackupMessage("Não foi possível ler o ficheiro JSON.");}
  }

  return (
    <Shell>
      <header className="page-heading">
        <div>
          <p className="eyebrow">Organização</p>
          <h1>Configuração</h1>
          <p>Consulta e gere as definições utilizadas no planeamento.</p>
        </div>
      </header>
      <div className="settings-stack">
        <section className="surface settings-panel" aria-label="Dados da empresa">
          <div className="settings-icon" aria-hidden="true">◷</div>
          <div className="settings-copy">
            <p className="surface-kicker">Identificação</p>
            <h2>{companyDraft.status==="loaded" ? companyDraft.company.name : "Dados da empresa"}</h2>
            <p>{companyDraft.status==="loaded"
              ? "Identificação guardada neste dispositivo."
              : "Adiciona o nome da tua organização."}</p>
            <p>{planningStart.status==="loaded"
              ? "Início do planeamento: "+planningStart.date
              : "Início do planeamento ainda não definido."}</p>
            <a className="text-link" href="/configuracao/inicial">
              {companyDraft.status==="loaded" ? "Editar dados da empresa" : "Adicionar dados da empresa"}
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </section>
        <section className="surface settings-panel" aria-label="Funcionamento da empresa">
          <div className="settings-icon" aria-hidden="true">◷</div>
          <div className="settings-copy">
            <p className="surface-kicker">Operação</p>
            <h2>Funcionamento da empresa</h2>
            <p>Configura os dias e os intervalos de abertura da organização.</p>
            <div className="settings-empty">
              <span className="neutral-dot" aria-hidden="true" />
              {openingDraft.status==="loaded"
                ? "Funcionamento guardado: " +
                  openingDraft.value.days.filter(day=>day.intervals.length>0).length +
                  " dias por semana."
                : openingDraft.status==="empty"
                  ? "Ainda não existem horários de funcionamento guardados."
                  : "Não foi possível consultar os horários guardados."}
            </div>
            <a className="text-link" href="/configuracao/funcionamento">
              {openingDraft.status==="loaded" ? "Editar funcionamento" : "Definir funcionamento"}
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </section>
        <section className="surface settings-panel" aria-label="Equipa">
          <div className="settings-icon" aria-hidden="true">◷</div>
          <div className="settings-copy">
            <p className="surface-kicker">Pessoas</p>
            <h2>Equipa</h2>
            <p>Adiciona colaboradores e identifica quem está ativo no planeamento.</p>
            <div className="settings-empty">
              <span className="neutral-dot" aria-hidden="true" />
              {teamDraft.status==="loaded"
                ? countActiveMembers(teamDraft.value)+" ativos de "+
                  teamDraft.value.members.length+" colaboradores registados."
                : teamDraft.status==="empty"
                  ? "Ainda não existem colaboradores registados."
                  : "Não foi possível consultar os colaboradores guardados."}
            </div>
            <a className="text-link" href="/configuracao/equipa">
              {teamDraft.status==="loaded" ? "Gerir equipa" : "Adicionar colaboradores"}
              <span aria-hidden="true">→</span>
            </a>
          </div>
        </section>
        <CloudSyncPanel/>
        <section className="surface settings-panel" aria-label="Cópia de segurança">
          <div className="settings-icon" aria-hidden="true">◷</div>
          <div className="settings-copy">
            <p className="surface-kicker">Proteção dos dados</p>
            <h2>Cópia de segurança local</h2>
            <p>Exporta empresa, equipa, funcionamento, início do planeamento e propostas mensais. O ficheiro contém dados pessoais; guarda-o num local privado. Não é uma sincronização com a cloud.</p>
            <div className="company-actions">
              <button type="button" className="button button-primary" onClick={downloadBackup}>Exportar backup JSON</button>
              <label className="button">Restaurar backup JSON
                <input type="file" accept=".json,application/json"
                  style={{display:"none"}} onChange={event=>{
                    const file=event.target.files?.[0];
                    if(file)void importBackup(file);
                    event.target.value="";
                  }}/>
              </label>
            </div>
            {backupMessage&&<p role="status">{backupMessage}</p>}
          </div>
        </section>
      </div>
    </Shell>
  );
}

export default function App() {
  const path = window.location.pathname;
  useEffect(() => {
    if (!knownFoundationPath(path)) window.history.replaceState(null, "", "/");
  }, [path]);
  const page = pageForPath(path);
  if (page === "calendar") return <CalendarPage />;
  if (page === "settings") return <SettingsPage />;
  if (page === "setup") return <InitialSetupPage />;
  if (page === "operatingHours") return <OperatingHoursPage />;
  if (page === "team") return <TeamPage />;
  return <WelcomePage />;
}
