// SPDX-License-Identifier: MPL-2.0
// Only fetch the signed profile's public CDN image. Never forward Dock headers.
const cache=new Map();
const thumbnailLimit=512*1024;
const originalLimit=10*1024*1024;
const raster={
  'image/jpeg':b=>b[0]===255 && b[1]===216 && b[2]===255,
  'image/png':b=>b.readUInt32BE(0)===0x89504e47 && b.readUInt32BE(4)===0x0d0a1a0a,
  'image/webp':b=>b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP',
  'image/gif':b=>/^GIF8[79]a$/.test(b.toString('ascii',0,6))
};

async function readAvatar(url,maxBytes) {
  const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(3500)});
  const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok || !Object.hasOwn(raster,mime) || Number(response.headers.get('content-length'))>maxBytes) {
    await response.body?.cancel();
    return;
  }
  const chunks=[];
  let size=0;
  for await (const chunk of response.body) {
    if ((size+=chunk.byteLength)>maxBytes) return;
    chunks.push(chunk);
  }
  const data=Buffer.concat(chunks);
  if (size>=12 && raster[mime](data)) return 'data:'+mime+';base64,'+data.toString('base64');
}

async function loadAvatar(url) {
  // CHZZK Studio's public thumbnail. Never accept a caller-provided query.
  const thumbnail=await readAvatar(url+'?type=f120_120_na',thumbnailLimit).catch(()=>undefined);
  return thumbnail ?? readAvatar(url,originalLimit).catch(()=>undefined);
}

export async function avatar(url) {
  if (typeof url!=='string' || url.length>1024 ||
      !/^https:\/\/nng-phinf\.pstatic\.net\/[A-Za-z0-9_./-]+\.(?:jpe?g|png|webp|gif)$/i.test(url) ||
      url.includes('/.') || url.indexOf('//',8)>=0) return;
  let entry=cache.get(url);
  if (!entry || entry.expires<=Date.now()) {
    if (cache.size>=12) cache.delete(cache.keys().next().value);
    entry={value:loadAvatar(url),expires:Date.now()+60000};
    cache.set(url,entry);
    const value=await entry.value;
    if (cache.get(url)===entry && value) {
      if (value.length<=thumbnailLimit*4/3+32) entry.expires=Infinity;
      else cache.delete(url); // Do not retain large originals in the shared cache.
    }
  }
  return entry.value;
}
