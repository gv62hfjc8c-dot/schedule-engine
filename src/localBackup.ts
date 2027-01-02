import {COMPANY_DRAFT_KEY,loadCompanyDraft} from "./companyDraftRepository";
import {TEAM_DRAFT_KEY,loadTeamDraft} from "./teamDraftRepository";
import {OPENING_HOURS_DRAFT_KEY,loadOpeningHoursDraft} from "./openingHoursDraftRepository";
import {PLANNING_START_KEY,loadPlanningStart} from "./planningStartRepository";
import {MONTH_DRAFT_PREFIX,loadMonthlyDraft} from "./monthlyScheduleDraftRepository";

/**
 * A portable, user-controlled emergency backup, NOT account-level or cloud
 * persistence. Only known Schedule Engine draft keys are exported.
 * Personal names, qualifications and shift records are included in plaintext:
 * never upload these backups to a public repository.
 */
export const LOCAL_BACKUP_SCHEMA="schedule-engine-local-backup";
export const LOCAL_BACKUP_VERSION=1;
const CONFIG_KEYS=[
  COMPANY_DRAFT_KEY,TEAM_DRAFT_KEY,OPENING_HOURS_DRAFT_KEY,PLANNING_START_KEY,
];
const MONTH_RE=new RegExp("^"+MONTH_DRAFT_PREFIX.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+
  "([0-9]{4})-([0-9]{2})$");
const MAX_BACKUP_SIZE=8_000_000;
const MAX_ENTRIES=128;

type PortableStorage=Pick<Storage,"length"|"key"|"getItem"|"setItem"|"removeItem">;
export interface LocalBackup {
  schema:typeof LOCAL_BACKUP_SCHEMA;
  version:typeof LOCAL_BACKUP_VERSION;
  exportedAt:string;
  entries:{key:string;value:string}[];
}
export type BackupResult=
  | {ok:true;fileContent:string;entryCount:number}
  | {ok:false;message:string};
export type RestoreResult=
  | {ok:true;entryCount:number}
  | {ok:false;message:string};

function approvedKey(key:string):boolean{
  if(CONFIG_KEYS.includes(key))return true;
  const match=MONTH_RE.exec(key);
  return match!==null && Number(match[1])>=1 &&
    Number(match[2])>=1 && Number(match[2])<=12;
}
function currentKeys(storage:PortableStorage):string[]{
  const keys:string[]=[];
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(key!==null && approvedKey(key))keys.push(key);
  }
  return keys.sort();
}

export function exportLocalBackup(
  storage:PortableStorage,exportedAt=new Date().toISOString()
):BackupResult{
  try{
    const keys=currentKeys(storage);
    if(keys.length>MAX_ENTRIES)
      return {ok:false,message:"Existem demasiados registos locais para esta cópia."};
    const entries=keys.flatMap(key=>{
      const value=storage.getItem(key);
      return value===null?[]:[{key,value}];
    });
    const fileContent=JSON.stringify({
      schema:LOCAL_BACKUP_SCHEMA,version:LOCAL_BACKUP_VERSION,
      exportedAt,entries,
    } satisfies LocalBackup,null,2);
    if(fileContent.length>MAX_BACKUP_SIZE)
      return {ok:false,message:"A cópia excede o limite de 8 MB."};
    return {ok:true,fileContent,entryCount:entries.length};
  }catch{return {ok:false,message:"Não foi possível ler o armazenamento local."};}
}

function validatedBackup(raw:string):LocalBackup|null{
  if(raw.length>MAX_BACKUP_SIZE)return null;
  let value:unknown;
  try{value=JSON.parse(raw);}catch{return null;}
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const candidate=value as Partial<LocalBackup>;
  if(candidate.schema!==LOCAL_BACKUP_SCHEMA ||
    candidate.version!==LOCAL_BACKUP_VERSION ||
    typeof candidate.exportedAt!=="string" ||
    !Number.isFinite(Date.parse(candidate.exportedAt)) ||
    !Array.isArray(candidate.entries) ||
    candidate.entries.length>MAX_ENTRIES)return null;
  const data=new Map<string,string>();
  for(const entry of candidate.entries){
    if(!entry||typeof entry!=="object"||
      typeof entry.key!=="string"||!approvedKey(entry.key)||
      typeof entry.value!=="string"||data.has(entry.key))return null;
    data.set(entry.key,entry.value);
  }
  const memory={getItem:(key:string)=>data.get(key)??null};
  if(loadCompanyDraft(memory).status==="invalid"||
    loadTeamDraft(memory).status==="invalid"||
    loadOpeningHoursDraft(memory).status==="invalid"||
    loadPlanningStart(memory).status==="invalid")return null;
  for(const key of data.keys()){
    const match=MONTH_RE.exec(key);
    if(match&&loadMonthlyDraft(memory,Number(match[1]),Number(match[2]))
      .status!=="loaded")return null;
  }
  return candidate as LocalBackup;
}

/** Shared upload/download validation for cloud synchronization. */
export function isValidLocalBackup(raw:string):boolean{
  return validatedBackup(raw)!==null;
}

/** Imports only after every record is validated, with rollback on write failure.
 * This is best-effort browser storage, never an ACID transaction. */
export function restoreLocalBackup(
  storage:PortableStorage,raw:string
):RestoreResult{
  const backup=validatedBackup(raw);
  if(!backup)return {ok:false,message:"A cópia JSON não é válida para esta versão do Schedule Engine."};
  let previousKeys:string[];
  let previousEntries:Map<string,string>;
  try{
    previousKeys=currentKeys(storage);
    previousEntries=new Map(previousKeys.map(key=>[key,storage.getItem(key)!]));
  }catch{return {ok:false,message:"Não foi possível ler os dados locais antes da reposição."};}
  try{
    for(const key of previousKeys)storage.removeItem(key);
    for(const entry of backup.entries)storage.setItem(entry.key,entry.value);
    return {ok:true,entryCount:backup.entries.length};
  }catch{
    try{
      for(const key of currentKeys(storage))storage.removeItem(key);
      for(const [key,value] of previousEntries)storage.setItem(key,value);
      return {ok:false,message:"A reposição falhou. Os dados anteriores foram repostos."};
    }catch{
      return {ok:false,message:"Falha no armazenamento e na recuperação automática. Não elimines nenhuma cópia de segurança."};
    }
  }
}
