/**
 * PR103 — Server-only Supabase REST adapter. All requests are authenticated
 * by the existing signed GitHub session BEFORE entering this module.
 *
 * The Supabase secret is never returned, bundled into assets, logged, or
 * accepted from the browser. RLS denies all browser roles. The authenticated
 * numeric GitHub ID is the ONLY owner selector; it never comes from input.
 *
 * One complete snapshot + revision is intentionally atomic. A stale browser
 * gets 409, never a last-writer-wins replacement.
 */
export interface CloudSyncEnvironment {
  SUPABASE_PROJECT_URL?:string;
  SUPABASE_SECRET_KEY?:string;
}
export type CloudFetcher=(url:string,init:RequestInit)=>Promise<Response>;
interface SnapshotEntry {key:string;value:string}
interface CloudSnapshot {
  schema:"schedule-engine-local-backup";
  version:1;
  exportedAt:string;
  entries:SnapshotEntry[];
}
const MAX_BYTES=8_000_000;
const MAX_ENTRIES=128;
const KNOWN=new Set([
  "schedule-engine:v2:company-identity:v1",
  "schedule-engine:v2:team:v1",
  "schedule-engine:v2:opening-hours:v1",
  "schedule-engine:v2:planning-start:v1",
]);
const MONTH=/^schedule-engine:v2:schedule-month:v1:([0-9]{4})-(0[1-9]|1[0-2])$/;
const HEADERS={
  "cache-control":"private, no-store",
  "content-type":"application/json; charset=utf-8",
  "x-content-type-options":"nosniff",
  "x-frame-options":"DENY",
  "referrer-policy":"no-referrer",
  "x-robots-tag":"noindex, nofollow",
};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{
  status,headers:HEADERS,
});
const error=(status:number,code:string)=>json({error:code},status);

function settings(env:CloudSyncEnvironment):{
  url:string;key:string;
}|null{
  if(!env.SUPABASE_PROJECT_URL||!env.SUPABASE_SECRET_KEY)return null;
  try {
    const url=new URL(env.SUPABASE_PROJECT_URL);
    if(url.protocol!=="https:"||!url.hostname.endsWith(".supabase.co")||
      url.hostname===".supabase.co"||url.pathname!=="/"||
      url.search!==""||url.hash!=="")return null;
    const key=env.SUPABASE_SECRET_KEY.trim();
    if(!/^sb_secret_[A-Za-z0-9_-]{16,}$/.test(key)&&
      !(/^eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$/.test(key)&&key.length>=100))return null;
    return {url:url.origin+"/rest/v1/schedule_engine_cloud_snapshots",key};
  }catch{return null;}
}

function validSnapshot(raw:unknown):raw is CloudSnapshot {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return false;
  const obj=raw as Record<string,unknown>;
  if(Object.keys(obj).sort().join(",")!=="entries,exportedAt,schema,version"||
    obj.schema!=="schedule-engine-local-backup"||obj.version!==1||
    typeof obj.exportedAt!=="string"||
    !Number.isFinite(Date.parse(obj.exportedAt))||
    !Array.isArray(obj.entries)||obj.entries.length>MAX_ENTRIES)return false;
  const unique=new Set<string>();
  for(const entry of obj.entries){
    if(!entry||typeof entry!=="object"||Array.isArray(entry))return false;
    const e=entry as Record<string,unknown>;
    if(Object.keys(e).sort().join(",")!=="key,value"||
      typeof e.key!=="string"||typeof e.value!=="string"||
      !(KNOWN.has(e.key)||MONTH.test(e.key))||
      e.value.length>MAX_BYTES ||unique.has(e.key))return false;
    unique.add(e.key);
  }
  return JSON.stringify(raw).length<=MAX_BYTES;
}
function apiHeaders(key:string):Headers {
  const headers=new Headers({
    apikey:key,accept:"application/json",
    "content-type":"application/json",
  });
  // Modern sb_secret keys go ONLY in apikey. Legacy service_role keys
  // are JWTs, so must additionally be sent as Bearer for PostgREST.
  if(key.startsWith("eyJ"))headers.set("authorization","Bearer "+key);
  return headers;
}
async function requestJson(
  fetcher:CloudFetcher,url:string,init:RequestInit,
):Promise<{ok:boolean;status:number;data:unknown}|null>{
  try{
    const response=await fetcher(url,{...init,redirect:"manual"});
    const raw=await response.text();
    if(raw.length>MAX_BYTES+4096)return null;
    const data=raw?JSON.parse(raw) as unknown:null;
    return {ok:response.ok,status:response.status,data};
  }catch{return null;}
}

