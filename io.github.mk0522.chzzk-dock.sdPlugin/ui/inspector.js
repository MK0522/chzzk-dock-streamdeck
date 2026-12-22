// SPDX-License-Identifier: MPL-2.0
const byId=id=>document.getElementById(id);
const help={
  dock:'짧게 누르면 독을 열거나 앞으로 가져오고, 맨 앞이면 창만 숨깁니다. 서버는 계속 실행됩니다. 열린 창에서 0.6초간 누르면 항상 위를 바꿉니다.',
  chat:'최소화됐거나 뒤에 있으면 앞으로 가져옵니다. 맨 앞이면 닫습니다. 열린 창에서 0.6초간 누르면 항상 위를 바꿉니다.',
  emoji:'이모티콘만 쓸 수 있는 채팅으로 전환합니다.',
  slow:'저속 채팅 중에 누르면 해제합니다.',
  pause:'후원 알림만 멈춥니다. 후원 자체는 계속 받습니다.',
  skip:'방송 중에 후원 알림이나 영상 도네이션을 넘기도록 요청합니다. 재생 중인지 확인할 수 없습니다.',
  edit:'모든 오버레이의 위치와 크기를 수정합니다.',
  pin:'오버레이를 고정하고 마우스 입력을 아래 창으로 보냅니다.',
  interact:'오버레이 안의 버튼과 링크를 조작할 수 있습니다.',
  theme:'치지직 독의 다크·라이트 테마를 전환합니다.',
  cycle:'모든 오버레이에 적용됩니다. 키에는 현재 모드가 표시됩니다.',
  collab:'최소화됐거나 뒤에 있으면 앞으로 가져옵니다. 맨 앞이면 닫습니다. 열린 창에서 0.6초간 누르면 항상 위를 바꿉니다.',
  ad:'방송 중 중간 광고를 10분 미룹니다. 남은 횟수가 없거나 오프라인이면 실행하지 않습니다.'
};
window.connectElgatoStreamDeckSocket=(port,uuid,event,info,actionInfo)=>{
  const {action,payload}=JSON.parse(actionInfo);
  const type=action.split('.').at(-1);
  const socket=new WebSocket('ws://127.0.0.1:'+port);
  const send=(event,payload)=>socket.send(JSON.stringify({event,action,context:uuid,payload}));
  let settings=payload.settings??{}, layers=[], previous, offair=false, paused, profiles=[], currentProfile;
  const inputs=[];
  for (const row of document.querySelectorAll('[data-type]')) {
    row.hidden=row.dataset.type!==type;
    if (row.hidden) continue;
    const input=row.querySelector('input,select');
    inputs.push(input);
    input.onchange=()=>{
      settings[input.id]=input.type==='checkbox'?input.checked:['steps','seconds'].includes(input.id)?Number(input.value):input.value;
      send('setSettings',settings);
      update();
    };
  }
  function update(){
    for (const input of inputs) {
      if (input.type==='checkbox') input.checked=settings[input.id]===true;
      else input.value=settings[input.id]??({steps:'3',seconds:'10',operation:'toggle',layerMode:'follow',id:'',profileId:''})[input.id];
    }
    let hint=help[type]||'';
    if (type==='skip') {
      if (offair) hint='방송 중이 아닙니다.';
      else if (paused===true) hint='후원 알림 일시정지를 해제한 뒤 사용할 수 있습니다.';
    }
    if (offair && type==='pause') {
      hint='방송 중이 아닙니다. 알림 정지·재개를 사용할 수 없습니다.';
    }
    if (type==='profile') {
      hint=(currentProfile?'현재: '+currentProfile+' · ':'')+'사진은 전환 대상, 제목은 현재 계정입니다. 제목을 직접 적으면 그 이름이 표시됩니다.';
      const selected=settings.profileId||'';
      const menu=byId('profileId');
      const marker=JSON.stringify([profiles,selected]);
      if (marker!==previous) {
        previous=marker;
        menu.replaceChildren(new Option('선택하세요',''));
        if (selected && !profiles.some(p=>p.id===selected)) menu.add(new Option('선택한 계정 없음',selected));
        for (const profile of profiles) menu.add(new Option(profile.name+(profile.active?' (현재)':''),profile.id));
        menu.value=selected;
      }
    }
    if (type==='remote') hint=settings.newWindow?'새 창을 열거나 앞으로 가져옵니다. 맨 앞이면 닫습니다. 열린 새 창에서 0.6초간 누르면 항상 위를 바꿉니다.':'메인 독 안에서 리모컨을 열거나 닫습니다.';
    if (type==='layer') {
      const modeRow=byId('layerModeRow');
      if (modeRow) modeRow.hidden=settings.operation!=='mode';
      byId('alternateLabel').textContent=(settings.operation==='capture'?'활성화 전환':'캡처 제외 전환')+' (0.6초)';
      hint=settings.operation==='mode'?'선택한 소스 하나에만 모드를 지정하거나 전체 모드를 따르도록 되돌립니다.':settings.alternate?'손을 뗄 때 한 번만 실행합니다. 키의 왼쪽은 캡처, 오른쪽은 소스 상태입니다.':'캡처 제외는 Windows 설정을 표시합니다. 실제로 숨겨졌는지는 녹화 화면에서 확인하세요.';
      const selected=settings.id||'';
      const menu=byId('id');
      const marker=JSON.stringify([layers,selected]);
      if (marker!==previous) {
        previous=marker;
        menu.replaceChildren(new Option('선택하세요',''));
        if (selected && !layers.some(l=>l.id===selected)) menu.add(new Option('선택한 소스 확인 불가',selected));
        for (const layer of layers) {
          const duplicate=layers.some(other=>other.id!==layer.id && other.name===layer.name);
          menu.add(new Option((layer.name||'이름 없음')+(duplicate?' · '+layer.id.slice(-5):''),layer.id));
        }
        menu.value=selected;
      }
    }
    byId('hint').textContent=hint;
  }
  update();
  socket.onopen=()=>{
    socket.send(JSON.stringify({event,uuid}));
    send('sendToPlugin',{type:'status'});
  };
  socket.onmessage=({data})=>{
    const message=JSON.parse(data);
    if (message.event==='didReceiveSettings') {settings=message.payload.settings??{};update();}
    if (message.event!=='sendToPropertyInspector') return;
    const {title,connected,layers:list}=message.payload;
    offair=(type==='pause'||type==='skip') && connected && message.payload.isLive===false;
    paused=message.payload.paused;
    profiles=message.payload.profiles??[];
    currentProfile=message.payload.currentProfile;
    byId('status').textContent=connected || title==='로딩 중' ? title : '연결 끊김';
    byId('status').dataset.ok=String(connected && !offair && (!['skip','pause','profile'].includes(type)||message.payload.available===true));
    layers=list??[];
    update();
  };
  socket.onclose=()=>{offair=false;paused=undefined;profiles=[];currentProfile=undefined;update();byId('status').textContent='Stream Deck 연결 끊김';byId('status').dataset.ok='false';};
};
