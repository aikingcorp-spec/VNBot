// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { builtinChannel } from "./builtin.js";
import { startProgram } from "./process.js";
import { packaged } from "./registry.js";
import type { ZaloConnections } from "./store.js";
import { ChannelWorker } from "./worker.js";

export { deferred } from "./deferred.js";
export type { Emit } from "./protocol.js";
export { ChannelRelay } from "./relay.js";
export { ChannelWorker } from "./worker.js";

/** Runs the real bundled listener with offline Bot and OA APIs inside its process. */
export function emulatedChannel(connections: ZaloConnections) {
  let launches = 0;
  let codes = 0;
  let sends = 0;

  const worker = new ChannelWorker(
    connections,
    ".",
    (source) => {
      launches++;
      const emulator = `
      {
        let delivered = false;
        globalThis.fetch=async(url,init)=>{
          const method=new URL(url).pathname.split("/").pop();
          if(method==="access_token" && init.body.get("code")==="grant" && init.body.get("code_verifier"))
            return Response.json({access_token:"access",refresh_token:"refresh"});
          if(method==="getoa" && init.headers.access_token==="access")return Response.json({data:{oaid:"shop"}});
          if(method==="getWebhookInfo")return Response.json({ok:true,result:{url:""}});
          if(method==="getMe")return Response.json({ok:true,result:{id:"shop"}});
          if(method==="getUpdates"){
            if(globalThis.crashAfterReady)process.exit(1);
            if(delivered)return new Promise(()=>{});
            delivered=true;
            const updates=[0,1,2,3,4,4].map(i=>({message:{message_id:"m"+i,chat:{id:"abc"},from:{id:"abc",display_name:"Customer"},text:"Question "+i}}));
            return Response.json({ok:true,result:updates});
          }
          if(method==="sendMessage"){
            const {chat_id,text}=JSON.parse(init.body);
            if(text==="Unconfirmed")throw new Error("Reply lost after acceptance");
            return Response.json({ok:chat_id==="abc"&&["Reply","I will check for you"].includes(text),result:{message_id:"answer"}});
          }
          throw new Error("Unexpected emulator operation");
        }
      }
    `;
      const program = startProgram(emulator + source);
      return {
        available: program.available,
        known: program.known,
        open(emit, signal, personal, crashed) {
          const child = program.open(emit, signal, personal, crashed);
          return {
            ...child,
            async call(command, timeout) {
              if (command.type === "start" && command.credentials.way === "personal") {
                const qr =
                  ++codes === 1
                    ? { state: "expired" as const }
                    : { state: "waiting" as const, image: "data:image/png;base64,eA==" };
                await emit({ type: "credentials-changed", credentials: { way: "personal", qr } });
                return {};
              }
              if (command.type === "send") sends++;
              return child.call(command, timeout);
            },
          };
        },
      };
    },
    async function* () {
      const source = await builtinChannel();
      yield { version: "1.0.1", source: `globalThis.crashAfterReady=true;${source}` };
      yield { version: packaged, source };
    },
  );
  return { start: () => worker.start(), launches: () => launches, sends: () => sends };
}
