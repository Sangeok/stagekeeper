import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const inventories = Object.freeze({
  "new-user": "seed-templates template-cutover fixture server-start repository plugin-install device-check register harness-json dry-run generate mcp-add mcp-connected client-config project-sync commit rerun-unchanged rerun-sync upgrade-pro pro-dry-run pro-generate pro-sync secret-scan".split(" "),
  update: "seed-templates fixture server-start repository previous-plugin template-cutover previous-register previous-harness-json previous-dry-run previous-generate previous-mcp-add previous-mcp-connected previous-client-config previous-project-sync previous-commit plugin-install mcp-unchanged device-check update-dry-run update-generate update-sync secret-scan".split(" "),
});
const SHA = /^[a-f0-9]{40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const stepNames=new Set([...inventories["new-user"],...inventories.update,"server-cleanup"]);
const failureNames=new Set([...stepNames,"unexpected"]);
const modes = ["new-user", "update"];
const allowedFields = new Set(["client","clientVersion","pluginVersion","osVersion","os","scenario","pluginSource","pluginCommit","previousCommit","templatesCommit","steps","seconds","result","failure"]);
const own = (obj, fields) => obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).length === fields.length && fields.every(k => Object.hasOwn(obj,k));
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const trim = text => typeof text === "string" ? text.trim() : "";
const int = text => /^\d+$/.test(trim(text)) ? Number(trim(text)) : NaN;

