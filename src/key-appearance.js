// SPDX-License-Identifier: MPL-2.0
import {readFileSync} from 'node:fs';
import {keys} from './actions.js';

const shapes={};
for (const type of Object.keys(keys)) {
  const file=readFileSync(new URL('../imgs/'+type+'.svg',import.meta.url),'utf8');
  shapes[type]=file.slice(file.indexOf('>')+1,file.lastIndexOf('</svg>'));
}
shapes.capture='<path d="M3 3l18 18M10 5q7-2 12 7l-3 4M6 6l-4 6q5 9 14 6M9 9a4 4 0 0 0 6 6"/>';
shapes.lost='<path d="M9 4 8 1M4 9 1 8m14 12 1 3m4-8 3 1M10 14l4-4m-1-4 2-2a4 4 0 1 1 6 6l-2 2M5 12l-2 2a4 4 0 1 0 6 6l2-2"/>';
shapes.dark='<path fill="#afc7ff" d="M20.2 15.8A8.4 8.4 0 0 1 8.2 3.8a8.8 8.8 0 1 0 12 12Z"/><path d="M17 4v6m-3-3h6"/>';
shapes.light='<circle cx="12" cy="12" r="4.8" fill="currentColor"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>';

const palettes={
  idle:['#15191f','#d7dfeb','#343b45'], on:['#102b26','#59f2ba','#259d79'],
  ready:['#172838','#a1d5ff','#54759b'], pending:['#172838','#83c9ff','#54759b'],
  offair:['#15191f','#8d98a8','#343b45'], lost:['#29191e','#ff8996','#af4c5c'],
  warning:['#2a2319','#ffd07d','#886939'], unknown:['#242132','#d7c5ff','#635785'],
  dark:['#172033','#afc7ff','#52698d'],light:['#112532','#FFAD98','#416579'],
  pin:['#102b26','#5ff5c0','#259d79'],edit:['#302715','#fbbf24','#8f6624'],interact:['#142b39','#38bdf8','#247da5']
};

function glyph(name,fg,scale=1.35,y=32) {
  return '<g transform="translate(36 '+y+') scale('+scale+') translate(-12 -12)" stroke="'+fg+'" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none">'+shapes[name].replaceAll('currentColor',fg)+'</g>';
}

function body(key,v,bg,fg) {
  if (v.tone==='pending') return '<circle cx="36" cy="32" r="15" stroke="'+fg+'" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-dasharray="62 40" transform="rotate('+(v.frame*45)+' 36 32)"/>';
  if (v.tone==='lost') return glyph('lost',fg);
  if (v.avatarUrl && key.photo) {
    return '<image x="19" y="15" width="34" height="34" opacity="'+(v.tone==='off'?0.4:1)+'" xlink:href="'+key.photo+'"/>'+
      '<path fill="'+bg+'" fill-rule="evenodd" d="M18 14h36v36H18zM36 16a16 16 0 1 0 0 32a16 16 0 1 0 0-32"/>'+
      '<circle cx="36" cy="32" r="16" stroke="'+fg+'" stroke-width="1.5" fill="none"/>';
  }
  if (key.type==='profile' && ['on','off'].includes(v.tone)) {
    return '<circle cx="36" cy="32" r="16" fill="none" stroke="'+fg+'" stroke-width="1.7"/>'+
      '<circle cx="36" cy="27" r="5.5" fill="'+fg+'"/><path d="M25 42a12 10 0 0 1 22 0q-11 10-22 0" fill="'+fg+'"/>';
  }
  const cycle=key.type==='cycle' && v.mode!==undefined;
  const name=cycle?['pin','edit','interact'][v.mode]:v.theme??(v.capture?'capture':key.type);
  let icon=glyph(name,fg,v.cooldown!==undefined?1:cycle?1.08:1.35,cycle?28:32);
  if (v.cooldown!==undefined) {
    icon+='<circle cx="36" cy="32" r="17" fill="none" stroke="#475364" stroke-width="3"/>'+
      '<circle cx="36" cy="32" r="17" fill="none" stroke="#83c9ff" stroke-width="3" stroke-dasharray="'+(106.814*v.cooldown).toFixed(2)+' 108" transform="rotate(-90 36 32)"/>';
  } else if (v.tone==='offair') {
    icon+='<path d="m21 17 30 30" stroke="'+bg+'" stroke-width="6"/><path d="m21 17 30 30" stroke="'+fg+'" stroke-width="2.5"/>';
  } else if (cycle) {
    const order=key.settings.steps===2?[2,0]:[1,2,0];
    icon+=order.map((mode,i)=>{
      const x=36+(i-(order.length-1)/2)*22;
      const color=palettes[['pin','edit','interact'][mode]][1];
      const style=mode===v.mode ? 'r="5" fill="'+color+'"' :
        'r="3.5" fill="none" stroke="'+color+'" stroke-width="1.8"';
      return '<circle cx="'+x+'" cy="49" '+style+'/>';
    }).join('');
  }
  if (key.type==='dock') {
    if (v.tone==='on') icon+='<rect x="19" y="15" width="34" height="34" rx="9" stroke="'+fg+'" stroke-width="1.8" fill="none"/>';
    if (v.topmost===true) icon+='<g id="dock-pin" transform="translate(53 20) rotate(35)"><circle r="9" fill="#102b26" stroke="#59f2ba"/><path d="M-4-5H4L3-4V0L5 2H-5L-3 0V-4Z" fill="#59f2ba"/><path d="M0 1V6" stroke="#59f2ba" stroke-width="1.8" stroke-linecap="round"/></g>';
  } else if (['chat','remote'].includes(key.type) && v.topmost) {
    icon+='<path d="M51 25v-4a3 3 0 1 1 6 0v4m-7 0h8v7h-8Z" fill="none" stroke="'+fg+'" stroke-width="1.8" stroke-linejoin="round"'+(key.type==='remote'?' transform="translate(0 15)"':'')+'/>';
  }
  if (key.type==='remote' && key.settings.newWindow===true) {
    icon+='<path d="M50 16h12v12H50zM53 25l6-6m-4 0h4v4" stroke="'+fg+'" stroke-width="1.5" fill="none"/>';
  }
  return icon;
}

