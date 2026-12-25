// Speaks Gemini Live's message format: the step first, the caller's words after it.
import fs from "node:fs";import { createRequire } from "node:module";
const d=import.meta.dirname;const { WebSocketServer }=createRequire(d+"/../packages/adapters/package.json")("ws");
const log=(...a)=>fs.appendFileSync(d+"/gemini.log",a.map((x)=>typeof x==="string"?x:JSON.stringify(x)).join(" ").slice(0,1500)+"\n");
export default function(server){const wss=new WebSocketServer({noServer:true});
 server.on("upgrade",(q,s,h)=>{if(!q.url.includes("BidiGenerateContent"))return s.destroy();wss.handleUpgrade(q,s,h,(ws)=>{
  const send=(m)=>ws.send(JSON.stringify(m));let n=0,wait,running=false;
  const step=(args,words)=>new Promise((r)=>{wait=r;log("STEP",args);send({toolCall:{functionCalls:[{id:"c"+ ++n,name:"screen",args}]}});if(words)setTimeout(()=>send({serverContent:{inputTranscription:{text:words}}}),30)});
  const parse=(t)=>{try{return JSON.parse(t)}catch{return{}}};
  const act=async(args,words)=>{let r;for(let i=0;i<4;i++){r=await step(args,i?undefined:words);log("GOT",r);const v=parse(r);const w=v.view??v;if(v.error&&/current view/.test(v.error)){args.revision=v.revision;continue}return w}return parse(r)};
  const run=async()=>{running=true;
   let v=await act({kind:"switch",app:"Notepad",intent:"navigate",revision:0},"Mở Notepad giúp anh");log("NOTEPAD",v.app??"none");
   send({serverContent:{turnComplete:true}});await new Promise(r=>setTimeout(r,2500));
   v=await act({kind:"switch",app:"Chrome",intent:"navigate",revision:v.revision??1},"Mở Chrome giúp anh");
   if(!v.tree)v=await act({kind:"observe",revision:v.revision??0});
   log("CHROME",v.app??"none","complete",String(v.treeComplete),"rows",String(v.tree?.split("\n").length));
   const row=v.tree?.split("\n").find((l)=>l.includes("Thêm vào giỏ"));log("BUTTON",row??"missing");
   const e=row?.match(/\[(\d+)\]/)?.[1];if(e)v=await act({kind:"click",element:Number(e),intent:"confirm",revision:v.revision},"Bấm nút Thêm vào giỏ");
   send({serverContent:{turnComplete:true}});log("DONE")};
  ws.on("message",(raw)=>{const m=JSON.parse(raw);if(m.setup){log("SETUP tools",m.setup.tools?.[0].functionDeclarations.map((f)=>f.name).join());return send({setupComplete:{}})}
   if(m.toolResponse){const r=wait;wait=undefined;return r?.(m.toolResponse.functionResponses[0].response.output)}
   if(m.clientContent)return log("CLIENT CONTENT mid-call");
   if(m.realtimeInput&&!running)run()});
  ws.on("close",()=>log("CLOSED"))})})}
