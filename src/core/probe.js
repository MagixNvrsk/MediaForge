'use strict';
const {execFile}=require('child_process');
const fs=require('fs');
const {resolveFfprobe,resolveFfmpeg}=require('./binaries');
const {mediaTypeOf}=require('./util');

function probeFile(file,ffprobeBin){
  return new Promise((resolve)=>{
    const bin=ffprobeBin||resolveFfprobe();
    execFile(bin,['-v','error','-show_format','-show_streams','-of','json',file],{timeout:30000,maxBuffer:8*1024*1024},(err,stdout)=>{
      if(err||!stdout){ resolve({ok:false,error:'Не удалось прочитать файл: повреждён или формат не поддерживается',file}); return; }
      try{
        const j=JSON.parse(stdout);
        const fmt=j.format||{};
        const streams=j.streams||[];
        const v=streams.find(s=>s.codec_type==='video'&&!(s.disposition&&s.disposition.attached_pic));
        const cover=streams.find(s=>s.disposition&&s.disposition.attached_pic);
        const a=streams.find(s=>s.codec_type==='audio');
        const fpsRaw=v&&(v.avg_frame_rate||v.r_frame_rate)||'0/1';
        const [fn,fd]=fpsRaw.split('/').map(Number);
        const duration=parseFloat(fmt.duration)||(v&&parseFloat(v.duration))||(a&&parseFloat(a.duration))||0;
        let size=0; try{ size=fs.statSync(file).size; }catch{}
        resolve({ ok:true, file, type:mediaTypeOf(file), format:(fmt.format_name||'').split(',')[0],
          formatLong:fmt.format_name||'', duration,
          width:v?v.width:null, height:v?v.height:null, fps:fd?fn/fd:null,
          videoCodec:v?v.codec_name:null, audioCodec:a?a.codec_name:null,
          audioTracks:streams.filter(s=>s.codec_type==='audio').map((s,i)=>({index:i,codec:s.codec_name,channels:s.channels,language:(s.tags&&s.tags.language)||'',title:(s.tags&&s.tags.title)||''})),
          subtitleTracks:streams.filter(s=>s.codec_type==='subtitle').map((s,i)=>({index:i,codec:s.codec_name,language:(s.tags&&s.tags.language)||''})),
          keyframes:[], hasCover:!!cover, coverCodec:cover?cover.codec_name:null,
          bitrate:fmt.bit_rate?Math.round(fmt.bit_rate/1000):null, size,
          tags:fmt.tags||{}, sampleRate:a?+a.sample_rate:null, channels:a?a.channels:null,
          streams:streams.map(s=>({type:s.codec_type,codec:s.codec_name})) });
      }catch(e){ resolve({ok:false,error:'Не удалось разобрать метаданные файла',file}); }
    });
  });
}
/** Точки ключевых кадров (для таймлайна редактора обрезки) */
function probeKeyframes(file,ffprobeBin,duration){
  return new Promise((resolve)=>{
    const bin=ffprobeBin||resolveFfprobe();
    execFile(bin,['-v','error','-skip_frame','nokey','-select_streams','v:0','-show_entries','frame=pts_time','-of','csv=p=0',file],{timeout:60000,maxBuffer:4*1024*1024},(err,stdout)=>{
      if(err||!stdout) return resolve([]);
      const times=stdout.split('\n').map(x=>parseFloat(x)).filter(x=>!isNaN(x));
      // не более 400 меток на таймлайн
      if(times.length>400){ const step=Math.ceil(times.length/400); return resolve(times.filter((_,i)=>i%step===0)); }
      resolve(times);
    });
  });
}
/** Миниатюра (jpg data не нужен — пишем файл в кэш) и волна showwavespic */
function makeThumbnail(file,time,outJpg,ffmpegBin){
  return new Promise((resolve)=>{
    const bin=ffmpegBin||resolveFfmpeg();
    execFile(bin,['-hide_banner','-y','-ss',String(time||1),'-i',file,'-frames:v','1','-vf','scale=320:-2',outJpg],{timeout:30000},(err)=>resolve(!err&&fs.existsSync(outJpg)?outJpg:null));
  });
}
function makeWaveform(file,outPng,ffmpegBin,width=1200,height=160){
  return new Promise((resolve)=>{
    const bin=ffmpegBin||resolveFfmpeg();
    execFile(bin,['-hide_banner','-y','-i',file,'-filter_complex',`showwavespic=s=${width}x${height}:colors=22d3ee`, '-frames:v','1',outPng],{timeout:60000},(err)=>resolve(!err&&fs.existsSync(outPng)?outPng:null));
  });
}
/** Измерение пика для нормализации peak (volumedetect) */
function measurePeakDb(file,ffmpegBin){
  return new Promise((resolve)=>{
    const bin=ffmpegBin||resolveFfmpeg();
    execFile(bin,['-hide_banner','-i',file,'-af','volumedetect','-f','null','/dev/null'],{timeout:120000},(err,stdout,stderr)=>{
      const m=String(stderr||stdout||'').match(/max_volume:\s*(-?[\d.]+) dB/);
      resolve(m?parseFloat(m[1]):null);
    });
  });
}
module.exports={probeFile,probeKeyframes,makeThumbnail,makeWaveform,measurePeakDb};
