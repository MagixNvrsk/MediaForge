'use strict';
/* Самопроверка MediaForge: генерация фикстур FFmpeg -> конвертации -> проверка пробами. */
const fs=require('fs'), os=require('os'), path=require('path');
const {execFileSync}=require('child_process');
const {Converter,planOutputs}=require('../src/core/converter');
const {PresetStore,baseSettings}=require('../src/core/presets');
const {getCapabilities}=require('../src/core/capabilities');
const {buildArgs,effectiveVideoKbps}=require('../src/core/args');
const {probeFile}=require('../src/core/probe');
const {saveQueue,loadQueue}=require('../src/core/store');
const {parseTimeInput,formatTimecode,applyRenameTemplate,estimateOutputSize}=require('../src/core/util');
const {resolveFfmpeg}=require('../src/core/binaries');

const FF=resolveFfmpeg();
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'mediaforge-test-'));
const OUT=path.join(TMP,'out'); fs.mkdirSync(OUT,{recursive:true});
let passed=0, failed=0;
function ok(cond,name,extra=''){ if(cond){ passed++; console.log(`  ✓ ${name}${extra?' — '+extra:''}`); } else { failed++; console.log(`  ✗ ${name} ${extra}`); } }
function ff(args){ execFileSync(FF,args,{stdio:'pipe'}); }
async function waitDone(conv,timeout=180000){
  const t0=Date.now();
  while(Date.now()-t0<timeout){ if(!conv.jobs.some(j=>['queued','processing'].includes(j.status))) return; await new Promise(r=>setTimeout(r,200)); }
  throw new Error('timeout ожидания очереди');
}
async function waitFor(predicate,timeout=15000){
  const t0=Date.now();
  while(Date.now()-t0<timeout){ if(predicate()) return; await new Promise(r=>setTimeout(r,50)); }
  throw new Error('timeout ожидания условия');
}
function job(conv,input,type,settings,probe,trim){
  return conv.addJob({input,type,settings:{outputMode:'custom',outputDir:OUT,conflictMode:'suffix',...settings},probe,trim:trim||null});
}

