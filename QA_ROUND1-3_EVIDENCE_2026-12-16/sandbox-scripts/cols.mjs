const base="http://127.0.0.1:8085/v1/projects/demo-hrms-test/databases/(default)/documents";
const h={Authorization:"Bearer owner"};
const ids=(await fetch(base+":listCollectionIds",{method:"POST",headers:{...h,"Content-Type":"application/json"},body:"{}"}).then(r=>r.json())).collectionIds;
console.log(ids.join(", "));
for(const c of ids.filter(c=>/audit|notif|workReport/i.test(c))){const d=await fetch(`${base}/${c}?pageSize=100`,{headers:h}).then(r=>r.json()); const docs=d.documents||[]; console.log("==",c,docs.length); for(const x of docs.slice(-8)){const f=x.fields||{}; console.log("  ",["action","type","title","message","employeeId","status","recipientId"].map(k=>f[k]&&k+"="+Object.values(f[k])[0]).filter(Boolean).join(" | ").slice(0,200));}}
