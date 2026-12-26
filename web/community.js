(() => {
 'use strict';
 const $=id=>document.getElementById(id), params=new URL(location).searchParams;
 const el=(name,text='',cls='')=>{const n=document.createElement(name);n.className=cls;n.textContent=text;return n};
 function tell(message=''){message=String(message||'').replace(/^[A-Z0-9-]+ · /,'');$('alert').textContent=message;$('alert').hidden=!message;}
 function failure(error){tell(error?.message||String(error));}
 const guard=fn=>async(...args)=>{try{tell();await fn(...args)}catch(e){failure(e)}};
 function button(text,fn,cls){const b=el('button',text,cls);b.type='button';b.onclick=guard(fn);return b;}
 const json=(method,body)=>({method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}});
 async function api(path,opts){
   const response=await fetch(path,opts), value=await response.json();
   if(!response.ok)throw Object.assign(Error((value.code||response.status)+" · "+(window.FrielMessage(value.message)||"Request failed")),{code:value.code,status:response.status});
   return value;
 }
 const call=(path,verb='GET',body)=>api(path,body===undefined?undefined:json(verb,body));
 const route='/api/workbench/compositions';
 let current=null, section='contracts', items=[], serial=0, zoom;
 const link=id=>'/?'+new URLSearchParams({composition:id,view:'composition',calculationSequence:'1'});
 const tabNames=['contracts','functions','documents','trash'];
 const code=id=>'/rune-workspace?draftCode=1&composition='+encodeURIComponent(id);
 function showView(view){
    document.body.dataset.view=view;
    $('library').hidden=view!=='home';$('studio').hidden=$('title-block').hidden=view==='home';
    $('editor-fields').hidden=view!=='composition';$('composer-run-dialog').hidden=view!=='run';
    $('contract-logic-page').hidden=view!=='review';
    for(const id of ['view-composition','workflow-test','workflow-rune'])$(id).removeAttribute('aria-current');
    $(view==='run'||view==='review'?'workflow-test':'view-composition').setAttribute('aria-current','page');
    document.title='Friel · '+({home:'Library',composition:'Design Studio',run:'Tests',review:'Review'}[view]||'Library');
    if(current&&view!=='home'){
      const url=new URL(location.href);
      url.searchParams.set('composition',current.packageId);
      url.searchParams.set('view','composition');
      if(view==='run')url.searchParams.set('desk','test');else if(view==='composition')url.searchParams.delete('desk');
      history.replaceState(null,'',url);
    }
 }
 window.FrielManualCode=()=>({open:()=>location.assign(code(current.packageId)),leave(){}});
 const logic=window.FrielContractLogicReview({page:$('contract-logic-page'),api:call,canOpenBatches:()=>false,openTest:intent=>studio.openTest(intent||{})});
 async function openLogicReview(step='',preferCanvas=false,options={}){
    if(!current)return;
    await studio.settle();showView('review');
    try{await logic.open(current.packageId,step,options.revision||0);}
    catch(e){showView('composition');throw e;}
 }
 function adopt(view){
    current=view;
    $('composer-contract-name').textContent=view.composition.name;
    $('title-block').hidden=false;
 }
 const studio=window.FrielNativeComposition({
    api,json,tell,button,text:el,showView,adopt,openLogicReview,refreshList:async()=>{},
    prepareNativeCanvas(){},layout:()=>zoom.applyZoom(),
    fitCanvas:()=>{const result=zoom.fitZoom();$('visual-zoom-frame').scrollTo(0,0);return result;},
    viewport:()=>({zoom:zoom.state.zoom,panX:zoom.state.panX,panY:zoom.state.panY}),
    restoreViewport:v=>{if(v&&[v.zoom,v.panX,v.panY].every(Number.isFinite)){Object.assign(zoom.state,v);zoom.paintZoom();}},
    canvasCard:(kind,label,type,status,index,style,options)=>{
      const card=el('article','','visual-card'),control=button(label,options.onSelect);
      card.append(control,el('small',type));return {card,control};
    }
 });
 zoom=communityZoom(studio);
 for(const [key,icon] of [['view-home','library'],['view-composition','composition'],['workflow-test','test'],['workflow-rune','export']]){
    $(key).prepend(FrielWorkspaceShell.icon(icon));
 }
 for(const id of ['workflow-test','workflow-rune'])$(id).addEventListener('click',()=>tell());
 async function exit(to){if(studio.active()){await studio.retainNavigation();await studio.settle();}location.assign(to);}
 $('view-home').onclick=guard(()=>exit('/?desk=library'));
 document.querySelector('.mark').onclick=guard(async e=>{e.preventDefault();await exit('/');});
 $('view-composition').addEventListener('click',()=>{tell();logic.leave();});
 $('cancel-create').onclick=()=>$('create-dialog').close();
 let renaming=false;
 function form(rename=false){
   renaming=rename;
   $('create-name').value=rename?studio.contractName():'';
   $('create-description').value=rename?current.composition.purpose:'';
   $('create-description').parentElement.hidden=rename;
   $('rename-information').hidden=!rename||!studio.savedSequence();
   $('new-heading').textContent=rename?'Rename contract':'Create a contract';
   $('create').querySelector('[type=submit]').textContent=rename?'Save changes':'Open Design Studio';
   FrielDialogs.open($('create-dialog'));$('create-name').focus();$('create-name').select();
 }
 $('rename-contract').onclick=()=>form(true);
 $('create').onsubmit=guard(async ev=>{
   ev.preventDefault();const submit=ev.currentTarget.querySelector('[type=submit]');
   const name=$('create-name').value.trim();
   if(!name){$('create-name').focus();return;}
   submit.disabled=true;
   try{
     if(!renaming){await studio.create(ev);return;}
     await studio.retainNavigation();
     if(!await studio.renameCurrent(name))await call(route+'/'+current.packageId+'/edit','POST',{action:'renameComposition',name,expectedRevision:current.packageRevision});
     location.assign(link(current.packageId));
   }catch(e){$('create-dialog').close();throw e;}
   finally{submit.disabled=false;}
 });
 const picker=$('function-picker'),pick=$('function-file'),error=$('picker-error');
 $('import-open').onclick=()=>{error.hidden=true;FrielDialogs.open(picker);};
 $('picker-cancel').onclick=()=>picker.close();
 $('picker-choose').onclick=()=>pick.click();
 picker.oncancel=e=>{if(picker.hasAttribute('aria-busy'))e.preventDefault();};
 pick.onchange=async()=>{
   const file=pick.files[0];pick.value='';
   if(!file)return;
   picker.setAttribute('aria-busy','true');
   $('picker-cancel').disabled=$('picker-choose').disabled=true;
   try{
     if(file.size>2097152)throw Error('Choose a file up to 2 MiB.');
     const result=await call('/api/functions/import','POST',{bundle:await file.text()});
     location.assign('/functions#'+encodeURIComponent(result.id));
   }catch(e){
     error.textContent=/CONFLICT-001|different local content|identity already exists/i.test(e.message)
       ?'This function has changed since the backup was made. Your saved copy is unchanged.'
       :/bundle|schema|malformed|parse|invalid json|function file/i.test(e.message)
       ?'Choose a definition or backup exported from Friel.':e.message;
     error.hidden=false;
   }finally{picker.removeAttribute('aria-busy');$('picker-cancel').disabled=$('picker-choose').disabled=false;}
 };
 async function download(id){
    const doc=await call('/api/documents/'+id);
    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(doc.data),c=>c.charCodeAt(0))],{type:'application/octet-stream'}));
    const a=el('a');a.href=url;a.download=doc.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
 }
 const verbs={rename:'Rename',duplicate:'Duplicate',trash:'Move to Trash',restore:'Restore',delete:'Delete permanently'};
 const kinds={contract:'contract',function:'function',draft:'function draft'};
 async function manage(item,action){
   const {id,kind,version,name}=item;
   const description=kinds[kind]+(item.ordinal?' '+item.ordinal:'');
   const request={id,kind,version,action};
   const dialog=el('dialog','','community-dialog library-action'),form=el('form');
   dialog.setAttribute('aria-labelledby','action-heading');
   const naming=action==='rename'||action==='duplicate';
   if(action==='trash')dialog.classList.add('fd-warning');
   const title=el('h2',naming?verbs[action]+' '+description:action==='delete'?'Delete '+description+' “'+name+'” permanently?':'Move '+description+' “'+name+'” to Trash?');
   title.id='action-heading';
   let input;
   if(action!=='restore'){
     form.append(title);
     if(naming){
        const label=el('label',action==='rename'?'Name':'Name of copy');
        input=el('input');input.maxLength=kind==='contract'?120:100;input.required=true;
        input.value=name;
        if(action==='duplicate'){
          const taken=new Set(items.map(x=>x.title.toLowerCase()));
          let n=1;
          do{
            const suffix=n===1?'':' ('+n+')';
            input.value=('Copy of '+name).slice(0,input.maxLength-suffix.length)+suffix;
            n++;
          }while(taken.has(input.value.toLowerCase()));
        }
        label.append(input);form.append(label);
        if(kind==='contract')form.append(el('p',action==='duplicate'?'The copy uses the same function versions. Tests and approvals stay with the original.':'Test and approve the renamed contract before exporting it again.'));
        if(kind==='function')form.append(el('p','Existing contract steps keep their saved versions.'));
        if(kind==='draft'&&item.contract)form.append(el('p','This draft stays linked to its contract.'));
     }else{
        form.append(el('p',action==='trash'?'You can restore this '+kinds[kind]+' from Trash.':kind==='draft'?'This saved draft will be lost. You cannot undo this.':'This removes its saved history, tests and approvals. You cannot undo this.'));
        if(action==='delete')request.confirmation=name;
     }
   }
   const error=el('p','','action-error');error.setAttribute('role','alert');
   const controls=el('div','','form-buttons'),cancel=button('Cancel',()=>dialog.close()),submit=el('button',verbs[action],action==='delete'?'danger':'solid');
   submit.type='submit';controls.append(cancel,submit);form.append(error,controls);dialog.append(form);
   let busy=false;
   async function commit(){
     if(busy)return;
     if(input){request.name=input.value.trim();if(!request.name){error.textContent='Enter a name.';input.focus();return}}
     busy=true;submit.disabled=cancel.disabled=true;
     try{
       const result=await call('/api/catalog','POST',request);
       const tab=section,query=$('filter').value;
       if(dialog.open)dialog.close();
       await refresh(tab);
       if(section!==tab)return;
       if(!naming){$('filter').value=query;render()}
       const focus=$('catalog').querySelector('[data-item="'+result.id+'"] .item-name')||$(section+'-tab');
       focus.focus();
       $('library-feedback').textContent=action==='restore'?'Restored “'+name+'” to '+(kind==='contract'?'Contracts':'Functions')+'.':action==='trash'?'Moved “'+name+'” to Trash.':action==='delete'?'Deleted “'+name+'”.':action==='duplicate'?'Created “'+result.name+'”.':'Renamed to “'+result.name+'”.';
     }catch(e){
       if(dialog.open)error.textContent=e.message;else failure(e);
     }finally{busy=false;submit.disabled=cancel.disabled=false}
   }
   if(action==='restore')return commit();
   dialog.oncancel=e=>{if(busy)e.preventDefault()};
   dialog.onclose=()=>dialog.remove();
   form.onsubmit=e=>{e.preventDefault();commit()};
   document.body.append(dialog);FrielDialogs.open(dialog);
   if(input){input.focus();input.select()}else cancel.focus();
 }
 function actions(item){
   const box=el('div','','library-actions');
   const more=button('•••',()=>{},'library-more');
   more.setAttribute('aria-label','Actions for '+item.name+(item.ordinal?' · '+kinds[item.kind]+' '+item.ordinal:''));
   const pop=el('div','','library-menu');pop.popover='auto';
   more.popoverTargetElement=pop;
   pop.ontoggle=()=>{
     if(!pop.matches(':popover-open'))return;
     const r=more.getBoundingClientRect();
     pop.style.left=Math.max(8,r.right-pop.offsetWidth)+'px';
     pop.style.top=(r.bottom+pop.offsetHeight+10>innerHeight?r.top-pop.offsetHeight-4:r.bottom+4)+'px';
     pop.querySelector('button').focus();
   };
   for(const op of section==='trash'?['delete']:['rename','duplicate','trash']){
     pop.append(button(verbs[op],()=>{pop.hidePopover();more.focus();return manage(item,op)},['trash','delete'].includes(op)?'destructive':''));
   }
   if(item.deleting)box.append(el('small','Deletion incomplete'));
   if(!item.deleting)box.append(section==='trash'?button('Restore',()=>manage(item,'restore')):button('Open',item.go,'item-open'));
   box.append(more,pop);return box;
 }
 for(const node of [window,$('main-content')])for(const event of ['resize','scroll'])node.addEventListener(event,()=>document.querySelector('.library-menu:popover-open')?.hidePopover());
 function render(){
    const list=$('catalog'),query=$('filter').value.trim().toLowerCase();
    const found=items.filter(x=>x.title.toLowerCase().includes(query));
    list.replaceChildren();
    if(!found.length){
      const box=el('div','','no-items');
      box.append(FrielDesign.sketch(0,'library'),el('h2',query?'No matching '+section:'No '+section+' yet'));
      if(section==='trash'&&!query){box.querySelector('h2').textContent='Trash is empty';list.append(box);return}
      box.append(el('p',query?'Try a different name.':{contracts:'Create your first contract in Design Studio.',functions:'Choose New function to start in Function Builder.',documents:'Previously stored reference copies.'}[section]));
      list.append(box);return;
    }
    for(const item of found){
       const row=el('div','',item.draft?'catalog-row saved-draft':'catalog-row');
       row.dataset.item=item.id;
       const what=section==='trash'?el('strong',item.title,'item-name'):button(item.title,item.go,'item-name');
       what.prepend(FrielWorkspaceShell.icon(item.kind==='contract'?'composition':item.kind?'components':'export'));
       row.append(what,el('span',item.detail),item.kind?actions(item):button('Download',item.go,'item-open'));
       list.append(row);
    }
 }
 async function refresh(next){
   const generation=++serial;
   section=next;
   document.title='Friel · Library · '+$(next+'-tab').textContent;
   $('filter').value='';$('filter').placeholder='Search '+next;
   for(const name of tabNames)$(name+'-tab').setAttribute('aria-pressed',String(next===name));
   const primary=$('create-own');
   primary.hidden=next==='documents'||next==='trash';
   $('import-open').hidden=next!=='functions';
   primary.textContent=next==='functions'?'New function':'Create contract';
   primary.onclick=guard(()=>next==='functions'?location.assign('/blocks'):form());
   history.replaceState(null,'',next==='contracts'?'/':'/?desk='+next);
   $('catalog').replaceChildren();
   $('library-feedback').textContent='';
   items=[];
   const rows=await api(next==='documents'?'/api/documents':'/api/catalog/'+next);
   if(generation!==serial)return;
   items=rows.map(x=>{
     const draft=x.kind==='draft';
     const detail=next==='trash'?kinds[x.kind]:draft?'Draft · '+new Date(x.saved).toLocaleString():x.purpose||'';
     return {...x,title:x.name||'Untitled function',draft,detail,go:async()=>{
       if(next==='documents')return download(x.id);
       if(x.kind==='contract')return location.assign(link(x.id));
       if(draft){
         const target=x.contract?VisualStudio.editor(x.contract,x.occurrence):'/blocks';
         return location.assign(target+(target.includes('?')?'&':'?')+'draft='+encodeURIComponent(x.id));
       }
       const visual=await VisualStudio.getFunction(x.id);
       location.assign(visual.document?'/blocks?function='+x.id:'/functions#'+x.id);
     }};
   });
   items.sort((a,b)=>a.title.localeCompare(b.title,undefined,{numeric:true}));
   const groups=new Map();
   for(const item of items){
     const key=item.title.toLowerCase();
     if(!groups.has(key))groups.set(key,[]);
     groups.get(key).push(item);
   }
   for(const group of groups.values())if(group.length>1)group.forEach((item,index)=>{
     if(!item.kind)return;
     item.ordinal=(index+1)+' of '+group.length;
     item.detail=[kinds[item.kind]+' '+item.ordinal,item.detail].filter(x=>x&&x!==kinds[item.kind]).join(' · ');
   });
   render();
 }
 for(const name of tabNames)$(name+'-tab').onclick=guard(()=>refresh(name));
 $('filter').oninput=render;
 document.addEventListener('click',event=>{for(const menu of document.querySelectorAll('.fr-more[open]'))if(!menu.contains(event.target))menu.open=false;});
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 window.FrielLibrary=()=>exit('/');
 guard(async()=>{
    if(!params.has('composition')){
       const legacy=await api('/api/documents').catch(()=>null);
       $('documents-tab').hidden=!!legacy&&!legacy.length;
       const tab=params.get('desk');
       showView('home');await refresh(tab==='trash'||tab==='functions'||(tab==='documents'&&!$('documents-tab').hidden)?tab:'contracts');
       return;
    }
    const desktop=await api('/api/desktop');const waiting=new Map();
    window.FrielDesktop={
      compiler:desktop.compiler,
      preparing(definition,job){
        const id=definition.workflowId,entry={hash:definition.contentHash,job};
        waiting.set(id,entry);
        job.finally(()=>{if(waiting.get(id)===entry)waiting.delete(id);});
      },
      pending(id,hash){const item=waiting.get(id);return item?.hash===hash?item?.job:null;},
      tracking(id,info,name,pending){
        if(current?.packageId===id&&document.body.dataset.view==='run')
          document.title=(pending?'Running test':'Tests')+' · '+current.composition.name;
      }
    };
    if(!desktop.compiler)$('status').textContent='Code verification is unavailable.';
    if(await studio.resume()){
      if(params.get('desk')==='test')await studio.openTest({testId:params.get('case')||'',editDraft:params.has('edit'),fresh:params.has('fresh')});
      else if(params.get('desk')==='function')await studio.openHomeFunction(params);
      return;
    }
    showView('home');await refresh('contracts');
 })();
})();