interface DbRow {revision:number;snapshot:CloudSnapshot}
function validRow(raw:unknown):raw is DbRow {
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return false;
  const row=raw as Record<string,unknown>;
  return Number.isSafeInteger(row.revision)&&Number(row.revision)>0&&
    validSnapshot(row.snapshot);
}

/** Can only be invoked after GitHub OAuth's signed session is verified. */
export async function cloudSyncApi(
  request:Request,env:CloudSyncEnvironment,githubUserId:number,
  fetcher:CloudFetcher=fetch,
):Promise<Response>{
  const config=settings(env);
  if(!config)return error(503,"cloud_not_configured");
  if(!Number.isSafeInteger(githubUserId)||githubUserId<=0)
    return error(403,"not_authorized");
  const url=new URL(request.url);
  if(url.pathname!=="/api/sync" ||
    (request.method!=="GET"&&request.method!=="PUT"))
    return error(404,"not_found");
  if(url.search)return error(400,"bad_query");
  const headers=apiHeaders(config.key);
  const target=config.url+"?github_user_id=eq."+
    encodeURIComponent(String(githubUserId))+"&select=revision,snapshot&limit=1";
  if(request.method==="GET"){
    const response=await requestJson(fetcher,target,{method:"GET",headers});
    if(!response||!response.ok||!Array.isArray(response.data))
      return error(503,"cloud_unavailable");
    if(response.data.length===0)
      return json({revision:null,snapshot:null});
    if(response.data.length!==1||!validRow(response.data[0]))
      return error(503,"cloud_invalid_record");
    const row=response.data[0] as DbRow;
    return json({revision:row.revision,snapshot:row.snapshot});
  }
  if(request.headers.get("origin")!==url.origin ||
    request.headers.get("x-schedule-engine-sync")!=="1")
    return error(403,"invalid_origin");
  if(!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return error(415,"invalid_type");
  if(Number(request.headers.get("content-length")??0)>MAX_BYTES+4096)
    return error(413,"too_large");
  let raw:string;
  try{
    raw=await request.text();
    if(raw.length>MAX_BYTES+4096)return error(413,"too_large");
  }catch{return error(400,"invalid_body");}
  let body:unknown;
  try{body=JSON.parse(raw);}catch{return error(400,"invalid_json");}
  if(!body||typeof body!=="object"||Array.isArray(body))
    return error(400,"invalid_body");
  const obj=body as Record<string,unknown>;
  if(Object.keys(obj).sort().join(",")!=="expectedRevision,snapshot"||
    !validSnapshot(obj.snapshot)||
    !(obj.expectedRevision===null||
      (Number.isSafeInteger(obj.expectedRevision)&&
        (obj.expectedRevision as number)>=1 &&
        (obj.expectedRevision as number)<Number.MAX_SAFE_INTEGER)))
    return error(400,"invalid_snapshot");
  const expected=obj.expectedRevision as number|null;
  const snapshot=obj.snapshot as CloudSnapshot;
  let mutationUrl:string,method:"POST"|"PATCH",payload:unknown;
  if(expected===null){
    method="POST";
    mutationUrl=config.url+"?select=revision";
    payload={github_user_id:githubUserId,revision:1,snapshot};
  }else{
    method="PATCH";
    mutationUrl=config.url+"?github_user_id=eq."+
      encodeURIComponent(String(githubUserId))+
      "&revision=eq."+String(expected)+"&select=revision";
    payload={revision:expected+1,snapshot};
  }
  headers.set("prefer","return=representation");
  const response=await requestJson(fetcher,mutationUrl,{
    method,headers,body:JSON.stringify(payload),
  });
  if(!response)return error(503,"cloud_unavailable");
  if(response.status===409)return error(409,"revision_conflict");
  if(!response.ok||!Array.isArray(response.data))
    return error(503,"cloud_write_failed");
  if(response.data.length===0)return error(409,"revision_conflict");
  if(response.data.length!==1||!Number.isSafeInteger(response.data[0]?.revision)||
    response.data[0].revision!==((expected??0)+1))
    return error(503,"cloud_write_uncertain");
  return json({revision:response.data[0].revision});
}
