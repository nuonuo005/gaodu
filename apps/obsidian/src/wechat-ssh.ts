import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { Duplex } from 'node:stream';
import { connect } from 'node:tls';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { type WechatTransport, TunnelError } from './wechat-api.js';

export function destination(value: string): string {
  const host = value.trim();
  if (!/^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(host)) {
    throw new TunnelError('请填写 SSH 别名或 用户名@主机，不要输入命令或密码。');
  }
  return host;
}

export interface Server {
  name: string;
  host: string;
  user: string;
  port: string;
  key: string;
}

export function serverArgs(server: Server | string) {
  if (typeof server === 'string') return ['--', destination(server)];
  const {user, port, key} = server;
  const host = destination(server.host);
  if (user && (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(user) || host.includes('@'))) {
    throw new TunnelError('请检查用户名。如果已填写 用户名@主机，请将用户名栏留空。');
  }
  if (port && (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535)) throw new TunnelError('端口应为 1 到 65535 的整数。');
  const args = port ? ['-p',port] : [];
  if (key) {
    if (!/^(?:~?\/|[A-Za-z]:[\\/])/.test(key) || /[\r\n\0%]|\.pub$/i.test(key)) {
      throw new TunnelError('请选择私钥文件或填写完整路径，不能使用 .pub 公钥。');
    }
    args.push('-oIdentitiesOnly=yes','-i',key);
  }
  return [...args, '--', user ? user+'@'+host : host];
}

export const profileKey = 'nuo-draft-workbench.ssh.v1';
export function profiles(app: {loadLocalStorage(key:string):unknown}, legacy: string): {list:Server[]; active:number} {
  const saved = app.loadLocalStorage(profileKey) as {list:Server[]; active:number} | null;
  if (saved && Array.isArray(saved.list)) return saved;
  return {list: legacy ? [{name:legacy,host:legacy,user:'',port:'',key:''}] : [], active:0};
}

export function selectedServer(app: Parameters<typeof profiles>[0], legacy: string) {
  const {list, active} = profiles(app,legacy);
  const server = list[active];
  if (!server) throw new TunnelError('请先在稿渡设置中添加 SSH 服务器。');
  serverArgs(server);
  return {...server};
}

const ipUrl = 'https://api.ipify.org/?format=json';
export const sshTransport = (server: Server | string): WechatTransport => async input => {
  const args = serverArgs(server);
  if (typeof server !== 'string' && server.key) {
    const file = server.key.replace(/^~\//, () => homedir() + '/');
    if (!(await stat(file).catch(() => null))?.isFile()) throw new TunnelError('私钥文件不可用，请重新选择。');
  }
  const url = new URL(input.url);
  if (url.href !== ipUrl && (url.origin !== 'https://api.weixin.qq.com' || !url.pathname.startsWith('/cgi-bin/'))) {
    throw new TunnelError('SSH 仅允许微信接口和出口 IP 检测。');
  }
  // OpenSSH transports bytes only. TLS terminates locally; no remote shell or local listener.
  return new Promise((resolve, reject) => {
    const child = spawn('ssh', [
      '-T', '-a', '-x', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes',
      '-oConnectTimeout=10', '-oPermitLocalCommand=no', '-oControlPath=none',
      '-W', url.hostname + ':443', ...args,
    ], { shell:false, windowsHide:true });
    let reason = 'SSH 连接失败，请检查服务器、密钥和端口转发权限。';
    let finished = false;
    const timer = setTimeout(() => fail('SSH 请求超时，请先检查草稿箱再重试。'), 45000);
    function stop() {
      finished = true;
      clearTimeout(timer);
      child.kill();
    }
    function fail(message: string) {
      if (finished) return;
      stop();
      reject(new TunnelError(message));
    }
    child.on('error', () => fail('无法启动系统 SSH，请检查 OpenSSH 是否已安装。'));
    child.on('close', code => { if (code) fail(reason); });
    child.stderr.on('data', bytes => {
      const msg = String(bytes);
      if (/identity file .*not accessible/i.test(msg)) reason = '私钥文件不可用，请重新选择文件。';
      else if (/host key verification failed|identification has changed/i.test(msg)) reason = '请在终端核对 SSH 主机指纹，确认可信后再连接。';
      else if (/permission denied/i.test(msg)) reason = 'SSH 认证失败，请检查用户名和免密登录设置。';
      else if (/administratively prohibited/i.test(msg)) reason = 'SSH 服务器禁止端口转发，请检查转发权限。';
    });
    const stream = Duplex.from({readable: child.stdout, writable: child.stdin});
    stream.on('error', () => fail(reason));
    const body = typeof input.body === 'string' ? Buffer.from(input.body) : input.body ? Buffer.from(input.body) : undefined;
    const req = request(url, {
      method: input.method,
      headers: body ? {'Content-Type':input.contentType ?? 'application/json','Content-Length':body.length} : {},
      createConnection: () => connect({socket:stream,servername:url.hostname,rejectUnauthorized:true}),
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('error', () => fail('SSH 响应中断，请核对草稿箱。'));
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 16 * 1024 * 1024) fail('接口响应过大。');
        else chunks.push(chunk);
      });
      response.on('end', () => {
        if (finished) return;
        try {
          const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          stop();
          resolve({status:response.statusCode ?? 0,json});
        } catch { fail('SSH 已连接，但接口没有返回有效 JSON。'); }
      });
    });
    req.on('error', () => fail(reason));
    req.end(body);
  });
};

export async function sshIp(host: Server | string) {
  const start = Date.now();
  const res = await sshTransport(host)({url:ipUrl, method:'GET'});
  const ip = (res.json as {ip?:string})?.ip;
  if (res.status !== 200 || !ip || !isIP(ip)) throw new TunnelError('无法确认服务器出口 IP。');
  return {ip, latencyMs:Date.now()-start, source:'SSH · ipify'};
}
