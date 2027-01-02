/** Separate event bridge to avoid repository -> cloud adapter import cycles. */
export const LOCAL_DRAFT_SAVED_EVENT="schedule-engine:local-draft-saved";
export function announceLocalDraftSave():void{
  if(typeof window!=="undefined"&&
    typeof window.dispatchEvent==="function")
    window.dispatchEvent(new Event(LOCAL_DRAFT_SAVED_EVENT));
}
