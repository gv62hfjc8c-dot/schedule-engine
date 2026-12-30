import {
  addCivilDays,civilDayOfWeek,inRange,parseCivilDate,
  type DateRange,
} from "./schedulePeriods";
import type {WorkAssignment} from "./workAssignments";

/**
 * An explicit user decision not to schedule someone on a previously
 * working day. This is NOT a paid absence, holiday or automatically
 * inferred rest day. It permits only a documented additional weekly
 * non-working date while preserving the original minimum weekly rest.
 */
export interface ManualNonWorkException {
  memberId:string;
  date:string;
}
const MAX_EXCEPTIONS=5000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Reject stale, forged, duplicated or boundary-spanning exceptions.
 * Exceptions are meaningful only on a complete Mon–Sun week managed
 * entirely by the editable month; adjacent months remain immutable.
 */
export function validateManualNonWorkExceptions(
  raw:unknown,period:DateRange,
  assignments:readonly WorkAssignment[],
):ManualNonWorkException[]|null {
  if(raw===undefined)return [];
  if(!Array.isArray(raw)||raw.length>MAX_EXCEPTIONS)return null;
  const occupied=new Set(assignments.map(a=>a.memberId.toLowerCase()+"|"+a.date));
  const result:ManualNonWorkException[]=[];
  const seen=new Set<string>();
  for(const entry of raw){
    if(!entry||typeof entry!=="object"||Array.isArray(entry))return null;
    const value=entry as {memberId?:unknown;date?:unknown};
    if(typeof value.memberId!=="string"||!UUID.test(value.memberId)||
      typeof value.date!=="string")return null;
    try{parseCivilDate(value.date);}catch{return null;}
    const memberId=value.memberId.toLowerCase();
    const date=value.date;
    const monday=addCivilDays(date,-civilDayOfWeek(date));
    if(!inRange(date,period)||monday<period.start||
      addCivilDays(monday,7)>period.endExclusive)return null;
    const key=memberId+"|"+date;
    if(seen.has(key)||occupied.has(key))return null;
    seen.add(key);
    result.push({memberId,date});
  }
  return result.sort((a,b)=>a.date.localeCompare(b.date)||
    a.memberId.localeCompare(b.memberId));
}
