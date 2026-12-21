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
  $('workflow-rune').disabled=false;$('workflow-rune').onclick=()=>document.querySelector('h1').focus();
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
 function packageLabels(pack,paths) {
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
     const pos=savedDefinition?.sequence?.indexOf(fn.occurrenceId)??-1;
     add(path,(pos<0?'':'Step '+(pos+1)+' · ')+step+(duplicate?' · '+unique(path):''));
   }
   for(const path of [...files].sort())add(path,unique(path));
   return {ordered,labels};
 }
 const release=window.FrielRelease;
 const studio=step=>'/?'+new URLSearchParams({composition:id,calculationSequence:1,view:'composition',...(step?{workflowStep:step}:{})});
 function showValue(item,unit){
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
 async function reviewPage(mine,definition){
  const search=new URL(location.href).searchParams;
  const active=()=>mine===visit;
  let draft;const [tests,library]=await Promise.all([api('/api/workbench/contract-tests/composer-workflow/'+id),
    api('/api/workbench/testing-library/workflow/'+id)]);
  draft=tests.find(t=>!t.testScope?.occurrenceId&&!t.submitted&&!t.batchId&&!library.some(r=>r.id===t.testId&&r.deleted)&&(!t.definitionHash||t.definitionHash===definition.contentHash));
  if(!active())return;
  let openOnReady=search.get('viewCode')==='1',paintId=0;
  const setTitle=text=>{$('page-title').textContent=text;document.title='Friel · '+text;};
  setTitle('View code');
  $('identity').hidden=true;
  $('workflow-rune').setAttribute('aria-current','page');
  const refresh=release.watch(id,active,render,error=>{
   host().setAttribute('aria-busy','false');
   const panel=make('section','','fr-release');
   panel.append(make('h2','Review unavailable'),make('p',error.message));
   action(panel,'Try again',()=>start()).className='rw-primary';
   action(panel,'Open Tests',()=>location.assign(release.link(id)));
   host().replaceChildren(panel);notice('');
  });
  function render(s){
   if(s.definitionHash!==definition.contentHash){void start();return;}
   const rendering=++paintId;
   const approved=s.status==='APPROVED';
   const panel=make('section','','fr-release'),actions=make('div','','fr-release-actions');
   const primary=(name,fn)=>{action(actions,name,fn).className='rw-primary';};
   const move=(name,url)=>primary(name,()=>location.assign(url));
   const row=s.cases.find(c=>c.testId===s.testId);
   const headline=s.status==='READY'?'Review before export':s.status==='DIFFERENT'?row?.difference||'The result differs from the expectation':s.status==='UNTESTED'?'Code has yet to be checked':release.summary(s);
   setTitle(headline);
   $('page-title').setAttribute('role','status');
   $('workflow-rune').onclick=()=>document.querySelector('h1').focus();
   const canView=approved||s.status==='READY';
   const downloadApproved=async()=>{
    try{
     if(await window.FrielContractExport.downloadTested(id,s.approval,'source',active))notice('Download started.',true);
    }catch(e){await refresh();notice(e.message,true);}
   };
   async function readSource(){
    if(!active()||rendering!==paintId||!canView)return;
    const path='/api/workbench/logic-review/'+encodeURIComponent(id);
    const evidenceHash=s.evidenceHash;
    const data=approved?await api(path+'/rune-export'):await api(path+'/preview-rune',{
      definitionHash:s.definitionHash,evidenceHash,batchId:''
    });
    if(!active()||rendering!==paintId||!panel.isConnected)return;
    if(approved?(!s.approval?.contentHash||data.approval?.contentHash!==s.approval.contentHash||data.approval?.definitionHash!==s.definitionHash):
       data.definitionHash!==s.definitionHash||data.evidenceHash!==evidenceHash)throw Error('The contract or evidence changed. Reopen View code.');
    const pack=approved?data.candidate:data;
    const files=Object.keys(pack.files||{}).filter(k=>k.endsWith('.rosetta')&&typeof pack.files[k]==='string').sort();
    if(!files.length)throw Error('No verified Rune source is available.');
    const wrap=make('section','','f-code'),tools=make('div','','f-code-head'),select=make('select');
    select.setAttribute('aria-label','Source file');
    const {ordered,labels}=packageLabels(pack,files);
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
    const foot=make('footer');
    const goBack=async()=>{await refresh();$('page-title').focus();};
    tools.append(select,locationInfo,make('span','Read only'));
    if(approved)action(tools,'Export code',downloadApproved).className='rw-primary';
    else action(tools,'Review for export',goBack).className='rw-primary';
    foot.append(make('span',approved?'Approved for export':'Verified against the recorded tests'));
    if(approved)action(foot,'Back to review',goBack);
    action(foot,'View test results',()=>location.assign(release.link(id,{})));
    scroll.append(gutter,code);wrap.append(tools,scroll,foot);
    setTitle('Rune code');host().replaceChildren(wrap);notice('');$('page-title').focus();
   }
   const describe=text=>panel.append(make('p',text,'fr-note'));
   if(s.approvalUnavailable)describe('Earlier approval retained. The current evidence or source could not be verified.');
   const reading=s.originalReading, business=reading?.business;
   if(reading&&(business||s.reviewedSteps?.length)){
    const review=make('details');review.append(make('summary','Governing terms and Studio changes'));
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
     review.append(make('p','No governing wording is attached. Check the saved rules against the agreement.'));
    panel.append(review);
   }
   if(search.get('definitionHash')&&search.get('definitionHash')!==s.definitionHash)
    describe('The contract changed. You are reviewing the current version.');
   if(s.status==='READY'){
     describe('The generated code passed the tests. Review the results before approving it for export.');
     primary('Approve for export',async()=>{
      try{
        const {testId,reportHash,proofHash}=s.cases.find(c=>c.testId===s.primaryTest);
        await release.get(id,'approve-flow',{testId,reportHash,proofHash,definitionHash:s.definitionHash,flowBasis:s.flowBasis,evidenceHash:s.evidenceHash});
       await refresh();
      }catch(e){await refresh();notice(e.message,true);}
     });
   }else if(approved){
    describe('Export the approved Rune code for this contract.');
    primary('Export code',downloadApproved);
   }else if(s.status==='UNCHECKED'){
    describe('Set an expectation independently and rerun the test. An exploratory run cannot qualify for approval.');
    move('New test',release.link(id,{fresh:1}));
   }else if(s.status==='NEW'){
    if(draft)move('Resume draft',release.link(id,{case:draft.testId,edit:1}));
    else if(s.previous)move('Retest with previous inputs',release.link(id,{reuse:s.previous}));
    else move('New test',release.link(id,{fresh:1}));
   }else if(release.waiting(s.status)){
    describe('You can leave this page while Friel checks the result.');
   }else if(['UNTESTED','FAILED'].includes(s.status)){
    describe(row.message||'Friel will check the code using the saved inputs and result.');
    primary('Retry check',async()=>{await release.retry(id,s,row);await refresh();});
   }else if(s.status==='MISSING'){
    const anchor=(text,href)=>{const a=make('a',text);a.href=href;return a;};
    panel.append(release.outstanding(s,make,
      (label,example)=>anchor(label,release.link(id,{fresh:1,missing:example.id})),
      step=>anchor('Review rule in Design Studio',studio(step))));
    if(release.canTest(s))move('Choose test inputs',release.link(id,{fresh:1}));
   }else if(s.status==='FLAGGED'||s.status==='INCOMPLETE'){
    if(s.detail)describe(s.detail);
    move('Review step',s.status==='FLAGGED'?release.link(id,{reading:s.step}):studio(s.step));
   }else move(s.status==='DIFFERENT'?'Review difference':'View issue',release.link(id,{case:s.testId}));
   const pinned=new Set([s.approval?.testId,...(s.approval?.verifiedReplays||[]).map(p=>p.testId)]);
   for(const c of s.cases){
    const later=approved&&!pinned.has(c.testId);
    if(later&&!['DIFFERENT','FAILED_RUN'].includes(c.status))continue;
    const link=make('a','','fr-evidence'),info=make('span'),result=make('span');
    link.href=release.link(id,{case:c.testId});
    const labels={EXPLORATORY:'Ran · No expected result',UNVERIFIED:'Expectation needs review',ADMISSION:'Input rejected before execution',TESTED:'Checked with Rune',UNTESTED:'Saved result',FAILED:'Check failed',
     DIFFERENT:'Needs review',FAILED_RUN:'Test incomplete',UNAVAILABLE:'Result unavailable',
     RUNNING:'Running…',CHECKING:'Checking…',QUEUED:'Waiting to check',INCONSISTENT:'Source differs'};
    info.append(make('strong',c.name));
    if(c.busyBeforeDispatch)info.append(make('small','Other tests were running. Inputs saved. Open to run again.'));
    if(later||c.status!=='TESTED')info.append(make('small',later?'Later test · Needs review':labels[c.status]||'Needs review'));
    if(c.status==='EXPLORATORY')result.append(make('small',(c.rune==='TESTED'?'Rune matched':release.waiting(c.rune)?'Checking Rune…':c.rune==='FAILED'?'Rune check failed':'Rune unverified')+' · No approval credit'));
    if(c.wholeOutput)result.append(make('strong',showValue(c.wholeOutput,c.unit)));
    if(!c.businessVerified||c.inputError||c.conditionEvidence)result.append(make('small',c.conditionEvidence?.matched?'Rejected by the expected rule':c.conditionEvidence?'Expected rule did not match':c.inputError?'Expected admission rejection':c.expectation?'Expected '+showValue(c.expectation,c.unit):'Unchecked'));
    if(c.status==='TESTED'&&c.businessVerified&&c.ran&&c.rune==='TESTED')info.append(make('small','Matches the expected result'));
    else if(c.status!=='EXPLORATORY')info.append(make('small',[c.inputError?'Before execution':c.ran?'Ran':'Execution unverified',
     c.businessVerified?'Expectation matched':c.comparison==='DIFFERENT'?'Expectation differed':'Expectation unverified',
     c.rune==='NOT_EXECUTED'?'No Rune run':c.rune==='TESTED'?'Rune matched':'Rune unverified'].join(' · ')));
    link.append(info,result);panel.append(link);
   }
   const suite=s;
   const needs=Object.entries(suite.obligations||{});
   if(needs.length){
    const coverage=release.coverage(suite);
    if(coverage.proved.length&&!panel.querySelector('.fr-outstanding'))panel.append(release.outstanding(suite,make));
    const evidence=make('details');
    evidence.append(make('summary','Coverage · '+coverage.title));
    for(const [id,label] of coverage.applicable){
     const seen=suite.witnesses?.[id]||[];
     const names=seen.map(test=>s.cases.find(c=>c.testId===test)?.name||'Recorded test');
     evidence.append(make('p',label+' · '+(names.join(', ')||suite.fixedChecks?.[id]?.reason||'Missing evidence')));
    }
    for(const test of s.cases)if(test.review?.confirmed)
     evidence.append(make('p',[test.name,test.review.author,test.review.rationale].join(' · ')));
    panel.append(evidence);
   }
   if(s.covered?.length)describe('Outcomes tested · '+s.covered.join(', '));
   if(s.status!=='NEW')
    action(actions,'All tests',()=>location.assign(release.link(id))).classList.add('f-all-tests');
   if(canView){
    const view=action(actions,'View code',readSource);
    $('workflow-rune').onclick=()=>{if(view.isConnected)view.click();else $('page-title').focus();};
   }
   if(canView&&!approved)panel.append(make('p','Approval covers this contract and its test results. Changes require a new check.','f-lock'));
   panel.append(actions);host().replaceChildren(panel);host().setAttribute('aria-busy','false');notice('');
   if(canView&&openOnReady){openOnReady=false;readSource().catch(e=>{if(active()&&rendering===paintId)notice(e.message,true);});}
  }
 }
 async function start(retry=false){
   const mine=++visit;savedDefinition=null;host().setAttribute('aria-busy','true');notice('Checking the saved version…');
   try{
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id||''))throw Error('Open View code from a saved contract.');
    const view=await api('/api/workbench/composer-workflows/'+id);if(mine!==visit)return;const definition=view.definition;if(!definition||definition.workflowId!==id||!view.saved)throw Error('Finish this contract in Design Studio before testing it.');
    const requested=new URL(location.href).searchParams.get('definitionHash');
    savedDefinition=definition;
    $('step-list').replaceChildren();navigation(definition);$('identity').textContent=definition.name;
    await reviewPage(mine,definition);
   }catch(error){
    if(mine!==visit)return;
    if(!savedDefinition&&id&&error.status===404){
     const panel=make('section','','fr-release');
     panel.append(make('h2','Finish this contract in Design Studio'),make('p','Complete the remaining steps to test this version.'));
     action(panel,'Open Design Studio',()=>location.assign(studio())).className='rw-primary';
     host().replaceChildren(panel);host().setAttribute('aria-busy','false');notice('');
    }else failed(error);
   }
 }
 window.addEventListener('pagehide',()=>{visit++;});window.addEventListener('pageshow',event=>{if(event.persisted)start();});sidebar();start();
})();
