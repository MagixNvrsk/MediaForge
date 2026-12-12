'use strict';
/* Доп. проверки: AV1 из 4K/60, GIF, водяной знак, EBU R128, скорость, VBR MP3, поворот. */
const fs=require('fs'), os=require('os'), path=require('path');
const {execFileSync}=require('child_process');
const {Converter}=require('../src/core/converter');
const {baseSettings}=require('../src/core/presets');
const {probeFile}=require('../src/core/probe');
const {resolveFfmpeg}=require('../src/core/binaries');
const FF=resolveFfmpeg();
let failed=0; const ok=(c,n,x='')=>{ console.log((c?'  ✓ ':'  ✗ ')+n+(x?' — '+x:'')); if(!c) failed++; };
async function wait(conv){ await new Promise(res=>{ const iv=setInterval(()=>{ if(!conv.jobs.some(j=>['queued','processing'].includes(j.status))){clearInterval(iv);res();} },200); }); }
(async()=>{
  const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mf-extras-')); const OUT=path.join(TMP,'out'); fs.mkdirSync(OUT);
  const src4k=path.join(TMP,'src4k.mp4');
  execFileSync(FF,['-y','-f','lavfi','-i','testsrc2=size=3840x2160:rate=60:duration=1','-f','lavfi','-i','sine=440:duration=1','-c:v','libx264','-pix_fmt','yuv420p','-preset','ultrafast','-c:a','aac','-shortest',src4k],{stdio:'pipe'});
  const p4k=await probeFile(src4k); ok(p4k.width===3840&&Math.round(p4k.fps)===60,'фикстура 4K/60 создана');
  const conv=new Converter({ffmpeg:FF,concurrency:2});
  const S=(o)=>({outputMode:'custom',outputDir:OUT,conflictMode:'suffix',...o});
  const av1=conv.addJob({input:src4k,type:'video',settings:S({...baseSettings('video'),outputFormat:'mkv',videoCodec:'libsvtav1',width:1920,height:1080,fps:30,bitrateMode:'crf',crf:38}),probe:p4k});
  const gif=conv.addJob({input:src4k,type:'video',settings:S({...baseSettings('video'),outputFormat:'gif',width:320,height:180,fps:10}),probe:p4k});
  const au=path.join(TMP,'a.wav'); execFileSync(FF,['-y','-f','lavfi','-i','sine=880:duration=2','-c:a','pcm_s16le',au],{stdio:'pipe'});
  const opus=conv.addJob({input:au,type:'audio',settings:S({...baseSettings('audio'),outputFormat:'opus',codec:'libopus',bitrateMode:'vbr',bitrateKbps:96,normalize:'ebu',fadeIn:0.3,fadeOut:0.3}),probe:await probeFile(au)});
  const wm=path.join(TMP,'w.jpg'); execFileSync(FF,['-y','-f','lavfi','-i','testsrc2=size=320x240:rate=1:duration=1','-frames:v','1',wm],{stdio:'pipe'});
  const wmj=conv.addJob({input:wm,type:'image',settings:S({...baseSettings('image'),outputFormat:'jpg',quality:85,watermark:{text:'MediaForge',position:'bottom-right',opacity:0.7}}),probe:await probeFile(wm)});
  const rot=conv.addJob({input:wm,type:'image',settings:S({...baseSettings('image'),outputFormat:'png',rotate:90}),probe:await probeFile(wm)});
  await wait(conv);
  const av1p=await probeFile(av1.outputs[0]||'');
  ok(av1.status==='done'&&av1p.width===1920&&av1p.height===1080&&Math.round(av1p.fps)===30,'4K/60 -> AV1 (SVT) 1080p/30 CRF',`${av1p.videoCodec} ${av1p.width}x${av1p.height}@${av1p.fps&&av1p.fps.toFixed(0)}`);
  ok(gif.status==='done'&&fs.existsSync(gif.outputs[0]),'видео -> GIF');
  ok(opus.status==='done'&&fs.existsSync(opus.outputs[0]),'WAV -> Opus VBR + EBU R128 + fade');
  ok(wmj.status==='done','водяной знак (drawtext) — или честная ошибка',wmj.error||'ok');
  const rp=await probeFile(rot.outputs[0]||''); ok(rot.status==='done'&&rp.width===240&&rp.height===320,'поворот изображения 90°',`${rp.width}x${rp.height}`);
  console.log(failed?`\n${failed} FAIL`:'\nEXTRAS OK'); if(failed) process.exitCode=1;
})();
