import test from "node:test";
import assert from "node:assert/strict";
import {
  cloudSyncApi,type CloudSyncEnvironment,
} from "../src/cloudflare/cloudSyncApi";

const origin="https://schedule-engine-private.example.workers.dev";
const project="https://exampleproject.supabase.co/";
const secret="sb_secret_"+"a".repeat(32);
const owner=12345678;
const env:CloudSyncEnvironment={
  SUPABASE_PROJECT_URL:project,SUPABASE_SECRET_KEY:secret,
};
const snapshot={
  schema:"schedule-engine-local-backup" as const,version:1 as const,
  exportedAt:"2027-01-02T00:00:00.000Z",
  entries:[{key:"schedule-engine:v2:planning-start:v1",value:"2027-01-01"}],
};
function req(method:"GET"|"PUT",body?:unknown,invalidOrigin=false){
  return new Request(origin+"/api/sync",{
    method,
    headers:method==="PUT"?{
      origin:invalidOrigin?"https://attacker.example":origin,
      "content-type":"application/json","x-schedule-engine-sync":"1",
    }:undefined,
    body:method==="PUT"?JSON.stringify(body):undefined,
  });
}
function fakeDb(){
  let row:{revision:number;snapshot:typeof snapshot}|null=null;
  const calls:{url:string;method:string;apikey:string|null;auth:string|null}[]=[];
  const fetcher=async (url:string,init:RequestInit)=>{
    const dest=new URL(url);
    const headers=new Headers(init.headers);
    const method=init.method??"GET";
    calls.push({url,method,apikey:headers.get("apikey"),
      auth:headers.get("authorization")});
    assert.equal(dest.origin,project.slice(0,-1));
    assert.equal(dest.pathname,"/rest/v1/schedule_engine_cloud_snapshots");
    if(method!=="POST")assert.equal(dest.searchParams.get("github_user_id"),"eq."+owner);
    if(method==="GET")return Response.json(row?[row]:[]);
    if(method==="POST"){
      if(row)return Response.json({code:"23505"},{status:409});
      const data=JSON.parse(String(init.body)) as {
        revision:number;snapshot:typeof snapshot;github_user_id:number;
      };
      assert.equal(data.revision,1);
      assert.equal(data.github_user_id,owner);
      row={revision:1,snapshot:data.snapshot};
      return Response.json([{revision:1}]);
    }
    if(method==="PATCH"){
      const expected=Number(dest.searchParams.get("revision")?.replace("eq.",""));
      if(row?.revision!==expected)return Response.json([]);
      const value=JSON.parse(String(init.body)) as typeof row;
      row={revision:value!.revision,snapshot:value!.snapshot};
      return Response.json([{revision:row.revision}]);
    }
    throw Error("Unexpected DB call");
  };
  return {fetcher,calls};
}
test("PR103: backend fechado sem chave configurada ou identidade",async()=>{
  const db=fakeDb();
  assert.equal((await cloudSyncApi(req("GET"),{},owner,db.fetcher)).status,503);
  assert.equal((await cloudSyncApi(req("GET"),env,0,db.fetcher)).status,403);
  assert.equal(db.calls.length,0);
});
test("PR103: GET vazio, criar, ler e atualizar com revisão atómica",async()=>{
  const db=fakeDb();
  const first=await cloudSyncApi(req("GET"),env,owner,db.fetcher);
  assert.deepEqual(await first.json(),{revision:null,snapshot:null});
  const create=await cloudSyncApi(req("PUT",{
    expectedRevision:null,snapshot,
  }),env,owner,db.fetcher);
  assert.deepEqual(await create.json(),{revision:1});
  const read=await cloudSyncApi(req("GET"),env,owner,db.fetcher);
  assert.deepEqual(await read.json(),{revision:1,snapshot});
  const replacement={...snapshot,entries:[...snapshot.entries,
    {key:"schedule-engine:v2:company-identity:v1",
      value:'{"version":1,"company":{"name":"Teste"}}'}]};
  const update=await cloudSyncApi(req("PUT",{
    expectedRevision:1,snapshot:replacement,
  }),env,owner,db.fetcher);
  assert.deepEqual(await update.json(),{revision:2});
  const stale=await cloudSyncApi(req("PUT",{
    expectedRevision:1,snapshot,
  }),env,owner,db.fetcher);
  assert.equal(stale.status,409);
  const check=await cloudSyncApi(req("GET"),env,owner,db.fetcher);
  const finalBody=await check.json();
  assert.deepEqual(finalBody,{revision:2,snapshot:replacement});
  assert.equal(db.calls.every(c=>c.apikey===secret),true);
  assert.equal(db.calls.some(c=>c.auth!==null),false,
    "sb_secret key must never be treated as JWT bearer");
  assert.doesNotMatch(JSON.stringify(finalBody),/sb_secret_/);
  assert.equal(check.headers.get("cache-control"),"private, no-store");
});
test("PR103: CSRF e payload malicioso são recusados sem contactar a base",async()=>{
  const db=fakeDb();
  assert.equal((await cloudSyncApi(req("PUT",{
    expectedRevision:null,snapshot,
  },true),env,owner,db.fetcher)).status,403);
  assert.equal((await cloudSyncApi(req("PUT",{
    expectedRevision:null,snapshot:{...snapshot,
      entries:[{key:"GITHUB_CLIENT_SECRET",value:"secret"}]},
  }),env,owner,db.fetcher)).status,400);
  assert.equal((await cloudSyncApi(req("PUT",{
    expectedRevision:-1,snapshot,
  }),env,owner,db.fetcher)).status,400);
  assert.equal(db.calls.length,0);
});
