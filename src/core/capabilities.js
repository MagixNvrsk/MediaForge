'use strict';
/**
 * Динамические списки форматов/кодеков из `ffmpeg -encoders` и `ffmpeg -formats`.
 * Никакого хардкода кодеков в UI: списки строятся по фактической сборке FFmpeg.
 */
const {execFile}=require('child_process');
const {resolveFfmpeg}=require('./binaries');

function run(bin,args,timeout=20000){
  return new Promise((resolve,reject)=>{
    execFile(bin,args,{timeout,maxBuffer:16*1024*1024},(err,stdout,stderr)=>{
      if(err && !stdout && !stderr) reject(err); else resolve([stdout,stderr].filter(Boolean).join('\n'));
    });
  });
}

const VIDEO_CODEC_LABELS={libx264:'H.264 (libx264)',libx265:'H.265 / HEVC (libx265)','libvpx-vp9':'VP9 (libvpx-vp9)',
  libaom_av1:'AV1 (libaom)',libsvtav1:'AV1 (SVT-AV1)',librav1e:'AV1 (rav1e)',mpeg4:'MPEG-4',libwebp:'WebP',gif:'GIF',prores_ks:'ProRes',libxvid:'Xvid'};
const AUDIO_CODEC_LABELS={libmp3lame:'MP3 (LAME)',aac:'AAC',libopus:'Opus',libvorbis:'Vorbis (OGG)',flac:'FLAC',pcm_s16le:'PCM 16-bit',pcm_s24le:'PCM 24-bit',pcm_s32le:'PCM 32-bit',ac3:'AC-3',eac3:'E-AC-3',alac:'ALAC',libshine:'MP3 (shine)'};
const CRF_RANGES={libx264:{min:0,max:51,recommended:'18–28',def:23},libx265:{min:0,max:51,recommended:'20–30',def:28},
  'libvpx-vp9':{min:0,max:63,recommended:'30–40',def:32},libaom_av1:{min:0,max:63,recommended:'20–40',def:30},
  libsvtav1:{min:0,max:63,recommended:'20–40',def:32},librav1e:{min:0,max:63,recommended:'20–40',def:32}};
const CRF_DEFAULT={min:0,max:51,recommended:'18–28',def:23};

/** ext -> предпочтительные кодеки для контейнера (фильтруется по фактическим энкодерам) */
const CONTAINER_VIDEO_CODECS={
  mp4:['libx264','libx265','libaom_av1','libsvtav1','mpeg4'], mkv:['libx264','libx265','libvpx-vp9','libaom_av1','libsvtav1','mpeg4'],
  webm:['libvpx-vp9','libaom_av1','libvpx'], mov:['libx264','libx265','prores_ks','mpeg4'], avi:['mpeg4','libx264','libxvid'], gif:['gif']};
const FORMAT_CODECS={ // выходной формат -> {video:[], audio:[], image:bool}
  jpg:{image:['mjpeg']}, jpeg:{image:['mjpeg']}, png:{image:['png']}, webp:{image:['libwebp']}, avif:{image:['libaom_av1','libsvtav1']},
  tiff:{image:['tiff']}, bmp:{image:['bmp']}, gif:{image:['gif'],video:['gif']}, pdf:{image:['pdf']},
  mp3:{audio:['libmp3lame','libshine']}, wav:{audio:['pcm_s16le','pcm_s24le','pcm_s32le']}, flac:{audio:['flac']},
  aac:{audio:['aac']}, ogg:{audio:['libvorbis','libopus','flac']}, opus:{audio:['libopus']}, m4a:{audio:['aac','alac']},
  mp4:{video:CONTAINER_VIDEO_CODECS.mp4,audio:['aac','libmp3lame','ac3']}, mkv:{video:CONTAINER_VIDEO_CODECS.mkv,audio:['aac','libmp3lame','libopus','flac','ac3']},
  webm:{video:CONTAINER_VIDEO_CODECS.webm,audio:['libopus','libvorbis']}, mov:{video:CONTAINER_VIDEO_CODECS.mov,audio:['aac','libmp3lame','ac3']},
  avi:{video:CONTAINER_VIDEO_CODECS.avi,audio:['libmp3lame','ac3','pcm_s16le']}};

