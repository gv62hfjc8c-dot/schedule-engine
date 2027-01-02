import {useEffect,useState} from "react";
import {
  activateCloudSync,cloudStatus,refreshCloudSync,exportCloudBackup,
  resolveCloudConflict,subscribeCloudStatus,
  type CloudStatus,
} from "./cloudSync";
import {exportLocalBackup} from "./localBackup";

function backupLocal():boolean{
  const result=exportLocalBackup(window.localStorage);
  if(!result.ok){window.alert(result.message);return false;}
  const blob=new Blob([result.fileContent],{type:"application/json;charset=utf-8"});
  const link=document.createElement("a");
  const url=URL.createObjectURL(blob);
  try{
    link.href=url;
    link.download="schedule-engine-antes-sincronizacao-"+new Date().toISOString().slice(0,10)+".json";
    document.body.appendChild(link);
    link.click();
    return true;
  }finally{
    link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
  }
}
function useCloudStatus():CloudStatus{
  const [status,setStatus]=useState(cloudStatus);
  useEffect(()=>subscribeCloudStatus(()=>setStatus({...cloudStatus()})),[]);
  return status;
}
export function CloudSyncBanner(){
  const status=useCloudStatus();
  if(status.mode==="ready"||status.mode==="local_only"||status.mode==="loading")return null;
  return <div className="cloud-banner" role="status">
    <strong>{status.mode==="conflict"?"Conflito de sincronização":
      status.mode==="pending"?"A guardar na cloud":"Sincronização por confirmar"}</strong>
    {" · "}{status.message}
    <a href="/configuracao#cloud-sync">Ver sincronização</a>
  </div>;
}
export function CloudSyncPanel(){
  const status=useCloudStatus();
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState<string|null>(null);
  const [backedUpCloudRevision,setBackedUpCloudRevision]=useState<number|null>(null);
  async function downloadCloudVersion(){
    setBusy(true);setFeedback(null);setBackedUpCloudRevision(null);
    try{
      const latest=await exportCloudBackup();
      if(!latest){setFeedback("Não foi possível descarregar uma revisão cloud.");return;}
      const blob=new Blob([latest.contents],{type:"application/json;charset=utf-8"});
      const url=URL.createObjectURL(blob);
      const link=document.createElement("a");
      try{
        link.href=url;
        link.download="schedule-engine-cloud-rev-"+latest.revision+".json";
        document.body.appendChild(link);
        link.click();
        setBackedUpCloudRevision(latest.revision);
      }finally{
        link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),60_000);
      }
    }catch{setFeedback("Não foi possível obter uma cópia da cloud.");}
    finally{setBusy(false);}
  }
  const action=async (fn:()=>Promise<boolean>,refreshAfter=false)=>{
    if(busy)return;
    setBusy(true);setFeedback(null);
    try {
      const ok=await fn();
      if(ok&&refreshAfter)window.location.reload();
      if(!ok)setFeedback("Não foi concluído. Os dados existentes não foram substituídos.");
    }catch{
      setFeedback("Falha na ligação. O armazenamento local permanece intacto.");
    }finally{setBusy(false);}
  };
  return <section className="surface settings-panel" id="cloud-sync"
    aria-label="Sincronização entre dispositivos">
    <div className="settings-icon" aria-hidden="true">☁</div>
    <div className="settings-copy">
      <p className="surface-kicker">Mac · iPhone · outros dispositivos</p>
      <h2>Sincronização de dados</h2>
      <p>Guarda empresa, equipa, regras e propostas mensais numa cópia
        privada comum. Os horários continuam a ser gerados e certificados
        pelo Schedule Engine neste dispositivo.</p>
      <p className="cloud-state" role="status">
        <strong>{status.mode==="ready"?"Sincronizado":
          status.mode==="pending"?"A enviar alterações":
          status.mode==="conflict"?"Decisão necessária":
          status.mode==="local_only"?"Por ativar":
          status.mode==="loading"?"A verificar":
          status.mode==="unauthorized"?"Sessão expirada":
          "Não disponível"}</strong>
        {" — "}{status.message}
        {status.revision!==null&&" (revisão "+status.revision+")"}
      </p>
      <div className="company-actions cloud-actions">
        {status.mode==="local_only"&&
          <button type="button" className="button button-primary"
            disabled={busy} onClick={()=>{
              if(!window.confirm(
                "Enviar a configuração e as propostas deste dispositivo para a cloud privada? Confirma que guardaste uma cópia JSON local."))return;
              void action(activateCloudSync);
            }}>
            Iniciar sincronização
          </button>}
        {status.mode==="ready"&&
          <button type="button" className="button button-primary"
            disabled={busy} onClick={()=>void action(refreshCloudSync,true)}>
            Verificar alterações de outros dispositivos
          </button>}
        {(status.mode==="offline"||status.mode==="unauthorized"||
          status.mode==="error")&&
          <button type="button" className="button button-primary"
            disabled={busy} onClick={()=>void action(refreshCloudSync,true)}>
            Tentar ligação novamente
          </button>}
        {status.mode==="conflict"&&<>
          <button type="button" className="button button-secondary"
            disabled={busy} onClick={()=>void downloadCloudVersion()}>
            Descarregar backup da cloud
          </button>
          <button type="button" className="button button-primary"
            disabled={busy} onClick={()=>{
              if(!backupLocal())return;
              if(!window.confirm(
                "Foi solicitada uma cópia local JSON. IMPORTANTE: continuar substituirá os dados deste dispositivo pela versão da cloud. Confirma que preservaste o ficheiro antes de continuar."))return;
              void action(()=>resolveCloudConflict("keep_cloud"),true);
            }}>
            Recuperar dados da cloud
          </button>
          <button type="button" className="button button-secondary"
            disabled={busy||backedUpCloudRevision===null} onClick={()=>{
              if(!window.confirm(
                "ATENÇÃO: esta ação substitui a revisão "+backedUpCloudRevision+
                " da cloud pelos dados deste dispositivo. Confirma que guardaste a cópia cloud descarregada e que pretendes esta substituição."))return;
              void action(()=>resolveCloudConflict("keep_local",
                backedUpCloudRevision??undefined),true);
            }}>
            Substituir cloud pelos dados locais
          </button>
        </>}
      </div>
      {busy&&<p role="status">A verificar e a guardar a revisão...</p>}
      {feedback&&<p className="form-error" role="alert">{feedback}</p>}
      <p className="local-storage-note">A primeira transferência deve começar
        no dispositivo que já tem a configuração completa. Noutro dispositivo
        sem dados locais, o horário é recuperado automaticamente ao abrir
        a aplicação. Divergências nunca são substituídas em silêncio.</p>
    </div>
  </section>;
}
