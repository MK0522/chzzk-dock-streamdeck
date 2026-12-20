// SPDX-License-Identifier: MPL-2.0
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveKey} from '../src/actions.js';

const account = 'test-channel';
const state = {ok:true, channelId:account, chatWindow:'background', remoteWindow:'closed', remotePanel:true, mode:1,
  captureSupported:true, captureExcluded:false, emojiOnly:false, paused:false, isLive:true, slowSec:0,
  layers:[{id:'same-name-1',name:'채팅',enabled:true,running:true,excludeFromCapture:false,captureApplied:false},
          {id:'same-name-2',name:'채팅',enabled:false,running:false,excludeFromCapture:true}]};
const cmd = (type,settings={},long=false,override={}) => resolveKey(type,settings,{...state,...override},long).command;

test('offline, unknown, paused and stale channel never produce one-shot commands',()=>{
  assert.equal(resolveKey('skip',{},null).command,undefined);
  for (const o of [{paused:true},{paused:null},{channelId:''}]) assert.equal(cmd('skip',{},false,o),undefined);
  assert.equal(cmd('emoji',{},false,{emojiOnly:null}),undefined);
  assert.equal(cmd('slow',{},false,{slowSec:null}),undefined);
  assert.deepEqual(cmd('skip'),{action:'remote.skip',channelId:account});
});
test('authority is confirmed state, not a local flip',()=>{
  assert.deepEqual(cmd('emoji'),{action:'chat.emoji',channelId:account,enabled:true});
  assert.deepEqual(cmd('pause'),{action:'remote.pause',channelId:account,active:true});
  assert.deepEqual(cmd('slow',{seconds:30}),{action:'chat.slow',channelId:account,slowSec:30});
  assert.equal(cmd('slow',{seconds:4}).slowSec,10);
  assert.equal(cmd('slow',{seconds:30},false,{slowSec:3}).slowSec,0);
  assert.deepEqual(cmd('chat'),{action:'chat.toggle'});
  assert.deepEqual(cmd('remote'),{action:'remote.toggle',newWindow:false});
  assert.deepEqual(cmd('remote',{newWindow:true}),{action:'remote.toggle',newWindow:true});
});
test('mode cycle 2/3 and each target; no-op on selected mode',()=>{
  assert.deepEqual([0,1,2].map(mode=>cmd('cycle',{steps:2},false,{mode}).mode),[2,2,0]);
  assert.deepEqual([0,1,2].map(mode=>cmd('cycle',{steps:3},false,{mode}).mode),[1,2,0]);
  assert.equal(cmd('edit'),undefined);
  assert.equal(cmd('interact').mode,2);
  assert.equal(cmd('pin').mode,0);
  assert.equal(cmd('cycle',{},false,{mode:null}),undefined);
});
test('stable source ID and optional alternate; global privacy cannot be bypassed',()=>{
  const layer={id:'same-name-1',alternate:true};
  assert.equal(cmd('layer'),undefined);
  assert.equal(cmd('layer',{id:'removed'}),undefined);
  assert.deepEqual(cmd('layer',layer),{action:'overlay.toggle',id:layer.id});
  assert.deepEqual(cmd('layer',layer,true),{action:'overlay.capture',id:layer.id,enabled:true});
  assert.equal(cmd('layer',{...layer,alternate:false},true).action,'overlay.toggle');
  assert.equal(cmd('layer',{...layer,operation:'capture'},true).action,'overlay.toggle');
  assert.equal(cmd('layer',layer,true,{captureSupported:false}),undefined);
  assert.equal(cmd('layer',layer,true,{captureExcluded:true}),undefined);
});
test('capture status must not promise unsupported or unconfirmed privacy',()=>{
  const item=state.layers[0], config={id:item.id,operation:'capture'};
  for(const captureApplied of [null,undefined,true]){
    const result=resolveKey('layer',config,{...state,layers:[{...item,captureApplied}]});
    assert.equal(result.command,undefined);
    assert.equal(result.tone,'unknown');
    assert.match(result.title,/미확인/);
  }
  const inactive=resolveKey('layer',config,{...state,layers:[{...item,enabled:false,running:false,captureApplied:null}]});
  assert.match(inactive.title,/설정/);
  assert.equal(inactive.command.action,'overlay.capture');
  assert.equal(inactive.command.enabled,true);
  const hidden={...item,captureApplied:true,excludeFromCapture:true};
  assert.equal(cmd('layer',config,false,{layers:[hidden]}).enabled,false);
  assert.equal(cmd('remote',{},false,{channelId:'',remotePanel:false}),undefined);
});

