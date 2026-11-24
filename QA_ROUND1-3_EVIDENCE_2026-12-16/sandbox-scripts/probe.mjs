import tls from "node:tls";
const probe=(port)=>new Promise(res=>{const s=tls.connect({host:"127.0.0.1",port,rejectUnauthorized:false},()=>{});let d="";s.on("data",c=>{d+=c;s.end()});s.on("close",()=>res(d.trim().slice(0,80)));s.on("error",e=>res("ERR "+e.code));setTimeout(()=>{s.destroy();},3000)});
for(const p of [61337,61338,61339]) console.log(p, await probe(p));