function read(root, name, limit = 65_536) {
  const file = join(root, name);
  if (!existsSync(file)) return null;
  const value = readFileSync(file, "utf8");
  return value.length <= limit ? value : null;
}
export function canRunNext(receipt) {
  // Do not use a masked step conclusion. Proceed after an ordinary failed test
  // only when the previous user had a confirmed safe cleanup.
  return trim(receipt?.cleanup) === "true";
}
export function readScenario(root) {
  return Object.fromEntries([
    ["setup","setup.txt"],["cleanup","cleanup.txt"],["rawExit","process-exit.txt"],["smokeExit","smoke-exit.txt"],
    ["db","db-initial.json"],["keychain","keychain-evidence.txt"],["stdout","smoke-stdout.log"],["phase","failed-phase.txt"],
    ["cli","client-version.txt"],["uid","uid.txt"],["port","port.txt"],["home","home.txt"]
  ].map(([k,file])=>[k,read(root,file)]));
}
export function readSummary(stdout) {
  if (typeof stdout !== "string" || stdout.length > 65_536) return null;
  const record = parse(stdout.trim().split(/\r?\n/).at(-1));
  if (!record || typeof record !== "object" || Array.isArray(record) || Object.keys(record).some(k=>!allowedFields.has(k))) return null;
  // Do not publish arbitrary raw output. Only recognized, typed receipt fields are safe.
  if (record.client !== "claude" || !modes.includes(record.scenario) || record.os !== "darwin-arm64" ||
      typeof record.osVersion!=="string" || !/^15\.\d+(?:\.\d+)?$/.test(record.osVersion??"") || record.pluginSource !== "github-branch" ||
      !["pass","fail","skip"].includes(record.result) || !Array.isArray(record.steps) ||
      record.steps.some(step=>!own(step,["step","result"]) || !stepNames.has(step.step) || !["pass","fail","skip"].includes(step.result)) ||
      !Number.isSafeInteger(record.seconds) || record.seconds < 0 ||
      ["pluginCommit","previousCommit","templatesCommit"].some(k=>Object.hasOwn(record,k)&&!SHA.test(record[k])) ||
      ["clientVersion","pluginVersion"].some(k=>Object.hasOwn(record,k)&&!VERSION.test(record[k])) ||
      (Object.hasOwn(record,"failure") && !failureNames.has(record.failure))) return null;
  return record;
}
function checkInitial(db, home) {
  const keys=["users","projects","templates","releases","deployments"];
  return own(db,["counts","channels","systemId","dataDirectory"]) && own(db.counts,keys) &&
    keys.every(k=>db.counts[k]===0) && Array.isArray(db.channels) && db.channels.length===1 &&
    db.channels.every(c=>own(c,["id","activeReleaseId","revision","mode","legacyWritesBlocked"]) && c.id==="default" && c.activeReleaseId===null && c.revision===0 && c.mode==="legacy" && c.legacyWritesBlocked===false) &&
    /^\d{10,20}$/.test(db.systemId??"") && db.dataDirectory===home+"/tmp/pgdata";
}
export function evaluateOne(mode, receipt, refs) {
  const reasons=[];
  const summary=readSummary(receipt?.stdout);
  const home=trim(receipt?.home);
  const uid=int(receipt?.uid),port=int(receipt?.port),rawExit=int(receipt?.rawExit),smokeExit=int(receipt?.smokeExit);
  const db=parse(receipt?.db);
  if (trim(receipt?.setup)!=="ready") reasons.push("setup-not-complete");
  if (!canRunNext(receipt)) reasons.push("cleanup-not-confirmed");
  if (!Number.isSafeInteger(rawExit) || rawExit!==0 || smokeExit!==0 || smokeExit!==rawExit) reasons.push("raw-process-or-smoke-exit-not-zero");
  if (uid!==(mode==="new-user"?20101:20102) || port!==(mode==="new-user"?45431:45432) || !/^\/Users\/sktrial[nu]\d+$/.test(home) ||
      trim(receipt?.keychain)!==home+"/Library/Keychains/stagekeeper-trial.keychain-db") reasons.push("native-identity-not-confirmed");
  if (!checkInitial(db,home)) reasons.push("database-not-clean");
  const expected= inventories[mode];
  if(!summary || summary.scenario!==mode || summary.pluginCommit!==refs.candidate || summary.templatesCommit!==refs.template ||
      (mode==="update"?summary.previousCommit!==refs.previous:Object.hasOwn(summary,"previousCommit")) ||
      summary.pluginVersion!=="0.6.47" || !VERSION.test(summary.clientVersion??"") ||
      trim(receipt?.cli)!==summary.clientVersion+" (Claude Code)" && trim(receipt?.cli)!==summary.clientVersion ||
      summary.result!=="pass" || Object.hasOwn(summary,"failure") || summary.steps.length!==expected.length ||
      expected.some((step,i)=>summary.steps[i]?.step!==step||summary.steps[i]?.result!=="pass")) reasons.push("exact-native-summary-not-pass");
  return {mode,ok:reasons.length===0,reasons,summary,identity:{uid,port,home,systemId:checkInitial(db,home)?db.systemId:null}};
}
export function evaluateBoth(receipts, refs, crossIsolation) {
  const legs=modes.map(mode=>evaluateOne(mode,receipts[mode],refs));
  const [a,b]=legs.map(x=>x.identity);
  const isolation= crossIsolation===true && a.uid!==b.uid && a.port!==b.port && a.home!==b.home &&
    Boolean(a.systemId&&b.systemId&&a.systemId!==b.systemId);
  return {ok:isolation&&legs.every(x=>x.ok),isolation,legs};
}
function main(argv) {
  if(argv[0]==="--can-continue") return canRunNext(readScenario(argv[1]))?0:1;
  const [root,candidate,previous,template,workflowSha]=argv;
  if (![candidate,previous,template,workflowSha].every(v=>SHA.test(v??"")) || candidate===workflowSha) throw new Error("Invalid trial provenance");
  const refs={candidate,previous,template,workflowSha};
  const receipts=Object.fromEntries(modes.map(mode=>[mode,readScenario(join(root,mode))]));
  const result=evaluateBoth(receipts,refs,trim(read(root,"cross-isolation.txt"))==="true");
  const record={kind:"single-lease-branch-trial-not-release",refs,runner:{os:process.platform,arch:process.arch},result};
  // Only schema-validated summaries are printed; user homes/IDs and DB identifiers are
  // disposable machine metadata. Full command logs/private templates are never uploaded.
  if(process.platform!=="darwin"||process.arch!=="arm64") return 1;
  console.log(JSON.stringify(record));
  if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,"Single ARM lease trial (not a release gate)\n\n"+JSON.stringify(record,null,2)+"\n");
  for(const leg of result.legs) {
    if(leg.summary && process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT,"summary_macos_"+(leg.mode==="new-user"?"new_user":"update")+"="+JSON.stringify(leg.summary)+"\n");
    }
  }
  return result.ok?0:1;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  try{process.exitCode=main(process.argv.slice(2));}catch{console.error("Trial receipt could not be evaluated.");process.exitCode=1;}
}
