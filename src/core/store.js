'use strict';
/** Персистентность: очередь (восстановление после перезапуска), настройки приложения, журнал. */
const fs=require('fs'), path=require('path');

function readJson(file,fallback){
  try{ return JSON.parse(fs.readFileSync(file,'utf8')); }catch{ return fallback; }
}
function writeJson(file,data){
  try{ fs.mkdirSync(path.dirname(file),{recursive:true});
    const tmp=file+'.tmp'; fs.writeFileSync(tmp,JSON.stringify(data,null,2)); fs.renameSync(tmp,file); return true;
  }catch{ return false; }
}
/** Очередь: processing/paused при сохранении -> queued при восстановлении */
function saveQueue(file,jobs){
  const serializable=jobs.map(j=>({id:j.id,input:j.input,rootDir:j.rootDir||null,type:j.type,settings:j.settings,
    trim:j.trim||(j.settings&&j.settings.trim)||null,probe:j.probe?{duration:j.probe.duration,width:j.probe.width,height:j.probe.height,fps:j.probe.fps,format:j.probe.format,size:j.probe.size,videoCodec:j.probe.videoCodec,audioCodec:j.probe.audioCodec,hasCover:j.probe.hasCover}:null,
    status:['processing','paused'].includes(j.status)?'queued':j.status,error:j.error||null,outputs:j.outputs||[],warnings:j.warnings||[]}));
  return writeJson(file,{version:1,savedAt:new Date().toISOString(),jobs:serializable});
}
function loadQueue(file){
  const data=readJson(file,null);
  if(!data||!Array.isArray(data.jobs)) return [];
  return data.jobs.filter(j=>j&&j.input&&j.type).map(j=>({...j,progress:j.status==='done'?100:0,speed:'',etaSec:null,phase:''}));
}
const DEFAULT_APP_SETTINGS={theme:'dark',language:'ru',parallel:'auto',defaultOutputDir:'',outputSubfolder:'MediaForge',
  openFolderOnStart:false,shutdownAfterDone:false,ffmpegPath:'',imageEngine:'ffmpeg'};
function loadAppSettings(file){ return {...DEFAULT_APP_SETTINGS,...readJson(file,{})}; }
module.exports={readJson,writeJson,saveQueue,loadQueue,DEFAULT_APP_SETTINGS,loadAppSettings};
