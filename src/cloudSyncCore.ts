/**
 * Pure reconciliation policy for PR103 cloud sync.
 * Never overwrites distinct local data without a matching acknowledged base.
 */
export interface SyncBase {revision:number;fingerprint:string}
export type SyncDecision=
  |"same"|"download"|"upload"|"first_upload"|"empty"|"conflict";
export function decideSync(
  localFingerprint:string|null,
  cloudFingerprint:string|null,
  cloudRevision:number|null,
  base:SyncBase|null,
):SyncDecision{
  if(cloudRevision===null){
    if(base!==null)return "conflict"; // Unexpected server deletion.
    return localFingerprint===null?"empty":"first_upload";
  }
  if(cloudFingerprint===null)return "conflict";
  if(localFingerprint===cloudFingerprint)return "same";
  if(localFingerprint===null)return "download";
  if(base===null)return "conflict"; // Two existing copies, no known ancestor.
  if(localFingerprint===base.fingerprint)return "download";
  if(cloudRevision===base.revision)return "upload";
  return "conflict"; // Concurrent offline edits.
}
