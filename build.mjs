// SPDX-License-Identifier: MPL-2.0
import {mkdir,copyFile,cp,readFile,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {join} from 'node:path';
import {keys} from './src/actions.js';

const {version,streamDeckRevision=0}=JSON.parse(await readFile(new URL('./package.json',import.meta.url),'utf8'));
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || !Number.isSafeInteger(streamDeckRevision) || streamDeckRevision<0) {
  throw Error('Expected npm version x.y.z and a non-negative streamDeckRevision');
}
const UUID='io.github.mk0522.chzzk-dock';
const source=UUID+'.sdPlugin';
const dir=join(process.env.CHZZK_DECK_BUILD_ROOT || '.',source);
if (dir!==source) {
  await mkdir(join(dir,'imgs'),{recursive:true});
  await cp(join(source,'ui'),join(dir,'ui'),{recursive:true});
  for(const asset of ['icon.svg','plugin.png','plugin@2x.png']) await copyFile(join(source,'imgs',asset),join(dir,'imgs',asset));
}
const manifest={
  Name:'치지직 독',Version:version+'.'+streamDeckRevision,Author:'MK0522',UUID,
  Category:'치지직 독',CategoryIcon:'imgs/icon',Icon:'imgs/plugin',CodePath:'bin/plugin.js',
  Description:'치지직 독의 채팅, 후원 알림, 창, 오버레이를 제어합니다. Stream Deck 연결을 켠 치지직 독이 필요합니다.',
  Software:{MinimumVersion:'7.1'},SDKVersion:3,OS:[{Platform:'windows',MinimumVersion:'10'}],Nodejs:{Version:'24'},
  PropertyInspectorPath:'ui/index.html',Actions:[]
};
for (const [type,[Name,Tooltip]] of Object.entries(keys)) {
  const icon=await readFile('src/key-icons/'+type+'.svg','utf8');
  await writeFile(dir+'/imgs/'+type+'.svg',icon);
  manifest.Actions.push({UUID:UUID+'.'+type,Name,Tooltip,Icon:'imgs/'+type,Controllers:['Keypad'],
    SupportedInMultiActions:false,DisableAutomaticStates:true,UserTitleEnabled:type==='profile',
    States:[{Image:'imgs/'+type,TitleAlignment:'bottom',FontSize:9,FontStyle:'Bold'}]});
}
for (const notice of ['LICENSE','SOURCE.txt','THIRD_PARTY_NOTICES.txt']) {
  await copyFile(notice,join(dir,notice));
}
await writeFile(dir+'/manifest.json',JSON.stringify(manifest,null,2)+'\n');
await build({
  entryPoints:['src/plugin.js'],bundle:true,platform:'node',target:'node24',format:'esm',
  banner:{js:'import { createRequire as _require } from "node:module"; const require = _require(import.meta.url);'},
  outfile:dir+'/bin/plugin.js'
});
