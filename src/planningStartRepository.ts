import {parseCivilDate} from "./schedulePeriods";
import {announceLocalDraftSave} from "./cloudSyncEvents";

/**
 * First date managed by the Schedule Engine. The preceding days remain outside
 * the managed history, NOT days certified as unworked. This is a local draft
 * until account-backed storage is implemented.
 */
export const PLANNING_START_KEY="schedule-engine:v2:planning-start:v1";

export type PlanningStartLoad=
  | {status:"loaded";date:string}
  | {status:"empty"|"invalid"|"unavailable";date:null};

export function loadPlanningStart(storage:Pick<Storage,"getItem">):PlanningStartLoad{
  let raw:string|null;
  try{raw=storage.getItem(PLANNING_START_KEY);}
  catch{return {status:"unavailable",date:null};}
  if(raw===null)return {status:"empty",date:null};
  try{
    parseCivilDate(raw);
    return {status:"loaded",date:raw};
  }catch{return {status:"invalid",date:null};}
}

export function savePlanningStart(
  storage:Pick<Storage,"setItem">,date:string
):{ok:true;date:string}|{ok:false;message:string}{
  try{parseCivilDate(date);}
  catch{return {ok:false,message:"Introduz uma data de início válida."};}
  try{
    storage.setItem(PLANNING_START_KEY,date);
    return {ok:true,date};
  }catch{return {ok:false,message:"Não foi possível guardar a data neste dispositivo."};}
}

export function loadPlanningStartFromBrowser():PlanningStartLoad{
  try{return loadPlanningStart(window.localStorage);}
  catch{return {status:"unavailable",date:null};}
}
export function savePlanningStartToBrowser(date:string){
  try{
    const result=savePlanningStart(window.localStorage,date);
    if(result.ok)announceLocalDraftSave();
    return result;
  }
  catch{return {ok:false as const,message:"Não foi possível guardar a data neste dispositivo."};}
}
