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
  if(rows.shift()?.join('|')!=='id|received|package|app|title|body') throw Error('Välj en CSV från PushCollector 0.3')
  return rows.map((r,i)=>{
    const [id,t,pkg,app,title,body]=r.map(v=>v.replace(/^'(?='|\s*[=+@-])/,''))
    if(r.length!==6||!id||!/^\d{10,13}$/.test(t)||!pkg||!app||!(title||body)) throw Error('Felaktig post '+(i+2))
    return {id,t:Number(t),pkg,app,title,body}
  })
}
export function merge(a,b){
  const all=new Map(a.map(r=>[r.id,r]))
  for(const r of b)all.set(r.id,r)
  return [...all.values()].sort((a,b)=>b.t-a.t)
}
