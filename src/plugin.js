// SPDX-License-Identifier: MPL-2.0
import deck from '@elgato/streamdeck';
import {bridgeReason,call} from './bridge.js';
import {keys,resolveKey,isMode,profileOptions} from './actions.js';
import {draw} from './key-appearance.js';
import {avatar} from './avatar.js';

const visible=new Map();
const appErrors=new Set(['busy','capture_locked','channel_changed','invalid_action','login_required','not_found','offline','profile_unavailable','state_changed','paused','unavailable','unconfirmed','unknown_state','unsupported','window_blocked','window_closed']);
const channelKeys = new Set(['chat','remote','collab','emoji','slow','pause','skip','ad']);
const accountChanged=(a,b)=>a?.profileId!==b?.profileId || a?.channelId!==b?.channelId || a?.accountRevision!==b?.accountRevision;
const report=state=>appErrors.has(state.error)?state.error:'app-error';
let current, unverified=false, busy=false, polling=false, epoch=0, timer, nextGroups=0, lastInspector='';
let verifyUntil=0,verifyAttempts=0;
let pending, renderReported=false, reportedStateError='', offlineReason='', loading=[];
const cooldowns=new Map();
const holdMs=600, cooldownMs=700, frameMs=100;
const windowKey = key => ['dock','chat','remote','collab'].includes(key.type);

function group(key) {
  if (key.type==='emoji'||key.type==='slow') return 'chat';
  if (key.type==='pause'||key.type==='skip') return 'remote';
  if (key.type==='profile') return 'profiles';
  if (key.type==='ad') return 'ad';
}

function animating(key) {
  if (!pending) return false;
  if (pending.type==='mode') return isMode(key.type);
  if (pending.type==='profile') return key.type==='profile' || channelKeys.has(key.type);
  if (pending.type==='layer') return key.type==='layer' && key.settings.id===pending.source;
  return pending.type===key.type && (key.type!=='remote'||pending.newWindow===(key.settings.newWindow===true));
}

function status(key) {
  const now=performance.now();
  const spin=title=>({title,tone:'pending',frame:Math.floor(now/frameMs)%8});
  if (!current && !offlineReason) return spin('로딩 중');
  if (animating(key)) return spin('처리 중');
  const view=resolveKey(key.type,key.settings,current?.state);
  if (view.tone==='offair' || (key.type==='skip' && !view.command)) key.notice=undefined;
  if (current && key.notice) return key.notice;
  if (view.title==='상태 없음' && loading.includes(group(key))) return spin('로딩 중');
  if (windowKey(key) && key.press && eligible()) {
    if (key.press.expired) return {...view,command:undefined};
    const target=resolveKey(key.type,key.settings,current.state,true);
    if (target.command && resolveKey(key.type,key.settings,key.press.state,true).command) {
      const hold=Math.min(1,(now-key.press.at)/holdMs);
      return {...target,title:'누름 유지',hold,readyDuringHold:true};
    }
  }
  if (key.type!=='layer' || !current || unverified) return view;
  const until=cooldowns.get(key.settings.id);
  if (key.press && key.settings.alternate===true) {
    const hold=Math.min(1,(now-key.press.at)/holdMs);
    const alternate=resolveKey('layer',key.settings,current.state,true);
    if (alternate.command?.action==='overlay.toggle' && until>key.press.at) {
      return until>now ? {...alternate,title:'입력 대기',cooldown:1-(until-now)/cooldownMs} : {title:'다시 누르기',tone:'off'};
    }
    if (hold===1 && !alternate.command) return alternate;
    return {...alternate,title:hold===1?'손 떼기':'길게 누름',hold};
  }
  if (until>now && (view.command?.action==='overlay.toggle' || key.settings.alternate===true)) {
    return {...view,title:'입력 대기',cooldown:1-(until-now)/cooldownMs};
  }
  if (key.settings.alternate===true && [undefined,'toggle','capture'].includes(key.settings.operation) &&
      current.state.ok && typeof key.settings.id==='string' && key.settings.id &&
      current.state.layers?.some(layer=>layer.id===key.settings.id)) {
    const alternate=resolveKey('layer',key.settings,current.state,true);
    return {...view,layerFaces:key.settings.operation==='capture'?[view,alternate]:[alternate,view]};
  }
  return view;
}

