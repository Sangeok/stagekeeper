import net from "node:net";
import { fileURLToPath } from "node:url";

export function loopbackPortClosed(port,{connect=net.createConnection,timeoutMs=1000}={}) {
 if(!Number.isSafeInteger(port)||port<1||port>65535||!Number.isSafeInteger(timeoutMs)||timeoutMs<1) throw new Error("Invalid port probe");
 return new Promise((resolve,reject)=>{
  const socket=connect({host:"127.0.0.1",port});
  let settled=false;
  const finish=(error,value)=>{
   if(settled)return;
   settled=true;
   socket.destroy();
   if(error)reject(error);
   else resolve(value);
  };
  socket.once("connect",()=>finish(null,false));
  socket.on("error",error=>error.code==="ECONNREFUSED"?finish(null,true):finish(new Error("Loopback reachability uncertain")));
  socket.setTimeout(timeoutMs,()=>finish(new Error("Loopback reachability timeout")));
 });
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]) {
 const value=process.argv[2]??"";
 if(!/^\d+$/.test(value)){process.exitCode=2;}
 else {
  try{process.exitCode=await loopbackPortClosed(Number(value))?0:1;}
  catch{process.exitCode=2;}
 }
}
