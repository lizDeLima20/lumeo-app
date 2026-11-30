// Operator-only tool. No production writes unless BOTH explicit flags are supplied.
// Run using ADC with a privacy operator's IAM credentials, never from the app/browser.
import { readFile } from "node:fs/promises";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import deletion from "../lib/accountDeletion.js";
import policy from "../lib/accountDeletionPolicy.js";
import entitlement from "../lib/entitlement.js";
const args = process.argv.slice(2), option = key => args[args.indexOf(key) + 1];
if (!args.includes("--project") || !args.includes("--uid")) throw new Error("Required: --project PROJECT --uid UID [--decision-file FILE --execute --allow-production]");
const projectId = option("--project"), uid = option("--uid");
const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST && projectId.startsWith("demo-"));
if ((process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) && !emulator) throw new Error("USE_BOTH_EMULATORS_AND_DEMO_PROJECT");
initializeApp({ projectId });
const ref = getFirestore().collection("accountDeletions").doc(entitlement.accountTag(uid));
// Manual web channel: an operator must first complete a one-time challenge sent TO the
// Firebase-registered address. Sender headers, forwarded email and knowledge of an address
// are NOT proof. Keep evidence in a restricted support case, not this database/CLI output.
if (args.includes("--issue-support-challenge")) {
  if (!args.includes("--execute") || (!emulator && !args.includes("--allow-production"))) throw new Error("WRITE_NOT_AUTHORIZED");
  const challenge = await deletion.issueSupportChallenge(uid);
  console.log("CONFIDENTIAL: send this token only to the Firebase-registered address, not a user-supplied alternate address. Do not log or attach it to a public ticket.");
  console.log(JSON.stringify(challenge));
  process.exit(0);
}
if (args.includes("--confirm-support-challenge")) {
  if (!args.includes("--execute") || (!emulator && !args.includes("--allow-production"))) throw new Error("WRITE_NOT_AUTHORIZED");
  if (!args.includes("--verification-reference") || !option("--verification-reference").trim()) throw new Error("INDEPENDENT_OWNERSHIP_VERIFICATION_REQUIRED");
  if (!args.includes("--confirmation") || option("--confirmation") !== "DELETE_ACCOUNT_AND_DATA") throw new Error("USER_CONFIRMATION_REQUIRED");
  const user = await getAuth().getUser(uid);
  if (!user.emailVerified || !user.email || user.disabled) throw new Error("VERIFIED_ACCOUNT_REQUIRED");
  const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk);
  const proof = Buffer.concat(chunks).toString("utf8").trim();
  console.log(await deletion.createDeletionRequest(uid, entitlement.hashEmail(user.email), "verified-support", proof));
  console.log("Request registered. Separate inventory/legal review and approval are still required.");
  process.exit(0);
}
const snapshot = await ref.get(), job = snapshot.data();
if (!job || job.status !== "requested" && job.status !== "needs_review") throw new Error("No pending user-confirmed request");
if (job.uid !== uid) throw new Error("UID_MISMATCH");
const inventory = await deletion.deletionInventory(uid, job.emailHash), digest = policy.inventoryDigest(inventory);
console.log(JSON.stringify({ requestId: job.requestId, inventoryDigest: digest, counts: Object.fromEntries(policy.DELETION_FAMILIES.map(family => [family, inventory.filter(row => row.family === family).length])), writePerformed: false }, null, 2));
if (args.includes("--execute")) {
  if (!emulator && !args.includes("--allow-production")) throw new Error("PRODUCTION_NOT_AUTHORIZED");
  if (!args.includes("--decision-file")) throw new Error("DECISION_FILE_REQUIRED");
  const approval = JSON.parse(await readFile(option("--decision-file"), "utf8"));
  policy.validateApproval(approval, digest);
  await getFirestore().runTransaction(async transaction => {
    const current = (await transaction.get(ref)).data();
    if (!current || current.requestId !== job.requestId || !["requested", "needs_review"].includes(current.status)) throw new Error("REQUEST_CHANGED");
    transaction.update(ref, { approval, inventoryDigest: digest, status: "approved", approvedAt: FieldValue.serverTimestamp() });
  });
  console.log("Approved. Backend trigger will execute; inspect receipt and retained records before reporting completion.");
}