(async()=>{
  console.log('MediaForge selfcheck · ffmpeg:',FF,'\nTMP:',TMP);
  // ---------- Фикстуры ----------
  const img=path.join(TMP,'photo.jpg'), vid=path.join(TMP,'clip.mp4'), flac=path.join(TMP,'song.flac'), cover=path.join(TMP,'cover.jpg');
  ff(['-y','-f','lavfi','-i','testsrc2=size=640x480:rate=1:duration=1','-frames:v','1',img]);
  ff(['-y','-f','lavfi','-i','testsrc2=size=320x240:rate=30:duration=4','-f','lavfi','-i','sine=frequency=440:duration=4','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',vid]);
  ff(['-y','-f','lavfi','-i','color=c=0x224488:size=200x200:duration=1','-frames:v','1',cover]);
  ff(['-y','-f','lavfi','-i','sine=frequency=660:duration=4','-i',cover,'-map','0:a','-map','1:v','-c:a','flac','-c:v','mjpeg','-disposition:v','attached_pic','-metadata','title=Test Song','-metadata','artist=MediaForge',flac]);
  const bad=path.join(TMP,'broken.mp4'); fs.writeFileSync(bad,'это не видео');
  const pImg=await probeFile(img), pVid=await probeFile(vid), pFlac=await probeFile(flac);
  ok(pImg.ok&&pImg.width===640,'probe изображения',`${pImg.width}x${pImg.height}`);
  ok(pVid.ok&&Math.abs(pVid.duration-4)<0.6,'probe видео',`dur=${pVid.duration.toFixed(2)} fps=${pVid.fps}`);
  ok(pFlac.ok&&pFlac.hasCover&&pFlac.tags&&pFlac.tags.title==='Test Song','probe FLAC: теги+обложка');

  // ---------- Утилиты ----------
  ok(Math.abs(parseTimeInput('00:05:12:500')-312.5)<1e-9,'parseTimeInput чч:мм:сс:мс');
  ok(Math.abs(parseTimeInput('90f',30)-3)<1e-9,'parseTimeInput кадры');
  ok(formatTimecode(312.5)==='00:05:12:500','formatTimecode');
  ok(applyRenameTemplate('{name}_{codec}_{res}',{name:'clip',codec:'libx264',res:'1920x1080'})==='clip_libx264_1920x1080','шаблон переименования');
  ok(estimateOutputSize(60,5000,160)>0,'оценка размера выхода');

  // ---------- Возможности FFmpeg (динамические списки) ----------
  const caps=await getCapabilities(FF);
  ok(caps.available,'ffmpeg доступен',caps.version);
  ok(caps.outputs.image.includes('webp')&&caps.outputs.video.includes('mp4')&&caps.outputs.audio.includes('mp3'),'динамические форматы из ffmpeg -formats/-encoders');
  ok(caps.encoders.video.some(e=>e.id==='libx264')&&caps.encoders.audio.some(e=>e.id==='libmp3lame'),'энкодеры libx264/libmp3lame найдены динамически');

  // ---------- Пресеты ----------
  const pfile=path.join(TMP,'presets.json');
  const store=new PresetStore(pfile);
  ok(store.list().length>=12,'встроенных пресетов >= 12',String(store.list().length));
  const created=store.create({name:'Мой WebP с обрезкой',type:'image',description:'тест',icon:'image',settings:{...baseSettings('image'),trim:{mode:'keep',accurate:true,segments:[{start:0,end:1}]}}});
  ok(created.id&&store.get(created.id).settings.trim.segments.length===1,'создание пресета из настроек с обрезкой');
  const builtin=store.list('video').find(p=>p.builtin);
  const copy=store.update(builtin.id,{name:builtin.name},'copy');
  ok(copy.id!==builtin.id&&!copy.builtin,'редактирование встроенного -> копия');
  const edited=store.update(builtin.id,{description:'изменено'},'builtin');
  ok(edited.description==='изменено','редактирование встроенного на месте');
  const dup=store.duplicate(created.id); ok(dup.name.includes('(копия)'),'дублирование пресета');
  store.setDefault('image',created.id); store.remove(created.id);
  ok(store.defaults.image===null,'удаление default-пресета снимает назначение без ошибок');
  const exported=store.exportJson(); const imp=store.importJson(exported);
  ok(imp.length>0&&imp.some(p=>/\(\d+\)/.test(p.name)),'экспорт/импорт JSON с разрешением конфликтов имён');
  store.resetFactory(); ok(store.list().every(p=>p.builtin),'сброс к заводским');
  fs.writeFileSync(pfile,'{битый json'); const store2=new PresetStore(pfile);
  ok(store2.list().length>=12,'повреждённый файл пресетов не роняет приложение');

  // ---------- Аргументы: битрейт/2-pass ----------
  const vjob={input:vid,output:path.join(OUT,'x.mp4'),type:'video',probe:pVid,settings:{...baseSettings('video'),bitrateMode:'cbr',totalBitrateKbps:1000,audioBitrateKbps:160}};
  ok(effectiveVideoKbps(vjob.settings)===840,'итоговый битрейт: видео = 1000 − 160 аудио');
  ok(buildArgs(vjob,{}).args.join(' ').includes('-b:v 840k'),'CBR args содержат -b:v 840k');
  let threw=false; try{ buildArgs({...vjob,settings:{...vjob.settings,bitrateMode:'crf',twoPass:true}},{pass:1}); }catch{ threw=true; }
  ok(threw,'2-pass при CRF запрещён (CRF не требует двух проходов)');

  // ---------- Конвертации ----------
  const conv=new Converter({ffmpeg:FF,concurrency:3});
  job(conv,img,'image',{...baseSettings('image'),outputFormat:'webp',quality:80},pImg);
  job(conv,vid,'video',{...baseSettings('video'),outputFormat:'mp4',bitrateMode:'crf',crf:28,width:160,height:120},pVid);
  job(conv,flac,'audio',{...baseSettings('audio'),outputFormat:'mp3',codec:'libmp3lame',bitrateKbps:320},pFlac);
  const badJob=job(conv,bad,'video',{...baseSettings('video')},null);
  await waitDone(conv);
  const [jImg,jVid,jMp3]=conv.jobs;
  ok(jImg.status==='done'&&fs.existsSync(jImg.outputs[0]),'JPEG -> WebP');
  const wProbe=await probeFile(jImg.outputs[0]); ok(wProbe.ok&&(wProbe.format||'').includes('webp'),'WebP открывается и читается');
  ok(jVid.status==='done','видео CRF -> MP4 160x120');
  const vProbe=await probeFile(jVid.outputs[0]); ok(vProbe.ok&&vProbe.width===160&&vProbe.height===120,'параметры видео совпадают с настройками',`${vProbe.width}x${vProbe.height}`);
  ok(jMp3.status==='done','FLAC -> MP3 320');
  const mProbe=await probeFile(jMp3.outputs[0]);
  ok(mProbe.ok&&(mProbe.format||'').includes('mp3'),'MP3 открывается');
  ok(mProbe.bitrate&&mProbe.bitrate>=280&&mProbe.bitrate<=360,'MP3 битрейт ~320 кбит/с',String(mProbe.bitrate));
  ok(mProbe.tags&&/test song/i.test(mProbe.tags.title||mProbe.tags.TITLE||''),'теги FLAC->MP3 сохранены');
  ok(mProbe.hasCover,'обложка FLAC->MP3 сохранена (attached pic)');
  ok(badJob.status==='error'&&badJob.error.length>3,'битый файл помечен ошибкой, очередь не упала');

  // Пакет: 12 изображений параллельно
  const conv2=new Converter({ffmpeg:FF,concurrency:4});
  fs.mkdirSync(path.join(TMP,'batch'),{recursive:true});
  for(let i=0;i<12;i++){ const f=path.join(TMP,'batch',`p${i}.png`); ff(['-y','-f','lavfi','-i',`color=c=0x336699:size=120x90:duration=1`,'-frames:v','1',f]); job(conv2,f,'image',{...baseSettings('image'),outputFormat:'webp',quality:80},await probeFile(f)); }
  await waitDone(conv2);
  ok(conv2.summary().done===12,'пакет 12 изображений без вмешательства',JSON.stringify(conv2.summary()));

  // Обрезка видео точно 1..3 c
  const conv3=new Converter({ffmpeg:FF,concurrency:2});
  const tJob=job(conv3,vid,'video',{...baseSettings('video'),outputFormat:'mp4',bitrateMode:'crf',crf:28},pVid,{mode:'keep',accurate:true,segments:[{start:1,end:3}]});
  // Аудио MP3: два сегмента отдельными файлами
  const mp3src=path.join(TMP,'voice.mp3'); ff(['-y','-f','lavfi','-i','sine=frequency=523:duration=4','-c:a','libmp3lame','-b:a','128k','-metadata','title=Voice',mp3src]);
  const aJob=job(conv3,mp3src,'audio',{...baseSettings('audio'),outputFormat:'mp3'},await probeFile(mp3src),{mode:'keep',accurate:true,exportEach:true,segments:[{start:0,end:1},{start:2,end:3.5}]});
  await waitDone(conv3);
  const tProbe=await probeFile(tJob.outputs[0]);
  ok(tJob.status==='done'&&Math.abs(tProbe.duration-2)<0.12,'обрезка видео точно: 2.0 c ±1 кадр',tProbe.duration.toFixed(3));
  ok(aJob.status==='done'&&aJob.outputs.length===2&&aJob.outputs.every(o=>/_part\d/.test(o)&&fs.existsSync(o)),'обрезка MP3: 2 сегмента отдельными _part файлами');
  const partProbe=await probeFile(aJob.outputs[1]); ok(Math.abs(partProbe.duration-1.5)<0.25,'длительность 2-го сегмента ~1.5 c',partProbe.duration.toFixed(2));

  // 2-pass VBR
  const conv4=new Converter({ffmpeg:FF,concurrency:1});
  const twoPassJob=job(conv4,vid,'video',{...baseSettings('video'),outputFormat:'mp4',bitrateMode:'vbr',videoBitrateKbps:600,maxrateKbps:700,vbvBufsizeKb:1400,audioBitrateKbps:64,twoPass:true,width:320,height:240},pVid);
  await waitDone(conv4);
  ok(twoPassJob.status==='done','2-pass VBR завершён');
  const sz=fs.statSync(twoPassJob.outputs[0]).size; const expected=(600+64)*1000/8*4;
  ok(Math.abs(sz-expected)/expected<0.35,'размер 2-pass близок к целевому (короткий клип)',`${sz} vs ~${Math.round(expected)}`);
  const leftovers=fs.readdirSync(os.tmpdir()).filter(f=>f.startsWith(`mediaforge-${twoPassJob.id}`));
  ok(leftovers.length===0,'временные passlog удалены после 2-pass');

  // Целевой размер изображения
  const conv5=new Converter({ffmpeg:FF,concurrency:1});
  const noise=path.join(TMP,'noise.png'); ff(['-y','-f','lavfi','-i','nullsrc=size=400x300,geq=random(1)*255:128:128','-frames:v','1',noise]);
  const tSize=job(conv5,noise,'image',{...baseSettings('image'),outputFormat:'webp',targetSizeKB:30},await probeFile(noise));
  await waitDone(conv5);
  ok(tSize.status==='done'&&(fs.statSync(tSize.outputs[0]).size<=30*1024||tSize.warnings.length>0),'целевой размер изображения: уложился или честное предупреждение',fmtSize(tSize));

  // Отмена не оставляет .partial
  const longVid=path.join(TMP,'long.mp4'); ff(['-y','-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=20','-c:v','libx264','-pix_fmt','yuv420p',longVid]);
  const conv6=new Converter({ffmpeg:FF,concurrency:1});
  const cJob=job(conv6,longVid,'video',{...baseSettings('video'),outputFormat:'mp4',bitrateMode:'crf',crf:18,width:640,height:360},await probeFile(longVid));
  await new Promise(r=>setTimeout(r,700)); conv6.cancel(cJob.id);
  await waitDone(conv6);
  const partials=fs.existsSync(OUT)?fs.readdirSync(OUT).filter(f=>f.includes('.partial')):[];
  ok(cJob.status==='cancelled'&&partials.length===0,'отмена: статус cancelled, .partial не осталось');

  // Пауза и возобновление: на Windows FFmpeg завершается и задание безопасно ставится в очередь заново.
  const pauseConv=new Converter({ffmpeg:FF,concurrency:1});
  const pauseJob=job(pauseConv,longVid,'video',{...baseSettings('video'),outputFormat:'mp4',bitrateMode:'crf',crf:18,width:1920,height:1080},await probeFile(longVid));
  await waitFor(()=>pauseConv.active.has(pauseJob.id));
  pauseConv.pause(pauseJob.id);
  if(process.platform==='win32') await waitFor(()=>!pauseJob._pauseStopping);
  ok(pauseJob.status==='paused','пауза не переводит задание в ошибку');
  pauseConv.resume(pauseJob.id);
  await waitDone(pauseConv,180000);
  ok(pauseJob.status==='done','возобновление после паузы завершает конвертацию');

  // Глобальная пауза останавливает все активные задания и возобновляет их.
  const globalPauseConv=new Converter({ffmpeg:FF,concurrency:1});
  const globalPauseJob=job(globalPauseConv,longVid,'video',{...baseSettings('video'),outputFormat:'mp4',bitrateMode:'crf',crf:18,width:1920,height:1080},await probeFile(longVid));
  await waitFor(()=>globalPauseConv.active.has(globalPauseJob.id));
  globalPauseConv.pauseAll(true);
  await waitFor(()=>globalPauseJob.status==='paused');
  ok(globalPauseJob.status==='paused'&&globalPauseJob._pausedByGlobal,'«Пауза всем» останавливает активное задание');
  globalPauseConv.pauseAll(false);
  await waitDone(globalPauseConv,180000);
  ok(globalPauseJob.status==='done'&&!globalPauseJob._pausedByGlobal,'«Продолжить всем» возобновляет задание');

  // Восстановление очереди
  const qfile=path.join(TMP,'queue.json');
  saveQueue(qfile,[{id:'q1',input:vid,type:'video',settings:{},status:'processing',probe:pVid}]);
  const restored=loadQueue(qfile);
  ok(restored.length===1&&restored[0].status==='queued','очередь восстанавливается (processing -> queued)');

  console.log(`\nИТОГО: ${passed} passed, ${failed} failed`);
  console.log('Артефакты:',OUT);
  if(failed) process.exitCode=1;
})().catch(e=>{ console.error('SELFCHECK CRASH:',e); process.exitCode=1; });
function fmtSize(j){ try{ return fs.statSync(j.outputs[0]).size+' B warnings='+j.warnings.join(';'); }catch{ return 'no output'; } }
