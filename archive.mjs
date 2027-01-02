import {parse,merge} from './csv.mjs'
const $=id=>document.getElementById(id)
const source=$('source'),medium=$('medium'),zone=$('zone')
const clock=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'medium',timeZone:'Europe/Stockholm'})
const date=x=>x.stamp??=clock.format(x.t)
let db,local=[],all=[],filtered=[],offset=0
function transaction(mode,action){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('rows',mode)
    tx.onabort=()=>reject(tx.error)
    const result=action(tx.objectStore('rows'))
    tx.oncomplete=()=>resolve(result?.result)
  })
}
function node(parent,tag,text){
  const n=document.createElement(tag)
  n.textContent=text
  parent.append(n)
  return n
}
const bursts=new Set()
function late(x){return !x.recovered && x.observed && x.observed-x.t>=60000}
function burst(x){return bursts.has(Math.floor(x.t/60000))}
function showMore(){
  for(const x of filtered.slice(offset,offset+50)){
    const card=node($('feed'),'article','')
    const line=node(card,'div','')
    line.className='line'
    node(line,'b',x.app).title=x.pkg
    node(line,'time',date(x))
    node(card,'h3',x.title)
    node(card,'p',x.body)
    const flags=[]
    if(x.recovered)flags.push('Återläst')
    if(late(x))flags.push('Väntan '+Math.floor((x.observed-x.t)/1000)+' s')
    if(burst(x))flags.push('Många samtidigt')
    if(flags.length)node(card,'small',flags.join(' · ')).style.color='#f1c88a'
    if(x.saved){
      const more=node(card,'details','')
      node(more,'summary','Tidsstämplar')
      node(more,'p','Android '+date(x)+'\nObserverad '+(x.observed?clock.format(x.observed):'okänd')+'\nSparad '+clock.format(x.saved))
    }
  }
  offset+=50
  $('more').hidden=offset>=filtered.length
}
import samples from './demo-data.mjs'
const demo=samples.map(([app,r,event,body],i)=>({app,pkg:'demo.'+app,event,body,title:'',id:'demo'+i,t:Date.now()-i*25000,r}))
const regions=['Sverige · riks','Sverige · lokalt','Övriga Norden','Internationellt','Övrigt','Alla regioner','Norge','Danmark','Finland','Storbritannien','USA','Asien','Afrika','Sydamerika','Oceanien']
const countries=[
  ['SVT Nyheter','Dagens Nyheter','Svenska Dagbladet','Aftonbladet','Expressen','Dagens Industri','Sveriges Radio','Omni','TV4 Nyheterna','Vår redaktion'],
  ['NA','Göteborgs-Posten','Nya Wermlands-Tidningen','ÖP','Barometern','VLT','Sydsvenskan','Jönköpings-Posten','Borås Tidning'],
  [],['Al Jazeera','Reuters','AFP','Le Monde','Der Spiegel','El País'],[],[],
  ['Dagbladet','NRK','VG','Aftenposten'],['DR Nyheder','Berlingske','TV 2'],['Yle','HBL'],
  ['BBC','BBC News','Sky News','The Guardian'],['Washington Post','Bloomberg','CNN','The New York Times','Associated Press','NBC News'],
  ['NHK','CNA'],['News24','Daily Nation'],['O Globo','Clarín'],['ABC Australia','RNZ']
]
const localSVT=new Set('Småland Örebro Sörmland Jönköping Västerbotten Västernorrland Öst Dalarna Norrbotten Stockholm Blekinge Väst Uppsala Gävleborg Halland Helsingborg Jämtland Skåne Södertälje Värmland Västmanland'.split(' '))
function mediaNames(){return new Map([...Object.entries({
  "se.svt.svti.android.nyhetsapp": "SVT Nyheter",
  "se.dn": "Dagens Nyheter",
  "se.promedia.NA": "NA",
  "se.svd.start": "Svenska Dagbladet",
  "com.agens.android.vgsnarvei": "VG",
  "se.aftonbladet.start": "Aftonbladet",
  "com.adeprimo.gp": "Göteborgs-Posten",
  "no.db.app": "Dagbladet",
  "se.cookiecrew.NWT": "Nya Wermlands-Tidningen",
  "mobi.mobiletech.apps.android.sydsvenskan": "Sydsvenskan",
  "com.mecom.Berlingske": "Berlingske",
  "se.expressen.launcher": "Expressen",
  "se.mittmedia.blackcap.op": "ÖP",
  "se.gotamedia.MinBarometern": "Barometern",
  "se.mittmedia.blackcap.jp": "Jönköpings-Posten",
  "se.promedia.VLT": "VLT",
  "se.gotamedia.MinBT": "Borås Tidning",
  "com.mywidz.mwp.hb.app.di.android": "Dagens Industri",
  "no.nrk.mobil.app": "NRK",
  "com.bskyb.skynews.android": "Sky News",
  "com.bloomberg.android.plus": "Bloomberg",
  "com.washingtonpost.android": "Washington Post",
  "dk.dr.drnyheder": "DR Nyheder",
  "com.cnn.mobile.android.phone": "CNN",
  "com.aljazeera.mobile": "Al Jazeera",
  "com.thomsonreuters.reuters": "Reuters",
  "bbc.mobile.news.ww": "BBC",
  "se.sr.android": "Sveriges Radio"
}),...local.map(x=>[x.pkg,x.app])])}
function omni(x){
  return /(^|[._-])omni(?:news|ekonomi)?([._-]|$)/i.test(x.pkg)||/^omni(?:$|[ .–-]|ekonomi)/i.test(x.app)
}
let overrides=new Map()
try{overrides=new Map(JSON.parse(localStorage.pcRegions||'[]'))}catch{}
function area(x){
  if(overrides.has(x.pkg))return overrides.get(x.pkg)
  if(omni(x)||/^(TV4 Nyheterna|TV4 Nyheter|DN|SvD|SR Play|Sveriges Radio Play|Omni Ekonomi)$/i.test(x.app))return 0
  if(/^(HD|VK|UNT|Norran|Corren|NT|Smålandsposten|Hallandsposten|Dalarnas Tidningar|GP|Helsingborgs Dagblad|Västerbottens-Kuriren)$/i.test(x.app))return 1
  if(x.pkg==='se.svt.svti.android.nyhetsapp'&&localSVT.has(x.title.trim()))return 1
  if(x.pkg==='se.sr.android')return /^P4\b/i.test(x.title)?1:0
  const i=countries.findIndex(a=>a.includes(x.app))
  return i>=0?i:x.r!==undefined?(x.r===0?0:x.r===1?2:3):4
}
function match(x,r){
  const i=area(x)
  return r===5||r===i||(r===2&&i>=6&&i<=8)||(r===3&&i>=9)
}
for(const [i,name] of regions.entries())$('region').add(new Option(name,i))
$('region').value='5'
const defaults=()=>[0,1,2,3].map(r=>({name:regions[r],r,terms:'',apps:[]}))
let columns=defaults(),view=0,groups=[],timer=null,visible=[]
try{columns=JSON.parse(localStorage.pcLanes||'null')||defaults()}catch{}
function persist(){
  try{localStorage.pcLanes=JSON.stringify(columns)}catch{}
  $('modal').close();draw()
}
function modal(title){
  const box=$('content')
  box.replaceChildren()
  node(box,'h2',title)
  $('modal').showModal()
  return box
}
function edit(i){
  pause()
  const c=columns[i]||{r:5,name:'',terms:'',apps:[]}
  const box=modal(columns[i]?'Ändra kolumn':'Ny kolumn')
  const field=(title,type)=>node(node(box,'label',title),type,'')
  const name=field('Namn','input');name.value=c.name
  const region=field('Region','select')
  regions.forEach((s,j)=>region.add(new Option(s,j)))
  region.value=c.r
  region.onchange=()=>{if(!name.value||regions.includes(name.value))name.value=regions[+region.value]}
  const terms=field('Sökord, separera alternativ med komma','input');terms.value=c.terms
  const only=field(' Endast första pushen i varje grupp','input');only.type='checkbox';only.checked=!!c.only
  node(box,'small','Medier · lämna tomt för alla i regionen')
  const options=node(box,'div','');options.className='options'
  const apps=new Set(c.apps)
  const choices=new Map(all.map(x=>[x.pkg,x.app]))
  for(const pkg of apps)if(!choices.has(pkg))choices.set(pkg,pkg)
  for(const [pkg,label] of [...choices].sort((a,b)=>a[1].localeCompare(b[1],'sv'))){
    const cb=node(node(options,'label',label),'input','')
    cb.type='checkbox';cb.checked=apps.has(pkg)
    cb.onchange=()=>cb.checked?apps.add(pkg):apps.delete(pkg)
  }
  node(box,'button','Spara').onclick=()=>{
    columns[i]={name:name.value.trim()||regions[+region.value],r:+region.value,terms:terms.value.toLowerCase(),apps:[...apps],only:only.checked}
    persist()
    $('board').children[i]?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  if(columns[i]&&columns.length>1)node(box,'button','Ta bort').onclick=()=>{columns.splice(i,1);persist()}
  node(box,'button','Grundkolumner').onclick=()=>{columns=defaults();persist()}
}
$('add').onclick=()=>edit(columns.length)
$('guide').onclick=()=>node(modal('Ungefärliga textgrupper'),'p','Nya händelser är klarröda i 15 sekunder, mörkröda upp till en minut och svagt röda i ytterligare två minuter. Uppföljningar är mer dämpade. Tiden räknas från Androids notistid.\n\nMatchningen använder gemensamma ord inom 45 minuter. Den kan missa översättningar eller blanda ihop händelser. Demo har förvalda grupper. Tryck på ett kort för att kontrollera texterna. Tiderna gäller telefonen.')
const stop=new Set('efter under mellan eller just detta från säger inte enligt till med över finns that with news breaking just nu nyheter uppger ska har för som den det mot att the och'.split(' '))
function cluster(){
  groups=[]
  const recent=[]
  for(const x of [...all].reverse()){
    const raw=(x.title+' '+x.body).toLowerCase()
    const words=new Set((raw.match(/[\p{L}\d]{3,}/gu)||[]).filter(w=>!stop.has(w)))
    while(recent.length&&x.t-recent[0].t>2700000)recent.shift()
    let best=0,peer
    for(const y of recent){
      if(x.event!==undefined){if(y.event===x.event)peer=y;continue}
      const common=[...words].filter(w=>y.words.has(w)).length
      const score=2*common/(words.size+y.words.size||1)
      if(y.raw===raw||(common>=3&&score>=.48&&score>best)){peer=y;best=y.raw===raw?1:score}
    }
    const group=peer?.group||[]
    if(!peer)groups.push(group)
    const repeated=group.some(y=>y.pkg===x.pkg&&y.raw===raw)
    const kind=!peer?'new':repeated?'repeat':best<.68&&[...words].filter(w=>!peer.words.has(w)).length>=3?'detail':''
    Object.assign(x,{words,raw,group,kind})
    group.push(x);recent.push(x)
  }
}
function inspect(rows){
  pause()
  const box=modal('Mottagningsordning')
  node(box,'p','Förslag utifrån textlikhet · Stockholmstid')
  for(const x of rows){
    const a=node(box,'article','')
    node(a,'b',x.app+' · '+date(x))
    if(x.uploaded)node(a,'small',' · Server '+clock.format(x.uploaded))
    node(a,'p',[x.title,x.body].filter(Boolean).join('\n'))
    node(a,'small','+'+Math.round((x.t-rows[0].t)/1000)+' s '+warnings(x))
  }
}
function warnings(x){return [x.recovered?'Återläst':'',late(x)?'Väntan ≥ 60 s':'',burst(x)?'Många samtidigt':''].filter(Boolean).join(' · ')}
function interactive(a,fn){
  a.tabIndex=0;a.setAttribute('role','button');a.onclick=fn
  a.onkeydown=e=>{if(e.key==='Enter')fn()}
}
function card(parent,x){
  const a=node(parent,'article','');a.className=x.kind;a.dataset.time=x.t;a.dataset.push=x.id
  const line=node(a,'div','');line.className='line'
  const icon=node(line,'i',x.app.split(/[- ]/).map(w=>w[0]).join('').slice(0,3).toUpperCase())
  if(icon.textContent.length===1)icon.textContent=x.app.slice(0,2).toUpperCase()
  icon.style.background='hsl('+([...x.app].reduce((n,c)=>n+c.charCodeAt(0),0)%360)+' 45% 36%)'
  node(line,'b',x.pkg==='se.sr.android'?'SR · '+x.title:x.app)
  node(line,'time',date(x).slice(11)).title=date(x)
  if(x.title&&x.title.toLowerCase()!==x.app.toLowerCase()&&x.pkg!=='se.sr.android'&&!/^(nyheter|just nu|breaking news)$/i.test(x.title))node(a,'h3',x.title)
  node(a,'p',x.body||x.title)
  a.classList.toggle('follow',x.kind!=='new')
  mark(a,deskTime())
  const group=x.group.filter(y=>y.t<=+$('seek').value)
  const n=new Set(group.map(y=>y.pkg)).size

  node(a,'small',[group.length>1&&{new:'Först i gruppen',detail:'Möjlig ny uppgift',repeat:'Upprepning'}[x.kind],n>1?n+' medier':'',warnings(x)].filter(Boolean).join(' · '))
  interactive(a,()=>inspect(group))
}
function syncScroll(e){
  const s=e.target
  if(!s.classList.contains('stack')||!$('sync').checked||s.scrollTop===s.auto)return
  const top=s.getBoundingClientRect().top
  const first=[...s.querySelectorAll('article')].find(a=>a.getBoundingClientRect().bottom>top)
  if(!first)return
  for(const other of document.querySelectorAll('.stack')){
    if(other===s)continue
    const a=[...other.querySelectorAll('article')].find(a=>+a.dataset.time<=+first.dataset.time)
    other.scrollTop=!s.scrollTop?0:a?a.offsetTop:other.scrollHeight
    other.auto=other.scrollTop
  }
}
$('board').addEventListener('scroll',syncScroll,true)
function draw(){
  const board=$('board'),seek=$('seek')
  const cursor=+seek.value
  $('moment').textContent=filtered.length?clock.format(cursor):'Ingen träff'
  if(view!==0)return
  const next=filtered.filter(x=>x.t<=cursor)
  if(timer&&next.length===visible.length)return
  visible=next
  const scroll=board.scrollLeft
  board.replaceChildren()
  const specs=[...columns]
  if(visible.some(x=>area(x)===4)&&!columns.some(c=>[4,5].includes(c.r)))specs.push({r:4,name:'Övrigt',terms:'',apps:[]})
  specs.forEach((c,i)=>{
    const lane=node(board,'section','');lane.className='lane'
    lane.style.setProperty('--tone',['#83adfa','#68dcbb','#c79eff','#f6af75','#99bed9'][i%5])
    const terms=c.terms.split(',').map(s=>s.trim()).filter(Boolean)
    const rows=visible.filter(x=>match(x,c.r)&&(!c.only||x.kind==='new')&&(!c.apps.length||c.apps.includes(x.pkg))&&(!terms.length||terms.some(t=>x.raw.includes(t))))
    const h=node(lane,'h2',c.name);h.className='line'
    node(h,'small',rows.length)
    if(columns[i]){
      const btn=node(h,'button','•••');btn.title='Ändra '+c.name;btn.onclick=()=>edit(i)
    }
    const jump=node(h,'button','↑ Senaste')
    jump.hidden=true
    const stack=node(lane,'div','');stack.className='stack';stack.style.position='relative'
    const showJump=()=>{jump.hidden=stack.scrollTop<5}
    stack.addEventListener('scroll',showJump)
    jump.onclick=()=>{stack.scrollTop=0;showJump()}
    let day=''
    for(const x of rows){
      const d=date(x).slice(0,10)
      if(day!==d)node(stack,'small',day=d)
      card(stack,x)
    }
    if(!rows.length)node(stack,'small','Inga pushar i urvalet')
  })
  board.scrollLeft=scroll
  fit()
}
function pause(){clearInterval(timer);timer=null;$('play').textContent='▷ Spela upp'}
const seek=$('seek')
for(const o of $('speed').options){o.value=o.text;o.text+='×'}
$('play').onclick=()=>{
  if(timer)return pause()
  if(!filtered.length||seek.min===seek.max)return
  if(+seek.value>=+seek.max)seek.value=seek.min
  draw()
  $('play').textContent='Ⅱ Pausa'
  timer=setInterval(()=>{
    seek.value=+seek.value+250*Number($('speed').value)
    draw()
    if(+seek.value>=+seek.max)pause()
  },250)
}
seek.oninput=()=>{pause();draw()}
$('finish').onclick=()=>{pause();seek.value=seek.max;refreshLive();draw()}
function showView(){
  pause()
  Array.from($('tabs').children).forEach((b,i)=>b.classList.toggle('on',i===view))
  $('infoBtn').textContent=view?'Flöde':'Info'
  $('toolbar').hidden=$('settings').hidden
  $('sources').hidden=view!==4
  $('stream').hidden=view!==0
  $('events').hidden=view!==1
  $('layout').hidden=view<2||view>3
  $('layout').firstElementChild.hidden=view!==3
  document.querySelector('aside').hidden=view!==2
  seek.min=filtered.at(-1)?.t||0
  seek.max=filtered[0]?.t||0
  seek.value=seek.max
  $('play').disabled=filtered.length<2||seek.min===seek.max
  draw()
  if(view===1){
    const box=$('events');box.replaceChildren()
    node(box,'p','Föreslagna grupper med minst två pushar i urvalet. Tryck för att jämföra texterna och mottagningstiderna.')
    const selected=new Set(filtered)
    for(const group of [...new Set(filtered.map(x=>x.group))]){
      const rows=group.filter(x=>selected.has(x))
      if(rows.length<2)continue
      const a=node(box,'article','')
      node(a,'small',rows.length+' pushar · '+new Set(rows.map(x=>x.pkg)).size+' medier')
      node(a,'h3',rows[0].body||rows[0].title)
      node(a,'small','Först i urvalet · '+rows[0].app+' · '+date(rows[0]))
      interactive(a,()=>inspect(rows))
    }
    if(!box.querySelector('article'))node(box,'p','Inga matchande grupper.')
  }
}
Array.from($('tabs').children).forEach((b,i)=>b.onclick=()=>{view=i;showView()})
for(const id of ['start','end','region'])$(id).oninput=render

function render(){
  const q=$('query').value.toLowerCase().trim(),from=$('from').value,to=$('to').value
  const quality=[()=>true,x=>x.recovered,late,burst][$('quality').selectedIndex]
  filtered=all.filter(x=>quality(x)&&match(x,+$('region').value)&&
    (!$('start').value||date(x).slice(11,16)>=$('start').value)&&
    (!$('end').value||date(x).slice(11,16)<=$('end').value)&&(!medium.value||x.pkg===medium.value)&&
    (!from||date(x).slice(0,10)>=from)&&(!to||date(x).slice(0,10)<=to)&&
    (!q||[x.title,x.body,x.app,x.pkg].some(t=>t.toLowerCase().includes(q))))
  showView()
  $('filterBtn').textContent=(q||from||to||medium.value||$('start').value||$('end').value||$('region').value!=='5'||$('quality').selectedIndex)?'Filter •':'Filter'
  monitor()
  const stats=new Map(),hours=Array(24).fill(0)
  let breaking=0
  for(const x of filtered){
    const row=stats.get(x.pkg)||{name:x.app,n:0}
    row.n++;stats.set(x.pkg,row)
    hours[Number(date(x).slice(11,13))]++
    if(/\b(just nu|breaking)\b/i.test(x.title+' '+x.body))breaking++
  }
  const known=filtered.filter(x=>x.saved)
  $('report').textContent=filtered.filter(burst).length+' i toppar · '+(known.length?known.filter(x=>x.recovered).length+' återlästa · '+known.filter(late).length+' med väntan':'Äldre export')+' · '+(filtered.length-known.length)+' utan extrafält'
  $('heading').textContent=filtered.length+' pushar · '+stats.size+' medier'
  $('feed').replaceChildren()
  offset=0
  showMore()
  if(!filtered.length)node($('feed'),'article',all.length?'Ingen träff. Prova andra filter.':'Här är det tomt ännu. Importera en CSV eller öppna demon.')
  $('apps').replaceChildren()
  for(const [pkg,{n,name}] of [...stats].sort((a,b)=>b[1].n-a[1].n)){
    const btn=node($('apps'),'button',name)
    btn.className='line'
    btn.style.setProperty('--share',100*n/filtered.length+'%')
    node(btn,'span',n)
    btn.onclick=()=>{medium.value=medium.value?'':pkg;render()}
  }
  $('summary').textContent=breaking+' med ”Just nu” eller ”Breaking”'
  $('hours').replaceChildren()
  hours.forEach((v,i)=>{
    const bar=node($('hours'),'button','')
    bar.style.height=Math.max(2,100*v/Math.max(1,...hours))+'%'
    bar.title='Kl. '+i+'–'+(i+1)+' · '+v+' pushar'
    bar.setAttribute('aria-label',bar.title)
    bar.onclick=()=>$('summary').textContent=bar.title
  })
}
const endpoint='https://pushcollector-api.wackner.workers.dev/api/pushes'
let session=null,live=[],pending=false
const liveButton=$('liveButton'),statusLine=$('liveStatus')
function disconnect(message=''){
  if(session){
    session.abort.abort()
    clearTimeout(session.timeout)
  }
  session=null
  clearActivity()
  live=[];pending=false
  $('modal').close()
  $('content').replaceChildren()
  liveButton.textContent='Anslut live'
  statusLine.textContent=message
  $('errors').textContent=message
  if(source.selectedIndex===3)source.selectedIndex=1
  update()
}
function connect(){
  if(session){disconnect();return}
  $('errors').textContent=''
  const box=modal('Anslut live')
  node(box,'p','Ange läsnyckeln PC_READ. Den skickas till pushcollector-api.wackner.workers.dev och hålls bara i minnet tills du kopplar från eller laddar om sidan.')
  node(box,'p','Visar de 100 senast uppladdade pusharna och nya poster var tionde sekund. Välj Kombinerat för att också se ditt lokala arkiv.')
  const history=node(box,'label','Hämta även äldre serverhistorik ')
  const full=node(history,'input','')
  full.type='checkbox'
  const form=node(box,'form','')
  const input=node(form,'input','')
  input.type='password';input.autocomplete='off';input.placeholder='PC_READ';input.required=true
  node(form,'button','Anslut')
  input.focus()
  form.onsubmit=e=>{
    e.preventDefault()
    const key=input.value.trim()
    input.value=''
    if(!/^[!-~]{20,}$/.test(key)){
      statusLine.textContent='Kontrollera läsnyckeln. Minst 20 synliga ASCII-tecken krävs.'
      $('errors').textContent=statusLine.textContent
      $('modal').close();return
    }
    $('modal').close()
    session={key,after:full.checked?0:null,abort:new AbortController()}
    liveButton.textContent='Koppla från'
    statusLine.textContent='Ansluter…'
    panels(null);source.selectedIndex=3;view=0;update();reset()
    poll(session)
  }
}
function refreshLive(){
  if(!pending||timer||$('modal').open||seek.value!==seek.max)return
  pending=false
  const positions=Array.from(document.querySelectorAll('.stack'),s=>{
    if(!s.scrollTop)return null
    const a=Array.from(s.querySelectorAll('article')).find(a=>a.offsetTop+a.offsetHeight>s.scrollTop)
    return a&&[a.dataset.push,s.scrollTop-a.offsetTop]
  })
  update()
  document.querySelectorAll('.stack').forEach((stack,i)=>{
    const pos=positions[i]
    if(!pos)return
    const a=Array.from(stack.querySelectorAll('article')).find(a=>a.dataset.push===pos[0])
    if(a){stack.scrollTop=a.offsetTop+pos[1];stack.auto=stack.scrollTop}
  })
}
async function poll(s){
  if(session!==s||s.busy||document.hidden)return
  clearTimeout(s.timeout)
  s.busy=true
  let wait=10000
  const controller=new AbortController()
  const abort=()=>controller.abort()
  const timeout=setTimeout(abort,15000)
  s.abort.signal.addEventListener('abort',abort)
  try {
    const response=await fetch(endpoint+(s.after===null?'':'?after='+s.after),{
      headers:{Authorization:'Bearer '+s.key},cache:'no-store',credentials:'omit',
      redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal
    })
    if(session!==s)return
    if(response.status===401){disconnect('Läsnyckeln nekades. Kontrollera PC_READ och anslut igen.');return}
    if(!response.ok)throw Error()
    const {rows,after,phone,now,lastUpload,power}=await response.json()
    if(session!==s)return
    if(!Array.isArray(rows)||!Number.isSafeInteger(after)||after<(s.after??0))throw Error()
    s.checked=Date.now()
    s.offset=Number.isFinite(now)?now-s.checked:0
    s.power=power
    s.phone=phone
    s.upload=lastUpload??Math.max(s.upload||0,...rows.map(x=>x.server_received||0))
    s.failed=false
    if(rows.length){
      const names=mediaNames()
      const incoming=rows.map(x=>({
        id:x.id,t:x.received,pkg:x.package,app:x.app||names.get(x.package)||x.package,
        title:x.title||'',body:x.body||'',observed:x.observed,saved:x.saved,
        recovered:x.recovered===1,uploaded:x.server_received
      }))
      live=merge(live,incoming)
      pending=true
    }
    if(s.after!==null&&rows.length===100)wait=500
    s.after=after
    if([0,3].includes(source.selectedIndex))refreshLive()
    statusLine.textContent='● Live · '+live.length+' pushar · kontrollerat '+clock.format(Date.now())+(pending&&[0,3].includes(source.selectedIndex)?' · nya poster väntar på Senaste':'')
  }catch{
    if(session===s)s.failed=true
    if(session===s)statusLine.textContent='Ingen kontakt med liveflödet. Försöker igen om 10 sekunder.'
  }finally{
    clearTimeout(timeout)
    s.abort.signal.removeEventListener('abort',abort)
    s.busy=false
    monitor()
    if(session===s&&!document.hidden)s.timeout=setTimeout(()=>poll(s),wait)
  }
}
liveButton.onclick=connect
document.addEventListener('visibilitychange',()=>{
  if(!session)return
  if(document.hidden)clearTimeout(session.timeout)
  else poll(session)
})
window.addEventListener('pagehide',()=>{if(session)disconnect()})

function update(){
  const selectedApp=medium.value
  const merged=merge(live,local)
  all=[merged,demo,local,live][source.selectedIndex]
  for(const x of all)if(omni(x)&&x.app===x.pkg)x.app=/ekonomi/i.test(x.pkg)?'Omni Ekonomi':'Omni'
  cluster()
  const minutes=new Map()
  bursts.clear()
  for(const x of all){
    const key=Math.floor(x.t/60000)
    if(!minutes.has(key))minutes.set(key,new Set())
    if(minutes.get(key).add(x.pkg).size>=5)bursts.add(key)
  }
  $('counts').textContent='Live '+live.length+'   ·   Lokalt '+local.length+'   ·   Överlapp '+(live.length+local.length-merged.length)+'   ·   Unika '+merged.length
  medium.replaceChildren(new Option('Alla medier',''))
  for(const [pkg,name] of new Map(all.map(x=>[x.pkg,x.app])))medium.add(new Option(name,pkg))
  if([...medium.options].some(o=>o.value===selectedApp))medium.value=selectedApp
  render()
}
$('quality').onchange=render
function day(t){
  $('from').value=$('to').value=clock.format(t).slice(0,10)
  render()
}
$('today').onclick=()=>day(Date.now())
$('latest').onclick=()=>{if(all.length)day(all[0].t)}
function reset(){
  $('region').value='5';$('start').value=$('end').value=''
  $('quality').selectedIndex=0
  for(const id of ['query','from','to','medium'])$(id).value=''
  render()
}
async function ingest(files){
  if(!db||!files.length)return
  try{
    const rows=[]
    for(const file of files){
      const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      for(const row of parse(content))rows.push(row)
    }
    await transaction('readwrite',s=>{for(const x of rows)s.put(x)})
    const prev=local.length
    local=merge(local,rows)
    view=0;source.selectedIndex=0
    update();reset()
    $('notice').textContent=rows.length+' poster inlästa · '+(local.length-prev)+' nya lokala ID'
  }catch(e){$('notice').textContent='Importen avbröts. '+e.message}
}
$('more').onclick=showMore
source.onchange=()=>{
  if(source.selectedIndex===3&&!session){source.selectedIndex=1;update();connect();return}
  update();reset()
}
for(const id of ['query','from','to','medium'])$(id).oninput=render
$('reset').onclick=reset
$('import').onclick=()=>$('files').click()
$('files').onchange=e=>{ingest([...e.target.files]);e.target.value=''}
zone.ondragover=e=>{e.preventDefault();zone.classList.add('active')}
zone.ondragleave=()=>zone.classList.remove('active')
zone.ondrop=e=>{e.preventDefault();zone.ondragleave();ingest([...e.dataTransfer.files])}
$('clear').onclick=async()=>{
  if(!confirm('Radera alla lokalt importerade pushar i denna webbläsare?'))return
  await transaction('readwrite',s=>s.clear())
  local=[];source.selectedIndex=1;update();reset()
  $('notice').textContent='Det lokala arkivet är rensat.'
}
$('import').disabled=$('clear').disabled=true
try{
  db=await new Promise((ok,no)=>{
    const req=indexedDB.open('pushcollector-csv-v1',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('rows',{keyPath:'id'})
    req.onsuccess=()=>ok(req.result)
    req.onerror=()=>no(req.error)
  })
  local=merge([],await transaction('readonly',s=>s.getAll()))
  $('import').disabled=$('clear').disabled=false
}catch{$('errors').textContent='Lokal lagring är spärrad. '}
function fit(){
  const board=$('board')
  if(!board.hidden)board.style.height=Math.max(330,innerHeight-board.getBoundingClientRect().top-scrollY-10)+'px'
}
function deskTime(){
  return Date.now()+([0,3].includes(source.selectedIndex)?session?.offset||0:0)
}
function mark(a,now){
  const age=now-Number(a.dataset.time)
  const tone=age<0?'future':age>=180000?'old':age<15000?'hot':age<60000?'fresh':'warm'
  if(a.dataset.tone!==tone)a.dataset.tone=tone
}
const powerLine=node($('info'),'div','')
function powerText(x){
  const charging=['','Okänd laddstatus','Laddar','Urladdning','Laddar inte','Fulladdad'][x.status]
  return [x.percent+' %',x.plugged?'Ström ansluten':'Batteridrift',charging,x.idle?'Doze aktivt':'Doze av',x.saver?'Batterisparläge på':'Batterisparläge av'].join(' · ')
}
function monitor(){
  const s=session, now=Date.now(), phone=s?.phone
  const contact=Math.max(s?.upload||0,phone?.seen||0)
  const age=contact?Math.max(0,now+s.offset-contact):0
  const mode=['Kombinerat','Demo','Lokalt','Live'][source.selectedIndex]
  const checked=s?.checked?' · Kontrollerat '+clock.format(s.checked).slice(11):''
  const latest=all[0]?' · Senaste push '+date(all[0]).slice(11):''
  const text=mode+latest+checked+(seek.value!==seek.max?' · Historisk vy':'')
  if($('monitor').textContent!==text)$('monitor').textContent=text
  const upload=s?.upload?clock.format(s.upload):'saknas'
  const beat=phone?clock.format(phone.seen)+' · '+(phone.connected?'Lyssnare ansluten vid kontrollen':'Frånkopplad'):'saknas'
  $('health').textContent='Senaste uppladdning · '+upload+' · Separat livstecken · '+beat
  powerLine.textContent=s?.power?'Strömläge '+stamp(s.power.measured)+' · '+powerText(s.power):s?'Ingen strömmätning ännu · kräver Mobil 0.8.2':''
  const warning=!s?'':s.failed||(s.checked&&now-s.checked>35000)?'Ingen kontakt med servern':
    !s.checked?'':!contact?'Väntar på kontakt med telefonen':
    phone&&!phone.connected?'Telefonens notislyssnare är frånkopplad':
    age>=300000?'Varken uppladdning eller livstecken på '+Math.floor(age/60000)+' minuter':''
  const alarm=$('alarm')
  if(alarm.textContent!==warning){alarm.textContent=warning;alarm.hidden=!warning;fit()}
  $('monitor').classList.toggle('online',!!s?.checked&&!warning&&[0,3].includes(source.selectedIndex))
}
$('info').append($('report'))
$('settings').firstElementChild.append($('guide'),$('add'))
const mediaButton=node($('settings').firstElementChild,'button','Medier och regioner')
mediaButton.onclick=()=>{
  const box=modal('Medier och regioner')
  node(box,'p','Gäller alla pushar från appen i den här webbläsaren. Automatiskt behåller uppdelningen av bland annat SR och SVT.')
  const choices=new Map(overrides)
  for(const [pkg,name] of [...new Map(all.map(x=>[x.pkg,x.app]))].sort((a,b)=>a[1].localeCompare(b[1],'sv'))){
    const label=node(box,'label',name)
    const list=node(label,'select','')
    list.add(new Option('Automatiskt',''))
    regions.forEach((r,i)=>{if(i!==5)list.add(new Option(r,i))})
    list.value=choices.get(pkg)??''
    list.onchange=()=>list.value===''?choices.delete(pkg):choices.set(pkg,+list.value)
  }
  node(box,'button','Spara').onclick=()=>{
    overrides=choices
    try{localStorage.pcRegions=JSON.stringify([...choices])}catch{$('notice').textContent='Valen gäller bara tills sidan laddas om.'}
    $('modal').close()
    render()
  }
}
function panels(next){
  if(!$('info').hidden)clearActivity()
  for(const id of ['info','settings','filters']){
    const el=$(id)
    el.hidden=id!==next||!el.hidden
    $(id==='filters'?'filterBtn':id+'Btn').setAttribute('aria-expanded',String(!el.hidden))
  }
  $('toolbar').hidden=$('settings').hidden
  fit()
}
$('filterBtn').onclick=()=>panels('filters')
$('settingsBtn').onclick=()=>panels('settings')
$('infoBtn').onclick=()=>{
  if(view){view=0;showView();panels(null)}
  else panels('info')
}
$('full').hidden=!document.fullscreenEnabled
$('full').onclick=async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen()
    else {panels(null);await document.documentElement.requestFullscreen()}
  }catch{$('errors').textContent='Helskärm kunde inte aktiveras.'}
}
document.onfullscreenchange=()=>{
  $('full').textContent=document.fullscreenElement?'Avsluta helskärm':'Helskärm'
  fit()
}
window.addEventListener('resize',fit)
new ResizeObserver(fit).observe(document.querySelector('header'))
setInterval(()=>{
  if(document.hidden)return
  monitor()
  const now=deskTime()
  for(const a of document.querySelectorAll('.stack article:not([data-tone="old"])'))mark(a,now)
},1000)

