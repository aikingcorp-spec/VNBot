import { startChannel } from "./process.js";
import type { ZaloConnections } from "./store.js";
import { ChannelWorker } from "./worker.js";

/** Runs the real bundled listener with offline Bot and OA APIs inside its process. */
export function emulatedChannel(connections: ZaloConnections) {
  let launches = 0;

  const worker = new ChannelWorker(connections, ".", (source, emit, signal) => {
    launches++;
    const emulator = `
      {
        let delivered = false;
        globalThis.fetch=async(url,init)=>{
          const method=new URL(url).pathname.split("/").pop();
          if(method==="access_token" && init.body.get("code")==="grant" && init.body.get("code_verifier"))
            return Response.json({access_token:"access",refresh_token:"refresh"});
          if(method==="getoa" && init.headers.access_token==="access")return Response.json({data:{oa_id:"shop"}});
          if(method==="getMe")return Response.json({ok:true,result:{id:"shop"}});
          if(method==="getUpdates"){
            if(delivered)return new Promise(()=>{});
            delivered=true;
            const updates=[0,1,2,3,4,4].map(i=>({message:{message_id:"m"+i,chat:{id:"abc"},from:{id:"abc",display_name:"Customer"},text:"Question "+i}}));
            return Response.json({ok:true,result:updates});
          }
          if(method==="sendMessage"){
            const {chat_id,text}=JSON.parse(init.body);
            return Response.json({ok:chat_id==="abc"&&text==="Reply",result:{message_id:"answer"}});
          }
          throw new Error("Unexpected emulator operation");
        }
      }
    `;
    return startChannel(launches === 1 ? "process.exit(1);" : emulator + source, emit, signal);
  });
  return { start: () => worker.start(), launches: () => launches };
}
