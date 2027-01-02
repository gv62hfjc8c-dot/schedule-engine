import {
  exportLocalBackup,isValidLocalBackup,restoreLocalBackup,
  type LocalBackup,
} from "./localBackup";
import {decideSync,type SyncBase} from "./cloudSyncCore";
import {LOCAL_DRAFT_SAVED_EVENT} from "./cloudSyncEvents";

/** Does NOT contain personal data, only the last acknowledged cloud revision
 * and a SHA-256 digest of the local keys/values at that revision. */
const META_KEY="schedule-engine:v2:cloud-sync:base:v1";
const EVENT="schedule-engine:cloud-sync";
export type CloudMode="loading"|"ready"|"pending"|"local_only"|"conflict"|
  "offline"|"error"|"unauthorized";
export interface CloudStatus {
  mode:CloudMode;
  revision:number|null;
  message:string;
}
interface RemoteResponse {
  revision:number|null;
  snapshot:LocalBackup|null;
}
let state:CloudStatus={
  mode:"loading",revision:null,message:"A verificar ligação à cloud...",
};
let connected=false;
let dirtyAgain=false;
let sending:Promise<void>|null=null;
let listening=false;

const message=(mode:CloudMode,revision:number|null,message:string)=>{
  state={mode,revision,message};
  if(typeof window!=="undefined")window.dispatchEvent(new Event(EVENT));
};
export function cloudStatus():CloudStatus{return state;}
export function subscribeCloudStatus(callback:()=>void):()=>void{
  window.addEventListener(EVENT,callback);
  return ()=>window.removeEventListener(EVENT,callback);
}
function baseFromStorage():SyncBase|null {
  try{
    const raw=window.localStorage.getItem(META_KEY);
    if(!raw)return null;
    const value:unknown=JSON.parse(raw);
    if(!value||typeof value!=="object"||Array.isArray(value))return null;
    const data=value as Partial<SyncBase>;
    if(!Number.isSafeInteger(data.revision)||Number(data.revision)<1||
      typeof data.fingerprint!=="string"||
      !/^[0-9a-f]{64}$/.test(data.fingerprint))return null;
    return {revision:data.revision!,fingerprint:data.fingerprint};
  }catch{return null;}
}
function setBase(base:SyncBase|null):boolean{
  try {
    if(base===null)window.localStorage.removeItem(META_KEY);
    else window.localStorage.setItem(META_KEY,JSON.stringify(base));
    return true;
  }catch{return false;}
}
async function fingerprint(entries:LocalBackup["entries"]):Promise<string>{
  const bytes=new TextEncoder().encode(JSON.stringify(entries));
  const result=await crypto.subtle.digest("SHA-256",bytes);
  return [...new Uint8Array(result)]
    .map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function local():Promise<{
  snapshot:LocalBackup;fingerprint:string|null;
}> {
  const result=exportLocalBackup(window.localStorage);
  if(!result.ok)throw Error(result.message);
  if(!isValidLocalBackup(result.fileContent))
    throw Error("Os dados locais precisam de ser corrigidos antes da sincronização.");
  const snapshot=JSON.parse(result.fileContent) as LocalBackup;
  return {snapshot,fingerprint:snapshot.entries.length?
    await fingerprint(snapshot.entries):null};
}
async function api(method:"GET"|"PUT",body?:unknown):Promise<{
  status:number;data:unknown;
}>{
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),8000);
  try {
    const response=await fetch("/api/sync",{
      method,credentials:"same-origin",cache:"no-store",
      headers:method==="PUT"?{
        "content-type":"application/json","x-schedule-engine-sync":"1",
      }:undefined,
      body:method==="PUT"?JSON.stringify(body):undefined,
      signal:controller.signal,
    });
    let data:unknown=null;
    try{data=await response.json();}catch{
      throw Error("Resposta da cloud inválida.");
    }
    return {status:response.status,data};
  }finally{window.clearTimeout(timeout);}
}
function parseRemote(value:unknown):RemoteResponse|null {
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const data=value as Record<string,unknown>;
  if(data.revision===null&&data.snapshot===null)
    return {revision:null,snapshot:null};
  if(!Number.isSafeInteger(data.revision) || Number(data.revision)<1 ||
    !data.snapshot ||!isValidLocalBackup(JSON.stringify(data.snapshot)))
    return null;
  return {revision:data.revision as number,snapshot:data.snapshot as LocalBackup};
}
async function remote():Promise<RemoteResponse|null>{
  const reply=await api("GET");
  if(reply.status===401){
    connected=false;
    message("unauthorized",null,"A sessão terminou. Volta a entrar com GitHub.");
    return null;
  }
  if(reply.status!==200){
    connected=false;
    message("offline",null,reply.status===503
      ?"A sincronização cloud não está disponível/configurada. Os dados locais permanecem intactos."
      :"Não foi possível consultar a cloud. Não serão substituídos dados locais.");
    return null;
  }
  const parsed=parseRemote(reply.data);
  if(!parsed){
    connected=false;
    message("error",null,"O estado remoto é inválido. Nenhum dado foi substituído.");
    return null;
  }
  return parsed;
}
async function install(snapshot:LocalBackup,revision:number):Promise<boolean>{
  const result=restoreLocalBackup(
    window.localStorage,JSON.stringify(snapshot));
  if(!result.ok){
    message("error",null,"Não foi possível recuperar a versão cloud: "+result.message);
    return false;
  }
  const digest=await fingerprint(snapshot.entries);
  if(!setBase({revision,fingerprint:digest})){
    message("error",revision,"Dados recuperados, mas não foi possível registar a revisão local.");
    return false;
  }
  connected=true;
  message("ready",revision,"Dados sincronizados com a cloud.");
  return true;
}
async function upload(expectedRevision:number|null,
  source:{snapshot:LocalBackup;fingerprint:string|null},
):Promise<boolean>{
  message("pending",expectedRevision,"A guardar as alterações na cloud...");
  let reply:{status:number;data:unknown};
  try{reply=await api("PUT",{
    expectedRevision,snapshot:source.snapshot,
  });}catch{
    message("offline",expectedRevision,
      "A gravação na cloud falhou. Os dados locais foram mantidos.");
    return false;
  }
  if(reply.status===409){
    connected=false;
    message("conflict",expectedRevision,
      "Outro dispositivo gravou uma revisão diferente. Nenhum dado foi substituído.");
    return false;
  }
  if(reply.status!==200||!reply.data||typeof reply.data!=="object"||
    !Number.isSafeInteger((reply.data as {revision?:unknown}).revision)){
    connected=false;
    message("offline",expectedRevision,
      "A cloud não confirmou a gravação. Os dados locais continuam disponíveis.");
    return false;
  }
  const revision=(reply.data as {revision:number}).revision;
  if(!setBase({revision,fingerprint:source.fingerprint??
      await fingerprint(source.snapshot.entries)})){
    connected=false;
    message("error",revision,
      "Gravação confirmada mas não foi possível registar a revisão local.");
    return false;
  }
  connected=true;
  message("ready",revision,"Dados sincronizados com a cloud.");
  return true;
}
/**
 * Executed BEFORE React reads localStorage. Never silently overwrites a
 * different local snapshot. On first Mac setup, requires explicit upload.
 * On a fresh phone, restores the existing cloud snapshot automatically.
 */
