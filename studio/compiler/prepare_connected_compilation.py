#!/usr/bin/env python3
"""Compile-only batches for the unchanged native execution recipes. No input evaluation."""
import ast,fcntl,importlib.util,json,os,re,shutil,sys,tempfile,time
from pathlib import Path
from compiled_cache import CompiledCache,encoded,digest,inventory,verify_compilation
from isolated_proof import run_job,sha,IMAGE

FAMILIES={1:'native_rune_run',2:'native_scalar_run',3:'native_structured_run',4:'native_collection_run',5:'native_local_run',6:'native_general_run',7:'native_connected_run',9:'native_values_run'}

def module_and_recipe(repo,family):
    path=repo/'p0-evidence/src/test/compiler'/(FAMILIES[family]+'.py')
    tree=ast.parse(path.read_text());main=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='main')
    helpers=next(ast.literal_eval(n.iter) for n in ast.walk(main) if isinstance(n,ast.For) and isinstance(n.target,ast.Name) and n.target.id=='rel' and isinstance(n.iter,ast.List) and any(isinstance(x,ast.Constant) and str(x.value).endswith('RuneCompile.java') for x in n.iter.elts))
    spec=importlib.util.spec_from_file_location(FAMILIES[family],path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module,helpers

def describe(repo,item):
    family=item['family'];module,helpers=module_and_recipe(repo,family)
    profile_path=repo/('p0-evidence/authoring/RuneFunctionProfile-v'+str(family)+'.json')
    if sha(profile_path)!=module.PROFILE:raise ValueError('Compilation profile pin mismatch')
    profile=json.loads(profile_path.read_text());lock=item['lock']
    if lock['profileHash']!=module.PROFILE or profile['image']!=IMAGE:raise ValueError('Compilation toolchain pin mismatch')
    for n,d in lock['implementationHashes'].items():
        path=repo/n
        if Path(n).is_absolute() or '..' in Path(n).parts or path.is_symlink() or sha(path)!=d:raise ValueError('Compilation source pin mismatch: '+n)
    namespace=item['entryClass'].split('.functions.')[0]
    if not re.fullmatch(r'friel\.local\.f_[a-f0-9]{32}\.r_[1-9][0-9]*',namespace):raise ValueError('Invalid compilation namespace')
    deps=[]
    for dep in profile['dependencies']:
        rel=Path(dep['path'])
        if rel.is_absolute() or '..' in rel.parts or rel.parts[0]!='lib':raise ValueError('Invalid compilation dependency path')
        path=repo/profile['capture']/rel
        if path.is_symlink() or sha(path)!=dep['sha256']:raise ValueError('Compilation dependency mismatch')
        deps.append('/artifacts/'+str(rel))
    cp=':'.join(deps)
    config='model:\n  name: Friel native function\n  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n  namespaces:\n  - '+namespace+'\n'
    recipe_text=dict(kind='function',libs=[d['path'] for d in profile['dependencies']])
    source=item['source']
    if not isinstance(source,str) or len(source.encode())>1048576:raise ValueError('Compilation source exceeds bound')
    identity=dict(profile=module.PROFILE,lock=lock,source=digest(source.encode()),config=config,image=IMAGE,script=recipe_text)
    return dict(item=item,family=family,profile=profile,helpers=helpers,cp=cp,config=config,namespace=namespace,key=digest(encoded(identity)))

def verify_tools(repo,tools):
    names={'prepare_connected_compilation.py'}
    if not isinstance(tools,dict) or set(tools)!=names:raise ValueError('Missing compilation preparation tool pins')
    for name,value in tools.items():
        path=repo/'p0-evidence/src/test/compiler'/name
        if not isinstance(value,str) or not re.fullmatch('[a-f0-9]{64}',value) or path.is_symlink() or sha(path)!=value:raise ValueError('Compilation preparation tool pin mismatch')

def compile_group(repo,root,jobs,cache,tools):
    # Prepare each pinned function through the same worker used for a cold test.
    verify_tools(repo,tools)
    published=[]
    for i,job in enumerate(jobs):
        item=job['item']
        area=root/str(i);capture=area/'captured'
        (capture/'src').mkdir(parents=True);(capture/'lib').mkdir()
        profile=job['profile']
        for dep in profile['dependencies']:
            shutil.copyfile(repo/profile['capture']/dep['path'],capture/dep['path'])
        for rel in job['helpers']:
            shutil.copyfile(repo/rel,capture/'src'/Path(rel).name)
            if sha(capture/'src'/Path(rel).name)!=item['lock']['implementationHashes'][rel]:raise ValueError('Helper pin mismatch')
        for dep in profile['dependencies']:
            if sha(capture/dep['path'])!=dep['sha256']:raise ValueError('Library pin mismatch')
        (capture/'function.rosetta').write_text(item['source'])
        (capture/'native-config.yml').write_text(job['config'])
        before=inventory(capture)
        target=area/'compiled';target.mkdir()
        run_job(capture,dict(kind='function',libs=[d['path'] for d in profile['dependencies']]),120,target)
        if before!=inventory(capture) or describe(repo,item)['key']!=job['key']:raise ValueError('Changed preparation inputs')
        published.append(dict(key=job['key'],artifactHash=cache.publish(job['key'],target)[2]))
    return published

def prepare(repo,items,work,tools=None):
    if not isinstance(items,list) or len(items)>40:raise ValueError('Prepare at most 40 distinct functions per batch')
    jobs=[];seen=set()
    for item in items:
        if set(item)!=set(['family','source','entryClass','lock']):raise ValueError('Invalid compilation request fields')
        if type(item['family']) is not int or item['family'] not in FAMILIES:raise ValueError('Unknown compilation family')
        job=describe(repo,item)
        if job['key'] not in seen:jobs.append(job);seen.add(job['key'])
    counts=dict(functions=len(jobs),reused=0,compiled=0,batches=0);outputs=[];caches={};missing_initial=[]
    # Verified hits do not wait behind unrelated cold compilations.
    for job in jobs:
        family=job['family']
        if family not in caches:caches[family]=CompiledCache(repo/('p0-evidence/target/native-function-cache/v'+str(family)))
        hit=caches[family].load(job['key'])
        if hit is None:missing_initial.append(job)
        else:counts['reused']+=1;outputs.append(dict(key=job['key'],artifactHash=hit[2]))
    if not missing_initial:return dict(status='READY',**counts,artifacts=outputs,executionPerformed=False,approvalRecorded=False)
    lock_path=repo/'p0-evidence/target/compilation-preparation.lock'
    with lock_path.open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        for family in FAMILIES:
            cache=caches.get(family);missing=[]
            for job in [j for j in missing_initial if j['family']==family]:
                hit=cache.load(job['key'])
                if hit is not None:counts['reused']+=1;outputs.append(dict(key=job['key'],artifactHash=hit[2]))
                else:missing.append(job)
            for start in range(0,len(missing),5):
                group=missing[start:start+5];area=work/('batch-'+str(counts['batches']));area.mkdir()
                outputs+=compile_group(repo,area,group,cache,tools);counts['compiled']+=len(group);counts['batches']+=1
    return dict(status='READY',**counts,artifacts=outputs,executionPerformed=False,approvalRecorded=False)

def main():
    repo,request_path,output_path=map(Path,sys.argv[1:]);started=time.monotonic()
    try:
        payload=json.loads(request_path.read_text())
        if set(payload)!={'schema','items','tools'} or payload['schema']!='friel-compilation-preparation/1':raise ValueError('Invalid compilation preparation envelope')
        verify_tools(repo.resolve(),payload['tools']);result=prepare(repo.resolve(),payload['items'],output_path.parent,payload['tools'])
    except Exception as error:
        result=dict(status='UNAVAILABLE',message=str(error),executionPerformed=False,approvalRecorded=False)
    result['elapsedSeconds']=round(time.monotonic()-started,3);output_path.write_text(json.dumps(result))
if __name__=='__main__':main()