test('off air is not paused, logged out, status unknown or disconnected',()=>{
  for(const paused of [true,false,null]){
    const off=resolveKey('pause',{},{...state,paused,isLive:false});
    assert.match(off.title,/방송 OFF/);
    assert.equal(off.command,undefined);
    assert.equal(off.tone,'offair');
    for(const isLive of [true,null,undefined]){
      const other=resolveKey('pause',{},{...state,isLive,paused});
      assert.doesNotMatch(other.title,/방송 OFF/);
      assert.deepEqual(other.command,isLive===true?cmd('pause',{},false,{paused}):undefined);
    }
  }
  assert.match(resolveKey('pause',{},{...state,channelId:'',isLive:false}).title,/로그인 필요/);
  assert.match(resolveKey('pause',{},undefined).title,/연결 끊김/);
});

test('TTS request can be offered only on verified on-air unpaused channels',()=>{
  assert.match(resolveKey('skip',{},state).title,/넘기기 요청/);
  const cases=[
    [{isLive:false},'방송 OFF'],[{isLive:null},'상태 없음'],[{isLive:undefined},'상태 없음'],
    [{paused:null},'상태 없음'],[{paused:true},'정지 중'],[{channelId:''},'로그인 필요']
  ];
  for (const [override,label] of cases) {
    const view=resolveKey('skip',{},{...state,...override});
    assert.equal(view.title,label);
    assert.equal(view.command,undefined);
  }
});

test('profile is explicitly selected and theme toggles from confirmed effective state',()=>{
  const snapshot={...state,theme:'dark',profileId:'alpha',accountRevision:'01',
    profiles:[{id:'alpha',name:'첫 계정'},{id:'beta',name:'두번째',avatarUrl:'https://nng-phinf.pstatic.net/beta.jpg'}]};
  assert.deepEqual(resolveKey('theme',{},snapshot).command,{action:'theme.set',theme:'light',expectedTheme:'dark'});
  assert.equal(resolveKey('theme',{},{...snapshot,theme:undefined}).command,undefined);
  assert.equal(resolveKey('profile',{profileId:'alpha'},snapshot).command,undefined);
  assert.equal(resolveKey('profile',{profileId:'missing'},snapshot).command,undefined);
  assert.equal(resolveKey('profile',{},snapshot).command,undefined);
  const ready=resolveKey('profile',{profileId:'beta'},snapshot);
  assert.equal(ready.title,'두번째');
  assert.equal(ready.avatarUrl,snapshot.profiles[1].avatarUrl);
  assert.deepEqual(ready.command,{action:'profile.switch',channelId:account,profileId:'beta'});
  assert.equal(resolveKey('profile',{profileId:'beta'},{...snapshot,profiles:null}).command,undefined);
  assert.equal(resolveKey('profile',{profileId:'beta'},{...snapshot,accountRevision:''}).command,undefined);
});

test('a verified logged-in account can target another saved account without its own saved alias',()=>{
  const snapshot={...state,profileId:'temporary',accountRevision:'01',profiles:[{id:'beta',name:'저장된 계정'}]};
  const ready=resolveKey('profile',{profileId:'beta'},snapshot);
  assert.equal(ready.command?.profileId,'beta');
  assert.equal(ready.title,'저장된 계정');
  assert.equal(resolveKey('profile',{profileId:'beta'},{...snapshot,profileId:''}).command,undefined);
  const busy=resolveKey('profile',{profileId:'beta'},{ok:false,error:'busy'});
  assert.equal(busy.title,'상태 없음');
  assert.equal(busy.command,undefined);
});

test('verified account name survives English and control filtering; no URL reaches PI', async ()=>{
  const {profileOptions}=await import('../src/actions.js');
  const avatarUrl='https://nng-phinf.pstatic.net/example.jpg';
  const s={...state,profileId:'target',accountRevision:'r1',
    profiles:[{id:'target',name:'Co\u0000p\u200byCat',avatarUrl},{id:'other',name:'CopyCat'}]};
  assert.deepEqual(profileOptions(s),[{id:'target',name:'CopyCat · 1',active:true},{id:'other',name:'CopyCat · 2',active:false}]);
  const view=resolveKey('profile',{profileId:'target'},s);
  assert.equal(view.avatarUrl,avatarUrl);
  assert.equal(view.tone,'on');
  assert.match(view.title,/ · 1$/);
  assert.match(resolveKey('profile',{profileId:'other'},s).title,/ · 2$/);
  assert.equal(resolveKey('profile',{profileId:'unknown'},s).avatarUrl,undefined);
});

test('both donation controls block offline, unverifiable and unsigned states',()=>{
  for (const type of ['pause','skip']) for(const paused of [true,false,null]) {
    for (const patch of [{ok:false},{isLive:null},{isLive:false},{isLive:undefined}]) {
      assert.equal(resolveKey(type,{},{...state,paused,...patch}).command,undefined);
    }
  }
});

test('no two-line function names and no fake boolean rail on a two-way theme toggle',async()=>{
  const {keys}=await import('../src/actions.js');
  for(const k of Object.keys(keys)) for(const s of [null,state,{...state,theme:'dark'}]) {
    assert.doesNotMatch(resolveKey(k,{},s).title,/[\r\n]/);
  }
  for(const theme of ['light','dark']) {
    const view=resolveKey('theme',{},{...state,theme});
    assert.equal(view.tone,'neutral');
    assert.equal(view.theme,theme);
    assert.notEqual(view.command.theme,theme);
  }
});

