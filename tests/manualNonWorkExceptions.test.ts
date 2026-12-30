import test from "node:test";
import assert from "node:assert/strict";
import {resolvePlanningPeriod} from "../src/schedulePeriods";
import {validateManualNonWorkExceptions} from "../src/manualNonWorkExceptions";
import {
  loadMonthlyDraft,saveMonthlyDraft,
} from "../src/monthlyScheduleDraftRepository";
import type {WorkAssignment} from "../src/workAssignments";

const A="1a2b3c4d-3333-4444-8aaa-123456789abc";
const month=resolvePlanningPeriod({mode:"monthly",year:2027,month:1});
const manual={memberId:A,date:"2027-01-17"};

test("PR102: exceção explícita só existe numa semana completa e sem turno",()=>{
  assert.deepEqual(validateManualNonWorkExceptions([manual],month,[]),[manual]);
  assert.equal(validateManualNonWorkExceptions([manual,manual],month,[]),null);
  assert.equal(validateManualNonWorkExceptions([
    {memberId:A,date:"2027-01-01"},
  ],month,[]),null,"semana de fronteira não pode ser adulterada");
  assert.equal(validateManualNonWorkExceptions([
    {memberId:A,date:"2027-02-01"},
  ],month,[]),null);
  assert.equal(validateManualNonWorkExceptions([manual],month,[
    {memberId:A,date:manual.date,start:"14:00",end:"19:00"},
  ]),null);
});

test("PR102: exceção fica guardada e é recarregada com a proposta mensal",()=>{
  const values=new Map<string,string>();
  const storage={
    getItem:(key:string)=>values.get(key)??null,
    setItem:(key:string,value:string)=>{values.set(key,value);},
  };
  const shift:WorkAssignment={
    memberId:A,date:"2027-01-16",start:"08:30",end:"12:30",
  };
  const saved=saveMonthlyDraft(storage,2027,1,[shift],null,
    undefined,"v3","rolling28",undefined,undefined,[manual]);
  assert.equal(saved.ok,true,saved.ok?"":saved.message);
  const loaded=loadMonthlyDraft(storage,2027,1);
  assert.equal(loaded.status,"loaded");
  if(loaded.status!=="loaded")return;
  assert.deepEqual(loaded.manualNonWorkExceptions,[manual]);
  assert.deepEqual(loaded.assignments,[shift]);
  const attempt=saveMonthlyDraft(storage,2027,1,[shift],
    loaded.revision,undefined,"v3","rolling28",undefined,undefined,
    [{memberId:A,date:"2027-01-01"}]);
  assert.equal(attempt.ok,false);
  const unaffected=loadMonthlyDraft(storage,2027,1);
  assert.equal(unaffected.status,"loaded");
  if(unaffected.status==="loaded")
    assert.deepEqual(unaffected.manualNonWorkExceptions,[manual]);
});
