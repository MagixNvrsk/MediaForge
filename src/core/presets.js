'use strict';
/** Пресеты: встроенные (10–15), CRUD, импорт/экспорт, хранение JSON в профиле пользователя. */
const fs=require('fs'), path=require('path');
const {uid}=require('./util');

function baseSettings(type){
  if(type==='image') return {outputFormat:'webp',width:null,height:null,fit:'contain',quality:82,pngLevel:6,webpLossless:false,targetSizeKB:null,bitDepth:8,colorProfile:'srgb',interpolation:'lanczos',rotate:0,flipH:false,flipV:false,watermark:null,stripMetadata:true,gifFps:10,gifDither:'sierra2_4a'};
  if(type==='audio') return {outputFormat:'mp3',codec:'libmp3lame',bitrateMode:'cbr',bitrateKbps:192,vbrQuality:4,sampleRate:0,bitDepth:16,channels:0,gainDb:0,normalize:null,fadeIn:0,fadeOut:0,writeTags:true,keepCover:true,trim:null};
  return {outputFormat:'mp4',videoCodec:'libx264',audioCodec:'aac',width:null,height:null,fit:'contain',fps:0,
    bitrateMode:'crf',crf:23,videoBitrateKbps:5000,totalBitrateKbps:null,audioBitrateKbps:160,maxrateKbps:null,vbvBufsizeKb:null,
    twoPass:false,speed:1,rotate:0,gop:0,hwaccel:'auto',audioTrack:0,subtitleMode:'keep',trim:null};
}

function builtinPresets(){
  const P=(type,name,icon,desc,over)=>({id:'builtin-'+name.toLowerCase().replace(/[^a-zа-я0-9]+/gi,'-'),type,name,icon,description:desc,builtin:true,settings:{...baseSettings(type),...over}});
  return [
    P('video','YouTube 1080p','youtube','MP4 H.264, 1920×1080, CRF 20 — для загрузки на YouTube',{outputFormat:'mp4',videoCodec:'libx264',audioCodec:'aac',width:1920,height:1080,bitrateMode:'crf',crf:20,audioBitrateKbps:192}),
    P('video','YouTube 4K','youtube','MP4 H.265, 3840×2160, CRF 22',{outputFormat:'mp4',videoCodec:'libx265',width:3840,height:2160,crf:22,audioBitrateKbps:192}),
    P('video','Telegram / мессенджеры','send','Компактный MP4 720p, CRF 26',{outputFormat:'mp4',width:1280,height:720,crf:26,audioBitrateKbps:128}),
    P('video','GIF из видео','image','Анимированный GIF 480p, 12 fps',{outputFormat:'gif',width:854,height:480,fps:12}),
    P('video','AV1 1080p (архив)','archive','AV1 CRF 30, 1080p/исходный FPS — максимум сжатия',{outputFormat:'mkv',videoCodec:'libsvtav1',width:1920,height:1080,crf:30}),
    P('video','Сжать для почты','mail','MP4 540p, жёсткий VBR до ~1200 кбит/с',{outputFormat:'mp4',width:960,height:540,bitrateMode:'vbr',videoBitrateKbps:1000,maxrateKbps:1200,vbvBufsizeKb:2400,audioBitrateKbps:96}),
    P('image','PNG → WebP 80%','image','WebP lossy, качество 80, EXIF удалён',{outputFormat:'webp',quality:80,stripMetadata:true}),
    P('image','Discord-стикер','sticker','WebP 320×320, вписать (contain), до ~500 КБ',{outputFormat:'webp',width:320,height:320,fit:'contain',quality:85,targetSizeKB:500}),
    P('image','Аватар 512','user','Квадрат 512×512 cover, JPG 88',{outputFormat:'jpg',width:512,height:512,fit:'cover',quality:88}),
    P('image','Соцсети 1080','share','1080×1080 cover для ленты',{outputFormat:'jpg',width:1080,height:1080,fit:'cover',quality:85}),
    P('image','Сжать для почты','mail','JPG 1600px по ширине, качество 72',{outputFormat:'jpg',width:1600,height:null,quality:72}),
    P('audio','Музыка для авто (AAC 256)','car','M4A AAC 256 кбит/с, 44.1 кГц',{outputFormat:'m4a',codec:'aac',bitrateKbps:256,sampleRate:44100}),
    P('audio','MP3 320 (макс. качество)','music','MP3 CBR 320 кбит/с с тегами и обложкой',{outputFormat:'mp3',codec:'libmp3lame',bitrateKbps:320,writeTags:true,keepCover:true}),
    P('audio','Подкаст / голос','mic','MP3 моно 96 кбит/с, нормализация EBU R128',{outputFormat:'mp3',bitrateKbps:96,channels:1,normalize:'ebu'}),
    P('audio','FLAC архив','archive','Без потерь, 24 бита, исходная частота',{outputFormat:'flac',codec:'flac',bitDepth:24,sampleRate:0}),
  ];
}