test('main window toggles with supported bridge; the hold changes only confirmed visible pin state',()=>{
  assert.equal(cmd('dock'),undefined,'old bridge does not advertise support');
  assert.deepEqual(cmd('dock',{},false,{dockWindow:'closed',dockTopmost:null}),{action:'dock.open'});
  for(const dockWindow of ['closed','foreground','background']) {
    const snapshot={...state,dockWindow,dockTopmost:false};
    assert.deepEqual(resolveKey('dock',{},snapshot).command,{action:'dock.open'});
    const view=resolveKey('dock',{},{...snapshot,dockToggle:true});
    assert.deepEqual(view.command,{action:'dock.toggle'});
    assert.equal(view.tone,dockWindow==='closed'?'off':'on');
  }
  assert.equal(cmd('dock',{},true,{dockWindow:'closed',dockTopmost:false}),undefined);
  for(const dockWindow of ['background','foreground'])for(const dockTopmost of [true,false]) {
    assert.deepEqual(cmd('dock',{},true,{dockWindow,dockTopmost}),{action:'dock.pin',enabled:!dockTopmost});
  }
});

test('existing chat and popup remote keys hold only to change confirmed topmost',()=>{
  for(const [type,settings,field,windowField,action] of [
    ['chat',{},'chatTopmost','chatWindow','chat.toggle'],
    ['remote',{newWindow:true},'remoteTopmost','remoteWindow','remote.toggle'],
  ]) for(const window of ['background','foreground']) for(const topmost of [true,false]){
    const view={[field]:topmost,[windowField]:window};
    const old=type==='remote'?{action,newWindow:true}:{action};
    assert.deepEqual(cmd(type,settings,false,view),old);
    assert.deepEqual(cmd(type,settings,true,view),{...old,enabled:!topmost});
    assert.equal(resolveKey(type,settings,{...state,...view}).topmost,topmost);
    assert.equal(cmd(type,settings,true,{...view,[windowField]:'closed'}),undefined);
    assert.equal(cmd(type,settings,true,{...view,[field]:null}),undefined);
  }
  assert.equal(cmd('remote',{},true,{remotePanel:true,remoteWindow:'foreground',remoteTopmost:true}),undefined);
  assert.deepEqual(cmd('remote',{},false,{remotePanel:true}),{action:'remote.toggle',newWindow:false});
});

test('collab, ad, per-source layer mode, layer label, and obs removal',async()=>{
  const {keys}=await import('../src/actions.js');
  assert.equal(keys.layer[0],'오버레이 소스 제어');
  assert.equal(keys.obs,undefined);

  for (const [collabWindow,collabTopmost,expectedShort,expectedLong] of [
    ['closed',false,{action:'collab.toggle'},undefined],
    ['foreground',false,{action:'collab.toggle'},{action:'collab.toggle',enabled:true}],
    ['background',true,{action:'collab.toggle'},{action:'collab.toggle',enabled:false}],
  ]) {
    assert.deepEqual(cmd('collab',{},false,{collabWindow,collabTopmost}),expectedShort);
    assert.deepEqual(cmd('collab',{},true,{collabWindow,collabTopmost}),expectedLong);
  }

  assert.equal(resolveKey('ad',{},{...state,isLive:false,adCanPostpone:true}).title,'방송 OFF');
  assert.equal(cmd('ad',{},false,{isLive:false,adCanPostpone:true}),undefined);
  assert.equal(resolveKey('ad',{},{...state,isLive:true,adCanPostpone:false}).command,undefined);
  const ready=resolveKey('ad',{},{...state,isLive:true,adCanPostpone:true,adRemained:2});
  assert.equal(ready.title,'미루기 (2)');
  assert.deepEqual(ready.command,{action:'ad.postpone',channelId:state.channelId});

  const layers=[{id:'s1',name:'Chat',running:true,enabled:true,excludeFromCapture:false,captureApplied:false,modeOverride:null,effectiveMode:1}];
  assert.equal(resolveKey('layer',{id:'s1',operation:'mode',layerMode:'follow'},{...state,layers}).command,undefined);
  assert.deepEqual(cmd('layer',{id:'s1',operation:'mode',layerMode:'2'},false,{layers}),{action:'overlay.layer.mode',id:'s1',mode:2});
  const overridden=[{...layers[0],modeOverride:2,effectiveMode:2}];
  assert.equal(resolveKey('layer',{id:'s1',operation:'mode',layerMode:'2'},{...state,layers:overridden}).command,undefined);
  assert.deepEqual(cmd('layer',{id:'s1',operation:'mode',layerMode:'follow'},false,{layers:overridden}),{action:'overlay.layer.mode',id:'s1',followGlobal:true});
});
