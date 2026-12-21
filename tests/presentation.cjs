'use strict';
// Load only the two assembled files. A hidden dependency on the assisted host
// must fail here, even when that host is available on the developer's machine.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const vm = require('node:vm');

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.classList = {add(){}};
    this.dataset = {};
    this.children = [];
    this.text = '';
  }
  set textContent(value){this.text=String(value);this.children=[];}
  get textContent(){return this.text+this.children.map(c=>c.textContent??c).join(' ');}
  get lastChild(){return this.children.at(-1);}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  setAttribute(){}
  addEventListener(){}
  focus(){}
  querySelector(){return null;}
  querySelectorAll(){return [];}
}

async function run(root) {
  const window = {scrollTo(){}};
  const context = vm.createContext({window,structuredClone,crypto:{randomUUID},URLSearchParams,
    document:{createElement:tag=>new Element(tag)},sessionStorage:{getItem(){return null;},setItem(){}},
    setTimeout,clearTimeout});
  for (const filename of ['test-presentation.js','contract-tests.js']) {
    const source = readFileSync(path.join(root,filename),'utf8');
    assert.doesNotMatch(source,/openai|owen|provider|test-batches|\/api\/settings|https?:\/\//i);
    vm.runInContext(source,context,{filename});
  }
  const {FrielValidation:validation,FrielContractTests:tests,FrielTestPresentation:values,
         FrielTestResultInspector:inspector,FrielRelease:release,FrielTrials:trials}=window;
  const number = {name:'Quantity',type:'number',min:1,max:1};
  assert.equal(values.comparisonRows('123456789123456789.00','123456789123456789',number)[0].match,true);
  assert.equal(values.compare('123456789123456789.01','123456789123456789',number),false);
  assert.equal(values.compare('0',undefined,number),false);
  assert.equal(inspector.summary({present:false}),'No value returned');
  assert.equal(inspector.summary({present:true,actual:'24'},number),'24');
  assert.equal(trials.shift('2.50',-2),'0.025');
  assert.equal(trials.format('0.025',{type:'pc'},[{kind:'typeAlias',type:'number',name:'Percentage as fraction',id:'pc'}]),'2.5%');
  assert.equal(validation.failure({status:'FAILED',code:'TIMEOUT'}),null);
  assert.equal(validation.failure({status:'FAILED',code:'NATIVE-VALIDATION-001',phase:'conditions'}).ruleRejection,true);
  assert.equal(tests.status({status:'COMPLETED',comparison:{status:'NOT_REQUESTED'}}),'Ran · No expected result');
  assert.match(release.summary({cases:[],status:'UNVERIFIED'}),/independently checked/);
  const container = new Element('div'), endpoints = [];
  const controller = tests.create({api:async endpoint=>{
    endpoints.push(endpoint);
    if(endpoint.endsWith('/schema'))return {ready:true,fields:[{id:'quantity',name:'Quantity',contract:number}],
      rejectionRules:[{ruleId:'guard'}],finalContract:number,finalLocalTypes:[]};
    return [];
  }});
  const id='asset-return';
  controller.mount({key:id,container,context:()=>({kind:'composer-workflow',id,revision:1,hash:'fixture'})});
  await controller.enterReview({});
  const draft=container.textContent;
  controller.leave();
  assert.deepEqual(endpoints,['/api/workbench/contract-tests/schema','/api/workbench/contract-tests/composer-workflow/'+id,
    '/api/workbench/testing-library/'+id]);
  for (const label of ['New test','Quantity','No comparison','Exploratory runs do not count towards approval.','Enter expected result',
    'Expect a rule to reject','Expect an input error','Run test'])assert.ok(draft.includes(label),draft);
  assert.doesNotMatch(draft,/suggest|group tests|generate/i);
  console.log('Provider-free test UI loaded the manual draft, guard and input error controls, typed results and release status.');
}
run(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1;});
