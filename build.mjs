import fs from 'node:fs'
import {parse,merge} from './csv.mjs'
fs.mkdirSync('site',{recursive:true})
for(const f of ['index.html','demo.html','csv.mjs','archive.mjs','demo-data.mjs','deck.css'])fs.copyFileSync(f,'site/'+f)
const files=fs.readdirSync('shared').filter(f=>/\.csv$/i.test(f)).sort()
const rows=merge([],files.flatMap(f=>parse(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync('shared/'+f)))))
fs.writeFileSync('site/archive.json',JSON.stringify(rows))
const counts=new Map()
for(const x of rows)counts.set(x.pkg,(counts.get(x.pkg)||0)+1)
fs.writeFileSync('site/manifest.json',JSON.stringify({files,total:rows.length,counts:Object.fromEntries(counts)}))
console.log(rows.length,'unika pushar')