export async function bootstrapCloudSync():Promise<void>{
  if(!listening){
    window.addEventListener(LOCAL_DRAFT_SAVED_EVENT,notifyLocalDraftSaved);
    listening=true;
  }
  message("loading",null,"A consultar a cloud antes de abrir o Schedule Engine...");
  try {
    const source=await local();
    const latest=await remote();
    if(latest===null)return;
    const cloudFp=latest.snapshot?
      await fingerprint(latest.snapshot.entries):null;
    const base=baseFromStorage();
    const choice=decideSync(source.fingerprint,cloudFp,latest.revision,base);
    if(choice==="conflict"){
      connected=false;
      message("conflict",latest.revision,
        "Existem dados diferentes neste dispositivo e na cloud. Escolhe qual preservar em Configuração.");
      return;
    }
    if(choice==="empty"||choice==="first_upload"){
      connected=false;
      message("local_only",null,
        choice==="first_upload"
          ?"Os dados deste dispositivo ainda não foram enviados. Inicia a primeira sincronização em Configuração."
          :"Ainda não existem dados partilhados. Configura a empresa ou inicia a sincronização.");
      return;
    }
    if(choice==="download"){
      if(latest.snapshot&&latest.revision!==null)
        await install(latest.snapshot,latest.revision);
      return;
    }
    if(choice==="same"){
      if(latest.revision!==null&&cloudFp!==null)
        setBase({revision:latest.revision,fingerprint:cloudFp});
      connected=true;
      message("ready",latest.revision,"Dados sincronizados com a cloud.");
      return;
    }
    // Local edits, but cloud has NOT advanced: safe CAS retry.
    if(latest.revision!==null){
      connected=true;
      await upload(latest.revision,source);
    }
  }catch{
    connected=false;
    message("offline",null,
      "A cloud não está acessível. Continua disponível a cópia local.");
  }
}
async function flush():Promise<void>{
  try{
    while(dirtyAgain&&connected){
      dirtyAgain=false;
      const source=await local();
      const base=baseFromStorage();
      if(!base){connected=false;message("conflict",null,
        "A referência de sincronização desapareceu; é necessária reconciliação.");break;}
      if(source.fingerprint===base.fingerprint){
        message("ready",base.revision,"Dados sincronizados com a cloud.");
        continue;
      }
      if(!await upload(base.revision,source))break;
    }
  }catch{
    connected=false;
    message("error",null,"Não foi possível enviar os novos dados locais.");
  }finally{sending=null;}
}
/** Call after a VALIDATED local save, not while fields are being edited. */
export function notifyLocalDraftSaved():void{
  if(typeof window==="undefined"||!connected)return;
  dirtyAgain=true;
  if(!sending)sending=flush();
}
/** A restored backup changes the local base; never auto-upload it as if
 * it were the same acknowledged cloud revision. */