function notify(key,title,tone='unknown') {
  const notice=key.notice={title,tone};
  drawKey(key);
  inspector();
  setTimeout(()=>{
    if (visible.get(key.action.id)===key && key.notice===notice) {
      key.notice=undefined;drawKey(key);inspector();
    }
  },3000);
}

function uiFailure() {
  if (!renderReported) deck.logger.warn('Stream Deck display unavailable');
  renderReported=true;
}

function drawKey(key) {
  if (visible.get(key.action.id)!==key) return;
  clearTimeout(key.frameTimer);
  const wait=Math.ceil((key.imageAt??-frameMs)+frameMs-performance.now());
  if (wait>0) {
    key.frameTimer=setTimeout(drawKey,wait,key);
    return;
  }
  const v=status(key);
  if (key.photoUrl!==v.avatarUrl || (v.avatarUrl && key.retryPhotoAt<=Date.now())) {
    key.photoUrl=v.avatarUrl;
    key.photo=undefined;
    key.retryPhotoAt=Infinity;
    if (v.avatarUrl) void avatar(v.avatarUrl).then(photo=>{
      if (visible.get(key.action.id)!==key || key.photoUrl!==v.avatarUrl) return;
      if (!photo) { key.retryPhotoAt=Date.now()+60000;return; }
      key.photo=photo;
      drawKey(key);
    });
  }
  const ready=eligible() && v.tone!=='unknown' && v.cooldown===undefined && (v.hold===undefined || v.readyDuringHold===true);
  const command=key.notice ? resolveKey(key.type,key.settings,current?.state).command : v.command;
  // The selected account has no switch command. Its rail shows bridge connectivity, not switchability.
  const rail=key.type==='profile' ? !!current : ready && !!command;
  void draw(key,v,rail).catch(uiFailure);
  if (v.frame!==undefined || v.hold<1 || v.cooldown!==undefined) {
    key.frameTimer=setTimeout(drawKey,frameMs,key);
  }
}
function repaint() {
  for (const key of visible.values()) drawKey(key);
  inspector();
}

function inspector(force=false) {
  const key=visible.get(deck.ui.action?.id);
  if (!key) return;
  const payload={title:status(key).title,connected:!!current};
  if ((key.type==='pause'||key.type==='skip') && current?.state.channelId) {
    if (pending?.type!=='profile' && !unverified) {
      payload.isLive=current.state.isLive;
      payload.paused=current.state.paused;
    }
    payload.available=!busy&&!unverified&&!!resolveKey(key.type,key.settings,current.state).command;
  }
  if (key.type==='profile') {
    payload.profiles=profileOptions(!unverified && pending?.type!=='profile'?current?.state:undefined);
    payload.currentProfile=payload.profiles.find(p=>p.active)?.name;
    const view=resolveKey(key.type,key.settings,current?.state);
    payload.available=!busy&&!unverified&&(view.tone==='on'||!!view.command);
  }
  if (key.type==='layer') payload.layers=(current?.state.layers??[]).map(({id,name})=>({id,name}));
  const text=JSON.stringify(payload);
  if (force || text!==lastInspector) {
    lastInspector=text;
    void deck.ui.sendToPropertyInspector(payload).catch(uiFailure);
  }
}

function takePress(key) {
  const press=key.press;
  clearTimeout(press?.timer);
  delete key.press;
  return press;
}

function clearPresses() {
  for (const key of visible.values()) takePress(key);
}

function update(result,requested=[]) {
  if (result?.state.ok && current?.instance===result.instance && !accountChanged(current.state,result.state) &&
      result.state.profiles==null && !requested.includes('profiles')) result.state.profiles=current.state.profiles;
  let missing;
  if (pending?.type==='mode' || pending?.type==='profile') {
    const {key,target,instance,type}=pending;
    endPending();
    if (result?.state.ok && result.instance===instance && result.state[type==='profile'?'profileId':'mode']!==target &&
        visible.get(key.action.id)===key) missing=key;
  }
  if (current?.instance!==result?.instance) {
    deck.logger.info(!result?'Dock disconnected':current?'Dock instance changed':'Dock connected');
  }
  if (current?.instance!==result?.instance || accountChanged(current?.state,result?.state)) {
    clearPresses();
    cooldowns.clear();
    for (const key of visible.values()) key.notice=undefined;
    nextGroups=0;
  }
  current=result;
  if (missing) notify(missing,'다시 누르기');
  repaint();
}

function groups() {
  const names=new Set();
  if (!current?.state.channelId) return [];
  for (const key of visible.values()) if (group(key)) names.add(group(key));
  return [...names];
}

