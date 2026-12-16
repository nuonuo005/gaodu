// Exercise the actual upload pipeline with in-memory media, relay and network responses.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { webcrypto } from 'node:crypto';
const { outputFiles } = await build({
  entryPoints: ['apps/extension/src/upload-flow.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'fixture', setup(b) {
    b.onResolve({filter:/\/xsession\.js$/}, () => ({path:'session',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'}, () => ({contents:'export const readCt0=()=>"fixture", getSettings=async()=>({})'}));
  }}],
});
const {runRelayUploadFlow: run, ReviewRequired} = await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const db = {};
globalThis.chrome = {storage:{local:{
  get:async k=>({[k]:db[k]}), set:async values=>Object.assign(db,values), remove:async k=>delete db[k],
}}};
let busy=false;
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{request:async (name,opts,fn)=>{
  if (busy) return fn(null);
  busy=true;
  try { return await fn({name}); } finally { busy=false; }
}}}});
let article, mode, creates, reads, disconnected;
function reset(test) {
  mode=test; creates=reads=0; disconnected=false;
  article={id:webcrypto.randomUUID(),createdAt:'today',title:'Test',markdown:'![](pic.png)',assets:[{src:'pic.png',mime:'image/png',fileName:'pic.png'}],status:'pending'};
}
const client={
  getDraft:async()=>({...article}),
  getAsset:async()=>{
    reads++;
    if(mode==='lost' || (mode==='transient' && reads===1)) throw new Error('Failed to fetch');
    return new Uint8Array([1,2,3]);
  },
  ack:async (_,v)=>{if (disconnected) throw Error('offline'); Object.assign(article,v);},
};
globalThis.window={fetch:async url=>{
  const reply=data=>({ok:true,text:async()=>JSON.stringify(data)});
  if(url.includes('command=INIT')) return reply({media_id_string:'123'});
  if(url.includes('command=')) return reply({});
  if(url.endsWith('/ArticleEntityUpdateCoverMedia')) return reply({errors:[{message:'bad cover'}]});
  assert(url.endsWith('/ArticleEntityDraftCreate'));
  creates++;
  if(mode==='unknown') return reply({});
  if(mode==='disconnect') disconnected=true;
  return reply({data:{articleentity_create_draft:{article_entity_results:{result:{rest_id:'456'}}}}});
}};
const upload=()=>run({id:article.id,client});
reset('missing'); article.assets=[];
await assert.rejects(upload(),/缺少/);assert.equal(creates,0);assert.equal(reads,0);
reset('lost');await assert.rejects(upload(),/未创建/);assert.equal(reads,2);assert.equal(creates,0);assert.equal(article.status,'failed');
reset('transient');await upload();assert.equal(reads,2);assert.equal(article.status,'done');
await upload();assert.equal(creates,1);
reset('unknown');await assert.rejects(upload(),ReviewRequired);await assert.rejects(upload(),ReviewRequired);assert.equal(creates,1);
reset('cover');article.cover=article.assets[0];assert.match((await upload()).warning,/封面设置失败/);assert.equal(article.status,'done');
reset('disconnect');assert.match((await upload()).warning,/回执未同步/);assert.equal(article.status,'uploading');
disconnected=false;await upload();assert.equal(creates,1);assert.equal(article.restId,'456');assert.equal(article.status,'done');
reset('parallel');const both=await Promise.allSettled([upload(),upload()]);assert.equal(creates,1);assert.equal(both.filter(r=>r.status==='rejected').length,1);
reset('interrupted');article.status='uploading';await assert.rejects(upload(),ReviewRequired);assert.equal(creates,0);
console.log('X upload fixtures passed: missing, loss, transient retry, replay, unknown, cover, disconnected receipt, parallel, interrupted.');
