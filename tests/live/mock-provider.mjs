// Deterministic local OpenAI-compatible provider for live OpenCode plugin verification.
// It only speaks /v1/chat/completions SSE and is NOT part of the shipped plugin.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const port=Number(process.argv[2]||45901), logdir=process.argv[3]; if(!logdir) throw new Error('logdir required'); fs.mkdirSync(logdir,{recursive:true});
const calls=new Map();
function send(res,obj){res.write('data: '+JSON.stringify(obj)+'\n\n');}
function chunk(model,delta,finish=null){return {id:'chatcmpl-mock',object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),model,choices:[{index:0,delta,finish_reason:finish}]};}
function tool(name,args){return {id:'call_'+Math.random().toString(36).slice(2,10),type:'function',function:{name,arguments:JSON.stringify(args)}};}
function reply(res,model,content){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'}); send(res,chunk(model,{role:'assistant',content:''})); send(res,chunk(model,{content})); send(res,chunk(model,{},'stop')); res.write('data: [DONE]\n\n'); res.end();}
function call(res,model,name,args){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'}); send(res,chunk(model,{role:'assistant',content:null,tool_calls:[{index:0,...tool(name,args)}]})); send(res,chunk(model,{},'tool_calls')); res.write('data: [DONE]\n\n'); res.end();}
const server=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c; if(req.method==='GET'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({object:'list',data:[{id:'mock',object:'model'}]}));return;} let b;try{b=JSON.parse(raw||'{}')}catch{b={}}; fs.appendFileSync(path.join(logdir,'requests.jsonl'),JSON.stringify({url:req.url,headers:req.headers,body:b})+'\n'); const model=String(b.model||'mock'); const n=(calls.get(model)||0)+1; calls.set(model,n); const msgs=Array.isArray(b.messages)?b.messages:[]; const lastUser=[...msgs].reverse().find(m=>m.role==='user'); const userText=typeof lastUser?.content==='string'?lastUser.content:JSON.stringify(lastUser?.content||'');
try{
 if(model==='mock-tool'){ if(userText.includes('flash-live-marker')) return reply(res,model,'DONE'); if(!msgs.some(m=>m.role==='tool')) return call(res,model,'fl_bash',{command:"printf 'flash-live-ok'"}); return reply(res,model,'DONE'); }
 if(model==='mock-gate'){ const lastRole=msgs[msgs.length-1]?.role; if(lastRole==='tool') return reply(res,model,'DONE'); if(userText.includes('[自动交付门]')) return call(res,model,'write',{path:'GATE_FIXED.txt',content:'fixed by gate repair'}); return call(res,model,'fl_bash',{command:'printf gate-initial'}); }
 if(model==='mock-write'){ const lastRole=msgs[msgs.length-1]?.role; if((userText.includes('FORCE_WRITE') && lastRole!=='tool') || !msgs.some(m=>m.role==='tool')) return call(res,model,'write',{path:'mock-created.txt',content:'created by mock model'}); return reply(res,model,'DONE after write'); }
 return reply(res,model,'MOCK OK');
}catch(e){fs.appendFileSync(path.join(logdir,'errors.log'),String(e?.stack||e)+'\n'); if(!res.headersSent)res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:String(e)}}));}});
server.listen(port,'127.0.0.1',()=>console.log('mock provider listening '+port));
