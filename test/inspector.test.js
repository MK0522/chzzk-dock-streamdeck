// SPDX-License-Identifier: MPL-2.0
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const ui='io.github.mk0522.chzzk-dock.sdPlugin/ui/';
const html=readFileSync(ui+'index.html','utf8');
const code=readFileSync(ui+'inspector.js','utf8');
function load(type,settings={}){
  const inputs={};
  for (const [,id] of html.matchAll(/id="(\w+)"/g)) {
    inputs[id]={id,type:['newWindow','alternate'].includes(id)?'checkbox':'select-one',dataset:{},
      replaceChildren(first){this.items=[first];},add(option){this.items.push(option);}};
  }
  const rows=Array.from(html.matchAll(/<label data-type="(\w+)"[^>]*>.*?<(?:input|select) id="(\w+)"/g),
    ([,type,id])=>({dataset:{type},querySelector:()=>inputs[id]}));
  const sent=[],window={};
  let socket;
  class WebSocket {constructor(){socket=this;} send(text){sent.push(JSON.parse(text));}}
  class Option {constructor(name,value){this.name=name;this.value=value;}}
  runInNewContext(code,{window,WebSocket,Option,document:{getElementById:id=>inputs[id],querySelectorAll:()=>rows}});
  const action='io.github.mk0522.chzzk-dock.'+type;
  window.connectElgatoStreamDeckSocket('5678','ui','registerPropertyInspector','{}',JSON.stringify({action,context:'key',payload:{settings}}));
  socket.onopen();
  assert.equal(sent[0].event,'registerPropertyInspector');
  assert.equal(sent[1].event,'sendToPlugin');
  assert.equal(sent[1].context,'ui');
  return {inputs,sent,emit:payload=>socket.onmessage({data:JSON.stringify({event:'sendToPropertyInspector',payload})})};
}

test('inspector: per-key settings and local-only source ID selection',()=>{
  const {inputs,sent,emit}=load('layer',{id:'old'});
  emit({connected:true,title:'소스 없음',layers:[{id:'new1',name:'채팅'},{id:'new2',name:'채팅'}]});
  assert.equal(inputs.id.value,'old');
  assert.equal(inputs.id.items.length,4);
  assert.notEqual(inputs.id.items[2].name,inputs.id.items[3].name);
  inputs.id.value='new2';inputs.id.onchange();
  inputs.operation.value='capture';inputs.operation.onchange();
  inputs.alternate.checked=true;inputs.alternate.onchange();
  assert.deepEqual(sent.at(-1).payload,{id:'new2',operation:'capture',alternate:true});
  assert.equal(sent.at(-1).event,'setSettings');
  assert.equal(sent.at(-1).context,'ui');
  emit({connected:false,title:'',layers:[]});
  assert.equal(inputs.status.textContent,'연결 끊김');
  assert.equal(inputs.id.value,'new2');
  for(const [type,input,value] of [['cycle','steps',2],['slow','seconds',30],['remote','newWindow',true]]){
    const ui=load(type);
    const field=ui.inputs[input];
    if(typeof value==='boolean') field.checked=value; else field.value=String(value);
    field.onchange();
    assert.deepEqual(ui.sent.at(-1).payload,{[input]:value});
  }
});

test('inspector: host background remains transparent, donation hints respect signed live and pause',()=>{
  assert.doesNotMatch(html,/:root\s*\{[^}]*color-scheme:\s*dark/);
  assert.match(html,/background:\s*transparent/);
  const {inputs,emit}=load('pause');
  emit({connected:false,title:'로딩 중'});
  assert.equal(inputs.status.textContent,'로딩 중');
  emit({connected:true,title:'방송 OFF',isLive:false,paused:false});
  assert.match(inputs.hint.textContent,/방송 중이 아닙니다/);
  assert.match(inputs.hint.textContent,/사용할 수 없/);
  assert.equal(inputs.status.dataset.ok,'false');
  emit({connected:true,title:'방송 OFF',isLive:false,paused:true});
  assert.match(inputs.hint.textContent,/사용할 수 없/);
  emit({connected:true,title:'확인 중',isLive:null,paused:null});
  assert.doesNotMatch(inputs.hint.textContent,/방송 중이 아닙니다/);
  emit({connected:true,title:'재생',isLive:true,paused:false,available:true});
  assert.equal(inputs.status.dataset.ok,'true');
  emit({connected:false,title:''});
  assert.equal(inputs.status.textContent,'연결 끊김');
  assert.doesNotMatch(inputs.hint.textContent,/방송 중이 아닙니다/);
});

test('TTS inspector explains a request, not playback',()=>{
  const {inputs,emit}=load('skip');
  emit({connected:true,title:'넘기기 요청',isLive:true,paused:false});
  assert.match(inputs.hint.textContent,/재생 중인지 확인할 수 없습니다/);
  emit({connected:true,title:'방송 OFF',isLive:false,paused:false});
  assert.match(inputs.hint.textContent,/방송 중이 아닙니다/);
  assert.equal(inputs.status.dataset.ok,'false');
});

test('profile setting selects target without switching and shows active alias',()=>{
  const {inputs,sent,emit}=load('profile');
  emit({connected:true,title:'대상 선택',currentProfile:'첫 계정',profiles:[{id:'alpha',name:'첫 계정',active:true},{id:'beta',name:'두번째',active:false}]});
  assert.deepEqual(inputs.profileId.items.map(o=>o.name),['선택하세요','첫 계정 (현재)','두번째']);
  assert.match(inputs.hint.textContent,/현재: 첫 계정/);
  inputs.profileId.value='beta';inputs.profileId.onchange();
  assert.deepEqual(sent.slice(2).map(x=>[x.event,x.payload]),[['setSettings',{profileId:'beta'}]]);
  emit({connected:true,title:'대상 없음',currentProfile:'첫 계정',profiles:[]});
  assert.deepEqual(inputs.profileId.items.map(o=>o.name),['선택하세요','선택한 계정 없음']);
  assert.equal(inputs.profileId.value,'beta');
});
