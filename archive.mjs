import {parse,merge} from './csv.mjs'
const $=id=>document.getElementById(id)
const source=$('source'),medium=$('medium'),zone=$('zone')
const clock=new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'medium',timeZone:'Europe/Stockholm'})
const date=x=>x.stamp??=clock.format(x.t)
let db,local=[],shared=[],all=[],filtered=[],offset=0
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
function render(){
  const q=$('query').value.toLowerCase().trim(),from=$('from').value,to=$('to').value
  const quality=[()=>true,x=>x.recovered,late,burst][$('quality').selectedIndex]
  filtered=all.filter(x=>quality(x)&&(!medium.value||x.pkg===medium.value)&&
    (!from||date(x).slice(0,10)>=from)&&(!to||date(x).slice(0,10)<=to)&&
    (!q||[x.title,x.body,x.app,x.pkg].some(t=>t.toLowerCase().includes(q))))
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
function update(){
  const merged=merge(shared,local)
  all=[merged,shared,local][source.selectedIndex]
  const minutes=new Map()
  bursts.clear()
  for(const x of all){
    const key=Math.floor(x.t/60000)
    if(!minutes.has(key))minutes.set(key,new Set())
    if(minutes.get(key).add(x.pkg).size>=5)bursts.add(key)
  }
  $('counts').textContent='Gemensamt '+shared.length+'   ·   Lokalt '+local.length+'   ·   Överlapp '+(shared.length+local.length-merged.length)+'   ·   Unika '+merged.length
  medium.replaceChildren(new Option('Alla medier',''))
  for(const [pkg,name] of new Map(all.map(x=>[x.pkg,x.app])))medium.add(new Option(name,pkg))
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
    source.selectedIndex=0
    update();reset()
    $('notice').textContent=rows.length+' poster inlästa · '+(local.length-prev)+' nya lokala ID'
  }catch(e){$('notice').textContent='Importen avbröts. '+e.message}
}
$('more').onclick=showMore
source.onchange=update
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
try{
  const response=await fetch('archive.json',{cache:'no-cache'})
  if(!response.ok)throw Error()
  shared=merge([],await response.json())
}catch{$('errors').textContent+='Det gemensamma arkivet kunde inte hämtas.'}
update()
