import { accountTag } from "./entitlement.ts";
import { ApiError } from "./http.ts";
import type { Sql } from "./sql.ts";

/** An account with a deletion request gets nothing new written: the request and its review win. */
export async function deletionPending(sql: Sql, uid: string): Promise<boolean> {
  return (await sql.query("select 1 from premium.account_deletions where account_tag = $1", [accountTag(uid)])).length > 0;
}

export async function assertWritable(sql: Sql, uid: string): Promise<void> {
  if (await deletionPending(sql, uid)) throw new ApiError("FAILED_PRECONDITION", "ACCOUNT_DELETION_PENDING");
}

/** A purchase of a deleted account: never linked again without support reviewing it. */
export async function purchaseGuarded(sql: Sql, tokenHash: string): Promise<boolean> {
  return (await sql.query("select 1 from premium.deletion_purchase_guards where token_hash = $1", [tokenHash])).length > 0;
}
