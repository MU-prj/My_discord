import { PLANS, PlanKey } from "../config";

/**
 * Verifica se un upload rientra nella quota cloud del piano dell'utente.
 * Puro e testabile: nessun accesso al database.
 */
export function canUpload(plan: PlanKey, storageUsed: bigint, fileSize: bigint): boolean {
  if (fileSize <= 0n) return false;
  return storageUsed + fileSize <= PLANS[plan].quotaBytes;
}

export function remainingBytes(plan: PlanKey, storageUsed: bigint): bigint {
  const left = PLANS[plan].quotaBytes - storageUsed;
  return left > 0n ? left : 0n;
}
