export function parse(text){
  const rows=[]
  let row=[],field='',quoted=false,closed=false
  function finish(){
    row.push(field)
    if(row.length>1||row[0]) rows.push(row)
    row=[];field='';closed=false
  }
  text=text.replace(/^\uFEFF/,'')
  const fail=()=>{throw Error('Felaktig CSV vid post '+(rows.length+1))}
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quoted){
      if(c!=='"') field+=c
      else if(text[i+1]==='"'){field+=c;i++}
      else {quoted=false;closed=true}
    }else if(c===','){row.push(field);field='';closed=false}
    else if(c==='\n'||c==='\r'){finish();if(c==='\r'&&text[i+1]==='\n')i++}
    else if(closed)fail()
    else if(c==='"'){if(field)fail();quoted=true}
    else field+=c
  }
  if(quoted)fail()
  finish()
  const header=rows.shift()?.join('|')
  const base='id|received|package|app|title|body'
  const extra=header===base+'|observed|saved|recovered'
  if(!extra&&header!==base)throw Error('Välj en CSV från PushCollector')
  return rows.map((r,i)=>{
    const [id,t,pkg,app,title,body]=r.map(v=>v.replace(/^'(?='|\s*[=+@-])/,''))
    if(r.length!==(extra?9:6)||!id||!/^\d{10,13}$/.test(t)||!pkg||!app||!(title||body)) throw Error('Felaktig post '+(i+2))
    const item={id,t:Number(t),pkg,app,title,body}
    if(extra){
      if(!/^\d{10,13}$/.test(r[7])||(r[6]&&!/^\d{10,13}$/.test(r[6]))||!['0','1'].includes(r[8]))throw Error('Felaktiga tidsfält på rad '+(i+2))
      Object.assign(item,{observed:Number(r[6])||null,saved:Number(r[7]),recovered:r[8]==='1'})
    }
    return item
  })
}
export function merge(a,b){
  const all=new Map(a.map(r=>[r.id,r]))
  for(const r of b)all.set(r.id,r)
  return [...all.values()].sort((a,b)=>b.t-a.t)
}
