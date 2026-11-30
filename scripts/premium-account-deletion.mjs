#!/usr/bin/env node
// Operator-only tool for account deletion on Lumeo's server (supabase/functions/account-admin).
// The admin secret comes from the environment (LUMEO_ACCOUNT_ADMIN_SECRET), never from arguments,
// files in the repo or the app. Nothing is written unless --execute is given.
//
//   node scripts/premium-account-deletion.mjs --uid UID                          inventory (counts + digest)
//   node scripts/premium-account-deletion.mjs --uid UID --decision-file F --execute   approve those decisions
//   node scripts/premium-account-deletion.mjs --uid UID --run --execute               erase what was approved
//   node scripts/premium-account-deletion.mjs --uid UID --issue-support-challenge --execute
//   node scripts/premium-account-deletion.mjs --uid UID --confirm-support-challenge --verification-reference REF --confirmation DELETE_ACCOUNT_AND_DATA --execute < code
import { readFile } from "node:fs/promises";

const args = process.argv.slice(2), option = key => (args.includes(key) ? args[args.indexOf(key) + 1] : undefined);
const base = (process.env.LUMEO_PREMIUM_API_URL ?? "https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1").replace(/\/$/, "");
const secret = process.env.LUMEO_ACCOUNT_ADMIN_SECRET ?? "";
const uid = option("--uid");
if (!uid) throw new Error("Required: --uid UID");
if (secret.length < 32) throw new Error("Set LUMEO_ACCOUNT_ADMIN_SECRET (the ACCOUNT_ADMIN_SECRET of the function) in this shell.");
const write = args.includes("--execute");

async function admin(action, body) {
  const response = await fetch(`${base}/account-admin/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-lumeo-admin": secret }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status} ${answer.error?.message ?? "FAILED"}`);
  return answer;
}

if (args.includes("--issue-support-challenge")) {
  if (!write) throw new Error("WRITE_NOT_AUTHORIZED: add --execute");
  // Send ONLY to the address registered in Firebase. Sender headers, forwarded mail or knowing the
  // address are not proof. Never log the code or attach it to a public ticket.
  console.log(JSON.stringify(await admin("support-challenge", { uid })));
} else if (args.includes("--confirm-support-challenge")) {
  if (!write) throw new Error("WRITE_NOT_AUTHORIZED: add --execute");
  const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk);
  console.log(JSON.stringify(await admin("support-request", { uid, proof: Buffer.concat(chunks).toString("utf8").trim(), confirmation: option("--confirmation"), verificationReference: option("--verification-reference") })));
  console.log("Request registered. Separate inventory/legal review and approval are still required.");
} else if (args.includes("--run")) {
  if (!write) throw new Error("WRITE_NOT_AUTHORIZED: add --execute");
  console.log(JSON.stringify(await admin("execute", { uid }), null, 2));
} else if (option("--decision-file")) {
  if (!write) throw new Error("WRITE_NOT_AUTHORIZED: add --execute");
  const approval = JSON.parse(await readFile(option("--decision-file"), "utf8"));
  console.log(JSON.stringify(await admin("approve", { uid, approval }), null, 2));
  console.log("Approved. Run again with --run --execute to erase it; check the receipt and retained records before reporting completion.");
} else {
  console.log(JSON.stringify({ ...await admin("inventory", { uid }), writePerformed: false }, null, 2));
}
