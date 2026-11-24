const r=await fetch("http://127.0.0.1:9099/emulator/v1/projects/demo-hrms-test/oobCodes"); const j=await r.json();
const c=(j.oobCodes||[]).filter(x=>x.requestType==="VERIFY_EMAIL"); console.log("verify codes:",c.length, c.map(x=>x.email).join());
const last=c[c.length-1]; if(last){ const a=await fetch(last.oobLink,{redirect:"manual"}); console.log("apply link status",a.status); }
