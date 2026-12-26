(() => {
 'use strict';
 const $=id=>document.getElementById(id),id=new URL(location.href).searchParams.get('composition'),make=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
 async function api(path,body){const r=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'}),v=await r.json();if(!r.ok){const e=Error(window.FrielMessage(v.message||v.error?.message)||'This saved version could not be opened.');e.status=r.status;e.code=v.code;throw e;}return v;}
 function action(parent,label,fn){const b=make('button',label);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){notice(e.message,true);}finally{b.disabled=false;}};parent.append(b);return b;}
 function download(name,text,type='text/plain'){const url=URL.createObjectURL(new Blob([text],{type})),a=make('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}
 function code(parent,name,text){const pre=make('pre',text);pre.tabIndex=0;pre.setAttribute('aria-label',name+' source');parent.append(pre);}
 const typeName=port=>({number:'Number',int:'Whole number',boolean:'Boolean',string:'Text',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date and time with zone'}[port?.type]||'Structured value');
 function sidebar(){
  const side=$('contract-nav'),open=$('rune-navigation-open'),close=$('rune-navigation-close'),mobile=matchMedia('(max-width:768px)');
  function set(expanded,focus=false){if(!mobile.matches)expanded=true;document.body.dataset.navigation=expanded?'open':'closed';document.body.dataset.composerSidebar=expanded?'expanded':'collapsed';side.inert=!expanded;for(const b of [open,close])b.setAttribute('aria-expanded',String(expanded));if(focus)(expanded?close:open).focus();}
  open.onclick=()=>set(true,true);close.onclick=()=>set(false,true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mobile.matches&&document.body.dataset.navigation==='open'){e.preventDefault();set(false,true);}});
  document.addEventListener('pointerdown',e=>{if(mobile.matches&&!side.contains(e.target)&&!open.contains(e.target))set(false);});
  side.addEventListener('focusout',e=>{if(mobile.matches&&e.relatedTarget&&!side.contains(e.relatedTarget))set(false);});
  mobile.addEventListener('change',()=>set(!mobile.matches));set(!mobile.matches);
  $('view-home').onclick=()=>location.assign('/?view=home&desk=library');
  const icon=window.FrielWorkspaceShell.iconPaths;
  for(const [id,paths] of [
   ['view-home',['M3 3h4v18H3Z','M10 3h4v18h-4Z','m17 4 4-1 2 17-4 1Z']],
   ['view-composition',['M4 6h6v5H4Z','M14 13h6v5h-6Z','M7 11v5h7']],
   ['workflow-test',['M9 3h6M10 3v7l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3','M8 15h8']],
   ['workflow-rune',['M6 3h8l5 5v13H6Z','M13 3v6h6M9 13h7M9 17h7']],
  ])$(id).prepend(icon(paths));
 }
 function navigation(d){
  const canvas='/?composition='+encodeURIComponent(id)+'&calculationSequence=1';
  for(const [target,suffix] of [['view-composition','&view=composition'],['workflow-test','&view=logic']]){
   const b=$(target);b.disabled=false;b.onclick=()=>location.assign(canvas+suffix);
  }
  $('workflow-test').onclick=()=>location.assign(window.FrielRelease.link(id));
  $('workflow-rune').disabled=false;
  $('workflow-rune').onclick=()=>location.assign('/rune-workspace?draftCode=1&composition='+encodeURIComponent(id));
  if(!d)return;
  $('select-contract').disabled=false;$('select-contract').textContent=d.name;$('select-contract').onclick=()=>location.assign(canvas);
  window.FrielWorkspaceShell.currentContract(d.name);
  const by=new Map(d.steps.map(s=>[s.occurrenceId,s]));for(const [i,key] of d.sequence.entries()){const step=by.get(key);if(!step)continue;const b=make('button','','nav-step');b.type='button';b.setAttribute('aria-label',step.name);b.append(make('span',String(i+1),'composer-nav-number'),make('span',step.name,'composer-nav-name'));b.onclick=()=>location.assign(canvas+'&workflowStep='+encodeURIComponent(key));$('step-list').append(b);}
 }
 let savedDefinition=null,visit=0;
 const host=()=>$('export-host'),notice=(text,visible=false)=>{$('notice').textContent=text;$('notice').classList.toggle('is-visible',visible);};
 function failed(error){const box=make('section','','fr-release');host().setAttribute('aria-busy','false');box.append(make('h2','Could not open the saved contract'),make('p',error.message));
   action(box,'Back to Design Studio',()=>location.assign(studio()));
   host().replaceChildren(box);notice('');
 }

 // Presentation only: retain every character and never interpret source as HTML.
 function paintSource(pre,text,path){
   const extension=path.split('.').pop().toLowerCase(),language={rosetta:'rune',java:'java',json:'json',py:'python',sh:'shell',yml:'yaml',yaml:'yaml',js:'javascript'}[extension];
   if(!language||text.length>200000){pre.textContent=text;return;}
   const keywords=new Set(({
     rune:'namespace version type extends enum func inputs output alias condition post-condition set add if then else empty extract filter map reduce exists absent only-element count sum and or not True False',
     java:'package import static public private protected final class interface enum record extends implements return new if else for while do switch case default break continue throw throws try catch finally null true false this super instanceof var void',
     python:'def class import from as return if elif else for while in is not and or True False None raise try except finally with pass break continue lambda yield',
     javascript:'const let var function return if else for while new class import export from true false null undefined async await throw try catch finally',
     json:'true false null',shell:'if then else elif fi for in do done while case esac function export set',yaml:'true false null yes no'
   }[language]||'').split(' ')),types=new Set('number string date time dateTime zonedDateTime boolean int integer long double float short byte char String Boolean Integer Long Double BigDecimal LocalDate YearMonth DayOfWeek Set List Map Object'.split(' '));
   const comment=['rune','java','javascript'].includes(language)?String.raw`\/\/[^\r\n]*|\/\*[\s\S]*?\*\/`:['python','shell','yaml'].includes(language)?String.raw`#[^\r\n]*`:null;
   const quoted=String.raw`"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'`,triple=language==='python'?String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|`:'';
   const tokens=new RegExp((comment?'('+comment+')|':'')+triple+quoted+String.raw`|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b[A-Za-z_][A-Za-z_0-9-]*\b`,'g');
   const fragment=document.createDocumentFragment();let end=0,count=0;
   for(const match of text.matchAll(tokens)){
     if(++count>20000){pre.textContent=text;return;}
     fragment.append(document.createTextNode(text.slice(end,match.index)));const token=match[0];let kind='';
     if(comment&&match[1]!==undefined)kind='comment';
     else if(token[0]==='"'||token[0]==="'")kind=language==='json'&&/^\s*:/.test(text.slice(match.index+token.length))?'property':'string';
     else if(/^\d/.test(token))kind='number';
     else if(keywords.has(token))kind='keyword';
     else if(types.has(token)||(['rune','java'].includes(language)&&/^[A-Z][A-Za-z_0-9]*$/.test(token)))kind='type';
     fragment.append(kind?make('span',token,'rw-token-'+kind):document.createTextNode(token));end=match.index+token.length;
   }
   fragment.append(document.createTextNode(text.slice(end)));pre.replaceChildren(fragment);
 }

 // The verified manifest maps a business step to an exact source path. The
 // basename alone collapses every generated function into the same choice.
 function packageLabels(pack,paths,definition) {
   const functions=pack.manifest?.functions||pack.functions||[];
   const ordered=[],labels=new Map(),files=new Set(paths);
   function add(path,label) {
     if(!files.has(path)||labels.has(path))return;
     labels.set(path,label);ordered.push(path);
   }
   add(pack.mainFile,'Contract entry point · '+(pack.mainFile||'').split('/').pop());
   const unique=path=>{
     const parts=path.split('/');
     for(let k=1;k<parts.length;k++){
       const suffix=parts.slice(-k).join('/');
       if(!paths.some(other=>other!==path&&(other===suffix||other.endsWith('/'+suffix))))return suffix;
     }
     return path;
   };
   for(const [i,fn] of functions.entries()){
     const path=fn.file,step=fn.name?.trim();
     if(!path||!fn.occurrenceId||!step||functions.some(other=>other!==fn&&(other.file===path||other.occurrenceId===fn.occurrenceId)))continue;
     const duplicate=functions.some(other=>other!==fn&&other.name?.trim()===step);
     const pos=definition?.sequence?.indexOf(fn.occurrenceId)??-1;
     add(path,(pos<0?'':'Step '+(pos+1)+' · ')+step+(duplicate?' · '+unique(path):''));
   }
   for(const path of [...files].sort())add(path,unique(path));
   return {ordered,labels};
 }
 const release=window.FrielRelease;
 const studio=step=>'/?'+new URLSearchParams({composition:id,calculationSequence:1,view:'composition',...(step?{workflowStep:step}:{})});
 function showValue(item,unit){
  if(item?.display)return item.display;
  if(item?.detailsAvailable)return 'View details';
  if(!item?.present)return 'No result';
  const v=item.actual;
  if(v===undefined)return 'View details';
  if(typeof v==='boolean')return v?'Yes':'No';
  if(unit==='%'&&/^-?\d+(\.\d+)?$/.test(v)){
   const [whole,part='']=String(v).replace('-','').split('.');
   const tail=part.slice(2).replace(/0+$/,'');
   return (String(v).startsWith('-')?'-':'')+(whole+part.padEnd(2,'0').slice(0,2)).replace(/^0+(?=\d)/,'')+(tail?'.'+tail:'')+'%';
  }
  return [unit,v].filter(t=>t!==''&&t!=null).join(' ');
 }
 // Read the recorded test, never the editable draft. A missing or changed
 // report leaves the link to the full test in place.
 async function reviewInputs(id,link,c,hash,current){
  if(!c.reportHash||!c.runId)return;
  const report=await api('/api/workbench/contract-tests/composer-workflow/'+id+'/'+encodeURIComponent(c.testId)+'/result');
  if(!current()||!link.isConnected||report.sourceHash!==hash||report.testId!==c.testId||
     report.runId!==c.runId||report.reportHash!==c.reportHash)return;
  const fields=report.testSchema?.fields,inputs=report.inputs;
  if(!Array.isArray(fields)||!inputs||fields.length>3)return;
  if(!fields.length){if(!Object.keys(inputs).length)link.textContent='No inputs';return;}
  if(Object.keys(inputs).length!==fields.length)return;
  const parts=[];
  for(const f of fields){
   const v=inputs[f.id];
   if(!f.name||!Object.hasOwn(inputs,f.id)||!['string','number','boolean'].includes(typeof v)||
      v===''||fields.some(g=>g!==f&&g.name===f.name))return;
   const alias=f.localTypes?.find(t=>t.id===f.contract?.type&&t.kind==='typeAlias'&&t.type==='number')?.name;
   const unit=alias==='Percentage as fraction'?'%':/^Amount in [A-Z]{3}$/.test(alias)?alias.slice(-3):f.unit||f.contract?.unit;
   parts.push(f.name+' '+showValue({present:true,actual:v},unit));
  }
  link.textContent=parts.join(' · ');
 }
 // Both workspaces render the same revision-bound decision and source controls.
 function renderPanel({target,id,definition,s,active,refresh,item,tools={},draft,openCode=false}){
   const hash=definition.contentHash;
   if(!active())return;
   if(s.definitionHash!==hash){
    target.setAttribute('aria-busy','false');target.replaceChildren(make('p','The contract changed. Reopen the current version.'));
    return
   }
   const panel=make('section','','release-panel');
   const current=()=>active()&&panel.isConnected;
   const row=s.cases.find(c=>c.testId===s.testId);
   const approved=s.status==='APPROVED';
   const ready=s.status==='READY';
   const primary=s.cases.find(c=>c.testId===s.primaryTest);
   const pinned=new Set([s.approval?.testId,...(s.approval?.verifiedReplays||[]).map(p=>p.testId)]);
   const failed=new Set(['DIFFERENT','FAILED_RUN','FAILED','UNAVAILABLE','INCONSISTENT','UNVERIFIED']);
   const problems=s.cases.filter(c=>failed.has(c.status));
   const lead=item||(problems.includes(row)&&row)||problems[0]||
     (approved?s.cases.find(c=>c.testId===s.approval?.testId):primary)||row;
   const intro=make('div','','release-summary'),actions=make('div','','release-actions');
   const details=make('details','','release-details'),cases=make('div');
   const status=make('p','','release-notice'),viewer=make('div','','release-source');
   const label='Version '+s.revision;
   const title=make('h2',[label,approved?'Approved for export':ready?'Ready for approval':problems.length?'Needs attention':'Draft'].join(' · '));
   title.setAttribute('role','status');intro.append(title);
   status.setAttribute('role','status');
   panel.append(intro);
   const describe=text=>intro.append(make('p',text));
   if(!item&&lead){
    const line=make('div','','release-example'),input=make('a',lead.name+' · View inputs');
    input.href=release.link(id,{case:lead.testId});
    input.title='Open '+lead.name+' for inputs and results';
    line.append(input);
    if(lead.wholeOutput&&lead.execution==='COMPLETED')
     line.append(make('span','→'),make('strong',[lead.output,showValue(lead.wholeOutput,lead.unit)].filter(Boolean).join(' ')));
    intro.append(line);
    if(lead.expectation&&!lead.conditionEvidence&&!lead.inputError&&lead.status!=='DIFFERENT')describe('Expected '+showValue(lead.expectation,lead.unit));
    void reviewInputs(id,input,lead,hash,current).catch(()=>{});
   }
   for(const c of problems){
    const message=c.status==='FAILED_RUN'&&c.execution==='FAILED'?c.name+' failed. Review the test and retry.':
      c.status==='DIFFERENT'&&c.expectation&&!c.conditionEvidence&&!c.inputError?
     (c===item?'Resolve this difference before approval.':c.name+' · Expected '+showValue(c.expectation,c.unit)+'. Resolve the difference before approval.'):
     release.summary({status:c.status,cases:[c],testId:c.testId});
    const problem=make(c===item?'p':'a',message,'release-problem');
    if(c!==item)problem.href=release.link(id,{case:c.testId});
    intro.append(problem)
   }
   const matched=s.cases.filter(c=>c.status==='TESTED'&&(!approved||pinned.has(c.testId)));
   const remaining=(s.authoredOutcomes||[]).filter(o=>!o.tests.length);
   const overview=[];
   if(matched.length)overview.push(matched.length===1&&matched[0].conditionEvidence?.matched?'Rune confirmed the expected rejection.':
    'Rune matched '+(matched.length===1?'one test.':matched.length+' tests.'));
   if(remaining.length)overview.push(remaining.length===1?'“'+remaining[0].label+'” remains untested.':remaining.length+' outcomes remain untested.');
   if(overview.length)describe(overview.join(' '));
   if(s.approvalUnavailable)describe('Earlier approval retained. Its evidence or source could not be verified.');
   details.append(make('summary','Review details'),cases);
   const reading=s.originalReading, business=reading?.business;
   if(reading&&(business||s.reviewedSteps?.length)){
    const review=make('div');review.append(make('h3','Governing terms and Studio changes'));
    if(business){
     review.append(make('h3','Original reading · '+business.outcome));
     for(const note of business.reviewFindings||[]){
      review.append(make('strong',['Source note',...(note.affected||[]),note.rule].filter(Boolean).join(' · ')),
       make('p',note.message),make('p','The rule was independently confirmed without this reference.'));
      if(note.passage)review.append(make('blockquote',note.passage.quote));
     }
     for(const term of business.terms||[]){
      const passage=term.passage||{};
      review.append(make('strong',[term.subject,passage.source,passage.page?'page '+passage.page:''].filter(Boolean).join(' · ')));
      if(passage.quote)review.append(make('blockquote',passage.quote));
     }
     for(const step of business.steps||[]){
      review.append(make('h4',step.purpose||step.output?.name));
      for(const line of step.logic||[])review.append(make('p',[line.label,line.text].filter(Boolean).join(' · ')));
     }
    }
    review.append(make('h3','Design Studio · Version '+s.revision));
    if(reading.changes?.length){
     for(const item of reading.changes)review.append(make('p',item.change+' · '+item.name+(item.original&&item.original!==item.name?' (was '+item.original+')':'')));
    }else review.append(make('p','No changes since version '+reading.revision+'.'));
    for(const step of s.reviewedSteps||[]){
     review.append(make('strong',step.name));
     if(step.assessment)review.append(make('p',step.assessment));
     if(step.limitation)review.append(make('p',step.limitation));
     for(const ref of step.references||[])if(ref.quote)review.append(make('blockquote',ref.quote));
    }
    if(!business&&!s.reviewedSteps?.some(step=>step.references?.some(r=>r.quote)))
     review.append(make('p','No governing wording is attached.'));
    details.append(review);
   }
   for(const c of s.cases){
    const later=approved&&!pinned.has(c.testId);
    if(later&&!failed.has(c.status))continue;
    const link=make('a','','fr-evidence'),info=make('span'),result=make('span');
    link.href=release.link(id,{case:c.testId});
    const labels={EXPLORATORY:'Earlier test',UNVERIFIED:'Review this test',ADMISSION:'Input rejected before execution',TESTED:'Checked with Rune',UNTESTED:'Saved result',FAILED:'Check failed',
     DIFFERENT:'Needs review',FAILED_RUN:c.busyBeforeDispatch?'Test did not start':'Test failed',UNAVAILABLE:'Result unavailable',
     RUNNING:'Running…',CHECKING:'Checking…',QUEUED:'Waiting to check',INCONSISTENT:'Source differs'};
    info.append(make('strong',c.name));
    if(c.busyBeforeDispatch)info.append(make('small','Other tests were running. Inputs saved. Open to run again.'));
    if(later||c.status!=='TESTED')info.append(make('small',later?'Later test · Needs review':labels[c.status]||'Needs review'));
    if(c.wholeOutput)result.append(make('strong',[c.output,showValue(c.wholeOutput,c.unit)].filter(Boolean).join(' · ')));
    if(c.conditionEvidence)result.append(make('small',c.conditionEvidence.matched?'Rejected by the expected rule':'Expected rule did not match'));
    else if(c.inputError)result.append(make('small','Rejected before the calculation ran'));
    else if(c.expectation)result.append(make('small','Expected '+showValue(c.expectation,c.unit)));
    if(c.status==='TESTED')info.append(make('small',c.businessVerified?'Expected result matched · Rune matched':'Rune matched this result'));
    if(c.difference)result.append(make('small',c.difference));
    link.append(info,result);cases.append(link);
   }
   if(cases.childElementCount>1)details.firstChild.textContent+=' · '+cases.childElementCount+' tests';
   if(s.authoredOutcomes?.length){
    const section=make('section');
    section.append(make('h3','Rule outcomes'));
    for(const outcome of s.authoredOutcomes){
     const names=outcome.tests.map(id=>s.cases.find(c=>c.testId===id)?.name||'Recorded test');
     section.append(make('p',outcome.label+' · '+(names.length?'Tested in '+names.join(', '):'Untested')));
    }
    cases.append(section);
   }

   if(remaining.length)details.append(make('p','You decide whether to test other outcomes. Untested outcomes do not prevent approval.'));
   if(matched.length)details.append(make('p','Approval covers this saved version and the exact code checked. Verification covers only the cases tested. Check the rules against your agreement.'));
   const path='/api/workbench/logic-review/'+encodeURIComponent(id);
   const action=(parent,name,fn,cls='')=>{
    const b=make('button',name,cls);b.type='button';parent.append(b);
    b.onclick=async()=>{
     if(!current()||b.disabled)return;
     b.disabled=true;status.textContent='';
     try{await fn()}catch(e){if(current())status.textContent=e.message}
     finally{b.disabled=false}
    };
    return b
   };
   const add=(name,fn,cls)=>action(actions,name,fn,cls);
   const go=url=>()=>location.assign(url);
   const openTest=c=>tools.open?()=>tools.open(c.testId):go(release.link(id,{case:c.testId}));
   const review=async()=>{
    try{
     const {testId,reportHash,proofHash}=primary;
     await release.get(id,'approve-flow',{testId,reportHash,proofHash,definitionHash:hash,flowBasis:s.flowBasis,evidenceHash:s.evidenceHash});
     if(current())await refresh()
    }catch(e){
     if(current())await refresh();
     if(active()){const warning=target.querySelector('.release-notice');if(warning)warning.textContent=e.message}
    }
   };
   async function readSource(forceDraft=false){
    const checked=ready&&!forceDraft,fromApproval=approved&&!forceDraft;
    const data=fromApproval?await api(path+'/rune-export'):checked?
     await api(path+'/preview-rune',{definitionHash:hash,evidenceHash:s.evidenceHash,batchId:''}):
     await api(path+'/draft-source',{definitionHash:hash});
    if(!current())return;
    if(fromApproval?(!s.approval?.contentHash||data.approval?.contentHash!==s.approval.contentHash||data.approval?.definitionHash!==hash):
       data.definitionHash!==hash||checked&&data.evidenceHash!==s.evidenceHash)
     throw Error('The contract or evidence changed. Reopen the current version.');
    const pack=fromApproval?data.candidate:data;
    const files=Object.keys(pack.files||{}).filter(k=>(!fromApproval&&!checked||k.endsWith('.rosetta')||k==='tools/FrielBindings.java'||((k.startsWith('java/')||k.startsWith('support/'))&&k.endsWith('.java')))&&typeof pack.files[k]==='string').sort();
    if(!files.length)throw Error('No Rune source is available.');
    const wrap=make('section','','f-code'),tools=make('div','','f-code-head'),select=make('select');
    select.setAttribute('aria-label','Source file');
    const {ordered,labels}=packageLabels(pack,files,definition);
    for(const k of ordered)select.add(new Option(labels.get(k),k));
    const locationInfo=make('details'),relative=make('code');
    locationInfo.append(make('summary','File path'),relative);
    if(files.includes(pack.mainFile))select.value=pack.mainFile;
    const scroll=make('div','','f-source'),gutter=make('pre','','f-lines'),code=make('pre','','f-program');
    scroll.tabIndex=0;gutter.setAttribute('aria-hidden','true');
    function show(){
     const text=pack.files[select.value];
     relative.textContent=select.value;select.title=select.value;scroll.setAttribute('aria-label',select.value);
     gutter.textContent=text.split(/\r?\n/).map((_,i)=>i+1).join('\n');
     paintSource(code,text,select.value);scroll.scrollTop=0;scroll.scrollLeft=0;
    }
    select.onchange=show;show();
    tools.append(select,locationInfo,make('span',(fromApproval?'Approved':checked?'Checked':'Draft · Unapproved')+' · '+files.length+' source file'+(files.length===1?'':'s')));
    const declaration=pack.files[pack.mainFile]?.match(/<"Contract result: (\w+)">/);
    const meta=make('div','','rune-summary');
    if(pack.resultName)meta.append(make('strong','Contract result · '+pack.resultName));
    if(pack.resultField){
     const field=pack.files[pack.mainFile]?.split('\n').map(line=>line.trim().split(/\s+/)).find(row=>row[0]===pack.resultField&&row[2]?.startsWith('('));
     meta.append(make('code','contractState → '+pack.resultField+(field?' · '+field[1].split('.').pop():'')))
    }else if(declaration)meta.append(make('strong','Contract result · contractState → '+declaration[1]));
    meta.append(make('span','Saved revision '+definition.revision+' · Rune model version 1'));
    if(pack.mixed||files.some(k=>k.startsWith('java/')||k.startsWith('support/')))meta.append(make('p','Includes Java support files. Keep the package together and follow its instructions.'));
    wrap.append(meta);
    if(pack.roundingInvocation||files.includes('tools/FrielBindings.java')){
     const note=make('details');
     note.append(make('summary','Uses a Java helper for rounding'),make('p','Rune 10.10.0 · Java 21 · Exact half-up v1. Select FrielBindings.java above to inspect the helper. Extract the complete package and run sh build.sh to compile and check it offline.'));
     wrap.append(note)
    }
    if(Object.values(pack.files).some(file=>/^typeAlias AmountIn[A-Za-z]{3}: number/m.test(file)))
     wrap.append(make('p','This version uses numeric amounts. To generate structured amounts, reopen the function in Design Studio and apply it to a new version. Earlier connected steps may also need updating.','rw-muted'));

    action(tools,files.length>1?'Copy selected file':'Copy file',async()=>{
     await navigator.clipboard.writeText(pack.files[select.value]);status.textContent='Source copied.'
    });
    scroll.append(gutter,code);wrap.append(tools,scroll);
    viewer.replaceChildren(wrap);view.textContent='Hide Rune';view.setAttribute('aria-expanded','true');
    select.focus({preventScroll:true});viewer.scrollIntoView({block:'nearest'})
   }
   const view=add('View Rune',async()=>{
    if(viewer.firstChild){viewer.replaceChildren();view.textContent='View Rune';view.setAttribute('aria-expanded','false');return}
    await readSource()
   },'release-main');
   view.setAttribute('aria-expanded','false');
   if(ready&&primary){
    const approve=add('Approve for export',review);
    approve.setAttribute('aria-label','Approve for export · '+label);
    approve.title='Approve '+label+' and the exact code checked'
   }else if(approved){
    add('Download approved package',async()=>{
     try{await FrielContractExport.downloadTested(id,s.approval,'source',current)}
     catch(e){if(current())await refresh();if(active()){const warning=target.querySelector('.release-notice');if(warning)warning.textContent=e.message}}
    })
   }else if(s.status==='NEW'||s.status==='UNCHECKED'||s.status==='MISSING'){
    describe(s.cases.some(c=>c.conditionEvidence?.matched&&c.status==='TESTED')?
     'Run another test that returns a result.':'To approve this version, run a whole-contract test and let Rune verify the result.');
    if(draft)add('Resume draft',go(release.link(id,{case:draft.testId,edit:1})));
    else if(s.previous)add('Retest with previous inputs',go(release.link(id,{reuse:s.previous})));
    else if(!tools.list)add('New test',go(release.link(id,{fresh:1})))
   }else if(release.waiting(s.status)){
    if(!item||!release.waiting(item.rune))describe(release.summary(s))
   }else if(['UNTESTED','FAILED'].includes(s.status)&&row){
    if(row.message)describe(row.message);
    add('Retry check',async()=>{await release.retry(id,s,row);if(current())await refresh()})
   }else if(['FLAGGED','INCOMPLETE'].includes(s.status)){
    describe(s.detail||release.summary(s));
    add('Review step',go(s.status==='FLAGGED'?release.link(id,{reading:s.step}):'/?'+new URLSearchParams({composition:id,calculationSequence:1,view:'composition',workflowStep:s.step||''})))
   }else if(!problems.length)describe(release.summary(s));
   if(item&&tools.reuse&&item.status!=='DIFFERENT')add('Reuse inputs',tools.reuse);
   if(item&&['DIFFERENT','FAILED_RUN','UNVERIFIED'].includes(item.status))
    add(item.status==='FAILED_RUN'?'Review and retry':item.status==='DIFFERENT'?'Review difference':'Review expectation and retest',tools.correct);
   else if(problems.length&&problems[0]!==item)add('Review result',openTest(problems[0]));
   if(item?.status==='EXPLORATORY')describe('Earlier test. Run again to include it in a new review.');
   add('Download draft',()=>FrielContractExport.downloadFile(path+'/draft-zip',{definitionHash:hash},'Friel-draft.zip',current),'release-draft');
   if(ready||approved)action(details,'View unapproved draft',()=>readSource(true));
   if(!item&&!tools.list)action(details,'All tests',go(release.link(id)));
   if(details.childElementCount>2||cases.childElementCount)panel.append(details);
   panel.append(actions,status,viewer);
   details.open=!!target.querySelector('.release-details[open]');
   target.replaceChildren(panel);target.setAttribute('aria-busy','false');
   if(openCode)view.click();
 }
 window.FrielReview=Object.freeze({render:renderPanel});
 if(!$('export-host'))return;
 async function reviewPage(mine,definition){
  const search=new URL(location.href).searchParams;
  const active=()=>mine===visit;
  let initial=search.get('viewCode')==='1';
  const [tests,library]=await Promise.all([api('/api/workbench/contract-tests/composer-workflow/'+id),api('/api/workbench/testing-library/workflow/'+id)]).catch(()=>[[],[]]);
  if(!active())return;
  const draft=tests.find(t=>!t.testScope?.occurrenceId&&!t.submitted&&!t.batchId&&!library.some(r=>r.id===t.testId&&r.deleted)&&(!t.definitionHash||t.definitionHash===definition.contentHash));
  $('page-title').textContent='Generate code';document.title='Friel · Generate code';$('identity').hidden=true;
  const refresh=release.watch(id,active,s=>{
   renderPanel({target:host(),id,definition,s,active,refresh,draft,openCode:initial});
   initial=false;notice('')
  },error=>{
   renderPanel({target:host(),id,definition,active,refresh,s:{status:'UNAVAILABLE',cases:[],definitionHash:definition.contentHash,revision:definition.revision}});
   const warning=host().querySelector('.release-notice');
   warning.textContent=error.message;action(warning,'Try again',refresh);notice('')
  })
 }
 async function start(retry=false){
   navigation(null);
   const mine=++visit;savedDefinition=null;host().setAttribute('aria-busy','true');notice('Checking the saved version…');
   try{
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id||''))throw Error('Open View code from a saved contract.');
    const view=await api('/api/workbench/composer-workflows/'+id);if(mine!==visit)return;
    const definition=view.definition;
    const requested=new URL(location.href).searchParams.get('definitionHash');
    if(!definition||definition.workflowId!==id)throw Error('The saved contract could not be verified.');
    if(!view.saved){
     if(requested)throw Error('The contract changed. Generate code from the current version.');
     throw Object.assign(Error('Save your first step in Design Studio.'),{unsaved:true});
    }
    savedDefinition=definition;
    $('step-list').replaceChildren();navigation(definition);$('identity').textContent=definition.name;
    if(requested&&definition.contentHash!==requested)throw Error('The contract changed. Generate code from the current version.');
    await reviewPage(mine,definition);
   }catch(error){
    if(mine!==visit)return;
    if(!savedDefinition&&(error.status===404||error.unsaved||!id)){
     const panel=make('section','','fr-release recovery');
     let draft=!!error.unsaved;
     // A new contract is stored before its first workflow. Confirm its identity
     // in this library. An old tab or a pinned URL cannot establish that it exists.
     if(error.status===404&&id&&!new URL(location.href).searchParams.has('definitionHash')){
      let record;
      try{record=await api('/api/workbench/compositions/'+id);}
      catch(lookup){
       if(mine!==visit)return;
       if(lookup.status!==404)return failed(lookup);
      }
      if(mine!==visit)return;
      if(record?.nativeComposition===true&&record.packageId===id&&
         Array.isArray(record.steps)&&record.steps.length===0&&
         Array.isArray(record.instruction?.stepOccurrences)&&record.instruction.stepOccurrences.length===0){
       draft=true;
       $('identity').textContent=record.composition.name;
       window.FrielWorkspaceShell.currentContract(record.composition.name);
      }
     }
     panel.append(make('h2',draft?'Save your first step':'Contract unavailable'),make('p',draft?'Save a step in Design Studio to generate draft code.':'This contract could not be found in the current library. Open a saved contract to generate code.'));
     action(panel,draft?'Open Design Studio':'Back to Library',()=>location.assign(draft?studio():'/?view=home&desk=library')).className='rw-primary';
     host().replaceChildren(panel);host().setAttribute('aria-busy','false');notice('');
    }else failed(error);
   }
 }
 window.addEventListener('pagehide',()=>{visit++;});window.addEventListener('pageshow',event=>{if(event.persisted)start();});sidebar();start();
})();