function layerFace(x,view,capture) {
  const on=view.tone==='on', off=view.tone==='off';
  const [bg,fg,edge]=palettes[on?'on':off?'idle':'unknown'];
  const name=capture?'capture':'source';
  const label=capture?(on?'제외':off?'포함':view.title==='전체 제외'?'전체 제외':view.title==='지원 안 됨'?'미지원':'미확인')
    :(on?'ON':off?'OFF':'미확인');
  const xIcon=capture?9.5:42.6;
  const drawing=capture?
    '<rect x=".8" y="3.4" width="12.5" height="10.5" rx="2"/><path d="m13.5 6.8 5.3-2.7v9l-5.3-2.7"/>' :
    '<path d="M.8 9s3.2-5.6 8.2-5.6S17.2 9 17.2 9s-3.2 5.6-8.2 5.6S.8 9 .8 9Z"/><circle cx="9" cy="9" r="2.55"/>';
  const slash=capture&&on?'M1.5 .5 18.6 17':!capture&&off?'M1 1l16 16':'';
  const cx=x+15;
  return '<g id="layer-'+name+'" font-family="Malgun Gothic, sans-serif" text-anchor="middle">'+
    '<rect x="'+x+'" y="13.5" width="30" height="51" rx="6" fill="'+bg+'"'+
    (on?' stroke="'+edge+'" stroke-width="1.5"':'')+'/>'+
    '<g transform="translate('+xIcon+' 23)" fill="none" stroke="'+fg+'" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+
    (on||off?drawing:'<path d="M6 6a3 3 0 1 1 5 2c-1.2 .8-2 1.4-2 3m0 3h.01"/>')+
    (slash?'<path d="'+slash+'" stroke="'+bg+'" stroke-width="4.2"/><path d="'+slash+'"/>':'')+'</g>'+
    '<text x="'+cx+'" y="51" fill="'+fg+'" font-size="7.8" font-weight="700">'+(capture?'캡처':'소스')+'</text>'+
    '<text x="'+cx+'" y="61.4" fill="'+fg+'" font-size="'+(label.length>3?'6.5':'8.5')+'" font-weight="700">'+label+'</text></g>';
}

function image(key,v,available) {
  const active=v.tone==='on';
  const mode=active && ['pin','edit','interact'][v.mode];
  const palette=key.type==='profile'&&v.tone==='off'?'offair':mode||v.theme||(key.type==='pause'&&v.tone==='off'?'warning':v.tone);
  const [bg,fg,edge]=v.layerFaces?palettes.idle:palettes[palette]??palettes.idle;
  const box=v.layerFaces?'<rect x=".75" y=".75" width="70.5" height="70.5" rx="12"':'<rect x="1.5" y="1.5" width="69" height="69" rx="11"';
  let fill='';
  if (v.hold!==undefined) {
    const color=v.hold===1?'#50e8b0':'#6c91ea';
    fill='<defs><linearGradient id="hold" x1="0" x2="0" y1="1" y2="0"><stop offset="'+v.hold+'" stop-color="'+color+'" stop-opacity=".46"/><stop offset="'+v.hold+'" stop-color="'+color+'" stop-opacity="0"/></linearGradient></defs>'+box+' fill="url(#hold)"/>';
  }
  const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="144" height="144" viewBox="0 0 72 72">'+
    box+' fill="'+bg+'" stroke="'+edge+'" stroke-width="1.5"/>'+fill+
    '<rect x="20" y="7" width="32" height="4" rx="2" fill="'+(available?'#42edb0':'#343c46')+'"/>'+
    (v.layerFaces?layerFace(4.5,v.layerFaces[0],true)+layerFace(37.5,v.layerFaces[1],false)+
      '<path d="M36 17v44" stroke="#3c4848" stroke-width="1"/>':body(key,v,bg,fg))+'</svg>';
  return 'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64');
}

export async function draw(key,v,available) {
  const writes=[];
  const faces=v.layerFaces?.map(({tone,title})=>tone+':'+title).join(';');
  const stamp=[available,v.topmost,v.tone,v.frame,v.capture,v.theme,v.mode,v.hold,v.cooldown,key.settings.newWindow,key.settings.steps,v.avatarUrl,!!key.photo,faces].join('|');
  if (key.stamp!==stamp) {
    key.stamp=stamp;
    key.imageAt=performance.now();
    writes.push(key.action.setImage(image(key,v,available)));
  }
  // Stream Deck gives a custom native title precedence over the plugin default.
  const title=v.layerFaces?'':v.title;
  if (key.title!==title) {
    key.title=title;
    writes.push(key.action.setTitle(title));
  }
  await Promise.all(writes);
}
