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
  const present=()=>{if(!d.open)d.showModal();(body.querySelector('input,button')||d).focus()};
  const act=async fn=>{
   if(body.inert)return;
   body.inert=true;error.textContent='';
   try{await fn()}catch(e){error.textContent=e.message}
   finally{body.inert=false}
  };
  return {d,body,heading,present,act}
 }
 function observe(ctx){
  const {body,d,present,act}=shell('Record a value'),old=ctx.row;
  body.innerHTML='<form><label>Value name<input name="fact" maxlength="72" placeholder="e.g. Principal" required></label><label>Type and unit<select name="type"></select></label><label>Source<select name="origin"><option>Agreement</option><option>User</option><option>Authorised decision</option><option>External source</option></select></label><label>Source details<input name="detail" placeholder="e.g. Schedule 1, paragraph 2" maxlength="92"></label><div><button type="button">Cancel</button><button class="primary" type="submit">'+(old?'Save changes':'Add observation')+'</button></div></form>';
  const form=body.querySelector('form'),f=form.elements;
  Object.entries(K.types).forEach(([k,title])=>f.type.add(new Option(title,k)));
  f.detail.placeholder='e.g. Schedule 1, paragraph 2';
  f.origin.onchange=()=>{f.detail.placeholder=({'Agreement':'e.g. Schedule 1, paragraph 2','User':'e.g. Trade administrator','Authorised decision':'e.g. Decision by calculation agent','External source':'e.g. Published closing price'})[f.origin.value]};
  if(old){
   f.fact.value=old.name;
   const p=old.observation.output;
   f.type.value=Object.keys(K.types).find(k=>(K.measure(k)?.id||k)===p.type)||'';
   const [origin,...details]=(old.outputScope||'').split(' · ');f.origin.value=origin;f.origin.onchange();f.detail.value=details.join(' · ');
  }
  form.querySelector('button').onclick=()=>d.close();
  form.onsubmit=ev=>{
   ev.preventDefault();
   const name=f.fact.value.trim(),origin=f.origin.value,detail=f.detail.value.trim();
   if(!name){f.fact.focus();return}
   if(!origin||!f.type.value)return;
   act(async()=>{await V.observation(ctx,name,f.type.value,origin+(detail?' · '+detail:''));d.close();location.assign(V.studio(ctx.id))})
  };
  present()
 }
 async function add(id,advanced){
  const ctx=await V.context(id);
  const {body,d,present}=shell('Add step');
  body.innerHTML='<button class="vp-card"><strong>Observe</strong><span>Record a value from a source.</span></button><button class="vp-card"><strong>Determine</strong><span>Use Function Builder to calculate a value or make a decision.</span></button>';
  const [record,build]=body.querySelectorAll('button');
  record.onclick=()=>{d.close();observe(ctx)};
  build.onclick=()=>{d.close();location.assign(V.editor(id))};
  if(advanced){
   const more=document.createElement('details');
   more.innerHTML='<summary>More options</summary><button>Open the advanced editor</button>';
   more.querySelector('button').onclick=()=>{d.close();advanced()};
   body.append(more)
  }
  present()
 }
 return {add,edit:async(id,step)=>observe(await V.context(id,step))}
})();
