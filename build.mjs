import fs from 'node:fs'
fs.rmSync("site",{recursive:true,force:true})
fs.mkdirSync('site',{recursive:true})
for(const f of ['index.html','demo.html','csv.mjs','archive.mjs','demo-data.mjs','deck.css'])fs.copyFileSync(f,'site/'+f)