async function getCapabilities(ffmpegBin){
  const bin=ffmpegBin||resolveFfmpeg();
  let encodersTxt='', formatsTxt='', version='';
  try{ version=(await run(bin,['-hide_banner','-version'])).split('\n')[0]; }catch(e){ return {available:false,error:String(e.message||e),ffmpeg:bin}; }
  try{ encodersTxt=await run(bin,['-hide_banner','-encoders']); }catch{}
  try{ formatsTxt=await run(bin,['-hide_banner','-formats']); }catch{}
  const encoders={video:[],audio:[],image:[]};
  for(const line of encodersTxt.split('\n')){
    const m=line.trimStart().match(/^([VASD.]{6})\s+(\S+)\s+(.*)$/);
    if(!m||m[2]==='='||m[2].startsWith('---')) continue;
    const flags=m[1], name=m[2];
    if(flags[0]==='V') (FORMAT_CODECS.gif.video.includes(name)||/webp|mjpeg|png|tiff|bmp|gif/.test(name)?encoders.image:encoders.video).push({id:name,label:VIDEO_CODEC_LABELS[name]||name});
    else if(flags[0]==='V') encoders.video.push({id:name,label:name});
    if(flags[0]==='A') encoders.audio.push({id:name,label:AUDIO_CODEC_LABELS[name]||name});
  }
  // Видео-кодеки: из полного списка V-энкодеров (категория выше частично ушла в image) — пересобираем честно:
  encoders.video=[]; encoders.image=[];
  for(const line of encodersTxt.split('\n')){
    const m=line.trimStart().match(/^([VASD.]{6})\s+(\S+)\s+/); if(!m||m[2]==='='||m[2].startsWith('---')) continue;
    if(m[1][0]==='V'){
      if(/^(mjpeg|png|libwebp|webp|tiff|bmp|gif|jpeg2000|libopenjpeg|apng|av1.*still)/i.test(m[2])||['mjpeg','png','tiff','bmp','gif'].includes(m[2])) encoders.image.push({id:m[2],label:VIDEO_CODEC_LABELS[m[2]]||m[2]});
      else encoders.video.push({id:m[2],label:VIDEO_CODEC_LABELS[m[2]]||m[2]});
    }
  }
  const formats=[];
  for(const line of formatsTxt.split('\n')){
    const m=line.trimStart().match(/^([D ])([E ])\s+(\S+)\s+(.*)$/); if(!m) continue;
    formats.push({id:m[3],canDemux:m[1]==='D',canMux:m[2]==='E',label:m[4]});
  }
  const has=(list,id)=>list.some(e=>e.id===id);
  // Выходные форматы по типам — пересечение желаемых с фактически доступными энкодерами
  const outputs={image:[],video:[],audio:[]};
  for(const [fmt,def] of Object.entries(FORMAT_CODECS)){
    if(def.image && def.image.some(c=>has(encoders.image,c)||has(encoders.video,c))) outputs.image.push(fmt);
    if(def.video && def.video.some(c=>has(encoders.video,c))) outputs.video.push(fmt);
    if(def.audio && def.audio.some(c=>has(encoders.audio,c))) outputs.audio.push(fmt);
  }
  // Порядок — как в ТЗ
  const order={image:['jpg','png','webp','avif','tiff','bmp','gif','pdf'],video:['mp4','mkv','webm','mov','avi','gif'],audio:['mp3','wav','flac','aac','ogg','opus','m4a']};
  for(const k of Object.keys(outputs)) outputs[k].sort((a,b)=>order[k].indexOf(a)-order[k].indexOf(b));
  return {available:true,ffmpeg:bin,version,encoders,formats,outputs,crfRanges:CRF_RANGES,crfDefault:CRF_DEFAULT,formatCodecs:FORMAT_CODECS};
}
function crfRangeFor(codec){ return CRF_RANGES[codec]||CRF_DEFAULT; }
module.exports={getCapabilities,crfRangeFor,VIDEO_CODEC_LABELS,AUDIO_CODEC_LABELS,FORMAT_CODECS};
