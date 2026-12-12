'use strict';
/* Критерий приёмки: 100 JPEG -> WebP пресетом, пакетно, без вмешательства. */
const fs=require('fs'), os=require('os'), path=require('path');
const {execFileSync}=require('child_process');
const {Converter}=require('../src/core/converter');
const {baseSettings}=require('../src/core/presets');
const {probeFile}=require('../src/core/probe');
const {resolveFfmpeg}=require('../src/core/binaries');
const FF=resolveFfmpeg();
(async()=>{
  const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mf-batch100-')); const SRC=path.join(TMP,'src'), OUT=path.join(TMP,'out');
  fs.mkdirSync(SRC); fs.mkdirSync(OUT);
  console.time('batch100');
  for(let i=0;i<100;i++) execFileSync(FF,['-y','-f','lavfi','-i',`testsrc2=size=320x240:rate=1:duration=1`,'-frames:v','1',path.join(SRC,`img_${String(i).padStart(3,'0')}.jpg`)],{stdio:'pipe'});
  const conv=new Converter({ffmpeg:FF,concurrency:'auto'});
  for(const f of fs.readdirSync(SRC).sort()) conv.addJob({input:path.join(SRC,f),type:'image',
    settings:{...baseSettings('image'),outputFormat:'webp',quality:80,outputMode:'custom',outputDir:OUT,conflictMode:'suffix'},probe:await probeFile(path.join(SRC,f))});
  await new Promise(res=>{ const iv=setInterval(()=>{ if(!conv.jobs.some(j=>['queued','processing'].includes(j.status))){clearInterval(iv);res();} },200); });
  const s=conv.summary(); console.timeEnd('batch100');
  console.log('Сводка:',JSON.stringify(s));
  const outFiles=fs.readdirSync(OUT).filter(f=>f.endsWith('.webp'));
  console.log('WebP на выходе:',outFiles.length);
  if(s.done!==100||outFiles.length!==100) process.exitCode=1;
})();
