// SPDX-License-Identifier: MPL-2.0
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {open} from 'node:fs/promises';
import {Agent,request} from 'node:http';
import {isAbsolute, join} from 'node:path';

const problem = reason => Object.assign(Error(reason),{reason});
export function bridgeReason(err) {
  return err.reason ?? ({
    ENOENT:'app-not-found',EACCES:'access',EPERM:'access',ABORT_ERR:'timeout',
    ECONNREFUSED:'listener',ECONNRESET:'transport',EPIPE:'transport'
  })[err.code] ?? 'transport';
}

async function descriptor() {
  const local = process.env.LOCALAPPDATA;
  if (!local || !isAbsolute(local)) throw problem('descriptor');
  const file = await open(join(local,'ChzzkObsDock','streamdeck-runtime.json'),'r');
  try {
    const buf = Buffer.alloc(4097);
    const {bytesRead} = await file.read(buf);
    if (bytesRead>4096) throw problem('descriptor');
    let d;
    try { d=JSON.parse(buf.toString('utf8',0,bytesRead)); } catch { throw problem('descriptor'); }
    if (d?.version!==1 || !Number.isInteger(d.pid) || d.pid<=0 || !Number.isInteger(d.port) || d.port<1 || d.port>65535 ||
      typeof d.instance!=='string' || !/^[a-f0-9]{32}$/.test(d.instance) ||
      typeof d.secret!=='string' || !/^[a-f0-9]{64}$/.test(d.secret)) throw problem('descriptor');
    return d;
  } finally { await file.close(); }
}

// Reuse only this app's loopback sockets. A changed instance must not inherit a live connection.
let agent, owner;
function connection(pid,port,instance) {
  const next=pid+':'+port+':'+instance;
  if (owner!==next) {
    agent?.destroy();
    agent=new Agent({keepAlive:true,maxSockets:2,maxFreeSockets:1,timeout:5000});
    owner=next;
  }
  return agent;
}

export async function call(body, expectedInstance, timeout=body.action==='state'&&!body.groups?.length?3000:9000) {
  const {pid,port,instance,secret} = await descriptor();
  const agent=connection(pid,port,instance);
  if (body.action!=='state' && instance!==expectedInstance) throw problem('app-changed');
  const nonce = randomBytes(16).toString('hex');
  const sign = raw => createHmac('sha256',Buffer.from(secret,'hex')).update(instance+'\n'+nonce+'\n').update(raw).digest();
  const raw = Buffer.from(JSON.stringify({...body,at:Date.now()}));
  const response = await new Promise((resolve,reject)=>{
    const req = request({
      hostname:'127.0.0.1',port,path:'/streamdeck/v1',method:'POST',agent,signal:AbortSignal.timeout(timeout),
      headers:{'Content-Type':'application/json','Content-Length':raw.length,'X-Deck-Instance':instance,
        'X-Deck-Nonce':nonce,'X-Deck-Signature':sign(raw).toString('hex')}
    }, async res=>{
      try {
        const sig = res.headers['x-deck-signature'];
        if (res.statusCode!==200) throw problem('http-'+res.statusCode);
        if (!/^[a-f0-9]{64}$/.test(sig)) throw problem('signature');
        const chunks=[];
        let size=0;
        for await (const chunk of res) {
          if ((size+=chunk.length)>256*1024) throw problem('response');
          chunks.push(chunk);
        }
        const data=Buffer.concat(chunks);
        if (!timingSafeEqual(sign(data),Buffer.from(sig,'hex'))) throw problem('signature');
        let state;
        try { state=JSON.parse(data); } catch { throw problem('response'); }
        if (typeof state?.ok!=='boolean' || (state.layers!=null &&
          (!Array.isArray(state.layers)||state.layers.some(l=>typeof l?.id!=='string'||typeof l.name!=='string')))) throw problem('response');
        resolve(state);
      } catch(err) { res.destroy(); reject(err); }
    });
    req.on('error',reject);
    req.end(raw);
  });
  return {instance,state:response};
}
