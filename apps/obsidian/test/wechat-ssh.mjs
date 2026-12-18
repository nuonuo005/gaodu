import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({
  entryPoints:['src/wechat-ssh.ts'], bundle:true, platform:'node', format:'esm', write:false,
});
const { destination, sshTransport, serverArgs, selectedServer } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
for (const value of ['wx-server','editor@192.0.2.10','user@wx.example.com']) assert.equal(destination(value), value);
for (const value of ['', '-oProxyCommand=bad', 'host;echo', 'user:password@host', 'host\ncmd','ssh host','host:2222']) {
  assert.throws(() => destination(value), /SSH/);
}
for (const url of ['https://api.weixin.qq.com.evil.example/cgi-bin/a','http://api.weixin.qq.com/cgi-bin/a','https://api.weixin.qq.com/other']) {
  await assert.rejects(sshTransport('fixture')({url, method:'GET'}), /仅允许/);
}
console.log('SSH destination and endpoint checks passed');
const test = {name:'A',host:'example.org',user:'editor',port:'2222',key:'/test dir/key'};
assert.deepEqual(serverArgs(test),['-p','2222','-oIdentitiesOnly=yes','-i',test.key,'--','editor@example.org']);
for (const change of [{user:'-p'},{port:'0'},{port:'65536'},{port:'22 -v'},{key:'a.pub'},{key:'/test/key.pub'},{host:'x@y'}]) {
  assert.throws(()=>serverArgs({...test,...change}));
}
const app = {loadLocalStorage:()=>null};
assert.equal(selectedServer(app,'old').host,'old');
assert.throws(()=>selectedServer(app,''));
const saved = {list:[test,{...test,port:'22'}],active:0};
app.loadLocalStorage = () => saved;
const first = selectedServer(app,'');
saved.active = 1;
assert.equal(selectedServer(app,'').port,'22');
assert.equal(first.port,'2222');
await assert.rejects(sshTransport({...test,key:'/nonexistent/gd-key'})({url:'https://api.ipify.org/?format=json',method:'GET'}),/私钥/);
console.log('SSH profiles, switching and key validation passed');
