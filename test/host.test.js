// SPDX-License-Identifier: MPL-2.0
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createHmac, randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {WebSocketServer} from 'ws';
import {mkdtempSync,cpSync,writeFileSync,mkdirSync,realpathSync,rmSync,unlinkSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
const uuid='io.github.mk0522.chzzk-dock';
const dir=uuid+'.sdPlugin';
test('SDK + local mock: confirmed state / PI / no replay / stale instance / dynamic port',{timeout:55000},async t=>{
  const scratch=mkdtempSync(join(tmpdir(),'chzzk-sdk-test-'));
  function clean(){
    const canonical=realpathSync(scratch);
    assert.equal(dirname(canonical),realpathSync(tmpdir()));
    assert.ok(basename(canonical).startsWith('chzzk-sdk-test-'));
    rmSync(canonical,{force:true,recursive:true,maxRetries:3});
  }
  const cwd=join(scratch,dir);
  cpSync(join(process.env.CHZZK_DECK_BUILD_ROOT||'.',dir),cwd,{recursive:true,filter:path=>basename(path)!=='logs'});
  const runtime=join(scratch,'ChzzkObsDock','streamdeck-runtime.json');
  mkdirSync(dirname(runtime));
  const sockets=new Set(), posted=[], commands=[], seen=new Set();
  const state={ok:true,channelId:'test-channel',theme:'dark',dockToggle:true,dockWindow:'closed',dockTopmost:null,profileId:'alpha',accountRevision:'r1',
    profiles:[{id:'alpha',name:'첫계정'},{id:'beta',name:'둘째'}],emojiOnly:false,slowSec:0,paused:false,isLive:true,
    chatWindow:'background',chatTopmost:null,remoteWindow:'closed',remoteTopmost:null,remotePanel:false,mode:0,captureSupported:true,captureExcluded:false,
    layers:[{id:'target',name:'채팅',enabled:true,running:true,excludeFromCapture:false,captureApplied:false,
      url:'http://not-for-inspector.invalid/'}]};
  let stallMode=false,dropModeResponse=false,stallProfile=false,holdNextState=false,deliverOld;
  let wrongSignature=false,businessError=false,failReads=0,stallWindows=false,dropCommand=false,popupBlocked=false;
  async function bridge(){
    const instance=randomBytes(16).toString('hex'),secret=randomBytes(32).toString('hex');
    const app=createServer(async(req,res)=>{
      assert.equal(req.method,'POST');
      assert.equal(req.url,'/streamdeck/v1');
      const nonce=req.headers['x-deck-nonce'];
      assert.match(nonce,/^[a-f0-9]{32}$/);
      assert.ok(!seen.has(nonce));
      seen.add(nonce);
      assert.equal(req.headers['x-deck-instance'],instance);
      const sign=b=>createHmac('sha256',Buffer.from(secret,'hex')).update(instance+'\n'+nonce+'\n').update(b).digest('hex');
      let body='';
      for await(const chunk of req) body+=chunk;
      assert.equal(sign(body),req.headers['x-deck-signature']);
      const cmd=JSON.parse(body);
      assert.ok(Math.abs(Date.now()-cmd.at)<30000);
      assert.ok(!body.includes(secret));
      sockets.add(req.socket);posted.push(cmd);
      let result=state;
      if(cmd.action==='state' && holdNextState){
        holdNextState=false;
        result=structuredClone(state);
        await new Promise(resolve=>{deliverOld=resolve;});
      }
      if(cmd.action==='state'&&failReads>0){failReads--;req.socket.destroy();return;}
      if(cmd.action!=='state'){
        commands.push(cmd);
        if(dropCommand){dropCommand=false;req.socket.destroy();return;}
        if(stallWindows && ['remote.toggle','chat.toggle'].includes(cmd.action)) await wait(700);
        if(popupBlocked)result={...state,ok:false,error:'window_blocked'};
        else if(businessError)result={ok:false,error:'busy'};
        else switch(cmd.action){
          case 'dock.toggle':
            assert.equal(cmd.accountRevision,undefined);
            if(state.dockWindow==='foreground'){state.dockWindow='closed';state.dockTopmost=null;break;}
            state.dockWindow='foreground';
            state.dockTopmost??=false;
            break;
          case 'dock.pin':
            assert.equal(cmd.accountRevision,undefined);
            assert.equal(state.dockWindow,'foreground');
            state.dockTopmost=cmd.enabled;
            break;
          case 'theme.set':
            assert.equal(cmd.expectedTheme,state.theme);
            if (cmd.theme!==state.theme)state.theme=cmd.theme;
            break;
          case 'profile.switch':
            assert.equal(cmd.accountRevision,state.accountRevision);
            assert.equal(cmd.channelId,state.channelId);
            if(stallProfile) await wait(220);
            state.accountRevision='r2';
            state.profileId=cmd.profileId;
            state.channelId='new-test-channel';
            state.isLive=false;
            state.paused=true;
            state.emojiOnly=true;
            state.slowSec=30;
            result={...state,emojiOnly:null,slowSec:null,paused:null,isLive:null,profiles:null};
            break;
          case 'chat.toggle': if(typeof cmd.enabled==='boolean')state.chatTopmost=cmd.enabled;else state.chatWindow='foreground';break;
          case 'chat.emoji': state.emojiOnly=cmd.enabled;break;
          case 'chat.slow': state.slowSec=cmd.slowSec;break;
          case 'remote.toggle': if(cmd.newWindow){if(typeof cmd.enabled==='boolean')state.remoteTopmost=cmd.enabled;else state.remoteWindow='foreground';}else{assert.equal(cmd.enabled,undefined);state.remotePanel=true;}break;
          case 'overlay.mode':
            if(stallMode)await wait(480);
            state.mode=cmd.mode;
            if(dropModeResponse){dropModeResponse=false;req.socket.destroy();return;}
            break;
          case 'overlay.capture':
            // Simulate an app-side change between the last key read and server handling.
            state.layers[0].excludeFromCapture=state.layers[0].captureApplied=cmd.enabled;
            assert.equal(typeof cmd.enabled,'boolean');
            state.layers[0].captureApplied=state.layers[0].excludeFromCapture=cmd.enabled;
            break;
          case 'overlay.toggle': state.layers[0].running=state.layers[0].enabled=!state.layers[0].enabled;break;
        }
      }
      if (!cmd.groups?.includes('profiles')) result={...result,profiles:null};
      const out=JSON.stringify(result)+'\n';
      res.writeHead(200,{'X-Deck-Signature':wrongSignature?'0'.repeat(64):sign(out)});
      res.end(out);
    });
    app.listen(0,'127.0.0.1');
    await once(app,'listening');
    t.after(()=>{app.close();app.closeAllConnections();});
    writeFileSync(runtime,JSON.stringify({version:1,port:app.address().port,pid:process.pid,instance,secret}));
  }
  const ws=new WebSocketServer({host:'127.0.0.1',port:0});
  await once(ws,'listening');
  const info={application:{version:'8.0.0.24582',language:'ko',platform:'windows'},plugin:{uuid,version:'0.1.0.0'},
    devices:[{id:'demo',name:'isolated',type:0,size:{columns:5,rows:3}}]};
  const child=spawn(process.execPath,['bin/plugin.js','-port',String(ws.address().port),'-pluginUUID','sdk-test',
    '-registerEvent','registerPlugin','-info',JSON.stringify(info)],
    {cwd,env:{...process.env,LOCALAPPDATA:scratch,APPDATA:scratch},stdio:['ignore','inherit','inherit'],windowsHide:true});
  t.after(async()=>{
    for(const c of ws.clients)c.terminate();
    ws.close();
    if(child.exitCode===null&&child.signalCode===null){const end=once(child,'exit');child.kill();await end;}
    clean();
  });
  const [c]=await once(ws,'connection',{signal:AbortSignal.timeout(4000)});
  const events=[],titles={},images={};
  const imageLog={};
  c.on('message',d=>{
    const m=JSON.parse(d);
    events.push(m);
    if (m.event==='setImage') {
      images[m.context]=Buffer.from(m.payload.image.split(',')[1],'base64').toString();
      (imageLog[m.context]??=[]).push(performance.now());
    }
    if(m.event==='setTitle')titles[m.context]=m.payload.title;
  });
  async function check(fn,what){
    for(let i=0;i<280;i++){if(fn())return;await wait(10);}
    const log=readFileSync(join(cwd,'logs',uuid+'.0.log'),'utf8');
    assert.ok(fn(),what+' '+JSON.stringify(titles)+'\n'+JSON.stringify({commands:commands.map(c=>c.action),recentEvents:events.filter(e=>e.event==='showAlert'||e.event==='showOk').slice(-8)})+'\n'+log);
  }
  function send(event,context,settings={}){
    c.send(JSON.stringify({event,action:uuid+'.'+context.split('-')[0],context,device:'demo',
      payload:{controller:'Keypad',settings,coordinates:{row:0,column:0},isInMultiAction:false}}));
  }
  async function tap(context,ms=20){send('keyDown',context);await wait(ms);send('keyUp',context);}
  await check(()=>events[0]?.event==='registerPlugin','registration');
  send('willAppear','emoji');
  send('willAppear','emoji-copy');
  send('willAppear','layer',{id:'target',alternate:true});
  send('willAppear','remote',{newWindow:true});
  send('willAppear','cycle',{steps:2});
  send('willAppear','skip');
  send('willAppear','chat');
  await check(()=>titles.emoji?.includes('연결 끊김'),'offline');
  const lit=id=>images[id]?.includes('#42edb0');
  assert.equal(lit('emoji'),false);
  await tap('skip');
  await bridge();
  await check(()=>titles['emoji-copy']?.endsWith('OFF')&&posted.some(m=>m.groups?.length===2),'signed data');
  assert.ok(['remote','chat','emoji','skip','cycle'].every(lit),'closed, background, OFF and ready keys are usable');
  assert.match(images.cycle,/cy="49" r="5" fill="#5ff5c0"/);
  assert.match(images.cycle,/cx="25" cy="49" r="3.5" fill="none" stroke="#38bdf8"/);
  assert.equal(commands.length,0);
  assert.ok(sockets.size<posted.length,'polling reuses local HTTP connection');
  send('propertyInspectorDidAppear','layer');
  send('sendToPlugin','layer');
  await check(()=>events.some(m=>m.event==='sendToPropertyInspector'&&m.payload.layers?.length),'PI');
  assert.deepEqual(events.find(m=>m.event==='sendToPropertyInspector').payload.layers,[{id:'target',name:'채팅'}]);
  assert.ok(!JSON.stringify(events).includes('test-channel'));
  await tap('emoji');
  await check(()=>titles.emoji?.endsWith('ON')&&titles['emoji-copy']?.endsWith('ON'),'both copies');
  assert.equal(commands[0].action,'chat.emoji');
  stallWindows=true;
  await tap('remote');
  await check(()=>titles.remote?.endsWith('처리 중'),'window pending feedback');
  await check(()=>!lit('remote')&&!lit('chat'),'no rail during input lock');
  const pendingAt=events.length;
  await tap('remote');
  await check(()=>events.slice(pendingAt).filter(m=>m.event==='setImage'&&m.context==='remote').length>=2,'window animation');
  await check(()=>titles.remote?.endsWith('열림'),'remote');
  assert.equal(commands.length,2);
  assert.equal(commands.at(-1).newWindow,true);
  stallWindows=false;
  await tap('cycle');
  await check(()=>titles.cycle?.endsWith('상호작용'),'cycle');
  send('keyDown','layer');
  await check(()=>titles.layer==='길게 누름' && images.layer.includes('linearGradient'),'bottom-up fill');
  await check(()=>titles.layer==='손 떼기' && images.layer.includes('#50e8b0'),'long press is armed');
  assert.equal(commands.length,3,'no command at threshold until key-up');
  send('keyUp','layer');
  await check(()=>commands.at(-1).action==='overlay.capture','alternate');
  assert.equal(commands.length,4);
  assert.equal(commands.at(-1).enabled,true);
  assert.equal(state.layers[0].excludeFromCapture,true);
  await wait(60);
  await tap('layer');
  await check(()=>titles.layer==='입력 대기' && images.layer.includes('stroke-dasharray'),'cooldown ring');
  await tap('layer');
  await check(()=>titles.layer===''&&images.layer.includes('>OFF</text>'),'short');
  assert.equal(commands.length,5,'same source toggle blocked for 700ms');
  assert.equal(commands.at(-1).action,'overlay.toggle');
  send('keyDown','layer');send('willDisappear','layer');send('willAppear','layer',{id:'missing'});send('keyUp','layer');
  await check(()=>titles.layer?.endsWith('소스 없음'),'orphan keyup ignored');
  await tap('layer');
  await wait(80);
  assert.equal(commands.length,5);
  businessError=true;
  const alerts=()=>events.filter(m=>m.event==='showAlert').length;
  const before=alerts();
  await tap('skip');await check(()=>alerts()>before,'rejected skip');
  assert.equal(titles.emoji,'ON');
  businessError=false;
  await wait(200);
  assert.equal(commands.length,6);
  const recoveredAt=events.length;
  failReads=2;
  await check(()=>failReads===1,'first transient reset');
  await wait(70);
  await tap('skip');
  assert.equal(commands.length,6,'mutations blocked while unverified');
  assert.ok(!events.slice(recoveredAt).some(m=>m.event==='showAlert'),'transient read is not an error prompt');
  await check(()=>failReads===0,'second transient reset');
  await wait(500);
  assert.equal(commands.length,6);
  assert.ok(!events.slice(recoveredAt).some(m=>m.event==='setTitle'&&m.payload.title.includes('연결 끊김')));
  wrongSignature=true;
  await check(()=>titles.emoji?.includes('연결 끊김'),'forged response ignored');
  await tap('skip');
  assert.equal(commands.length,6);
  wrongSignature=false;
  await check(()=>titles.emoji?.endsWith('ON'),'reconnected');
  send('keyDown','skip');await wait(40);
  state.emojiOnly=false;
  await bridge();
  send('keyUp','skip');
  await check(()=>titles.emoji?.endsWith('OFF'),'new port');
  assert.equal(commands.length,6);
  dropCommand=true;
  await tap('skip');
  await check(()=>commands.length===7,'one-shot despite lost response');
  await wait(500);
  assert.equal(commands.length,7);
  assert.equal(commands.at(-1).action,'remote.skip');
  stallWindows=true;
  await tap('chat');
  await check(()=>titles.chat?.endsWith('처리 중'),'chat raise pending feedback');
  await check(()=>titles.chat?.endsWith('열림')&&commands.length===8,'chat confirmed raise');
  assert.equal(commands.at(-1).action,'chat.toggle');
  stallWindows=false;
  const preBlock=alerts();
  popupBlocked=true;
  await tap('chat');
  await check(()=>titles.chat==='창 확인','specific signed app blocker');
  assert.equal(titles['emoji-copy'],'OFF');
  assert.equal(commands.length,9);
  assert.equal(alerts(),preBlock,'blocked window is not a popup warning');
  popupBlocked=false;
  state.slowSec=10;
  send('willAppear','slow');
  await check(()=>titles.slow?.endsWith('10초'),'signed state recovered before testing mode group');
  const modeKeys=['edit','interact','pin','cycle','cycle-copy'];
  for(const id of ['edit','interact','pin','pause','cycle-copy'])send('willAppear',id);
  const selected=(id,hex)=>lit(id)===id.startsWith('cycle')&&images[id]?.includes(hex);
  await check(()=>selected('interact','#38bdf8')&&selected('cycle','#38bdf8')&&images.pin?.includes('#d7dfeb'),'all modes loaded');
  assert.ok(lit('pin')&&lit('edit'));
  assert.equal(images['cycle-copy'].match(/cy="49"/g).length,3);
  assert.match(images['cycle-copy'],/cx="14" cy="49" r="3.5" fill="none" stroke="#fbbf24"/);
  assert.match(images['cycle-copy'],/cx="36" cy="49" r="5" fill="#38bdf8"/);
  assert.match(images['cycle-copy'],/cx="58" cy="49" r="3.5" fill="none" stroke="#5ff5c0"/);
  stallMode=true;
  const base=alerts();
  await tap('edit');
  await check(()=>modeKeys.every(k=>titles[k]?.endsWith('처리 중')),'pending mode group');
  const frames=events.length;
  await tap('pin');
  await check(()=>modeKeys.every(k=>events.slice(frames).filter(m=>m.context===k&&m.event==='setImage').length>=2),'all mode keys animate');
  await check(()=>selected('edit','#fbbf24')&&selected('cycle','#fbbf24')&&images.pin?.includes('#d7dfeb'),'confirmed edit');
  assert.equal(images.cycle.match(/cy="49"/g).length,2);
  assert.doesNotMatch(images.cycle,/cy="49" r="5"/);
  assert.match(images.cycle,/cx="47" cy="49" r="3.5" fill="none" stroke="#5ff5c0"/);
  assert.match(images.cycle,/cx="25" cy="49" r="3.5" fill="none" stroke="#38bdf8"/);
  assert.equal(commands.length,10);assert.equal(alerts(),base);
  stallMode=false;
  dropModeResponse=true;
  await tap('pin');
  await check(()=>titles.interact.endsWith('처리 중'),'response lost: mode retry is a read only');
  await tap('interact');
  await check(()=>selected('pin','#5ff5c0'),'recovered pin without false warning');
  assert.equal(commands.length,11);assert.equal(alerts(),base);
  dropCommand=true;
  await tap('edit');
  await check(()=>titles.edit.endsWith('처리 중'),'lost command is never resent');
  await check(()=>titles.edit.endsWith('다시 누르기'),'unconfirmed change visibly failed');
  assert.equal(commands.length,12);
  assert.equal(state.mode,0);
  await tap('edit');
  await check(()=>selected('edit','#fbbf24'),'manual input works immediately');
  assert.equal(commands.length,13);
  failReads=1;
  await check(()=>failReads===0,'transient state failure');
  await wait(60);
  const recheckAlerts=alerts();
  await tap('pin');
  await check(()=>titles.pin.endsWith('처리 중'),'tap while there is an ongoing read check');
  await check(()=>titles.pin.endsWith('다시 누르기'),'not queued during recheck');
  assert.equal(commands.length,13);assert.equal(alerts(),recheckAlerts);
  state.isLive=false;
  send('propertyInspectorDidAppear','pause');
  send('sendToPlugin','pause');
  await check(()=>titles.pause?.includes('방송 OFF') && events.some(m=>m.event==='sendToPropertyInspector'&&m.payload.isLive===false&&m.payload.paused===false),'live context and PI');
  await tap('pause');await tap('skip');
  assert.equal(commands.length,13,'offline alerts and TTS disabled');
  assert.ok(!images.pause.includes('#42edb0') && !images.skip.includes('#42edb0'));
  state.isLive=true;
  await check(()=>titles.pause==='알림 켬'&&images.pause?.includes('#42edb0'),'air state recover');
  send('willAppear','theme');send('willAppear','theme-copy');
  send('willAppear','profile',{profileId:'beta'});
  send('willAppear','profile-copy',{profileId:'beta'});
  send('willAppear','profile-alpha',{profileId:'alpha'});
  await check(()=>titles.theme==='다크'&&titles.profile==='둘째'&&titles['profile-alpha']==='첫계정' && images.theme.includes('#afc7ff')&&posted.some(m=>m.groups?.includes('profiles')),'theme and explicit account keys');
  assert.ok(lit('theme')&&lit('profile')&&images.profile.includes('#8d98a8')&&lit('profile-alpha')&&images['profile-alpha'].includes('#59f2ba'));
  await tap('theme');
  await check(()=>titles.theme==='라이트'&&images.theme.includes('#FFAD98')&&images['theme-copy']?.includes('#FFAD98')&&titles['theme-copy']===titles.theme,'theme result mirrored on both keys');
  assert.equal(commands.length,14);
  assert.deepEqual([commands.at(-1).action,commands.at(-1).expectedTheme,commands.at(-1).theme],['theme.set','dark','light']);
  assert.equal(commands.at(-1).accountRevision,undefined);
  state.theme='dark';
  await check(()=>titles.theme==='다크'&&titles['theme-copy']===titles.theme,'app theme updates both keys');
  holdNextState=true;
  await check(()=>!!deliverOld,'old profile signed state response held');
  stallProfile=true;
  send('keyDown','emoji');
  await tap('profile');
  await check(()=>titles['profile-copy']?.endsWith('처리 중')&&titles.skip?.endsWith('처리 중'),'profile switch masks stale channel controls');
  assert.ok(lit('profile')&&lit('profile-copy')&&lit('profile-alpha'),'profile rails stay lit during switch');
  await tap('profile-copy');
  send('keyUp','emoji');
  await check(()=>state.accountRevision==='r2','single user-initiated switch');
  const switchedAt=events.length;
  deliverOld();
  await check(()=>titles.profile==='둘째'&&titles['profile-alpha']==='첫계정'&&images['profile-alpha'].includes('#8d98a8')&&lit('profile-alpha') && lit('profile')&&images.profile.includes('#59f2ba')&&titles.emoji?.endsWith('ON')&&titles.slow?.endsWith('30초')&&titles.skip?.endsWith('방송 OFF'),'all profile keys updated from new account');
  assert.ok(!events.slice(switchedAt).some(m=>m.event==='setTitle'&&m.context==='emoji'&&m.payload.title.endsWith('OFF')),'late previous account result cannot repaint');
  assert.ok(!events.slice(switchedAt).some(m=>m.event==='setTitle'&&((m.context==='profile'&&m.payload.title==='첫계정')||(m.context==='profile-alpha'&&m.payload.title==='둘째'))),'out-of-order response cannot swap target labels');
  assert.equal(commands.length,15);
  await tap('profile-copy');
  await tap('skip');
  assert.equal(commands.length,15,'current account idempotent; offline TTS never sent');
  await tap('emoji');
  await check(()=>commands.length===16&&titles.emoji?.endsWith('OFF'),'new account chat control');
  assert.equal(commands.at(-1).channelId,'new-test-channel');
  assert.equal(commands.at(-1).accountRevision,'r2');
  send('keyDown','emoji');
  state.channelId='test-channel';state.profileId='alpha';state.accountRevision='r3';
  await check(()=>titles.profile==='둘째'&&titles['profile-alpha']==='첫계정'&&images['profile-alpha'].includes('#59f2ba')&&images.profile.includes('#8d98a8'),'external switch observed');
  state.channelId='new-test-channel';state.profileId='beta';state.accountRevision='r4';
  await check(()=>titles.profile==='둘째'&&titles['profile-alpha']==='첫계정'&&images.profile.includes('#59f2ba')&&images['profile-alpha'].includes('#8d98a8'),'external switch back observed');
  send('keyUp','emoji');
  await wait(70);
  assert.equal(commands.length,16,'A→B→A invalidates an old press');
  send('willAppear','dock');
  await check(()=>titles.dock==='닫힘'&&lit('dock'),'closed main key can open');
  await tap('dock',720);
  await wait(130);
  assert.equal(commands.length,16,'holding a closed window does not pin or open');
  await tap('dock');
  await check(()=>titles.dock==='열림'&&!images.dock.includes('id="dock-pin"')&&images.dock.includes('data:image/png;base64,')&&images.dock.includes('#59f2ba')&&commands.length===17,'opens with the official Dock icon and no pin');
  assert.equal(commands.at(-1).action,'dock.toggle');
  const holdStart=performance.now();
  send('keyDown','dock');
  await check(()=>images.dock.includes('id="hold"'),'open main fill starts');
  assert.ok(lit('dock'),'open main rail remains lit during fill');
  assert.ok(images.dock.indexOf('fill="url(#hold)"')<images.dock.indexOf('fill="#42edb0"'),'rail drawn above fill');
  assert.equal(commands.length,17,'does not fire early');
  await check(()=>commands.length===18,'fires while held at threshold');
  assert.ok(performance.now()-holdStart>=600,'never dispatch earlier than 0.6 seconds');
  send('keyDown','dock');
  await wait(680);
  assert.equal(commands.length,18,'holding and duplicate down do not retrigger');
  send('keyUp','dock');
  await wait(120);
  assert.equal(commands.length,18,'release neither repeats the pin nor dispatches the short action');
  assert.equal(commands.at(-1).action,'dock.pin');
  assert.equal(commands.at(-1).enabled,true);
  state.dockWindow='background';
  await check(()=>titles.dock==='뒤에 있음','background main window');
  await tap('dock');
  await check(()=>titles.dock==='열림'&&images.dock.includes('id="dock-pin"')&&commands.length===19,'restore leaves pin intact');
  assert.equal(commands.at(-1).action,'dock.toggle');
  await tap('dock',710);
  await check(()=>titles.dock==='열림'&&!images.dock.includes('id="dock-pin"')&&images.dock.includes('data:image/png;base64,')&&images.dock.includes('#59f2ba')&&commands.length===20,'release unpins once');
  assert.equal(commands.at(-1).enabled,false);
  state.chatWindow='background';state.chatTopmost=true;
  state.remoteWindow='foreground';state.remoteTopmost=true;state.remotePanel=true;
  send('willAppear','chat-hold');
  send('willAppear','remote-hold',{newWindow:true});
  send('willAppear','remote-embedded');
  await check(()=>images['chat-hold']?.includes('id="chat-pin"')&&images['remote-hold']?.includes('id="remote-pin"')&&lit('remote-embedded'),'window keys visible');
  const oldLength=commands.length;
  send('keyDown','chat-hold');
  await check(()=>images['chat-hold']?.includes('id="hold"')&&lit('chat-hold'),'chat hold remains lit');
  await check(()=>commands.length===oldLength+1&&state.chatTopmost===false,'chat pin fires during hold');
  send('keyUp','chat-hold');
  assert.equal(state.chatWindow,'background','hold must not change short window behavior');
  assert.equal(commands.at(-1).action,'chat.toggle');
  assert.equal(commands.at(-1).accountRevision,state.accountRevision);
  assert.equal(commands.at(-1).enabled,false);
  send('keyDown','remote-hold');
  await check(()=>images['remote-hold'].includes('id="hold"')&&lit('remote-hold'),'popup remote hold remains lit');
  await check(()=>commands.length===oldLength+2&&state.remoteTopmost===false,'popup remote pin fires during hold');
  send('keyUp','remote-hold');
  await check(()=>commands.length===oldLength+2&&state.remoteTopmost===false&&lit('remote-hold'),'popup remote pins on release');
  assert.equal(commands.at(-1).newWindow,true);
  assert.equal(commands.at(-1).enabled,false);
  await tap('remote-hold',720);
  await check(()=>commands.length===oldLength+3&&state.remoteTopmost===true&&lit('remote-hold'),'popup remote unpins on release');
  assert.equal(commands.at(-1).enabled,true);
  await check(()=>lit('remote-embedded'),'embedded remote initially ready');
  send('keyDown','remote-embedded');
  await wait(660);
  await check(()=>!lit('remote-embedded'),'embedded remote unavailable on long press');
  assert.ok(!images['remote-embedded'].includes('id="hold"'),'embedded remote never fills');
  send('keyUp','remote-embedded');
  await check(()=>lit('remote-embedded'),'embedded remote can still be short-tapped');
  assert.equal(commands.length,oldLength+3,'embedded remote hold is not a short tap');
  state.remoteWindow='closed';state.remoteTopmost=null;
  const stateReads=posted.length;
  await check(()=>posted.length>stateReads,'closed native remote readback');
  await wait(180);
  await check(()=>lit('remote-hold'),'closed remote initially ready');
  send('keyDown','remote-hold');
  await wait(660);
  await check(()=>!lit('remote-hold'),'closed remote unavailable on long press');
  assert.ok(!images['remote-hold'].includes('id="hold"'),'closed remote never fills');
  send('keyUp','remote-hold');
  await check(()=>lit('remote-hold'),'closed remote can still be short-tapped');
  assert.equal(commands.length,oldLength+3,'closed remote hold neither opens nor changes saved pin');
  await tap('remote-hold');
  await check(()=>commands.length===oldLength+4,'closed remote short tap still opens');
  assert.equal(commands.at(-1).enabled,undefined);
  assert.equal(commands.at(-1).newWindow,true);
  await tap('dock');
  await check(()=>titles.dock==='닫힘'&&lit('dock')&&state.dockWindow==='closed','foreground short tap hides only the WebView');
  await tap('dock');
  await check(()=>titles.dock==='열림'&&lit('dock')&&state.dockWindow==='foreground','short tap restores hidden window');
  // B3 uses semantic halves regardless of short/hold assignment.
  send('willAppear','layer-b3',{id:'target',operation:'capture',alternate:true});
  send('willAppear','layer-reverse',{id:'target',operation:'toggle',alternate:true});
  send('willAppear','layer-single',{id:'target',operation:'capture'});
  const b3=(id)=>images[id]?.includes('id="layer-capture"');
  const face=(id,name)=>images[id]?.split('id="layer-'+name+'"')[1]?.split('</text></g>')[0];
  const green=(id,name)=>face(id,name)?.includes('fill="#102b26" stroke="#259d79"')===true;
  const saveSVG=(name,id='layer-b3')=>{
    if(process.env.CHZZK_DECK_B3_FIXTURES)writeFileSync(join(process.env.CHZZK_DECK_B3_FIXTURES,name+'.svg'),images[id]);
  };
  for(const [exclude,open] of [[false,false],[true,false],[false,true],[true,true]]){
    Object.assign(state.layers[0],{enabled:open,running:open,excludeFromCapture:exclude,captureApplied:exclude});
    await check(()=>b3('layer-b3')&&['layer-b3','layer-reverse'].every(id=>
      green(id,'capture')===exclude && green(id,'source')===open && lit(id) && titles[id]===''),'four independent confirmed B3 colors');
    assert.equal(images['layer-b3'],images['layer-reverse'],'layout independent of configured order');
    saveSVG(String(+exclude)+String(+open));
  }
  assert.ok(!b3('layer-single'));
  assert.equal(titles['layer-single'],'제외 ON','without alternate the existing single key is retained');
  saveSVG('single','layer-single');

  const beforeB3=commands.length;
  await tap('layer-b3');
  await check(()=>commands.length===beforeB3+1&&!green('layer-b3','capture')&&green('layer-b3','source'),'short capture changes only the left half');
  assert.equal(commands.at(-1).action,'overlay.capture');assert.equal(commands.at(-1).enabled,false);
  send('keyDown','layer-b3');
  await check(()=>titles['layer-b3']==='길게 누름'&&images['layer-b3'].includes('id="hold"'),'bottom-up hold stays distinct');
  saveSVG('holding');
  await check(()=>titles['layer-b3']==='손 떼기'&&images['layer-b3'].includes('#50e8b0'),'hold still arms at the existing threshold');
  assert.equal(commands.length,beforeB3+1,'holding does not send the source action early');
  send('keyUp','layer-b3');
  await check(()=>commands.length===beforeB3+2&&!state.layers[0].running,'held capture key dispatches source toggle once on release');
  assert.equal(commands.at(-1).action,'overlay.toggle');
  await check(()=>titles['layer-b3']==='입력 대기'&&images['layer-b3'].includes('stroke-dasharray')&&!lit('layer-b3'),'existing cooldown ring and dim rail preserve feedback');
  saveSVG('cooldown');

  state.captureExcluded=true;
  state.layers[0].enabled=true;state.layers[0].running=false;
  await check(()=>b3('layer-b3')&&face('layer-b3','capture')?.includes('전체 제외')&&
     face('layer-b3','source')?.includes('미확인')&&!lit('layer-b3'),'unknown and global exclusion do not become inactive display');
  assert.ok(!face('layer-b3','source').includes('>OFF'));
  saveSVG('unknown');
  state.captureExcluded=false;
  send('willDisappear','layer-b3');send('willDisappear','layer-reverse');send('willDisappear','layer-single');
  const finished=commands.length;
  send('keyDown','chat-hold');
  await check(()=>images['chat-hold'].includes('id="hold"'),'fill started before key disappeared');
  send('willDisappear','chat-hold');
  await wait(650);
  send('willAppear','chat-hold');
  await check(()=>lit('chat-hold')&&!images['chat-hold'].includes('id="hold"'),'new key context has no stale hold');
  send('keyUp','chat-hold');
  await wait(70);
  assert.equal(commands.length,finished,'disappearing context cancels held command and orphan release');
  unlinkSync(runtime);
  await check(()=>titles.emoji?.includes('연결 끊김')&&!lit('profile')&&!lit('profile-alpha')&&!lit('dock')&&!lit('chat-hold')&&!lit('remote-hold'),'descriptor gone and disconnected windows unavailable');
  assert.equal(commands.length,finished);
  assert.ok(events.some(m=>m.event==='setImage'&&m.payload.image.startsWith('data:image/svg+xml;base64,')));
  for (const id of Object.keys(titles)) send('willDisappear',id);
  const requests=posted.length;
  await wait(1300);
  assert.equal(commands.length,finished);
  assert.equal(posted.length,requests);
  assert.ok(!Object.values(titles).some(title=>title.includes('치지직 독') || title.includes('\n')));
  for (const [id,ts] of Object.entries(imageLog)) {
    for (let i=10;i<ts.length;i++) assert.ok(ts[i]-ts[i-10]>=950,id+' frame flood');
  }
  const manifest=JSON.parse(readFileSync(join(cwd,'manifest.json'),'utf8'));
  assert.deepEqual(manifest.Actions.filter(a=>a.UserTitleEnabled).map(a=>a.UUID),[uuid+'.profile']);
});
