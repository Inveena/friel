'use strict';
window.FrielStepPicker=(()=>{
 const V=VisualStudio,K=BlockKit;
 function shell(title){
  const d=document.createElement('dialog');
  d.className='visual-picker';d.setAttribute('aria-label',title);
  d.innerHTML='<div class="vp-title"><h2></h2><button aria-label="Close">×</button></div><div class="vp-body"></div><p role="alert"></p>';
  const heading=d.querySelector('h2'),body=d.querySelector('.vp-body'),error=d.querySelector('p');
  heading.textContent=title;
  d.querySelector('button').onclick=()=>d.close();
  d.onclose=()=>d.remove();
  document.body.append(d);
  const present=()=>{if(!d.open)FrielDialogs.open(d)};
  const act=async fn=>{
   if(body.inert)return;
   body.inert=true;error.textContent='';
   try{await fn()}catch(e){error.textContent=e.message}
   finally{body.inert=false}
  };
  return {d,body,heading,present,act}
 }
 function observe(ctx,back){
  const {body,d,present,act}=shell('Observe a value'),old=ctx.row;
  body.innerHTML='<form><label>Value name<input name="fact" maxlength="72" placeholder="e.g. Principal" required></label><label>Type<select name="type"></select></label><label>Description (optional)<input name="detail" placeholder="e.g. Closing price on the valuation date" maxlength="500"></label><div><button type="button">Cancel</button><button class="primary" type="submit">'+(old?'Save changes':'Add observation')+'</button></div></form>';
  const form=body.querySelector('form'),f=form.elements;
  const amounts=document.createElement('optgroup');
  amounts.label='Currency amounts';
  for(const [k,title] of Object.entries(K.types))if(!K.cash(k))f.type.add(new Option(title,k));
  for(const code of Object.keys(K.types).filter(K.cash).sort())amounts.append(new Option(K.types[code],code));
  f.type.append(amounts);
  if(old){
   f.fact.value=old.name;
   const p=old.observation.output;
   f.type.value=p.type===K.measures.money.id?old.outputUnit:Object.keys(K.types).find(k=>(K.measure(k)?.id||k)===p.type)||'';
   f.detail.value=old.scope?.inputDescriptions?.[old.observation.inputId]??old.outputScope??'';
  }
  K.typePicker(f.type);  form.querySelector('button').onclick=()=>d.close();
  form.onsubmit=ev=>{
   ev.preventDefault();
   const name=f.fact.value.trim(),detail=f.detail.value.trim();
   if(!name){f.fact.focus();return}
   if(!f.type.value)return;
   act(async()=>{await V.observation(ctx,name,f.type.value,detail);d.close();location.assign(V.studio(ctx.id))})
  };
  present();if(back)FrielDialogs.back(d,()=>{d.close();back()})
 }
 async function add(id,advanced){
  const ctx=await V.context(id);
  const {body,d,present}=shell('Add step');
  body.innerHTML='<button class="vp-card"><strong>Observe a value</strong><span>Record a fact for later steps.</span></button><button class="vp-card"><strong>Perform a function</strong><span>Make a decision or calculate a result.</span></button>';
  const [record,build]=body.querySelectorAll('button');
  record.onclick=()=>{d.close();observe(ctx,()=>add(id,advanced))};
  build.onclick=()=>{d.close();location.assign(V.editor(id))};
  const drafts=await V.api('catalog/functions').catch(()=>[]);
  for(const item of drafts.filter(x=>x.kind==='draft'&&x.contract===id)){
   const resume=document.createElement('button');
   resume.textContent='Resume draft · '+item.name;
   resume.onclick=()=>location.assign(V.editor(id,item.occurrence)+'&draft='+encodeURIComponent(item.id));
   body.append(resume)
  }
  present()
 }
 return {add,edit:async(id,step)=>observe(await V.context(id,step))}
})();