function schedule(ms) {
  clearTimeout(timer);
  if (visible.size && !busy) timer=setTimeout(refresh,ms);
}

function unsure(reason) {
  if (!unverified) {
    if (current) deck.logger.warn('Dock verifying ('+reason+')');
    verifyUntil=performance.now()+1100;
    verifyAttempts=0;
  }
  clearPresses();
  unverified=true;
  repaint();
}

async function refresh() {
  if (!visible.size || busy || polling) return;
  polling=true;
  const version=epoch;
  const recheck=unverified;
  const requested=!recheck && Date.now()>=nextGroups ? groups() : [];
  loading=requested;
  if (requested.length) repaint();
  let result, reason;
  try {
    if (recheck) verifyAttempts++;
    const limit=recheck?Math.max(1,Math.min(650,Math.ceil(verifyUntil-performance.now()))):undefined;
    result=await call({action:'state',groups:requested},undefined,limit);
  } catch(err) { reason=bridgeReason(err); }
  polling=false;
  loading=[];
  if (version!==epoch) {
    if (!busy) schedule(40);
    return;
  }
  if (reason) {
    if (current && reason!=='app-not-found' && verifyAttempts<2) {
      const delay=recheck?420:180;
      if (!recheck || performance.now()+delay+50<verifyUntil) {
        unsure(reason);
        schedule(delay);
        return;
      }
    }
    if (reason!==offlineReason) deck.logger.warn('Dock not verified ('+reason+')');
    offlineReason=reason;
    update(undefined);
    unverified=false;
    verifyAttempts=0;
    schedule(1200);
    return;
  }
  if (recheck && pending?.type==='profile' && result.state.error==='busy' &&
      verifyAttempts<2 && performance.now()+160<verifyUntil) {
    schedule(140);
    return;
  }
  offlineReason='';
  if (current && recheck) deck.logger.info('Dock verification recovered');
  unverified=false;
  verifyAttempts=0;
  if (!result.state.ok) {
    const failure=report(result.state);
    if (failure!==reportedStateError) deck.logger.warn('Dock state unavailable ('+failure+')');
    reportedStateError=failure;
    clearPresses();
  } else reportedStateError='';
  // A signed error is still a live app; do not mark the transport disconnected.
  const changed=current?.instance!==result.instance || accountChanged(current?.state,result.state);
  update(result,requested);
  if (requested.length && !changed) nextGroups=Date.now()+10000;
  schedule(!nextGroups && groups().length && result.state.ok ? 40 : 1200);
}

function beginPending(key,command) {
  const type=isMode(key.type)?'mode':key.type;
  pending={type,key,target:type==='profile'?command.profileId:command?.mode,
    source:command?.id,newWindow:key.settings.newWindow===true,instance:current.instance};
  for(const item of visible.values()) if(animating(item)) item.notice=undefined;
  repaint();
}

function endPending() { pending=undefined; }

deck.actions.onWillAppear(({action,payload})=>{
  const type=action.manifestId.split('.').at(-1);
  if (!action.isKey() || !Object.hasOwn(keys,type)) return;
  const key={action,type,settings:payload.settings??{}};
  visible.set(action.id,key);
  drawKey(key);
  nextGroups=0;
  schedule(40);
});

deck.actions.onWillDisappear(({action})=>{
  const key=visible.get(action.id);
  clearTimeout(key?.frameTimer);
  if (key) takePress(key);
  visible.delete(action.id);
  if (!visible.size) {
    endPending();clearTimeout(timer);epoch++;current=undefined;unverified=false;verifyAttempts=0;nextGroups=0;
    cooldowns.clear();loading=[];offlineReason='';
  }
});
deck.settings.onDidReceiveSettings(({action,payload})=>{
  const key=visible.get(action.id);
  if (key) {
    key.settings=payload.settings??{};
    takePress(key);
    key.notice=undefined;
    drawKey(key);
    inspector(true);
  }
});
deck.ui.onDidAppear(()=>inspector(true));
deck.ui.onSendToPlugin(()=>inspector(true));

function eligible() { return current?.state.ok && !unverified && !busy; }