class PresetStore{
  constructor(file){ this.file=file; this.presets=[]; this.defaults={image:null,video:null,audio:null}; this.load(); }
  load(){
    try{
      const raw=JSON.parse(fs.readFileSync(this.file,'utf8'));
      this.presets=Array.isArray(raw.presets)?raw.presets:[];
      this.defaults=raw.defaults||{image:null,video:null,audio:null};
      const have=new Set(this.presets.map(p=>p.id));
      for(const b of builtinPresets()) if(!have.has(b.id)) this.presets.push(b);
    }catch{ this.presets=builtinPresets(); this.save(); }
    return this;
  }
  save(){ try{ fs.mkdirSync(path.dirname(this.file),{recursive:true}); fs.writeFileSync(this.file,JSON.stringify({version:1,defaults:this.defaults,presets:this.presets},null,2)); }catch{} }
  list(type){ return type? this.presets.filter(p=>p.type===type) : [...this.presets]; }
  get(id){ return this.presets.find(p=>p.id===id)||null; }
  /** Создание из текущих настроек (обязательная функция) */
  create({name,type,description='',icon='bookmark',settings}){
    if(!name||!name.trim()) throw new Error('Укажите имя пресета');
    if(!['image','video','audio'].includes(type)) throw new Error('Неизвестный тип медиа пресета');
    const p={id:uid(),type,name:name.trim(),icon,description,builtin:false,settings:JSON.parse(JSON.stringify(settings||baseSettings(type)))};
    this.presets.push(p); this.save(); return p;
  }
  /** Редактирование; для встроенного editMode: 'builtin' | 'copy' */
  update(id,patch,editMode){
    const p=this.get(id); if(!p) throw new Error('Пресет не найден (возможно, был удалён)');
    if(p.builtin && editMode==='copy'){
      return this.create({name:(patch.name||p.name)+' (копия)',type:p.type,description:patch.description??p.description,icon:patch.icon||p.icon,settings:patch.settings||p.settings});
    }
    Object.assign(p,{name:patch.name??p.name,description:patch.description??p.description,icon:patch.icon||p.icon,
      settings:patch.settings?JSON.parse(JSON.stringify(patch.settings)):p.settings});
    this.save(); return p;
  }
  rename(id,name){ return this.update(id,{name}); }
  duplicate(id){
    const p=this.get(id); if(!p) throw new Error('Пресет не найден');
    return this.create({name:p.name+' (копия)',type:p.type,description:p.description,icon:p.icon,settings:p.settings});
  }
  remove(id){
    const p=this.get(id); if(!p) return false;
    this.presets=this.presets.filter(x=>x.id!==id);
    for(const k of Object.keys(this.defaults)) if(this.defaults[k]===id) this.defaults[k]=null; // удаление default не роняет очередь
    this.save(); return true;
  }
  setDefault(type,id){ if(id && !this.get(id)) throw new Error('Пресет не найден'); this.defaults[type]=id; this.save(); }
  resetFactory(){ this.presets=builtinPresets(); this.defaults={image:null,video:null,audio:null}; this.save(); }
  exportJson(){ return JSON.stringify({app:'MediaForge',version:1,exportedAt:new Date().toISOString(),presets:this.presets},null,2); }
  /** Импорт с разрешением конфликтов имён суффиксом " (2)", " (3)"... */
  importJson(text){
    let data; try{ data=JSON.parse(text); }catch{ throw new Error('Файл пресетов повреждён: это не JSON'); }
    const list=Array.isArray(data)?data:data.presets;
    if(!Array.isArray(list)) throw new Error('В файле нет списка пресетов');
    const names=new Set(this.presets.map(p=>p.name.toLowerCase())); const imported=[];
    for(const raw of list){
      if(!raw||!raw.name||!['image','video','audio'].includes(raw.type)) continue;
      let name=raw.name, i=2;
      while(names.has(name.toLowerCase())) name=`${raw.name} (${i++})`;
      names.add(name.toLowerCase());
      const p={id:uid(),type:raw.type,name,icon:raw.icon||'bookmark',description:raw.description||'',builtin:false,
        settings:{...baseSettings(raw.type),...(raw.settings||{})}};
      this.presets.push(p); imported.push(p);
    }
    this.save(); return imported;
  }
}
module.exports={PresetStore,builtinPresets,baseSettings};
