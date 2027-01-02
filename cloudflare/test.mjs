import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import worker from './worker.mjs'
const sql=new DatabaseSync(':memory:')
sql.exec('CREATE TABLE pushes(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,package TEXT NOT NULL,app TEXT,title TEXT,body TEXT,received INTEGER NOT NULL,observed INTEGER,saved INTEGER,recovered INTEGER DEFAULT 0,device TEXT,server_received INTEGER NOT NULL)')
const DB={
  prepare(query){
    const stmt=()=>sql.prepare(query)
    return {bind(...args){this.args=args;return this},first(){return stmt().get()},all(){return {results:stmt().all(...(this.args||[]))}}}
  },
  batch(stmts){return stmts.map(stmt=>stmt.all())}
}
const env={DB,PC_WRITE:crypto.randomUUID(),PC_READ:crypto.randomUUID()}
async function call(path,key,status,d){
  const res=await worker.fetch(new Request('https://example.org'+path,{
    method:d?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify(d)
  }),env)
  assert.equal(res.status,status)
  return res.json()
}
const path='/api/pushes'
const d={id:crypto.randomUUID(),package:'se.example',title:'Ö',body:'Åäö',received:Date.now()}
await call('/',null,200)
assert.equal((await call(path,env.PC_READ,200)).lastUpload,null)
await call(path,env.PC_READ,401,d)
await call(path,env.PC_WRITE,401)
await call(path,env.PC_WRITE,400,{})
for(let i=0;i<2;i++)assert.equal((await call(path,env.PC_WRITE,201,d)).id,d.id)
await call(path,env.PC_WRITE,409,{...d,title:'other'})
const page=await call(path,env.PC_READ,200)
assert.equal(page.rows.length,1)
assert.equal(page.rows[0].body,d.body)
assert.equal((await call(path+'?after='+page.after,env.PC_READ,200)).rows.length,0)
for(const [value,reason] of [[undefined,'saknas'],['kort','för kort'],[env.PC_WRITE+' ','blanksteg'],[env.PC_WRITE+'ö','ASCII'],[env.PC_READ,'olika']]){
  const broken={...env,PC_WRITE:value}
  const response=await worker.fetch(new Request('https://example.org/'),broken)
  assert.equal(response.status,503)
  const {error}=await response.json()
  assert.ok(error.includes('PC_WRITE') && error.includes(reason))
  assert.ok(!error.includes(env.PC_READ) && !error.includes(env.PC_WRITE))
  const blocked=await worker.fetch(new Request('https://example.org/api/pushes'),broken)
  assert.equal(blocked.status,503)
  assert.equal((await blocked.json()).error,'Configuration error')
}
await call('/api/test',env.PC_READ,401,{})
assert.equal((await call('/api/test',env.PC_WRITE,200,{})).status,'OK')
assert.equal((await call(path,env.PC_READ,200)).rows.length,1)
const group=Array.from({length:20},()=>({...d,id:crypto.randomUUID()}))
await call('/api/batch',env.PC_READ,401,group)
await call('/api/batch',env.PC_WRITE,400,[...group,d])
for(let i=0;i<2;i++)assert.deepEqual((await call('/api/batch',env.PC_WRITE,201,group)).accepted,group.map(x=>x.id))
assert.deepEqual((await call('/api/batch',env.PC_WRITE,201,[{},d,{...d,title:'other'}])).accepted,[d.id])
assert.equal((await call(path,env.PC_READ,200)).rows.length,21)
const beat='/api/heartbeat'
await call(beat,env.PC_READ,401,{connected:true})
await call(beat,env.PC_WRITE,400,{connected:1})
for(const connected of [true,false,true]){
  await call(beat,env.PC_WRITE,200,{connected})
  const result=await call(path,env.PC_READ,200)
  assert.equal(result.phone.connected,Number(connected))
  assert.ok(result.phone.seen<=result.now)
  assert.equal(result.rows.length,21)
}
const historical={...d,id:crypto.randomUUID(),received:1}
const before=Date.now()
await call(path,env.PC_WRITE,201,historical)
const check=await call(path+'?after=999999',env.PC_READ,200)
assert.equal(check.rows.length,0)
assert.ok(check.lastUpload>=before && check.lastUpload<=check.now)
await call(path,env.PC_WRITE,409,{...historical,title:'conflict'})
assert.equal((await call(path,env.PC_READ,200)).lastUpload,check.lastUpload)
await call('/api/activity',env.PC_WRITE,401)
const peak=Array.from({length:26},(_,i)=>({...d,id:crypto.randomUUID(),received:Date.now()+i*1000}))
for(const part of [peak.slice(0,20),peak.slice(20,25),peak.slice(25)]){
  assert.equal((await call('/api/batch',env.PC_WRITE,201,part)).accepted.length,part.length)
}
const activity=await call('/api/activity',env.PC_READ,200)
assert.equal(activity.rows.length,48)
assert.equal(activity.rows[0].received,peak[25].received)
assert.ok(!('title' in activity.rows[0])&&!('body' in activity.rows[0]))
assert.equal(activity.power.length,0)
const sample={at:Date.now(),percent:100,plugged:true,status:5,idle:false,saver:false}
const sendPower=(power,status=200)=>call(beat,env.PC_WRITE,status,{connected:true,power})
await sendPower([{...sample,percent:101}],400)
await sendPower([{...sample,idle:'false'}],400)
await sendPower(Array(41).fill(sample),400)
const power=Array.from({length:40},(_,i)=>({...sample,at:sample.at-i*60000,idle:i>0,plugged:i===0}))
for(let i=0;i<2;i++)assert.equal((await sendPower(power)).stored,40)
await call(beat,env.PC_WRITE,200,{connected:true})
assert.equal((await call(path,env.PC_READ,200)).power.measured,sample.at)
assert.equal((await call('/api/activity',env.PC_READ,200)).power.length,40)
console.log('OK')