deck.actions.onKeyDown(({action})=>{
  const key=visible.get(action.id);
  if (!key || key.press || key.windowDown) return;
  if (!eligible()) {
    if (animating(key)) return;
    if (unverified && current && isMode(key.type)) return beginPending(key);
    if (!busy && unverified && current) notify(key,'다시 누르기');
    return;
  }
  key.notice=undefined;
  const press=key.press={at:performance.now(),state:current.state};
  if (windowKey(key)) {
    key.windowDown=true;
    press.timer=setTimeout(()=>finishWindowHold(key,press),holdMs);
    drawKey(key);
  } else if (key.type==='layer' && key.settings.alternate===true) drawKey(key);
});

function finishWindowHold(key,press) {
  if (visible.get(key.action.id)!==key || key.press!==press || !eligible()) return;
  const remaining=holdMs-(performance.now()-press.at);
  if (remaining>0) {
    press.timer=setTimeout(()=>finishWindowHold(key,press),Math.ceil(remaining));
    return;
  }
  const {command}=resolveKey(key.type,key.settings,current.state,true);
  if (!command || !resolveKey(key.type,key.settings,press.state,true).command) {
    press.expired=true;
    return drawKey(key);
  }
  return executePress(key,takePress(key),true);
}

deck.actions.onKeyUp(({action})=>{
  const key=visible.get(action.id);
  if (!key) return;
  key.windowDown=false;
  const press=takePress(key);
  if (!press) return;
  if (press.expired) return drawKey(key);
  return executePress(key,press,performance.now()-press.at>=holdMs);
});

async function executePress(key,{at,state},long) {
  if (!eligible()) return;
  const {action}=key;
  const before=resolveKey(key.type,key.settings,state,long);
  const {command,title}=resolveKey(key.type,key.settings,current.state,long);
  if (!command) {
    if (key.type==='layer' && key.settings.alternate && long) return notify(key,title);
    return drawKey(key);
  }
  if (JSON.stringify(before.command)!==JSON.stringify(command) || before.title!==title) return notify(key,'다시 누르기');
  if (key.type!=='dock' && command.action!=='theme.set' && current.state.accountRevision) command.accountRevision=current.state.accountRevision;

  if (command.action==='overlay.toggle' && cooldowns.get(command.id)>at) return drawKey(key);
  // Inputs during an unconfirmed action are never queued or replayed.
  busy=true;
  clearPresses();
  const version=++epoch;
  const expectedInstance=current.instance;
  beginPending(key,command);
  let result, reason;
  try { result=await call(command,expectedInstance); }
  catch(err) { reason=bridgeReason(err); }
  busy=false;
  if (version!==epoch) { endPending();schedule(40);return; }
  // On a lost response, confirm by reading, never by resending.
  if ((pending?.type==='mode'||pending?.type==='profile') &&
      (reason || result.state.error==='busy' || result.state.error==='unconfirmed')) {
    const failure=reason||report(result.state);
    deck.logger.warn(command.action+' verifying ('+failure+')');
    unsure(failure);
    schedule(180);
    return;
  }
  if (pending && (pending.type!=='profile'||!result?.state.ok)) {
    endPending();
    if (reason || !result.state.ok) repaint();
  }
  if (reason) {
    deck.logger.warn(command.action+' response unavailable ('+reason+')');
    unsure(reason);
    schedule(180);
    if (visible.has(action.id)) await action.showAlert();
    return;
  }
  deck.logger.info(command.action+(result.state.ok?' acknowledged':' rejected ('+report(result.state)+')'));
  if (!result.state.ok) {
    const blocked=result.state.error==='window_blocked' && (key.type==='chat'||key.type==='remote'||key.type==='dock');
    if (blocked) notify(key,'창 확인','off');
    // A business error may have succeeded server-side; re-read before accepting another input.
    unsure(report(result.state));
    schedule(140);
    if (!blocked && !['offline','paused','unknown_state','window_closed'].includes(result.state.error) && visible.has(action.id)) await action.showAlert();
    return;
  }
  if (command.action==='overlay.toggle') {
    const now=performance.now();
    for (const [id,until] of cooldowns) if (until<=now) cooldowns.delete(id);
    cooldowns.set(command.id,now+cooldownMs);
  }
  update(result);
  schedule(!nextGroups && groups().length?40:140);
  if (!visible.has(action.id)) return;
  if (key.type==='skip' && current.state.isLive===true) notify(key,'요청 보냄','ready');
  if (key.type==='ad') notify(key,'미루기 요청','ready');
  if (command.action==='overlay.capture' && key.settings.alternate && long) await action.showOk();
}

await deck.connect();
deck.logger.info('CHZZK Dock bridge ready');
