// SPDX-License-Identifier: MPL-2.0
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {avatar} from '../src/avatar.js';

test('avatar loader allows only safe public images and coalesces reads',async t=>{
  const base='https://nng-phinf.pstatic.net/';
  const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQEB','base64');
  const read=t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.headers,undefined);
    url=url.replace('?type=f120_120_na','');
    if (url.endsWith('reject.jpg')) throw new Error('redirect');
    const payload=url.endsWith('bad.png')?'<svg>bad</svg>':url.endsWith('large.jpg')?Buffer.alloc(10*1024*1024+1):jpeg;
    return new Response(payload,{headers:{'content-type':'image/jpeg'}});
  });
  for(const src of [null,'javascript:alert(1)',base+'a.svg',base+'a.jpg?token',base+'a.jpg#fragment',base+'../a.png',base+'//a.jpg',base+'a.jpg\n','http://nng-phinf.pstatic.net/a.jpg','https://nng-phinf.pstatic.net.fake/a.jpg','https://a@nng-phinf.pstatic.net/a.jpg']){
    assert.equal(await avatar(src),undefined);
  }
  assert.equal(read.mock.callCount(),0);
  const result=await Promise.all([avatar(base+'a.jpg'),avatar(base+'a.jpg')]);
  assert.equal(read.mock.callCount(),1);
  assert.deepEqual(result,['data:image/jpeg;base64,'+jpeg.toString('base64'),'data:image/jpeg;base64,'+jpeg.toString('base64')]);
  for(const name of ['reject.jpg','bad.png','large.jpg']) assert.equal(await avatar(base+name),undefined);
});
test('avatar loader accepts larger profile images but stops oversized responses without a length header',async t=>{
  const root='https://nng-phinf.pstatic.net/';
  const png=Buffer.alloc(1183008);
  Buffer.from('89504e470d0a1a0a','hex').copy(png);
  const oversized=Buffer.alloc(10*1024*1024+1);
  png.copy(oversized);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('?type=f120_120_na')) return new Response(null,{status:404});
    const normal=url.endsWith('/large-profile.png');
    return new Response(normal?png:oversized,{headers:{
      'content-type':'image/png',
      ...(normal?{'content-length':String(png.length)}:{})
    }});
  });
  assert.equal(await avatar(root+'large-profile.png'),'data:image/png;base64,'+png.toString('base64'));
  assert.equal(await avatar(root+'over-limit.png'),undefined);
});

test('avatar prefers the fixed CHZZK thumbnail and falls back only when needed',async t=>{
  const png=Buffer.from('89504e470d0a1a0a0000000d','hex');
  const base='https://nng-phinf.pstatic.net/';
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url);
    if(url.endsWith('too-big.png?type=f120_120_na')){
      return new Response(null,{headers:{'content-type':'image/png','content-length':'524289'}});
    }
    return new Response(png,{headers:{'content-type':'image/png'}});
  });
  assert.ok(await avatar(base+'thumbnail.png'));
  assert.ok(await avatar(base+'too-big.png'));
  assert.deepEqual(requests,[base+'thumbnail.png?type=f120_120_na',
    base+'too-big.png?type=f120_120_na',base+'too-big.png']);
});