export function disconnectCloudAfterBackupRestore():void{
  connected=false;dirtyAgain=false;
  setBase(null);
  message("conflict",null,
    "Backup local restaurado. Confirma a reconciliação antes de substituir dados da cloud.");
}
export async function refreshCloudSync():Promise<boolean>{
  await bootstrapCloudSync();
  return state.mode==="ready";
}
export async function activateCloudSync():Promise<boolean>{
  try{
    const source=await local();
    if(source.snapshot.entries.length===0){
      message("local_only",null,"Não existem dados locais para enviar.");
      return false;
    }
    const latest=await remote();
    if(latest===null)return false;
    if(latest.revision!==null){
      message("conflict",latest.revision,
        "A cloud já contém dados. Não foram substituídos. Compara as duas versões.");
      return false;
    }
    return upload(null,source);
  }catch{
    message("error",null,"Não foi possível validar os dados locais.");
    return false;
  }
}
/** Download a validated COPY of the remote version before any user-approved
 * overwrite. Does not mutate local data or the cloud. */
export async function exportCloudBackup():Promise<{
  revision:number;contents:string;
}|null>{
  const latest=await remote();
  return latest?.snapshot&&latest.revision!==null
    ?{revision:latest.revision,contents:JSON.stringify(latest.snapshot,null,2)}
    :null;
}
/** Explicit conflict resolution. Caller MUST show irreversible-action warning
 * and offer the local JSON backup before invoking. */
export async function resolveCloudConflict(
  decision:"keep_local"|"keep_cloud",
  protectedRemoteRevision?:number,
):Promise<boolean>{
  try{
    const latest=await remote();
    if(latest===null)return false;
    if(decision==="keep_local"&&
      (protectedRemoteRevision===undefined ||
        protectedRemoteRevision!==latest.revision)){
      message("conflict",latest.revision,
        "A cloud mudou desde o backup. Descarrega novamente antes de substituir.");
      return false;
    }
    if(decision==="keep_cloud"){
      if(latest.snapshot===null||latest.revision===null){
        message("conflict",null,"A cloud está vazia; não há dados para recuperar.");
        return false;
      }
      return install(latest.snapshot,latest.revision);
    }
    const source=await local();
    return upload(latest.revision,source);
  }catch{
    message("error",null,"Não foi possível concluir a reconciliação.");
    return false;
  }
}
