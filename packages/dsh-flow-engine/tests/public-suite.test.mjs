import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import {ensureStore,loadFlow} from '../lib/core.js';
import {buildState,findStep} from '../lib/settings-api.js';
import {applyToDefinition,setRoute,readStore} from '../lib/model-routes.js';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'suite-cfe-'));
try {
 const paths=ensureStore(temp); assert.deepEqual(fs.readdirSync(paths.flows),['cfe.yaml']); const flow=loadFlow(paths,'cfe'); assert.deepEqual(flow.steps.map(s=>s.id),['confirm','implement','user_trial','review','deliver']); assert.ok(flow.steps.every(s=>s.model==='' && s.provider===''));
 const state=await buildState({paths,llm:{listProviders:()=>[{id:'test',models:['example']}]},allowedModels:[]}); assert.deepEqual(state.errors,[]); assert.deepEqual(state.flows[0].steps.filter(s=>s.editable).map(s=>s.id),['implement','review']);assert.throws(()=>findStep(state.flows,'cfe','confirm'));
 const {step}=findStep(state.flows,'cfe','implement');setRoute(paths,{flowId:'cfe',stepId:step.id,provider:'test',model:'example'}); assert.equal(applyToDefinition(flow,readStore(paths).routes).steps[1].model,'example');assert.equal(flow.steps[1].model,'');setRoute(paths,{flowId:'cfe',stepId:step.id,model:null});assert.equal(applyToDefinition(flow,readStore(paths).routes).steps[1].model,'');
 assert.match(fs.readFileSync(paths.projects,'utf8'),/待优化\/已知问题/);fs.writeFileSync(paths.projects,'mine');ensureStore(temp);assert.equal(fs.readFileSync(paths.projects,'utf8'),'mine');console.log('PASS cfe seed, settings selection/reset, frozen definition, PE no route, non-destructive registry');
} finally {fs.rmSync(temp,{recursive:true,force:true});}
