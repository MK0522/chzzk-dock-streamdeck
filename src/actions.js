// SPDX-License-Identifier: MPL-2.0
export const keys = {
  dock: ['치지직 독 열기·닫기','짧게 누르면 독을 열거나 앞으로 가져오고 맨 앞이면 창만 숨깁니다. 0.6초간 누르면 열린 창의 항상 위를 바꿉니다.'],
  chat: ['채팅창','짧게 누르면 채팅창을 열거나 앞으로 올리고, 앞에 있으면 닫습니다. 열린 창에서 0.6초간 누르면 항상 위를 바꿉니다.'],
  remote: ['리모컨','짧게 누르면 독의 패널 또는 새 창을 엽니다. 열린 새 창에서만 0.6초간 누르면 항상 위를 바꿉니다.'],
  emoji: ['이모티콘 전용','이모티콘만 쓸 수 있는 모드를 켜거나 끕니다.'],
  slow: ['저속 채팅','저속 채팅을 설정한 간격으로 켜거나 끕니다.'],
  pause: ['후원 알림 정지','후원 알림을 일시정지하거나 재개합니다. 후원 자체는 계속 받습니다.'],
  skip: ['후원·영상 넘기기','방송 중 후원 알림이나 영상 도네이션을 넘기도록 요청합니다.'],
  cycle: ['모드 순환','모든 오버레이의 모드를 순서대로 바꿉니다.'],
  edit: ['수정','모든 오버레이를 이동하고 크기를 바꿀 수 있습니다.'],
  interact: ['상호작용','오버레이 안의 버튼과 링크를 조작할 수 있습니다.'],
  pin: ['고정','오버레이를 고정하고 마우스 입력을 아래 창으로 보냅니다.'],
  theme: ['테마 전환','확인된 현재 테마에서 다크와 라이트를 전환합니다.'],
  profile: ['계정 전환','설정에서 고른 치지직 계정으로 전환합니다.'],
  layer: ['오버레이 소스 제어','선택한 소스의 활성화, 캡처 제외 또는 개별 모드를 전환합니다.'],
  collab: ['합방 채팅창','짧게 누르면 합방 채팅창을 열거나 앞으로 올리고, 앞에 있으면 닫습니다. 열린 창에서 0.6초간 누르면 항상 위를 바꿉니다.'],
  ad: ['중간 광고 미루기','방송 중 가능한 경우 중간 광고를 10분 미룹니다.']
};
const modes = ['고정','수정','상호작용'];
const targets = {pin:0,edit:1,interact:2};
export const isMode = type => type==='cycle' || Object.hasOwn(targets,type);
const known = value => typeof value === 'boolean';
const badge = value => value ? 'ON' : 'OFF';

export function profileOptions(state) {
  if (!Array.isArray(state?.profiles)) return [];
  const clean=state.profiles.flatMap(p=>{
    if (typeof p?.id!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(p.id) || typeof p.name!=='string') return [];
    const name=Array.from(p.name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim()).slice(0,32).join('');
    return name?[{id:p.id,name,active:state.profileId===p.id}]:[];
  });
  return clean.map((p,i)=>clean.some(q=>q.id!==p.id && q.name===p.name)?{...p,name:p.name+' · '+(i+1)}:p);
}

function shortLabel(label) {
  const suffix=label.match(/ · \d+$/)?.[0]??'';
  const name=Array.from(label.slice(0,label.length-suffix.length));
  return name.length+suffix.length<=7?label:name.slice(0,6-suffix.length).join('')+'…'+suffix;
}