source.selectedIndex=1
update()
const drift=node($('info'),'details','')
const driftTitle=node(drift,'summary','Drift per medium och leveranstoppar')
const diagnostics=node(drift,'div','')
let revision=0,activityTimer
function clearActivity(){
  revision++
  clearTimeout(activityTimer)
  diagnostics.replaceChildren()
  drift.open=false
  driftTitle.textContent='Drift per medium och leveranstoppar'
}
function stamp(t){return t?clock.format(t).slice(5):'–'}
function table(parent,head){
  const wrap=node(parent,'div','')
  wrap.className='diag'
  const table=node(wrap,'table','')
  const row=node(table,'tr','')
  for(const name of head)node(row,'th',name)
  return items=>{
    const tr=node(table,'tr','')
    for(const text of items)node(tr,'td',text)
    return tr
  }
}
function peaks(rows){
  const found=[]
  for(const [field,label] of [['t','Android'],['observed','Lyssnare'],['uploaded','Server']]){
    const sorted=rows.filter(x=>x[field]).sort((a,b)=>a[field]-b[field])
    // Keep the densest rolling minute of each overlapping series.
    let start=0,previous
    for(let i=0;i<sorted.length;i++){
      while(sorted[i][field]-sorted[start][field]>=60000)start++
      const n=i-start+1
      if(n<5)continue
      if(!previous||start>previous.end){
        previous={field,label,sorted,start,end:i}
        found.push(previous)
      }else if(n>previous.end-previous.start+1)Object.assign(previous,{start,end:i})
    }
  }
  return found.sort((a,b)=>b.sorted[b.end][b.field]-a.sorted[a.end][a.field])
}
function activityReport(rows,now,scope,power=[]){
  diagnostics.replaceChildren()
  const byApp=new Map()
  for(const x of rows.sort((a,b)=>b.t-a.t)){
    if(!byApp.has(x.pkg))byApp.set(x.pkg,[])
    byApp.get(x.pkg).push(x)
  }
  const hour=3600000
  let flagged=0
  node(diagnostics,'p',scope+' · '+rows.length+' pushar · '+stamp(now)+' · Stockholmstid. Endast medier med poster i underlaget visas.')
  const refresh=node(diagnostics,'button','Uppdatera drift')
  refresh.onclick=loadActivity
  if(power.length){
    const history=node(diagnostics,'details','')
    node(history,'summary','Strömhistorik · '+power.length+' mätningar')
    node(history,'p','Telefonens mättid och serverns mottagningstid visas separat. Luckor kan uppstå i vila. En utebliven mätning visar inte om Doze var aktivt.')
    history.ontoggle=()=>{
      if(!history.open||history.querySelector('table'))return
      const add=table(history,['Mätt','Strömläge','Mottaget'])
      for(const x of power)add([stamp(x.measured),powerText(x),stamp(x.stored)])
    }
  }
  node(diagnostics,'p','Toppar med minst fem pushar inom 60 sekunder. Välj en topp för att jämföra tider. Androids tid visar när notisen publicerades på telefonen. Mediets sändningstid är okänd.')
  const choices=node(diagnostics,'select','')
  choices.setAttribute('aria-label','Leveranstoppar')
  choices.add(new Option('Välj leveranstopp',''))
  const list=peaks(rows)
  for(const [i,p] of list.entries())choices.add(new Option(stamp(p.sorted[p.start][p.field])+' · '+p.label+' · '+(p.end-p.start+1)+' pushar',i))
  if(!list.length)choices.options[0].text='Inga toppar i underlaget'
  const detail=node(diagnostics,'div','')
  choices.onchange=()=>{
    detail.replaceChildren()
    const p=list[choices.value]
    if(!p)return
    const subset=p.sorted.slice(p.start,p.end+1)
    const start=p.sorted[p.start][p.field]
    const before=power.find(x=>x.measured<=start)
    const after=power.filter(x=>x.measured>start).at(-1)
    if(power.length){
      node(detail,'p',before?'Senaste mätning före toppen · '+stamp(before.measured)+' · '+powerText(before):'Ingen tidigare strömmätning')
      if(after)node(detail,'p','Nästa mätning · '+stamp(after.measured)+' · '+powerText(after))
    }
    const span=key=>{
      const times=subset.map(x=>x[key]).filter(Boolean)
      return times.length<2?'–':Math.round((Math.max(...times)-Math.min(...times))/1000)+' s'
    }
    node(detail,'p','Tid från första till sista · Android '+span('t')+' · Lyssnare '+span('observed')+' · Server '+span('uploaded')+' · '+subset.filter(x=>x.recovered).length+' återlästa')
    const add=table(detail,['Medium','Android','Lyssnare','Sparad','Server','Återläst'])
    for(const x of subset)add([x.app,stamp(x.t),stamp(x.observed),stamp(x.saved),stamp(x.uploaded),x.recovered?'Ja':'Nej'])
  }
  node(diagnostics,'p','Gult markerar en ovanligt lång paus. Gränsen är fyra gånger medianen av de senaste 20 intervallen, minst två timmar. Minst tio intervall krävs. Även nätter och nyhetsläget påverkar.')
  const add=table(diagnostics,['Medium','Senaste notis','Senaste uppladdning','1 h','24 h','Paus'])
  for(const items of [...byApp.values()].reverse()){
    const x=items[0],age=Math.max(0,now-x.t)
    const gaps=items.slice(1,21).map((y,i)=>items[i].t-y.t).sort((a,b)=>a-b)
    const mid=Math.floor(gaps.length/2)
    const median=(gaps[mid]+gaps[Math.floor((gaps.length-1)/2)])/2
    const quiet=gaps.length>=10&&age>=Math.max(2*hour,4*median)
    const count=h=>items.filter(y=>y.t>=now-h*hour).length
    const tr=add([x.app,stamp(x.t),stamp(Math.max(...items.map(y=>y.uploaded||0))),count(1),count(24),(quiet?'⚠ ':'')+Math.floor(age/hour)+' h '+Math.floor(age/60000%60)+' min'])
    if(quiet){tr.className='quiet';flagged++}
  }
  driftTitle.textContent='Drift per medium och leveranstoppar · '+flagged+(flagged===1?' ovanligt tyst':' ovanligt tysta')
}
async function loadActivity(){
  const s=session, id=++revision
  clearTimeout(activityTimer)
  if(!s){
    activityReport([...all],Date.now(),'Vald datakälla · anslut live för serverhistorik')
    return
  }
  if(!diagnostics.children.length)diagnostics.textContent='Hämtar tider…'
  try{
    const response=await fetch(endpoint.replace('/pushes','/activity'),{
      headers:{Authorization:'Bearer '+s.key},cache:'no-store',credentials:'omit',
      redirect:'error',referrerPolicy:'no-referrer',signal:s.abort.signal
    })
    if(!response.ok)throw Error()
    const data=await response.json()
    if(id!==revision||session!==s)return
    const names=mediaNames()
    const rows=data.rows.map(x=>{
      const row={pkg:x.package,app:x.app||names.get(x.package)||x.package,t:x.received,observed:x.observed,saved:x.saved,uploaded:x.server_received,recovered:x.recovered===1}
      if(omni(row)&&row.app===row.pkg)row.app='Omni'
      return row
    })
    activityReport(rows,data.now,data.limited?'Live · senaste 3 000 uppladdade poster':'Live · alla uppladdade poster',data.power)
  }catch{
    if(id!==revision)return
    diagnostics.textContent='Kunde inte hämta driftdata. Försöker igen om två minuter.'
  }
  activityTimer=setTimeout(()=>{
    if(drift.open&&!$('info').hidden&&!document.hidden&&!diagnostics.querySelector('details[open]')&&!diagnostics.querySelector('select')?.value)loadActivity()
  },120000)
}
drift.ontoggle=()=>{if(drift.open)loadActivity();else clearActivity()}
