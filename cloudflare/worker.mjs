// PushCollector. Bind D1 as DB and set PC_WRITE and PC_READ as separate secrets.
const origin = 'https://wglitch.github.io'
const timestamp = n => Number.isSafeInteger(n) && n > 0 && n < 1e14
const string = (s,max) => typeof s === 'string' && s.length <= max

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const method = request.method
    const headers = {
      'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff',
      'Access-Control-Allow-Origin':origin,
      'Access-Control-Allow-Methods':'GET, OPTIONS',
      'Access-Control-Allow-Headers':'Authorization',
      'Access-Control-Max-Age':'3600'
    }
    const reply = (data,status=200) => Response.json(data,{status,headers})
    const error = (message,status) => reply({error:message},status)
    if (url.protocol !== 'https:') return error('HTTPS required',400)
    const activity=url.pathname==='/api/activity'
    if ((activity||url.pathname === '/api/pushes') && method === 'OPTIONS')
      return new Response(null,{status:204,headers})
    if (!env.DB) return error('D1 binding DB missing',503)
    const issues=[]
    for (const name of ['PC_READ','PC_WRITE']) {
      const value=env[name]
      if (typeof value!=='string' || !value) {
        issues.push(name+' saknas eller är tom')
        continue
      }
      if (value.length<20) issues.push(name+' är för kort (minst 20 tecken)')
      if (/\s/u.test(value)) issues.push(name+' innehåller blanksteg, radbyte eller annat mellanrum')
      if (/[^!-~\s]/u.test(value)) issues.push(name+' innehåller tecken utanför tillåten ASCII')
    }
    if (env.PC_READ && env.PC_READ===env.PC_WRITE)
      issues.push('PC_READ och PC_WRITE måste vara olika')
    if (issues.length) return error(url.pathname==='/' && method==='GET'
      ? issues.join('. ') : 'Configuration error',503)
    try {
      if (url.pathname==='/' && method==='GET') {
        await env.DB.prepare('SELECT seq FROM pushes LIMIT 1').first()
        return reply({status:'OK',database:'OK'})
      }
      const batch=url.pathname==='/api/batch'
      const heartbeat=url.pathname==='/api/heartbeat'
      const test=url.pathname==='/api/test'
      if (!(activity&&method==='GET') && url.pathname!=='/api/pushes' && !(method==='POST' && (batch||test||heartbeat))) return error('Not found',404)
      if (!['GET','POST'].includes(method)) return error('Method not allowed',405)
      const key = method==='GET' ? env.PC_READ : env.PC_WRITE
      if (request.headers.get('Authorization')!=='Bearer '+key) return error('Unauthorized',401)
      async function powerHistory(limit){
        try {
          const {results}=await env.DB.prepare('SELECT * FROM power_log WHERE stored>=? ORDER BY measured DESC LIMIT ?').bind(Date.now()-604800000,limit).all()
          return results
        } catch(e) {
          if(!String(e).includes('no such table')) throw e
          return []
        }
      }
      if(activity){
        const {results}=await env.DB.prepare('SELECT package,app,received,observed,saved,server_received,recovered FROM pushes ORDER BY seq DESC LIMIT 3001').all()
        return reply({power:await powerHistory(3000),rows:results.slice(0,3000),limited:results.length>3000,now:Date.now()})
      }
      if(heartbeat) {
        if(Number(request.headers.get('Content-Length'))>8192) return error('Too large',413)
        const raw=await request.text()
        if(raw.length>8192)return error('Too large',413)
        let data
        try{data=JSON.parse(raw)}catch{return error('Invalid heartbeat',400)}
        if(typeof data?.connected!=='boolean') return error('Invalid heartbeat',400)
        const samples=data.power??[]
        if(!Array.isArray(samples)||samples.length>40||samples.some(x=>
          !timestamp(x?.at)||!Number.isInteger(x.percent)||x.percent<0||x.percent>100||
          ![1,2,3,4,5].includes(x.status)||![x.plugged,x.idle,x.saver].every(v=>typeof v==='boolean')
        ))return error('Invalid power sample',400)
        const now=Date.now()
        const statements=[
          env.DB.prepare('CREATE TABLE IF NOT EXISTS collector_health (id INTEGER PRIMARY KEY, seen INTEGER, connected INTEGER)'),
          env.DB.prepare('INSERT OR REPLACE INTO collector_health VALUES(1,?,?)').bind(now,Number(data.connected))
        ]
        if(samples.length){
          statements.push(env.DB.prepare('CREATE TABLE IF NOT EXISTS power_log(measured INTEGER PRIMARY KEY,stored INTEGER,percent INTEGER,plugged INTEGER,status INTEGER,idle INTEGER,saver INTEGER)'))
          for(const x of samples)statements.push(env.DB.prepare('INSERT OR IGNORE INTO power_log VALUES(?,?,?,?,?,?,?)')
            .bind(x.at,now,x.percent,+x.plugged,x.status,+x.idle,+x.saver))
          statements.push(env.DB.prepare('DELETE FROM power_log WHERE measured<?').bind(now-604800000))
        }
        await env.DB.batch(statements)
        return reply({status:'OK',stored:samples.length})
      }
      if(test) {
        await env.DB.prepare('SELECT seq FROM pushes LIMIT 1').first()
        return reply({status:'OK'})
      }
      if (method==='GET') {
        const after=url.searchParams.get('after')
        if (after!==null && (!/^\d+$/.test(after)||!Number.isSafeInteger(Number(after))))
          return error('Invalid cursor',400)
        const stmt=after===null ?
          env.DB.prepare('SELECT * FROM pushes ORDER BY seq DESC LIMIT 100') :
          env.DB.prepare('SELECT * FROM pushes WHERE seq>? ORDER BY seq LIMIT 100').bind(Number(after))
        const {results}=await stmt.all()
        if (after===null) results.reverse()
        let phone=null
        try {
          phone=await env.DB.prepare('SELECT seen,connected FROM collector_health WHERE id=1').first()
        } catch(e) {
          if(!String(e).includes('no such table')) throw e
        }
        // Independent of the page cursor, including while loading old history.
        const last=await env.DB.prepare('SELECT server_received FROM pushes ORDER BY seq DESC LIMIT 1').first()
        return reply({phone,power:(await powerHistory(1))[0]??null,lastUpload:last?.server_received??null,now:Date.now(),rows:results,after:results.at(-1)?.seq??Number(after)})
      }
      if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))
        return error('Expected JSON',415)
      if (Number(request.headers.get('Content-Length'))>(batch?1200000:131072)) return error('Too large',413)
      const text=await request.text()
      if (text.length>(batch?1200000:131072)) return error('Too large',413)
      let d
      try { d=JSON.parse(text) } catch { return error('Invalid JSON',400) }
      const items=batch?d:[d]
      if (!Array.isArray(items)||!items.length||items.length>20) return error('Invalid batch',400)
      const valid=[], statements=[]
      for (const d of items) {
        if (!d || !string(d.id,36) || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(d.id) ||
            !string(d.package,255) || !/^[a-zA-Z0-9_.]+$/.test(d.package) ||
            !string(d.title,1000)||!string(d.body,8000)||!timestamp(d.received) ||
            ![d.observed,d.saved].every(v=>v==null||timestamp(v)) ||
            ![null,undefined,0,1,false,true].includes(d.recovered) ||
            !string(d.app??'',255)||!string(d.device??'',128)) {
            if (!batch) return error('Invalid push',400)
            continue
          }
        const insert=env.DB.prepare(
          'INSERT INTO pushes(id,package,app,title,body,received,observed,saved,recovered,device,server_received) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
        ).bind(d.id,d.package,d.app??null,d.title,d.body,d.received,d.observed??null,d.saved??null,
               d.recovered==null?null:Number(d.recovered),d.device??null,Date.now())
        const select=env.DB.prepare('SELECT package,title,body,received FROM pushes WHERE id=?').bind(d.id)
        valid.push(d)
        statements.push(insert,select)
      }
      const results=statements.length?await env.DB.batch(statements):[]
      const accepted=valid.filter((item,i)=>{
        const row=results[2*i+1].results[0]
        return row && ['package','title','body','received'].every(k=>row[k]===item[k])
      }).map(item=>item.id)
      if(batch) return reply({accepted},201)
      if(!accepted.length) return error('Conflicting push ID',409)
      return reply({id:d.id},201)
    } catch {
      return error('Check D1 binding and pushes table',503)
    }
  }
}
