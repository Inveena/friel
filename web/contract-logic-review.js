/* Review a saved calculation, test its Rune and approve the exact code for export. */
window.FrielContractLogicReview = function ({page, api, openTest, openBatches, canOpenBatches=()=>true}) {
  const values = window.FrielTestPresentation;
  let owner, model, selection, outcome, source, sample, report, issue, generation = 0;
  let message = '', pending = null;

  function element(tag, text = '', className = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  }
  function button(text, action, className = '') {
    const node = element('button', text, className);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function details(title, ...content) {
    const node = element('details');
    node.append(element('summary', title), ...content);
    return node;
  }
  function select(label, choices, current, change) {
    const field = element('label', label, 'logic-picker');
    const input = element('select');
    input.setAttribute('aria-label', label);
    for (const [id, title] of choices) input.append(new Option(title, id));
    input.value = current;
    input.addEventListener('change', () => change(input.value));
    field.append(input);
    return field;
  }
  const route = () => '/api/workbench/logic-review/' + encodeURIComponent(owner);
  const selected = () => model?.functions.find(step => step.id === selection);
  const latestReading = step => step.decisions.at(-1) || step.earlierDecisions?.at(-1);
  let edit, naming, parentReport, operationError = '';
  let stage = 'result', sourceTrigger = '';
  let visible = false, versionChanged = false;
  const issueDrafts = new Map(), openedDetails = new Map();
  const sampleBase = () => '/api/workbench/contract-tests/composer-workflow/' + encodeURIComponent(owner);
  const contextKey = () => owner + '/' + model.definitionHash;
  const issueKey = () => contextKey() + '/' + selection;
  const draftKey = () => 'friel.review.variation.' + contextKey();
  const canon = value => Array.isArray(value) ? value.map(canon) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canon(value[key])])) : value;
  const equal = (a,b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  function retainEdit(){
    try { if(edit)sessionStorage.setItem(draftKey(),JSON.stringify(edit));else sessionStorage.removeItem(draftKey()); }
    catch { operationError='This tab could not retain the sample draft. Keep it open until the run is recorded.'; }
  }
  function recoverEdit(){
    try { const saved=JSON.parse(sessionStorage.getItem(draftKey())||'null');return saved?.hash===model.definitionHash?saved:null; }
    catch { return null; }
  }
  async function beginSample(previous = report){
    if (!model.current || versionChanged || working) return;
    stage = 'setup';
    if (edit) { render(); return; }
    const ticket=generation, original=sample;
    // Click events never become input defaults.
    const baseRecord = previous?.testSchema ? previous : report;
    const sameVersion = baseRecord?.sourceHash === model.definitionHash;
    try{
      const schema=await api('/api/workbench/contract-tests/schema','POST',{kind:'composer-workflow',id:owner});
      if(ticket!==generation||sample!==original||edit)return;
      if(schema.sourceHash!==model.definitionHash)throw Error('This version changed. Reopen the current contract.');
      if(!schema.ready)throw Error(schema.blockers?.[0]?.message || 'Complete the saved calculation first.');
      const inputs = {};
      for (const field of schema.fields) {
        const prior = baseRecord?.testSchema.fields.find(item => item.id === field.id);
        if (prior && Object.hasOwn(baseRecord.inputs || {},field.id) &&
            (sameVersion || equal(prior.contract,field.contract) && equal(prior.localTypes,field.localTypes))) {
          inputs[field.id] = structuredClone(baseRecord.inputs[field.id]);
        }
      }
      initialSchema=schema;
      edit={...(sameVersion && baseRecord?.sampleOrigin?{origin:structuredClone(baseRecord.sampleOrigin)}:{}),
        id:crypto.randomUUID(),requestId:crypto.randomUUID(),hash:model.definitionHash,
        from:sameVersion ? baseRecord.testId || original || '' : '',inputs,baselineInputs:structuredClone(inputs),rawValues:{},phase:'edit'};
      operationError='';retainEdit();render();
      page.querySelector('.logic-edit input, .logic-edit select')?.focus();
    }catch(error){if(ticket===generation){operationError=error.message;render();}}
  }
  function renderEditor(){
    const panel=element('section','','logic-edit ct-page');
    const bar=element('div','','logic-stage-head');
    const copy=element('div');
    copy.append(element('p','Current version','logic-meta'),element('h2','Test inputs'));
    bar.append(copy);
    panel.append(bar);
    const schema=initialSchema || report?.testSchema;
    if(!schema || schema.sourceHash!==model.definitionHash){
      panel.append(element('p','Loading saved input types…'));return panel;
    }
    const fields=element('div','','logic-field-grid');
    const frozen=edit.phase!=='edit'||working||!!edit.job;
    
    for(const field of schema.fields){
      const wrap=element('div');fields.append(wrap);
      const port={...field.contract,name:field.name,unit:field.unit};
      if(field.branchInput){port.min=0;wrap.append(element('small','Used by an applicable rule','logic-meta'));}
      window.FrielContractTests.typedInput(wrap,port,field.localTypes||[],edit.inputs[field.id],(next,rebuild)=>{
        if(next===undefined)delete edit.inputs[field.id];else edit.inputs[field.id]=next;
        edit.errors=[];retainEdit();
        if(rebuild)render();else {hint.textContent=changed(field)?'Edited':'';wrap.querySelectorAll('.ct-error').forEach(n=>n.textContent='');}
      },{id:field.id,test:edit,controls:field.controls,disabled:frozen,action:button});
      const hint=element('small',changed(field)?'Edited':'','logic-meta');wrap.append(hint);
      if(frozen)wrap.querySelectorAll('button,input,select').forEach(c=>c.disabled=true);
      for(const error of edit.errors||[])if(error.inputId===field.id)wrap.append(element('p',error.message,'ct-error'));
    }
    function changed(field){return !equal(edit.inputs[field.id],(edit.generated||edit.baselineInputs||report?.inputs||{})[field.id]);}
    const run=button(working?'Running test…':frozen?'Check or retry test':'Run test',runSample,'primary');
    run.disabled=working||!!edit.job||versionChanged;bar.append(run);
    const actions=element('div','','logic-actions logic-input-actions');
    if (!edit.from && model.runs?.some(item=>item.definitionHash!==model.definitionHash) && !frozen)
      actions.append(button('Use inputs from the last run',useEarlierInputs));
    panel.append(fields,actions);
    if (schema.finalContract?.type) panel.append(renderExpected(schema,frozen));

    if(schema.currencies?.length && !document.getElementById('ct-currency-options')){
      const list=element('datalist');list.id='ct-currency-options';for(const code of schema.currencies)list.append(new Option(code));panel.append(list);
    }
    return panel;
  }
  function renderExpected(schema,disabled) {
    const controls=window.FrielContractTests;
    const region=details('Expected result (optional)');
    const label=element('label','','logic-check');
    const enable=element('input');
    enable.type='checkbox';enable.checked=!!edit.expectation;enable.disabled=disabled;
    label.append(enable,'Compare with an expected result');region.append(label);
    enable.addEventListener('change',()=>{
      edit.expectedChoices={};
      for(const key of Object.keys(edit.rawValues||{}))if(key.startsWith('expected/'))delete edit.rawValues[key];
      if (enable.checked) {
        edit.expectation={present:true,actual:Number(schema.finalContract.min??1)===0
          ? undefined : controls.empty(schema.finalContract,schema.finalLocalTypes)};
      } else delete edit.expectation;
      retainEdit();render();
      page.querySelector('.logic-expected input[type=checkbox]')?.focus();
    });
    region.className='logic-expected';
    if (edit.expectation) {
      const next=edit.expectation.present?controls.expectedFromInputs(schema,edit.inputs,edit.expectation.actual):undefined;
      controls.typedInput(region,schema.finalContract,schema.finalLocalTypes,next,(value,rebuild)=>{
        const absent=schema.finalContract.min===0 && edit.expectedChoices?.['']==='absent';
        edit.expectation=absent?{present:false}:{present:true,actual:value};
        retainEdit();if(rebuild)render();
      },{id:'expected',test:edit,expected:true,schema,disabled,action:button});
    }
    for(const error of edit.errors||[])if(error.inputId==='expected')region.append(element('p',error.message,'ct-error'));
    return region;
  }

  let initialSchema, working=false;
  async function ensureSchema(){
    const ticket=generation;
    try{const schema=await api('/api/workbench/contract-tests/schema','POST',{kind:'composer-workflow',id:owner});
      if(ticket!==generation)return;if(schema.sourceHash!==model.definitionHash)throw Error('Refresh to review the current version.');
      initialSchema=schema;render();
    }catch(error){if(ticket===generation){operationError=error.message;render();}}
  }
  async function runSample(){
    if(!edit || working)return;
    const draft=edit,ticket=generation,id=owner,base=sampleBase(),path=base+'/'+draft.id,reviewRoute=route();
    const active=()=>ticket===generation && draft===edit;
    working=true;operationError='';render();
    try{
      if(draft.phase==='edit'){
        const expectation = draft.expectation
          ? {...draft.expectation,considered:true,origin:'user'} : null;
        if (expectation?.present) expectation.actual=window.FrielContractTests.expectedFromInputs(
          initialSchema || report.testSchema,draft.inputs,expectation.actual);
        if (expectation && Object.values(draft.expectedChoices||{}).includes('')) {
          operationError='Choose an expected value or mark it as absent.';
          return;
        }
        if (expectation?.present && expectation.actual===undefined) {
          operationError='Enter the expected result or turn off comparison.';
          return;
        }
        const pre=await api('/api/workbench/contract-tests/preflight','POST',{kind:'composer-workflow',id,inputs:draft.inputs,
          contentHash:draft.hash,expectedRevision:model.revision,...(expectation?{expectation}:{} )});
        if(!active())return;
        if(!pre.valid){draft.errors=pre.errors;operationError=pre.errors?.[0]?.message || 'Check the input values.';return;}
        draft.checkedExpectation=expectation;draft.expectedBasis=pre.basis;draft.phase='save';retainEdit();
      }
      if(draft.phase==='save'){
        const saved=await api(path,'POST',{revision:0,name:'',inputs:draft.inputs,variationOf:draft.from,definitionHash:draft.hash,requestId:draft.requestId,...(draft.origin?{sampleOrigin:draft.origin}:{}),...(draft.checkedExpectation?{expectation:draft.checkedExpectation,expectedBasis:draft.expectedBasis,expectedChoices:draft.expectedChoices}:{})});
        if(!active())return;draft.revision=saved.revision;draft.phase='submit';retainEdit();
      }
      if(draft.phase==='submit'){
        await api(path+'/submit','POST',{revision:draft.revision,sourceHash:draft.hash});
        if(!active())return;draft.phase='result';retainEdit();
      }
      const fresh=await api(reviewRoute);
      if(!active())return;
      if(fresh.definitionHash!==draft.hash) {
        edit=null;retainEdit();
        await open(id,selection,model.revision,undefined,draft.id);
        return;
      }
      model=fresh;edit=null;retainEdit();stage='result';
      await showSample(draft.id);
      if(ticket===generation)page.querySelector('#logic-result-heading')?.focus({preventScroll:true});
    }catch(error){if(active()){operationError=error.message;
      if(draft.phase==='submit' && /TEST-VALUES|TEST-SETUP|TEST-REVIEW/.test(error.code||error.message)){
        draft.phase='edit';draft.id=crypto.randomUUID();draft.requestId=crypto.randomUUID();delete draft.revision;retainEdit();
      }else if(error.status>=400 && error.status<500 && draft.phase==='save'){draft.phase='edit';draft.requestId=crypto.randomUUID();retainEdit();}
    }}finally{if(ticket===generation){working=false;render();}}
  }
  function namedForm(){
    const panel=element('form','','logic-name');
    const label=element('label','Saved input set name'),input=element('input');input.required=true;input.maxLength=120;input.value=naming.name;
    input.oninput=()=>{naming.name=input.value;};label.append(input);panel.append(label);
    if(report.status==='COMPLETED'&&report.wholeOutput){
      const group=element('fieldset');group.append(element('legend','Expected outcome'));
      for(const [value,title] of [['none','Run without comparison'],['manual','Enter my own expected outcome']]){
        const check=element('input');check.type='radio';check.name='logic-expected-mode';check.value=value;
        check.checked=(naming.mode||'none')===value;check.disabled=naming.busy;
        check.onchange=()=>{naming.mode=value;
          if(value==='manual'&&!naming.custom){
            naming.custom={present:true};
            naming.expectedChoices={};
          }
          render();page.querySelector('.logic-name input[value="'+value+'"]')?.focus({preventScroll:true});
        };
        const line=element('label','','logic-check');line.append(check,title);group.append(line);
      }
      const choices=details('Expected outcome (optional)',group);
      panel.append(choices);
      if(naming.mode==='manual'){
        const schema=report.testSchema;
        window.FrielContractTests.typedInput(panel,{...schema.finalContract,name:schema.finalContract.name||'Expected result'},schema.finalLocalTypes||[],naming.custom.actual,(next,rebuild)=>{
          naming.custom=next===undefined?{present:false}:{present:true,actual:next};
          if(rebuild)render();
        },{id:'expected',test:naming,expected:true,schema,disabled:naming.busy,action:button});
      }
    }
    const save=element('button','Save inputs','primary');save.type='submit';save.disabled=naming.busy;
    const cancel=button('Cancel',()=>{naming=null;render();});cancel.disabled=naming.busy;panel.append(save,cancel);
    panel.onsubmit=async event=>{
      event.preventDefault();if(naming.busy || !input.value.trim())return;
      const ticket=generation,draft=naming,id=sample,path=sampleBase()+'/'+id+'/save-as';
      draft.busy=true;operationError='';render();
      try{const saved=await api(path,'POST',{name:draft.name.trim(),...(draft.mode==='manual'?{expected:draft.custom,expectedChoices:draft.expectedChoices}:{}),requestId:draft.requestId,reportHash:report.reportHash});
        if(ticket!==generation||sample!==id)return;
        report.savedTest={id:saved.testId,name:saved.name};naming=null;
      }catch(error){if(ticket===generation && naming===draft){operationError=error.message;draft.busy=false;}}
      if(ticket===generation)render();
    };return panel;
  }
  function compareToParent(pane,step){
    if(!parentReport)return;
    const previous=model.samples.find(s=>s.id===report.variationOf);
    const d=details('Compare with '+(previous?.name||'original sample'));
    const before=parentReport.outputs?.find(o=>o.source?.occurrenceId===step.id && (!model.outputs[outcome]?.outputId || o.id===model.outputs[outcome].outputId));
    const after=report.outputs?.find(o=>o.id===before?.id);
    if(before && after){
      for(const [label,o] of [[previous?.name||'Previous',before],[report.name,after]]){
        const box=element('div','','logic-previous');box.append(element('h3',label));
        if(o.recorded && o.present)renderOutput(box,o.actual,o.contract,o.localTypes,o.name);
        else box.append(element('p',o.recorded?'No value returned':'Result unavailable'));
        d.append(box);
      }
    }
    const differences=(report.testSchema?.fields||[]).filter(f=>!equal(report.inputs?.[f.id],parentReport.inputs?.[f.id]));
    for(const f of differences){
      const line=element('div','','logic-recorded-field');line.append(element('h3',f.name),
        values.readableValue(parentReport.inputs?.[f.id],f.contract,f.localTypes),element('span','Changed to','logic-meta'),
        values.readableValue(report.inputs?.[f.id],f.contract,f.localTypes));d.append(line);
    }
    if(!differences.length)d.append(element('p','Same inputs as the original sample.'));
    pane.append(d);
  }
  function flowPane(){
    const box=element('section','','logic-flow');
    const link=element('a',model.runeApproval?'Open approved version':'Review for export','logic-action');
    link.href=window.FrielRelease.review(owner,model.definitionHash);
    box.append(link);
    return box;
  }

  function addFact(list,label,value) {
    const row=element('div');
    row.append(element('dt',label),element('dd',value));
    list.append(row);
  }

  async function refreshVersion() {
    if(!visible || !model?.current) return;
    const ticket=generation;
    try {
      const fresh=await api(route());
      if(ticket!==generation)return;
      if(fresh.definitionHash!==model.definitionHash){
        versionChanged=true;
        model.latestRevision=fresh.revision;model.runs=fresh.runs;
        render();
      } else if (fresh.flowBasis!==model.flowBasis || fresh.runeApproval?.contentHash!==model.runeApproval?.contentHash) {
        model=fresh;render();
      }
    }catch{}
  }

  window.addEventListener('focus',()=>{if(visible)void refreshVersion();});

  function showStep(id, focus = true, outputIndex, referenceId) {
    if (!model.functions.some(step => step.id === id)) return;
    if(issue)issueDrafts.set(issueKey(),issue);
    selection = id;
    outcome = outputIndex ?? model.outputs.findIndex(output => output.id === id);
    source = referenceId || selected()?.references[0]?.id;
    issue = issueDrafts.get(issueKey());
    message = '';
    render();
    if (focus) page.querySelector('#logic-source-title')?.focus();
  }

  async function open(id, occurrence, revision = 0, initial, testId = '', preload = null) {
    const ticket = ++generation, oldSelection = owner === id ? selection : '';
    if(model && issue)issueDrafts.set(issueKey(),issue);
    owner = id; parentReport=edit=naming=initialSchema=null;working=false;operationError='';
    visible=true;versionChanged=false;sourceTrigger='';
    model = report = issue = pending = undefined;
    message = '';
    page.setAttribute('aria-busy', 'true');
    page.replaceChildren(element('h1', 'Review contract logic'), element('p', 'Loading saved contract…'));
    try {
      const data = initial || await api(route() + (revision ? '/versions/' + revision : ''));
      if (ticket !== generation) return false;
      model = data;
      const requested = occurrence || (revision ? oldSelection : '');
      selection = data.functions.some(step => step.id === requested) ? requested : data.outputs[0]?.id || data.functions.at(-1)?.id;
      outcome = data.outputs.findIndex(output => output.id === selection);
      source = selected()?.references[0]?.id;
      issue=issueDrafts.get(issueKey());
      edit=model.current?recoverEdit():null;
      sample = testId || edit?.testId || edit?.from || data.samples[0]?.id;
      stage = data.current && (edit || preload || !sample) ? 'setup' : 'result';
      render();
      if (sample) await showSample(sample);
      if (ticket !== generation) return false;
      if (edit) await ensureSchema();
      else if (stage==='setup') await beginSample(preload || report);
      return true;
    } catch (error) {
      if (ticket === generation) page.replaceChildren(element('h1', 'Review contract logic'),
        element('p', error.message), button('Retry', () => open(id, occurrence, revision, undefined, testId, preload)),
        button('Open tests', () => openTest({})));
      return false;
    } finally {
      if (ticket === generation) page.removeAttribute('aria-busy');
    }
  }

  async function showSample(id) {
    const ticket = generation;
    sample = id;
    parentReport=naming=null;report = undefined;
    message = '';
    render();
    try {
      const record = await api(route() + '/samples/' + encodeURIComponent(id));
      if (generation !== ticket || sample !== id) return;
      if (record.sourceHash !== model.definitionHash) throw Error('This sample belongs to another saved version.');
      report = record;
      if(record.variationOf){
        try{const prior=await api(route()+'/samples/'+encodeURIComponent(record.variationOf));
          if(generation!==ticket||sample!==id)return;
          if(prior.sourceHash===record.sourceHash)parentReport=prior;
        }catch(error){if(generation===ticket && sample===id)operationError='Original sample unavailable. '+error.message;}
      }
      if(['QUEUED','RUNNING'].includes(record.status)||record.comparison?.status==='CHECKING_WORDING'){
        setTimeout(()=>{if(generation===ticket && sample===id)void showSample(id);},900);
      }
    } catch (error) {
      if (generation !== ticket || sample !== id) return;
      report = {status: 'UNAVAILABLE', message: error.message};
    }
    render();
    if (model.current && report?.wholeOutput && report.status==='COMPLETED' && report.comparison?.status!=='CHECKING_WORDING') {

    }
  }

  // Link a recorded role to a party-specific input only where the saved wording names both.
  function citedInput(step){
    const output=report?.outputs?.find(o=>o.source?.occurrenceId===step.id && o.recorded && o.present && o.actual?.fields);
    if(!output)return null;
    const record=output.localTypes?.find(t=>t.id===output.actual.typeId);
    const leaves=[];
    function collect(port,locals,value,unit,depth){
      if(!port||depth>16||value==null)return;
      const type=window.FrielContractTests.resolve(port,locals);
      if(type.decl?.kind==='record' && value.fields){
        for(const f of type.decl.fields||[])collect(f,locals,value.fields[f.id],f.unit||unit,depth+1);
      }else if(typeof value==='string' && ['number','int','integer'].includes(type.type))leaves.push({name:port.name,value,unit});
    }
    for(const f of report.testSchema?.fields||[])collect({...f.contract,name:f.name},f.localTypes||[],report.inputs?.[f.id],f.unit,0);
    const matches=[];
    for(const role of record?.fields||[]){
      const who=output.actual.fields[role.id];
      if(typeof who!=='string' || !who || !role.name)continue;
      for(const leaf of leaves){
        if(!leaf.name?.startsWith(who+' '))continue;
        const term=leaf.name.slice(who.length+1),search=(role.name+"'s "+term).toLowerCase();
        const ref=step.references.find(r=>r.status==='matched' && (r.quote||'').replaceAll('’',"'").toLowerCase().includes(search));
        if(ref)matches.push({role:role.name,who,term,ref,leaf,search});
      }
    }
    return matches.length===1?matches[0]:null;
  }
  function quoted(ref,match){
    const box=element('blockquote',ref.quote);
    if(match?.ref.id!==ref.id)return box;
    const index=ref.quote.replaceAll('’',"'").toLowerCase().indexOf(match.search);
    if(index>=0)box.replaceChildren(ref.quote.slice(0,index),element('mark',ref.quote.slice(index,index+match.search.length)),ref.quote.slice(index+match.search.length));
    return box;
  }

  function clauseName(ref) {
    return ref.clause || ref.label || 'Saved reference';
  }
  function markedPassage(ref) {
    const passage = element('p', '', 'logic-passage');
    const words = ref.quote.trim().split(/\s+/);
    const literal = words.map(word => [...word].map(character => '\\^$.*+?()[]{}|'.includes(character) ? '\\' + character : character).join(''));
    const match = new RegExp(literal.join('\\s+')).exec(ref.passage);
    if (!match) passage.textContent = ref.passage;
    else passage.append(ref.passage.slice(0, match.index), element('mark', match[0]), ref.passage.slice(match.index + match[0].length));
    return passage;
  }
  function clausePane(step) {
    const pane = element('section', '', 'logic-clause');
    const title = element('h2', 'Contract wording');
    title.id = 'logic-source-title';
    title.tabIndex = -1;
    pane.append(title);
    const refs = step.references;
    if (refs.length > 1) pane.append(select('Supporting clause', refs.map(ref => [ref.id, clauseName(ref)]), source, id => {
      source = id;
      render();
      const field = page.querySelector('.logic-clause select');
      field?.focus();
    }));
    const ref = refs.find(item => item.id === source);
    if (ref) {
      const paper = element('article', '', 'logic-paper');
      const locator = [ref.documentRole, ref.documentName || 'Saved source', ref.label].filter(Boolean).join(' · ');
      paper.append(element('div', locator, 'logic-meta'), element('h3', clauseName(ref)));
      paper.append(ref.quote ? quoted(ref,citedInput(step)) : element('p', 'The cited passage is unavailable.'));
      if (ref.status !== 'matched') paper.append(element('p', ref.reason || 'This wording needs verification.', 'logic-warning'));
      if (ref.passage && ref.quote) paper.append(details('Read in context', markedPassage(ref)));
      else if (ref.quote) paper.append(element('p', 'Surrounding wording unavailable.', 'logic-meta'));
      pane.append(paper);
    } else {
      pane.append(element('p', 'No verified wording was saved for this function.', 'logic-gap'));
    }
    if (step.limitation) pane.append(element('h3', 'Scope of this calculation'), element('p', step.limitation));
    const cited = step.dependencies.map(id => model.functions.find(item => item.id === id))
      .filter(item => item?.references.length);
    if (cited.length) {
      const related = element('div', '', 'logic-related');
      related.append(element('h3', 'Related wording'));
      for (const next of cited) for(const ref of next.references)
        related.append(button(clauseName(ref), () => showStep(next.id,true,undefined,ref.id)));
      pane.append(related);
    }
    return pane;
  }

  function functionPane(step) {
    const pane = element('nav', '', 'logic-functions');
    pane.setAttribute('aria-label', 'Functions and dependencies');
    pane.append(element('h2', 'Function under review'));
    pane.append(select('Function', model.functions.map(row => [row.id, row.name]), step.id, id => showStep(id)));
    const dependencies = step.dependencies.map(id => model.functions.find(row => row.id === id)).filter(Boolean);
    if (dependencies.length) {
      pane.append(element('h3', 'Uses results from'));
      const list = element('ul');
      for (const row of dependencies) {
        const item = element('li');
        item.append(button(row.name, () => showStep(row.id)));
        list.append(item);
      }
      pane.append(list);
    }
    if (step.inputs.length) {
      const list = element('ul', '', 'logic-input-names');
      for (const name of step.inputs) if (typeof name === 'string') list.append(element('li', name));
      if (list.childNodes.length) pane.append(element('h3', 'Inputs'), list);
    }
    return pane;
  }

  async function showWorking(host, record, row) {
    try {
      const detail = row.detailsAvailable
        ? await api('/api/workbench/composer-workflows/' + owner + '/runs/' + record.runId + '/components/' + row.occurrenceId)
        : row;
      const evidence = await window.FrielContractTests.calculationEvidence(record, detail);
      if (host.isConnected) {const complete=values.calculationWorkingView(evidence.rule || {},
        evidence.reason ? {...detail, workingUnavailable: evidence.reason} : detail, evidence.step || {}, evidence.schema || {});
        const numbers=complete.querySelectorAll('.oe-working-calculation .oe-working-values');
        if(numbers.length===1){host.closest('.logic-result-explanation')?.querySelector('.logic-equation')?.replaceChildren(numbers[0].textContent);}
        host.replaceChildren(complete);
      }
    } catch (error) {
      if (host.isConnected) host.textContent = 'Calculation working unavailable. ' + error.message;
    }
  }
  function renderOutput(host, actual, port, locals, label) {
    const normalized = name => String(name || '').toLowerCase().replace(/^(calculate|record) /, '').replace(/ result$/, '');
    const declaration = locals?.find(item => item.id === actual?.typeId);
    const field = declaration?.fields?.find(item => normalized(item.name) === normalized(label));
    const headline = field && actual.fields?.[field.id];
    const amount = headline ?? (typeof actual === 'string' ? actual : undefined);
    if (typeof amount === 'string' && /^-?\d+(\.\d+)?$/.test(amount)) {
      host.append(element('div', amount, 'logic-amount'));
      if (!field) return;
      const fields = {...actual.fields};
      delete fields[field.id];
      if (Object.keys(fields).length)
        host.append(values.readableValue({...actual, fields}, port, locals, {omitAbsent:true}));
      return;
    }
    host.append(values.readableValue(actual, port, locals, {omitAbsent:true}));
  }
  async function decide(step, decision, note = '', referenceId = '') {
    if (pending?.saving) return;
    const ticket = generation,scope=issueKey();
    const attached = report?.reportHash ? {testId: sample, reportHash: report.reportHash} : {};
    const request = {definitionHash: model.definitionHash, occurrenceId: step.id, basis: step.basis, decision,
      note, referenceId, expectedRevision: step.decisions.length, ...attached};
    const key = JSON.stringify(request);
    if (pending?.key !== key) pending = {key, id: crypto.randomUUID()};
    const action = pending;
    action.saving = true;
    message = 'Saving review…';
    render();
    try {
      const receipt = await api(route() + '/decisions', 'POST', {...request, requestId: action.id});
      if (ticket !== generation) return;
      if (!step.decisions.some(item => item.revision === receipt.revision)) step.decisions.push(receipt);
      issueDrafts.delete(scope);if(issueKey()===scope)issue=undefined;
      pending=undefined;
      const fresh=await api(route());
      if(ticket!==generation)return;
      if(fresh.definitionHash!==model.definitionHash)throw Error('The saved version changed. Reopen the review.');
      model=fresh;
      message = 'Review recorded.';
    } catch (error) {
      if (ticket !== generation) return;
      message = error.message;
      action.saving = false;
    }
    render();
  }
  function decisionPane(step) {
    const pane = element('section', '', 'logic-decisions');
    const header = element('div', '', 'logic-decision-heading');
    const latest = latestReading(step);
    header.append(element('h2', 'Your reading'), element('p', latest
      ? (latest.decision === 'AGREE' ? 'Agreed for this version' : 'Issue flagged for this version')
      : (model.current ? 'Review pending' : 'Historical version'), 'logic-meta'));
    pane.append(header,element('p',step.name,'logic-meta'));
    if (model.current) {
      const actions = element('div', '', 'logic-actions');
      const flag = button('Flag an issue', () => {
        issue = issueDrafts.get(issueKey()) || {note: '', reference: source || ''};issueDrafts.set(issueKey(),issue);
        render();
        page.querySelector('#logic-issue')?.focus();
      });
      const agree = button('Agree with this reading', () => decide(step, 'AGREE', '', source || ''), 'primary');
      flag.disabled = !!pending?.saving;
      agree.disabled = !!pending?.saving || !step.assessment || !step.references.some(ref => ref.status === 'matched' && ref.quote);
      if (!issue) actions.append(flag, agree);
      pane.append(actions);
      if (issue) {
        const form = element('form', '', 'logic-issue');
        form.append(select('Disputed passage', [['', 'Missing or general evidence'], ...step.references.map(ref => [ref.id, clauseName(ref)])],
          issue.reference, id => { issue.reference = id; }));
        const label = element('label', 'What needs review?');
        label.htmlFor = 'logic-issue';
        const note = element('textarea');
        note.id = 'logic-issue';
        note.value = issue.note;
        note.required = true;
        note.maxLength = 2000;
        note.rows = 3;
        note.addEventListener('input', () => { issue.note = note.value; note.setCustomValidity(''); });
        const save = element('button', 'Save issue', 'primary');
        save.disabled = !!pending?.saving;
        form.append(label, note, button('Cancel', () => { issueDrafts.delete(issueKey());issue = undefined; render(); }), save);
        form.addEventListener('submit', event => {
          event.preventDefault();
          if (!note.value.trim()) { note.setCustomValidity('Enter a reason for the issue.'); note.reportValidity(); return; }
          void decide(step, 'FLAG', issue.note, issue.reference);
        });
        pane.append(form);
      }
    }
    if (latest) pane.append(details('Review history', ...[...step.earlierDecisions || [], ...step.decisions].reverse().map(item => {
      const text = item.decision === 'AGREE' ? 'Agreed' : 'Issue flagged';
      const row = element('p', text + ' · ' + new Date(item.recordedAt).toLocaleDateString());
      if (item.note) row.append(document.createTextNode(' · ' + item.note));
      const example = model.samples.find(sample => sample.id === item.sample?.testId);
      if (example) row.append(document.createTextNode(' · ' + example.name));
      return row;
    })));
    if (message) {
      const status = element('p', message);
      status.setAttribute('role', 'status');
      pane.append(status);
    }
    return pane;
  }

  function disclosureSource(step) {
    const dialog=element('dialog','','logic-source-dialog');
    dialog.setAttribute('aria-labelledby','logic-source-dialog-heading');
    const header=element('div','','logic-stage-head');
    const title=element('h2','Contract source');
    title.id='logic-source-dialog-heading';
    header.append(title,button('Close',closeSource));
    dialog.append(header);
    const explanation=element('section','','logic-assessment');
    explanation.append(element('h3','Step description'));
    const reading=step.assessment || 'No explanation was saved for this calculation.';
    const opening=reading.length>220?reading.match(/^.*?[.!?](?=\s|$)/s)?.[0]:null;
    explanation.append(element('p',opening || reading));
    if(opening && opening!==reading)explanation.append(details('Read the full explanation',element('p',reading)));
    dialog.append(explanation,clausePane(step),details('Functions and dependencies',functionPane(step)),decisionPane(step));
    dialog.addEventListener('cancel',event=>{event.preventDefault();closeSource();});
    return dialog;
  }

  function sourceAction(label, trigger, step, reference, className) {
    const action=button(label,()=>{
      sourceTrigger=trigger;
      if(step)showStep(step.id,false,outcome,reference);
      else render();
      page.querySelector('.logic-source-dialog button')?.focus();
    },className);
    action.dataset.sourceTrigger=trigger;
    return action;
  }

  function closeSource() {
    const trigger=sourceTrigger;
    sourceTrigger='';
    render();
    const opener=page.querySelector('[data-source-trigger="'+trigger+'"]');
    (opener&&!opener.disabled?opener:page.querySelector('[data-source-trigger="header"]'))?.focus();
  }

  async function useEarlierInputs() {
    const earlier=model.runs?.find(run=>run.definitionHash!==model.definitionHash);
    if(!earlier || !edit || working)return;
    const ticket=generation;
    try {
      const record=await api(route()+'/samples/'+encodeURIComponent(earlier.id));
      if(ticket!==generation||!edit || !initialSchema)return;
      const values={};
      for(const field of initialSchema.fields) {
        const prior=record.testSchema?.fields.find(item=>item.id===field.id);
        if(prior && equal(prior.contract,field.contract) && equal(prior.localTypes,field.localTypes) &&
            Object.hasOwn(record.inputs||{},field.id)) values[field.id]=structuredClone(record.inputs[field.id]);
      }
      edit.inputs=values;edit.baselineInputs=structuredClone(values);edit.rawValues={};delete edit.origin;delete edit.generated;edit.errors=[];
      retainEdit();render();
    } catch(error){if(ticket===generation){operationError=error.message;render();}}
  }

  function historyPane() {
    const history=element('div','','logic-history');
    const rows=model.runs||model.samples;
    for(const row of rows){
      const line=element('div','','logic-history-row');
      const revision=row.sourceRevision||model.revision;
      const current=revision===(model.latestRevision||model.revision) && !versionChanged;
      const text=element('span',current?'Current version':'Earlier version','logic-meta');
      const action=button(row.name,async()=>{
        if (working) return;
        if (row.definitionHash!==model.definitionHash || versionChanged) await open(owner,selection,revision,undefined,row.id);
        else {stage='result';await showSample(row.id);}
        page.querySelector('#logic-result-heading')?.focus({preventScroll:true});
      },'logic-quiet');
      line.append(action,text);history.append(line);
    }
    history.append(button('Open detailed test history',()=>openTest({})));
    return details('Previous runs',history);
  }

  function resultPane(step) {
    const pane=element('section','','logic-result-screen');
    const header=element('div','','logic-stage-head');
    const copy=element('div');
    const tested=report?.status==='COMPLETED';
    const version=model.current&&!versionChanged?'the current version':'an earlier version';
    copy.append(element('p',(tested?'Tested on ':'Run on ')+version,'logic-meta'));
    const title=element('h2','Test result');title.id='logic-result-heading';title.tabIndex=-1;
    copy.append(title);header.append(copy);
    if(report?.testSchema && !['QUEUED','RUNNING'].includes(report.status)) {
      if(model.current && !versionChanged)header.append(button('Edit inputs and rerun',()=>beginSample()));
      else if (model.samples.length && (model.runs||[]).some(item=>item.sourceRevision===model.latestRevision))
        header.append(button('Reuse these inputs',()=>open(owner,selection,0,undefined,'',report)));
    }
    pane.append(header);
    if(!report){pane.append(element('p',sample?'Loading test result…':'No test result for this version.'));return pane;}
    if(report.status==='UNAVAILABLE'){
      pane.append(element('p',report.message),button('Retry',()=>showSample(sample)));return pane;
    }
    if(model.outputs.length>1) {
      pane.append(select('Result to show',model.outputs.map((output,index)=>[index,output.name]),outcome<0?0:outcome,index=>{
        outcome=Number(index);render();
      }));
    }
    const outputs=report.outputs||[], outputId=model.outputs[outcome]?.outputId || model.outputs[0]?.outputId;
    const output=outputs.find(item=>item.id===outputId);
    const row=report.components?.find(item=>item.occurrenceId===step.id);
    const schema=report.testSchema;
    const box=element('div','','logic-result');
    if(output?.recorded || row?.status==='COMPLETED' && row.outcome?.present){
      const typed=schema?.view?.steps?.find(item=>item.occurrenceId===step.id);
      const port=output?.contract||typed?.step?.rune?.output||typed?.observation?.output||{};
      const locals=output?.localTypes||typed?.step?.rune?.localTypes||[];
      const value=element('div','','logic-result-value');
      const label=output?.name || port.name || step.name;
      value.append(element('h3',label.replace(/ result$/i,'')));
      if(output?.present===false)value.append(element('p','No amount returned'));
      else renderOutput(value,output?.actual ?? row.outcome.actual,port,locals,label);
      const explanation=element('div','','logic-result-explanation');
      explanation.append(element('h3','How Friel got this result'));
      const match=citedInput(step);
      if(match) {
        const p=element('p',match.who+' is the '+match.role+'. Friel used that party’s '+match.term+' of '+match.leaf.value+'.');
        explanation.append(p);
      }
      const formula=window.FrielFormulaReading?.text(typed?.step?.rune,window.FrielFormulaReading.readingSources(schema?.view?.steps,step.id));
      if(formula)explanation.append(element('p',formula,'saved-business-formula'));
      const equation=element('p','','logic-equation');explanation.append(equation);
      if (row?.status==='COMPLETED' && typed?.function) {
        const working=element('div','Loading calculation working…');
        const disclosure=details('Calculation working',working);explanation.append(disclosure);
        queueMicrotask(()=>{if(working.isConnected)void showWorking(working,report,row);});
      }
      for(const decision of report.selectedAlternatives||[])if(decision.name)
        explanation.append(element('p','Applied rule · '+decision.name));
      explanation.append(sourceAction('See the contractual rule','rule',step,match?.ref.id,'logic-quiet'));
      box.append(value,explanation);
    } else {
      const labels = {BLOCKED:'Calculation blocked',FAILED:'Calculation failed',REJECTED:'Calculation rejected',
        RUNNING:'Running test…',QUEUED:'Starting test…',INTERRUPTED:'Test interrupted',CANCELLED:'Test cancelled',SKIPPED:'Calculation skipped'};
      const failure=window.FrielValidation?.failure(report);
      box.append(element('strong',failure?.label||labels[row?.status]||labels[report.status]||'Result unavailable'));
      const reason=failure?.message||row?.outcome?.message||row?.message||row?.reason||report.message;
      if(reason)box.append(element('p',reason));
      const stopped=report.components?.find(item=>['FAILED','REJECTED','BLOCKED'].includes(item.status));
      if(!failure && stopped && stopped!==row)box.append(element('p','Stopped at '+stopped.name+'.'));
    }
    pane.append(box);
    if(report.expectation && report.wholeOutput && ['MATCHES','DIFFERENT','CHECKING_WORDING','NEEDS_REVIEW'].includes(report.comparison?.status)){
      const captions = {MATCHES:report.comparison.method==='WORDING'?'Matched with equivalent wording':'Expected outcome matched',
        DIFFERENT:'Result differs from the expected outcome',CHECKING_WORDING:'Checking wording',NEEDS_REVIEW:'Wording needs review'};
      const comparison=details(captions[report.comparison.status],
        window.FrielContractTests.comparisonView(report.expectation.actual,report.wholeOutput.actual,schema.finalContract,schema.finalLocalTypes||[],report.comparison));
      if(report.comparison.status!=='MATCHES')comparison.open=true;
      pane.append(comparison);
    }
    if (schema?.fields.length) {
      const inputs=(schema.fields||[]).map(field=>{
        const group=element('div','','logic-recorded-field');
        group.append(element('h3',field.name),values.readableValue(report.inputs?.[field.id],field.contract||field.port,field.localTypes));
        return group;
      });
      const wrapper=element('div','','logic-input-summary');wrapper.append(...inputs);
      const disclosure=details('Inputs used in this run',wrapper);
      const actions=element('div','','logic-actions');
      if(model.current&&!versionChanged&&report.status==='COMPLETED'&&Object.hasOwn(report,'variationOf')){
        if(report.savedTest)actions.append(button('Open saved inputs · '+report.savedTest.name,()=>openTest({testId:report.savedTest.id,editDraft:true})));
        else if (!naming)actions.append(button('Save inputs for reuse',()=>{
          naming={name:'',mode:'none',expectedChoices:{},requestId:crypto.randomUUID()};
          render();page.querySelector('.logic-name input')?.focus();
        },'logic-quiet'));
        if(naming)disclosure.append(namedForm());
      }
      if(!Object.hasOwn(report,'variationOf'))actions.append(button('Open full test result',()=>openTest({testId:sample}),'logic-quiet'));
      disclosure.append(actions);
      if(naming)disclosure.open=true;
      pane.append(disclosure);
    }
    compareToParent(pane,step);
    pane.append(flowPane());
    return pane;
  }

  function render() {
    if (!model) return;
    const previousFocus=page.contains(document.activeElement)?document.activeElement.getAttribute('aria-label'):null;
    const previousScope=page.dataset.scopedDetails;
    if(previousScope)openedDetails.set(previousScope,[...page.querySelectorAll('details[open]')].map(d=>d.firstElementChild?.textContent));
    page.dataset.scopedDetails=contextKey()+'/'+selection;
    const heading=element('div','','logic-header');
    const copy=element('div');
    const title=element('h1',model.name);title.id='logic-title';title.tabIndex=-1;
    copy.append(element('p','Review contract logic','logic-meta'),title);
    const sourceButton=sourceAction('Contract source','header');
    const headerActions=element('div','','logic-actions');
    headerActions.append(sourceButton);
    heading.append(copy,headerActions);page.replaceChildren(heading);
    const step=selected();
    if(!step){page.append(element('p','Add a calculation on the Canvas to start testing.'));sourceButton.disabled=true;return;}
    const stages=element('nav','','logic-stages');stages.setAttribute('aria-label','Test stages');
    const setup=button('Set up test',()=>beginSample());
    const result=button('Review result',()=>{stage='result';render();page.querySelector('#logic-result-heading')?.focus();});
    setup.disabled=!model.current||versionChanged||working;
    result.disabled=!sample||working;
    const current=stage==='setup'?setup:result;
    current.setAttribute('aria-current','step');
    stages.append(setup,result);page.append(stages);
    const olderRuns=(model.runs||[]).some(run=>run.definitionHash!==model.definitionHash);
    const needsRetest=model.current&&!model.samples.length&&olderRuns;
    if (versionChanged || !model.current || needsRetest) {
      const banner=element('section','','logic-retest');
      const copy=element('div');
      const earlier=!model.current;
      const latestTest=(model.runs||[]).some(row=>row.sourceRevision===model.latestRevision);
      copy.append(element('h2',earlier?'Earlier test result':'The calculation changed'),
        element('p',earlier?'This test and its approval stay with the version you ran.':'Run a new test before approving the updated calculation for export.'));
      banner.append(copy);
      if (earlier || versionChanged) banner.append(button(latestTest?'Open current result':'Retest current version',
        ()=>open(owner,selection,0,undefined,'',latestTest?null:report)));
      page.append(banner);
    }
    if(operationError){const alert=element('p',operationError,'ct-error logic-alert');alert.setAttribute('role','alert');page.append(alert);}
    if(model.gaps?.length){
      const list=element('ul');
      for(const gap of model.gaps)list.append(element('li',gap.title+' · '+gap.message));
      const canvas=element('a','Open Design Studio');
      canvas.href='/?composition='+encodeURIComponent(owner)+'&calculationSequence=1';
      page.append(details('Draft needs attention',list,canvas));
    }
    if(stage==='setup' && model.current) {
      if(edit)page.append(renderEditor());
      else {
        const loading=element('section','','logic-edit');loading.append(element('h2','Test inputs'));
        loading.append(operationError?button('Load inputs',()=>beginSample()):element('p','Loading test inputs…'));
        page.append(loading);
      }
    } else {
      const resultStep=model.functions.find(item=>item.id===(model.outputs[outcome]?.id||model.outputs[0]?.id))||step;
      page.append(resultPane(resultStep));
    }
    page.append(historyPane());
    let dialog;
    if(sourceTrigger){dialog=disclosureSource(step);page.append(dialog);}
    const remembered=openedDetails.get(page.dataset.scopedDetails)||[];
    page.querySelectorAll('details').forEach(d=>{if(remembered.includes(d.firstElementChild?.textContent))d.open=true;});
    if(dialog)FrielDialogs.open(dialog);
    if(previousFocus)page.querySelector('[aria-label="'+CSS.escape(previousFocus)+'"]')?.focus({preventScroll:true});
  }
  return {open, leave() { if(issue && model)issueDrafts.set(issueKey(),issue);visible=false;generation++; }};
};
