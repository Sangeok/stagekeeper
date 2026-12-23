import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { inspectHeldChain } from "./held-chain.mjs";
import { github } from "./shadow.mjs";
import { checkPull } from "./rebaseline-controller.mjs";
import { rebaselinePort } from "./rebaseline-port.mjs";
import { SCREEN_APP_IDENTITY } from "./installation-token.mjs";

const repo="Sangeok/stagekeeper";
const decimal=s=>typeof s==="string" && /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s):0;
export async function planRebaseline(port,{pr,head,runId,attempt,checkout}) {
  if(!pr||!runId||attempt!==1) throw new Error("Expected exact PR, SHA, held run ID and judge attempt");
  const p=checkPull(await port.get("/pulls/"+pr),pr,head);
  const record=await inspectHeldChain({repo,pull:p,runId,attempt,port});
  const accessor=rebaselinePort(port,{botId:SCREEN_APP_IDENTITY.botId},{trustedBase:checkout});
  await accessor.requireTrustedRollout(p);
  if(await accessor.journal(head)) throw new Error("A prior reservation exists on this head");
  if(await accessor.collisions(head)!==1) throw new Error("Ambiguous PR head");
  const link=e=>"https://github.com/"+repo+"/actions/runs/"+e.runId+"/artifacts/"+e.judgmentArtifact;
  return {repository:repo,pr,head,base:p.base.sha,original:{...record.original,evidence:link(record.original)},
    corrected:{...record.current,evidence:link(record.current)},fingerprint:record.fingerprint,
    commandPrefix:"/stagekeeper intent-changed v2:"+record.fingerprint+" "};
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const [pr,head,run,attempt,...rest]=process.argv.slice(2);
    if(rest.length) throw new Error("Expected four arguments");
    const checkout=execFileSync("git",["rev-parse","HEAD"],{cwd:fileURLToPath(new URL("../../../",import.meta.url)),encoding:"utf8"}).trim();
    const result=await planRebaseline(github(repo),{pr:decimal(pr),head,runId:decimal(run),attempt:decimal(attempt),checkout});
    process.stdout.write(JSON.stringify(result,null,2)+"\n");
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
