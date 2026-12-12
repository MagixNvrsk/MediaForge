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
  // Не привязываемся к абсолютным позициям колонок: Windows и разные
  // сборки FFmpeg могут добавлять разное число пробелов перед флагами.
  for(const line of encodersTxt.split(/\\r?\\n/)){
    const parts=line.trim().split(/\\s+/);
    if(parts.length<2 || !/^[VASD.]{6}$/.test(parts[0])) continue;
    const flags=parts[0], name=parts[1];
    if(flags[0]==='A') encoders.audio.push({id:name,label:AUDIO_CODEC_LABELS[name]||name});
    if(flags[0]==='V'){
      if(/^(mjpeg|png|libwebp|webp|tiff|bmp|gif|jpeg2000|libopenjpeg|apng|av1.*still)/i.test(name))
        encoders.image.push({id:name,label:VIDEO_CODEC_LABELS[name]||name});
      else encoders.video.push({id:name,label:VIDEO_CODEC_LABELS[name]||name});
    }
  }
  const formats=[];
  for(const line of formatsTxt.split(/\\r?\\n/)){
    const parts=line.trim().split(/\\s+/);
    if(parts.length<2 || !/^[D.E]{2}$/.test(parts[0]) || !/[DE]/.test(parts[0])) continue;
    const flags=parts[0], name=parts[1];
    formats.push({id:name,canDemux:flags.includes('D'),canMux:flags.includes('E'),label:parts.slice(2).join(' ')});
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
