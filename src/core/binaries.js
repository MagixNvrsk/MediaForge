'use strict';
/** Поиск FFmpeg/ffprobe: env -> бандл ffmpeg-static/@ffprobe-installer -> PATH. Всё локально. */
const fs=require('fs'), path=require('path');

function existsExecutable(p){ try{ return !!p && fs.existsSync(p); }catch{ return false; } }

function resolveFfmpeg(){
  if(process.env.MEDIAFORGE_FFMPEG && existsExecutable(process.env.MEDIAFORGE_FFMPEG)) return process.env.MEDIAFORGE_FFMPEG;
  try{ const p=require('ffmpeg-static'); if(existsExecutable(p)) return p.replace('app.asar','app.asar.unpacked'); }catch{}
  return 'ffmpeg'; // из PATH
}
function resolveFfprobe(){
  if(process.env.MEDIAFORGE_FFPROBE && existsExecutable(process.env.MEDIAFORGE_FFPROBE)) return process.env.MEDIAFORGE_FFPROBE;
  try{ const inst=require('@ffprobe-installer/ffprobe'); if(inst && existsExecutable(inst.path)) return inst.path.replace('app.asar','app.asar.unpacked'); }catch{}
  // рядом с ffmpeg-static бинарь ffprobe не поставляется — пробуем соседний путь и PATH
  return 'ffprobe';
}
module.exports={resolveFfmpeg,resolveFfprobe,existsExecutable};
