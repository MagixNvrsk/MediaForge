#!/usr/bin/env node
'use strict';
/**
 * MediaForge CLI (headless, одноразовый запуск -> работа -> выход).
 *   node src/cli.js capabilities
 *   node src/cli.js probe <файл>
 *   node src/cli.js presets list|export <файл>|import <файл>
 *   node src/cli.js convert --type video --format mp4 --crf 23 in.mp4 [in2...] --out <папка>
 * Используется для самопроверки и автоматизации без GUI.
 */
const fs=require('fs'), path=require('path'), os=require('os');
const {Converter}=require('./core/converter');
const {PresetStore,baseSettings}=require('./core/presets');
const {getCapabilities}=require('./core/capabilities');
const {probeFile}=require('./core/probe');
const {mediaTypeOf}=require('./core/util');
const {resolveFfmpeg}=require('./core/binaries');

function presetStore(){ const dir=path.join(os.homedir(),'.mediaforge'); return new PresetStore(path.join(dir,'presets.json')); }
function argVal(args,name,def){ const i=args.indexOf('--'+name); return i>=0&&args[i+1]?args[i+1]:def; }

async function main(){
  const [cmd,...rest]=process.argv.slice(2);
  if(cmd==='capabilities'){
    const caps=await getCapabilities();
    console.log(JSON.stringify(caps,null,2)); return;
  }
  if(cmd==='probe'){
    console.log(JSON.stringify(await probeFile(rest[0]),null,2)); return;
  }
  if(cmd==='presets'){
    const store=presetStore(); const sub=rest[0];
    if(sub==='list') console.log(JSON.stringify(store.list(rest[1]),null,2));
    else if(sub==='export'){ fs.writeFileSync(rest[1],store.exportJson()); console.log('Экспортировано:',rest[1]); }
    else if(sub==='import'){ const imp=store.importJson(fs.readFileSync(rest[1],'utf8')); console.log('Импортировано пресетов:',imp.length); }
    else if(sub==='reset'){ store.resetFactory(); console.log('Пресеты сброшены к заводским'); }
    else { console.error('presets: list [type] | export <файл> | import <файл> | reset'); process.exitCode=2; }
    return;
  }
  if(cmd==='convert'){
    const files=rest.filter(a=>!a.startsWith('--')&&fs.existsSync(a)&&fs.statSync(a).isFile());
    if(!files.length){ console.error('Нет входных файлов'); process.exitCode=2; return; }
    const type=argVal(rest,'type',null), outDir=argVal(rest,'out',null);
    const conv=new Converter({ffmpeg:resolveFfmpeg(),concurrency:argVal(rest,'parallel','auto')});
    conv.on('job',j=>{ if(j.status==='processing') process.stdout.write(`\r${path.basename(j.input)} ${j.phase||''} ${j.progress}% ${j.speed||''}   `); });
    for(const f of files){
      const t=type||mediaTypeOf(f); if(!t){ console.error('Неподдерживаемый тип:',f); continue; }
      const probe=await probeFile(f);
      const settings={...baseSettings(t),outputMode:outDir?'custom':'same',outputDir:outDir||undefined,conflictMode:'suffix',
        ...(t==='video'?{outputFormat:argVal(rest,'format','mp4'),videoCodec:argVal(rest,'vcodec','libx264'),bitrateMode:argVal(rest,'mode','crf'),crf:+argVal(rest,'crf',23),videoBitrateKbps:+argVal(rest,'bitrate',5000),twoPass:rest.includes('--2pass')}:{}),
        ...(t==='audio'?{outputFormat:argVal(rest,'format','mp3'),bitrateKbps:+argVal(rest,'bitrate',192)}:{}),
        ...(t==='image'?{outputFormat:argVal(rest,'format','webp'),quality:+argVal(rest,'quality',82)}:{})};
      conv.addJob({input:f,type:t,settings,probe:probe.ok?probe:null});
    }
    await new Promise(res=>{ const iv=setInterval(()=>{ if(!conv.jobs.some(j=>j.status==='queued'||j.status==='processing')){ clearInterval(iv); res(); } },250); });
    console.log('\n'+JSON.stringify(conv.summary()));
    process.exitCode=conv.summary().error?1:0; return;
  }
  console.log('MediaForge CLI: capabilities | probe <файл> | presets ... | convert [опции] <файлы>');
}
main().catch(e=>{ console.error(e.message||e); process.exitCode=1; });