export function resolveKey(type, settings, state, long=false) {
  const view = (title, value, command) => ({title, tone:known(value)?(value?'on':'off'):'unknown', command});
  if (!state) return {title:'연결 끊김',tone:'lost'};
  if (state.ok!==true) return view('상태 없음');
  const {channelId, emojiOnly, slowSec, paused, mode} = state;
  const channel = typeof channelId === 'string' && channelId.length > 0;
  switch(type) {
    case 'dock': {
      const {dockWindow,dockTopmost}=state;
      const short={action:state.dockToggle===true?'dock.toggle':'dock.open'};
      if (dockWindow==='closed') return view('닫힘',false,long?undefined:short);
      if (dockWindow!=='background' && dockWindow!=='foreground') return view('상태 모름');
      const title=dockWindow==='background'?'뒤에 있음':'열림';
      const command=long?(known(dockTopmost)?{action:'dock.pin',enabled:!dockTopmost}:undefined):short;
      return {title,tone:'on',topmost:dockTopmost===true,command};
    }
    case 'chat':
    case 'remote':
    case 'collab': {
      const popup = type!=='remote' || settings.newWindow === true;
      const window = type==='chat' ? state.chatWindow : type==='collab' ? state.collabWindow : state.remoteWindow;
      const isOpen = popup ? (['foreground','background','closed'].includes(window) ? window!=='closed' : null) : state.remotePanel;
      if (!channel && isOpen===false) return view('로그인 필요');
      const short = type==='chat' ? {action:'chat.toggle'} : type==='collab' ? {action:'collab.toggle'} : {action:'remote.toggle',newWindow:popup};
      const topmost = popup && isOpen===true ? (type==='chat' ? state.chatTopmost : type==='collab' ? state.collabTopmost : state.remoteTopmost) : null;
      const command = long ? (known(topmost) ? {...short,enabled:!topmost} : undefined) : short;
      if (popup && window==='background') return {title:'뒤에 있음',tone:'warning',command,topmost};
      return {...view(!known(isOpen)?'열기':!isOpen?'닫힘':'열림',isOpen,command),topmost};
    }
    case 'ad': {
      if (!channel) break;
      if (state.isLive===false) return {title:'방송 필요',tone:'offair'};
      if (state.adCanPostpone===true) {
        const label=Number.isInteger(state.adRemained)?'미루기 ('+state.adRemained+')':'10분 미루기';
        return {title:label,tone:'ready',command:{action:'ad.postpone',channelId}};
      }
      if (state.adCanPostpone===false) return view('미루기 불가',false);
      break;
    }
    case 'emoji':
      if (channel && known(emojiOnly)) return view(badge(emojiOnly),emojiOnly,{action:'chat.emoji',channelId,enabled:!emojiOnly});
      break;
    case 'slow': {
      const seconds = [3,5,10,30,60,120,300].includes(settings.seconds) ? settings.seconds : 10;
      if (channel && Number.isInteger(slowSec) && slowSec>=0) return view(slowSec ? slowSec+'초':'OFF',slowSec>0,{action:'chat.slow',channelId,slowSec:slowSec?0:seconds});
      break;
    }
    case 'pause':
    case 'skip':
      if (!channel) break;
      if (state.isLive===false) return {title:'방송 필요',tone:'offair'};
      if (state.isLive!==true || !known(paused)) break;
      if (type==='pause') return view(paused?'정지 중':'알림 켬',!paused,{action:'remote.pause',channelId,active:!paused});
      if (paused) return view('정지 중',false);
      return {title:'넘기기 요청',tone:'ready',command:{action:'remote.skip',channelId}};
    case 'cycle':
    case 'edit':
    case 'interact':
    case 'pin': {
      if (![0,1,2].includes(mode)) break;
      const cycle = type==='cycle';
      const next = !cycle ? targets[type] : settings.steps===2 ? (mode===2?0:2) : (mode+1)%3;
      return {...view(modes[cycle?mode:next],cycle||next===mode,next===mode?undefined:{action:'overlay.mode',mode:next}),mode:cycle?mode:next};
    }
    case 'theme':
      if (state.theme==='light' || state.theme==='dark') {
        const dark=state.theme==='dark';
        return {title:dark?'다크':'라이트',tone:'neutral',theme:state.theme,command:{action:'theme.set',expectedTheme:state.theme,theme:dark?'light':'dark'}};
      }
      return view('상태 없음');
    case 'profile': {
      if (!channel) break;
      if (!settings.profileId) return view('대상 선택');
      if (!Array.isArray(state.profiles) || !state.profileId || !state.accountRevision) return view('상태 없음');
      const options=profileOptions(state);
      const selected=options.find(p=>p.id===settings.profileId);
      if (!selected) return view('대상 없음');
      const avatarUrl=state.profiles.find(p=>p?.id===selected.id)?.avatarUrl;
      return {...view(shortLabel(selected.name),selected.active,selected.active?undefined:
        {action:'profile.switch',profileId:selected.id,channelId}),avatarUrl};
    }
    case 'layer': {
      if (typeof settings.id!=='string'||!settings.id) return view('선택 필요');
      const layer = state.layers?.find(l=>l.id===settings.id);
      if (!layer) return view('소스 없음');
      if (settings.operation==='mode' && !long) {
        const raw=settings.layerMode??'follow';
        if (raw==='follow') {
          const following=layer.modeOverride==null;
          return {...view('전체 따르기',following,following?undefined:{action:'overlay.layer.mode',id:layer.id,followGlobal:true}),mode:layer.effectiveMode};
        }
        const target=Number(raw);
        if ([0,1,2].includes(target)) {
          const active=layer.modeOverride===target;
          return {...view(modes[target],active,active?undefined:{action:'overlay.layer.mode',id:layer.id,mode:target}),mode:target};
        }
        return view('모드 선택');
      }
      const capture = (settings.operation==='capture') !== (long && settings.alternate===true);
      const result = (status,value,command) => ({...view(status,value,command),capture});
      if (capture) {
        if (state.captureSupported!==true) return result('지원 안 됨');
        if (state.captureExcluded!==false) return result('전체 제외');
        if (!known(layer.excludeFromCapture)) break;
        if (layer.running && layer.captureApplied!==layer.excludeFromCapture) return result('제외 미확인');
        const prefix=layer.running?'제외 ':'설정 ';
        return result(prefix+badge(layer.excludeFromCapture),layer.excludeFromCapture,{action:'overlay.capture',id:layer.id,enabled:!layer.excludeFromCapture});
      }
      if (!known(layer.enabled)||!known(layer.running)) break;
      const active = layer.enabled===layer.running ? layer.running : null;
      return result(known(active)?badge(active):layer.running?'실행 중':'실행 안 됨',active,{action:'overlay.toggle',id:layer.id});
    }
  }
  return view(channel?'상태 없음':'로그인 필요');
}
