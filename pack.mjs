// SPDX-License-Identifier: MPL-2.0
import {execFileSync} from 'node:child_process';
import {mkdtemp,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('.',import.meta.url));
const dir=await mkdtemp(join(root,'.pack-'));
const id='io.github.mk0522.chzzk-dock';
const cli=join(root,'node_modules','@elgato','cli','bin','streamdeck.mjs');
const plugin=join(dir,id+'.sdPlugin');
const artifact=id+'.streamDeckPlugin';
const run=(args,env=process.env)=>execFileSync(process.execPath,args,{cwd:root,env,stdio:'inherit'});
try {
  run(['build.mjs'],{...process.env,CHZZK_DECK_BUILD_ROOT:dir});
  run([cli,'validate','--no-update-check',plugin]);
  run([cli,'pack','--no-update-check','--output',dir,plugin]);
  await rename(join(dir,artifact),join(root,artifact));
  console.log('Installer: '+artifact);
} finally {
  await rm(dir,{recursive:true,force:true});
}
