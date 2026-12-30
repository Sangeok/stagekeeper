import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { loopbackPortClosed } from "./tcp-port.mjs";

test("actual loopback listener is not closed, stopped listener is refused",async()=>{
 const server=net.createServer(socket=>socket.end());
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve)});
 const port=server.address().port;
 try{assert.equal(await loopbackPortClosed(port),false);}
 finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
 assert.equal(await loopbackPortClosed(port),true);
});
test("uncertain timeout or non-refusal socket failure rejects rather than passes",async()=>{
 for(const error of [Object.assign(new Error("blocked"),{code:"EACCES"}),null]){
  const socket=new EventEmitter();let closed=false;
  socket.destroy=()=>{closed=true;};
  socket.setTimeout=(_,fn)=>queueMicrotask(()=>error?socket.emit("error",error):fn());
  await assert.rejects(loopbackPortClosed(45431,{connect:()=>socket}),/uncertain|timeout/);
  assert.equal(closed,true);
 }
});
test("invalid port is never considered closed",()=>assert.throws(()=>loopbackPortClosed(0),/Invalid port probe/));
test("pinned Darwin ARM package has only initdb, pg_ctl and postgres; use independent Node reachability",()=>{
 const packageBins=["initdb","pg_ctl","postgres"];
 const scenario=readFileSync(new URL("./scenario.sh",import.meta.url),"utf8");
 const orchestrator=readFileSync(new URL("./run.sh",import.meta.url),"utf8");
 assert.doesNotMatch(scenario,/\bpg_isready\b/);
 for(const bin of packageBins)assert.ok(scenario.includes('"$pg_bin/'+bin+'"'));
 assert.match(scenario,/pg_ctl" -D "\$RUNNER_TEMP\/pgdata" status/);
 assert.match(scenario,/pg_postmaster_start_time|pg_control_system/);
 assert.match(scenario,/inet_server_addr/);
 assert.match(scenario,/ps -o uid=/);
 assert.match(scenario,/tcp-port\.mjs/);
 assert.match(orchestrator,/tcp-port\.mjs/);
 assert.match(scenario,/port_closed \|\| clean=false/);
});
