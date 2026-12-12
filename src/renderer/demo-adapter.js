'use strict';
/* Демо-адаптер ТОЛЬКО для открытия UI в обычном браузере (скриншоты/превью без Electron).
   В Electron используется настоящий preload/IPC — этот файл ничего не подменяет. */
if(!window.mediaforge){
  const DEMO_PRESETS=[
    ['video','YouTube 1080p','youtube'],['video','Telegram / мессенджеры','send'],['video','AV1 1080p (архив)','archive'],['video','GIF из видео','image'],
    ['image','PNG → WebP 80%','image'],['image','Discord-стикер','sticker'],['image','Аватар 512','user'],['image','Соцсети 1080','share'],
    ['audio','Музыка для авто (AAC 256)','car'],['audio','MP3 320 (макс. качество)','music'],['audio','Подкаст / голос','mic'],['audio','FLAC архив','archive']
  ].map(([type,name,icon],i)=>({id:'demo-'+i,type,name,icon,description:'Демо-пресет (браузерный режим)',builtin:true,settings:{outputFormat:type==='image'?'webp':type==='audio'?'mp3':'mp4'}}));
  const jobs=[]; const listeners={job:[],jobs:[],log:[],idle:[]};
  const emit=(ev,...a)=>listeners[ev].forEach(cb=>cb(...a));
  window.mediaforge={
    _demo:true,
    info:async()=>({version:'1.0.0-demo',platform:'browser',cores:4,ffmpeg:'ffmpeg (demo)'}),
    settings:async()=>({theme:'dark',language:'ru',parallel:'auto',defaultOutputDir:'',shutdownAfterDone:false}),
    setSettings:async p=>p,
    dialogFiles:async()=>['/demo/отпуск-4k.mp4','/demo/фото-001.jpg','/demo/трек.flac'],
    dialogFolder:async()=>['/demo/клип.mov','/demo/подкаст.wav'],
    dialogOutputDir:async()=>'/demo/output', scan:async p=>p,
    capabilities:async()=>({available:true,version:'ffmpeg demo',outputs:{image:['jpg','png','webp','avif','tiff','bmp','gif'],video:['mp4','mkv','webm','mov','avi','gif'],audio:['mp3','wav','flac','aac','ogg','opus','m4a']},
      encoders:{video:[{id:'libx264',label:'H.264 (libx264)'},{id:'libx265',label:'H.265 (libx265)'},{id:'libvpx-vp9',label:'VP9'},{id:'libsvtav1',label:'AV1 (SVT)'}],audio:[{id:'aac',label:'AAC'},{id:'libmp3lame',label:'MP3'},{id:'libopus',label:'Opus'},{id:'flac',label:'FLAC'}],image:[]},
      formatCodecs:{mp4:{video:['libx264','libx265','libsvtav1'],audio:['aac','libmp3lame']},mkv:{video:['libx264','libx265','libvpx-vp9'],audio:['aac','libopus','flac']},webm:{video:['libvpx-vp9'],audio:['libopus']},mov:{video:['libx264'],audio:['aac']},avi:{video:['mpeg4'],audio:['libmp3lame']},mp3:{audio:['libmp3lame']},wav:{audio:['pcm_s16le']},flac:{audio:['flac']},m4a:{audio:['aac']},ogg:{audio:['libvorbis']},opus:{audio:['libopus']},aac:{audio:['aac']}},
      crfRanges:{libx264:{min:0,max:51,recommended:'18–28',def:23},libx265:{min:0,max:51,recommended:'20–30',def:28},'libvpx-vp9':{min:0,max:63,recommended:'30–40',def:32},libsvtav1:{min:0,max:63,recommended:'20–40',def:32}},crfDefault:{min:0,max:51,recommended:'18–28',def:23}}),
    probe:async f=>({ok:true,file:f,type:/\.(jpg|png|webp)$/i.test(f)?'image':/\.(mp3|flac|wav)$/i.test(f)?'audio':'video',duration:754,width:3840,height:2160,fps:60,size:524288000,format:'demo',hasCover:true,audioTracks:[{codec:'aac'}],keyframes:[0,4,9,15,22]}),
    thumbnail:async()=>null, waveform:async()=>null, fileUrl:async f=>'',
    queueAdd:async items=>{ const added=items.map((it,i)=>{ const j={id:'demo-j'+Date.now()+i,input:it.input,type:it.type||'video',status:'queued',progress:0,settings:it.settings||{},probe:it.probe||{duration:754,width:3840,height:2160,size:524288000,format:'mp4'},outputs:[],warnings:[],estimatedSize:734003200}; jobs.push(j);
      setTimeout(()=>{ j.status='processing'; emit('job',{...j});
        const iv=setInterval(()=>{ j.progress+=4; j.phase=j.settings.twoPass?(j.progress<50?'Проход 1/2':'Проход 2/2'):''; j.speed='1.42x'; j.etaSec=Math.round((100-j.progress)*2.4);
          if(j.progress>=100){ clearInterval(iv); j.status='done'; j.progress=100; j.outputs=[j.input.replace(/\.[^.]+$/,'')+'.'+ (j.settings.outputFormat||'mp4')]; } emit('job',{...j}); },120);
      },400+i*300); return j; }); return added; },
    queueList:async()=>jobs, queueRestore:async()=>[], queueAdopt:async j=>j,
    queueControl:async(id,a)=>{ const j=jobs.find(x=>x.id===id); if(j){ if(a==='cancel')j.status='cancelled'; if(a==='retry'){j.status='queued';j.progress=0;} if(a==='remove')jobs.splice(jobs.indexOf(j),1); emit('job',{...j}); } return true; },
    queueUpdate:async(id,p)=>{ const j=jobs.find(x=>x.id===id); if(j){ Object.assign(j.settings,p.settings||{}); if(p.trim!==undefined)j.trim=p.trim; emit('job',{...j}); } return j; },
    setConcurrency:async()=>4, pauseAll:async()=>true, summary:async()=>({total:jobs.length,done:jobs.filter(j=>j.status==='done').length,error:0,cancelled:0,queued:jobs.filter(j=>j.status==='queued').length}),
    exportLog:async()=>'demo', openFolder:async()=>true, shutdown:async()=>true,
    presetsList:async t=>DEMO_PRESETS.filter(p=>!t||p.type===t), presetsDefaults:async()=>({image:null,video:null,audio:null}),
    presetCreate:async d=>{ const p={id:'demo-'+Date.now(),builtin:false,...d}; DEMO_PRESETS.push(p); return p; },
    presetUpdate:async(id,patch)=>{ const p=DEMO_PRESETS.find(x=>x.id===id); Object.assign(p,patch); return p; },
    presetRename:async(id,name)=>{ const p=DEMO_PRESETS.find(x=>x.id===id); p.name=name; return p; },
    presetDuplicate:async id=>{ const p=DEMO_PRESETS.find(x=>x.id===id); const c={...p,id:'demo-'+Date.now(),name:p.name+' (копия)',builtin:false}; DEMO_PRESETS.push(c); return c; },
    presetRemove:async id=>{ const i=DEMO_PRESETS.findIndex(x=>x.id===id); if(i>=0)DEMO_PRESETS.splice(i,1); return true; },
    presetSetDefault:async()=>({}), presetsReset:async()=>DEMO_PRESETS, presetsExport:async()=>'presets.json', presetsImport:async()=>[],
    presetsImportText:async()=>[], presetsExportText:async()=>JSON.stringify(DEMO_PRESETS),
    onJob:cb=>listeners.job.push(cb), onJobs:cb=>listeners.jobs.push(cb), onLog:cb=>listeners.log.push(cb), onIdle:cb=>listeners.idle.push(cb),
  };
}
