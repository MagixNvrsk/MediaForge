'use strict';
/* MediaForge renderer: очередь (виртуализация), пресеты, настройки, редактор обрезки, i18n, темы. */
const api=window.mediaforge;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const extOf=f=>(f.split('.').pop()||'').toLowerCase();
const TYPE_BY_EXT={jpg:'image',jpeg:'image',png:'image',webp:'image',heic:'image',heif:'image',tif:'image',tiff:'image',bmp:'image',gif:'image',avif:'image',svg:'image',
  mp4:'video',mkv:'video',mov:'video',avi:'video',webm:'video',flv:'video',wmv:'video',ts:'video',
  mp3:'audio',wav:'audio',flac:'audio',aac:'audio',m4a:'audio',ogg:'audio',opus:'audio',wma:'audio',aiff:'audio'};
const FALLBACK_FORMATS={image:['jpg','png','webp','avif','tiff','bmp','gif'],video:['mp4','mkv','webm','mov','avi','gif'],audio:['mp3','wav','flac','aac','ogg','opus','m4a']};
const I18N={ru:{addFiles:'Добавить файлы',addFolder:'Папка (рекурсивно)',presets:'Пресеты',saveAsPreset:'Сохранить как пресет',start:'Запуск',pauseAll:'Пауза всем'},
  en:{addFiles:'Add files',addFolder:'Folder (recursive)',presets:'Presets',saveAsPreset:'Save as preset',start:'Start',pauseAll:'Pause all'}};

const state={jobs:[],selected:new Set(),caps:null,presetType:'image',settingsType:'video',presets:[],defaults:{},
  lang:'ru',pausedAll:false,virtual:{rowH:94},editingPreset:null,trimJob:null,settings:{
  image:{outputFormat:'webp',width:'',height:'',fit:'contain',quality:82,pngLevel:6,webpLossless:false,targetSizeKB:'',bitDepth:8,colorProfile:'srgb',interpolation:'lanczos',rotate:0,flipH:false,flipV:false,watermarkText:'',watermarkPos:'bottom-right',watermarkOpacity:0.7,stripMetadata:true,gifFps:10,gifDither:'sierra2_4a'},
  video:{outputFormat:'mp4',videoCodec:'libx264',audioCodec:'aac',width:'',height:'',fit:'contain',fps:'',bitrateMode:'crf',crf:23,videoBitrateKbps:5000,totalBitrateKbps:'',audioBitrateKbps:160,maxrateKbps:'',vbvBufsizeKb:'',twoPass:false,speed:1,rotate:0,gop:'',hwaccel:'auto',audioTrack:0,subtitleMode:'keep'},
  audio:{outputFormat:'mp3',codec:'libmp3lame',bitrateMode:'cbr',bitrateKbps:192,vbrQuality:4,sampleRate:'',sampleRateCustom:'',bitDepth:16,channels:0,gainDb:0,normalize:'',fadeIn:0,fadeOut:0,writeTags:true,keepCover:true},
  general:{outputMode:'same',outputDir:'',outputSubfolder:'MediaForge',conflictMode:'suffix',keepStructure:false,renameEnabled:false,renameTemplate:'{name}_{codec}_{res}'}}};

function toast(msg,kind='info'){ const d=document.createElement('div'); d.className='toast '+(kind==='error'?'error':kind==='ok'?'ok':''); d.textContent=msg;
  $('#toasts').appendChild(d); setTimeout(()=>d.remove(),4200); }
function fmtBytes(n){ if(n==null)return'—'; if(n<1024)return n+' B'; const u=['KB','MB','GB']; let v=n; for(const s of u){v/=1024; if(v<1024)return v.toFixed(1)+' '+s;} return (v/1024).toFixed(1)+' TB'; }
function fmtDur(s){ if(s==null)return'—'; s=Math.round(s); const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60; return h?`${h}:${String(m).padStart(2,'0')}:${String(x).padStart(2,'0')}`:`${m}:${String(x).padStart(2,'0')}`; }
function fmtTC(sec){ sec=Math.max(0,+sec||0); const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=Math.floor(sec%60),ms=Math.round((sec%1)*1000);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}:${String(ms).padStart(3,'0')}`; }
function parseTC(str,fps){ str=String(str||'').trim(); if(!str)return 0;
  const fm=str.match(/^(\d+(?:\.\d+)?)f$/); if(fm)return fps?parseFloat(fm[1])/fps:parseFloat(fm[1]);
  if(/^\d+(\.\d+)?$/.test(str))return parseFloat(str);
  const p=str.split(':').map(Number); if(p.some(isNaN))return 0;
  if(p.length===4)return p[0]*3600+p[1]*60+p[2]+p[3]/1000; if(p.length===3)return p[0]*3600+p[1]*60+p[2]; if(p.length===2)return p[0]*60+p[1]; return p[0]; }
function statusLabel(j){ return {queued:'в очереди',processing:'обработка',done:'готово',error:'ошибка',cancelled:'отменено',paused:'пауза'}[j.status]||j.status; }
function settingsForJob(job){ return {...state.settings[job.type]||{},...state.settings.general,...(job.settings||{})}; }

/* ---------------- Пресеты ---------------- */
async function loadPresets(){ state.presets=await api.presetsList(state.presetType); state.defaults=await api.presetsDefaults(); renderPresets(); }
function renderPresets(){
  const el=$('#presetList'); el.innerHTML='';
  for(const p of state.presets){
    const d=document.createElement('div'); d.className='preset'; d.draggable=true; d.dataset.id=p.id;
    d.innerHTML=`<div class="pname"><span>${p.icon==='youtube'?'▶':p.icon==='music'?'♪':p.icon==='car'?'🚗':p.icon==='mic'?'🎙':'🔖'} ${escapeHtml(p.name)}</span>${state.defaults[p.type]===p.id?'<span class="def">★ по умолчанию</span>':''}</div><div class="pdesc">${escapeHtml(p.description||'')}${p.builtin?' · встроенный':''}</div>`;
    d.onclick=()=>applyPresetToSelection(p);
    d.ondragstart=e=>e.dataTransfer.setData('text/preset',p.id);
    d.oncontextmenu=e=>{ e.preventDefault(); showPresetMenu(e,p); };
    el.appendChild(d);
  }
}
function escapeHtml(s){ return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function applyPresetToSelection(p){
  state.settings[p.type]={...state.settings[p.type],...p.settings};
  if(state.settingsType!==p.type){ state.settingsType=p.type; syncSettingsTabs(); }
  renderSettings();
  const targets=selectedJobs().filter(j=>j.type===p.type);
  for(const j of targets) await api.queueUpdate(j.id,{settings:{...settingsForJob(j),...p.settings},trim:p.settings.trim||undefined});
  toast(targets.length?`Пресет «${p.name}» применён к выделенным (${targets.length})`:`Пресет «${p.name}» загружен в настройки`, 'ok');
}
function showPresetMenu(e,p){
  const m=$('#ctxMenu'); m.innerHTML='';
  const items=[['✏ Редактировать',()=>openPresetDialog(p)],['Переименовать',async()=>{ const n=prompt('Новое имя пресета',p.name); if(n){ await api.presetRename(p.id,n); loadPresets(); } }],
    ['⧉ Дублировать',async()=>{ await api.presetDuplicate(p.id); loadPresets(); toast('Пресет продублирован','ok'); }],
    ['★ Сделать по умолчанию',async()=>{ state.defaults=await api.presetSetDefault(p.type,p.id); renderPresets(); }],
    ['🗑 Удалить',async()=>{ await api.presetRemove(p.id); loadPresets(); toast('Пресет удалён. Назначение по умолчанию снято, очередь не затронута'); }]];
  for(const [label,fn] of items){ const b=document.createElement('button'); b.textContent=label; b.onclick=()=>{ m.classList.add('hidden'); fn(); }; m.appendChild(b); }
  m.style.left=e.clientX+'px'; m.style.top=e.clientY+'px'; m.classList.remove('hidden');
}
document.addEventListener('click',()=>$('#ctxMenu').classList.add('hidden'));

/* Диалог создания/редактирования пресета (обязательные функции) */
function openPresetDialog(existing){
  state.editingPreset=existing||null;
  $('#presetDlgTitle').textContent=existing?'Редактировать пресет':'Сохранить как пресет';
  $('#pName').value=existing?existing.name:''; $('#pType').value=existing?existing.type:state.settingsType;
  $('#pDesc').value=existing?existing.description||'':''; $('#pIcon').value=existing?existing.icon||'bookmark':'bookmark';
  $('#pBuiltinChoice').classList.toggle('hidden',!(existing&&existing.builtin));
  $('#presetModal').classList.remove('hidden');
}
$('#btnPresetSave').onclick=async()=>{
  const type=$('#pType').value;
  const data={name:$('#pName').value.trim(),type,description:$('#pDesc').value,icon:$('#pIcon').value,
    settings:{...state.settings[type],...(state.editingPreset?{}:{trim:currentTrimOfSelection(type)})}};
  try{
    if(state.editingPreset){
      const mode=state.editingPreset.builtin?(document.querySelector('input[name=pEditMode]:checked')||{}).value:'builtin';
      data.settings={...state.editingPreset.settings,...state.settings[type]};
      const saved=await api.presetUpdate(state.editingPreset.id,data,mode);
      toast(`Пресет «${saved.name}» сохранён`,'ok');
    } else {
      const saved=await api.presetCreate(data); toast(`Пресет «${saved.name}» создан и появился в списке`,'ok');
    }
    $('#presetModal').classList.add('hidden');
    if(state.presetType!==type){ state.presetType=type; syncPresetTabs(); }
    loadPresets();
  }catch(e){ toast(e.message||String(e),'error'); }
};
function currentTrimOfSelection(type){ const j=selectedJobs().find(x=>x.type===type); return j?(j.trim||null):null; }

/* ---------------- Настройки ---------------- */
const sel=(id,label,options,val)=>`<label class="fld">${label}<select id="${id}">${options.map(o=>`<option value="${o[0]}" ${String(o[0])===String(val)?'selected':''}>${o[1]}</option>`).join('')}</select></label>`;
const num=(id,label,val,step='any')=>`<label class="fld">${label}<input type="number" step="${step}" id="${id}" value="${val??''}"></label>`;
const chk=(id,label,val)=>`<label class="fld"><span><input type="checkbox" id="${id}" ${val?'checked':''}> ${label}</span></label>`;
function formatsFor(type){ return (state.caps&&state.caps.outputs&&state.caps.outputs[type])||FALLBACK_FORMATS[type]; }
function codecsFor(type,format,kind){
  const fc=state.caps&&state.caps.formatCodecs&&state.caps.formatCodecs[format];
  if(fc&&fc[kind==='video'?'video':'audio']) return fc[kind==='video'?'video':'audio'];
  const enc=(state.caps&&state.caps.encoders)||{video:[{id:'libx264'}],audio:[{id:'aac'}]};
  return (kind==='video'?enc.video:enc.audio).map(e=>e.id);
}
function codecLabel(id){ const all=[...((state.caps&&state.caps.encoders&&state.caps.encoders.video)||[]),...((state.caps&&state.caps.encoders&&state.caps.encoders.audio)||[])]; const f=all.find(e=>e.id===id); return f?f.label:id; }

function renderSettings(){
  const t=state.settingsType, s=state.settings[t], b=$('#settingsBody');
  if(t==='image'){
    b.innerHTML=`<div class="grid">
      ${sel('s_format','Формат вывода',formatsFor('image').map(f=>[f,f.toUpperCase()]),s.outputFormat)}
      ${num('s_w','Ширина (px, пусто — исходная)',s.width)}${num('s_h','Высота (px)',s.height)}
      <label class="fld">Пресет разрешения <select id="s_resPreset"><option value="">—</option><option value="3840x2160">4K 3840×2160</option><option value="1920x1080">1080p</option><option value="1080x1080">Соцсети 1080×1080</option><option value="1080x1350">Соцсети 1080×1350</option><option value="320x320">Стикер 320</option></select></label>
      ${sel('s_fit','Режим вписывания',[['contain','contain (вписать)'],['cover','cover (обрезать)'],['stretch','Растянуть']],s.fit)}
      <label class="fld">Качество: <span class="mono" id="s_qVal">${s.quality}</span><input type="range" min="1" max="100" id="s_quality" value="${s.quality}"></label>
      ${num('s_pngLevel','PNG: уровень сжатия 0–9',s.pngLevel)}${chk('s_webpLossless','WebP lossless',s.webpLossless)}
      ${num('s_target','Целевой размер, КБ («уложись в X»)',s.targetSizeKB)}
      ${sel('s_depth','Битность',[['8','8 бит'],['16','16 бит (PNG/TIFF)']],s.bitDepth)}
      ${sel('s_profile','Цветовой профиль',[['srgb','sRGB'],['p3','Display P3'],['source','Исходный']],s.colorProfile)}
      ${sel('s_interp','Интерполяция',[['lanczos','Lanczos'],['bicubic','Bicubic'],['nearest','Nearest']],s.interpolation)}
      ${sel('s_rotate','Поворот',[['0','0°'],['90','90°'],['180','180°'],['270','270°']],s.rotate)}
      ${chk('s_flipH','Отразить по горизонтали',s.flipH)}${chk('s_flipV','Отразить по вертикали',s.flipV)}
      <label class="fld">Водяной знак (текст)<input id="s_wmText" value="${escapeHtml(s.watermarkText||'')}"></label>
      ${sel('s_wmPos','Позиция знака',[['bottom-right','Справа внизу'],['bottom-left','Слева внизу'],['top-right','Справа вверху'],['top-left','Слева вверху'],['center','Центр']],s.watermarkPos)}
      <label class="fld">Прозрачность знака <input type="number" step="0.1" min="0" max="1" id="s_wmOp" value="${s.watermarkOpacity}"></label>
      ${chk('s_strip','Удалять EXIF/метаданные',s.stripMetadata)}
      ${num('s_gifFps','GIF: кадров/с',s.gifFps)}${sel('s_dither','GIF: дизеринг',[['sierra2_4a','Sierra 2-4a'],['bayer','Bayer'],['none','Без дизеринга']],s.gifDither)}
    </div>`;
    $('#s_quality').oninput=e=>$('#s_qVal').textContent=e.target.value;
    $('#s_resPreset').onchange=e=>{ if(e.target.value){ const [w,h]=e.target.value.split('x'); $('#s_w').value=w; $('#s_h').value=h; } };
  }
  else if(t==='video'){
    const crfHint=crfHintFor(s.videoCodec);
    const mode=s.bitrateMode||'crf';
    b.innerHTML=`<div class="grid">
      ${sel('s_format','Контейнер',formatsFor('video').map(f=>[f,f.toUpperCase()]),s.outputFormat)}
      ${sel('s_vcodec','Видеокодек',codecsFor('video',s.outputFormat,'video').map(c=>[c,codecLabel(c)]),s.videoCodec)}
      ${sel('s_acodec','Аудиокодек',codecsFor('video',s.outputFormat,'audio').map(c=>[c,codecLabel(c)]),s.audioCodec)}
      ${num('s_w','Ширина',s.width)}${num('s_h','Высота',s.height)}
      ${sel('s_fit','Соотношение сторон',[['contain','Letterbox (contain)'],['cover','Crop (cover)'],['stretch','Растянуть']],s.fit)}
      ${sel('s_fps','Частота кадров',[['','Исходная'],['24','24'],['30','30'],['60','60']],s.fps||'')}
      ${num('s_fpsCustom','…или произвольный FPS',s.fpsCustom||'')}
      ${sel('s_bmode','Режим битрейта',[['crf','CRF — постоянное качество'],['cbr','CBR — постоянный битрейт'],['vbr','VBR — переменный битрейт']],mode)}
      <span id="bitrateZone"></span>
      ${num('s_audioKbps','Битрейт аудио, кбит/с',s.audioBitrateKbps)}
      <label class="fld">Скорость (0.25–4×)<input type="number" step="0.25" min="0.25" max="4" id="s_speed" value="${s.speed}"></label>
      ${sel('s_rotate','Поворот',[['0','0°'],['90','90°'],['180','180°'],['270','270°']],s.rotate)}
      ${num('s_gop','Размер GOP (кадры)',s.gop)}
      ${sel('s_hw','Аппаратное ускорение',[['auto','Авто (CPU)'],['none','Выкл (CPU)'],['nvenc','NVENC'],['qsv','QuickSync'],['videotoolbox','VideoToolbox']],s.hwaccel)}
      ${sel('s_atrack','Аудиодорожка',[['0','Первая'],['1','Вторая'],['all','Все дорожки']],String(s.audioTrack))}
      ${sel('s_subs','Субтитры',[['keep','Сохранять'],['drop','Удалять']],s.subtitleMode)}
      <label class="fld">Оценка размера выхода <span class="mono" id="s_estSize">—</span></label>
    </div><p class="hint" id="twoPassHint"></p>`;
    const zone=$('#bitrateZone');
    const renderBitrate=()=>{
      const m=$('#s_bmode').value; const vs=collectVideo(false);
      if(m==='crf'){
        zone.innerHTML=`<label class="fld">CRF 0–51 <span class="mono">рекоменд. ${crfHint.recommended} · по умолчанию ${crfHint.def}</span><input type="number" min="${crfHint.min}" max="${crfHint.max}" id="s_crf" value="${vs.crf}"></label>`;
        $('#twoPassHint').textContent='Двухпроходная кодировка недоступна: CRF не требует двух проходов.';
      } else {
        zone.innerHTML=`<span class="grid">
          <label class="fld">${m==='cbr'?'Целевой битрейт':'Целевой (средний) битрейт'}, кбит/с<input type="number" id="s_vkbps" value="${vs.videoBitrateKbps}"></label>
          <label class="fld">Итоговый битрейт файла, кбит/с (необяз.)<input type="number" id="s_total" value="${vs.totalBitrateKbps||''}" placeholder="видео = итог − аудио"></label>
          ${m==='vbr'?`<label class="fld">Макс. битрейт, кбит/с<input type="number" id="s_maxrate" value="${vs.maxrateKbps||''}"></label>`:''}
          <label class="fld">Буфер VBV, Кбит<input type="number" id="s_vbv" value="${vs.vbvBufsizeKb||''}"></label>
          <label class="fld"><span><input type="checkbox" id="s_2pass" ${vs.twoPass?'checked':''}> Двухпроходная кодировка (2-pass)</span></label></span>`;
        $('#twoPassHint').textContent='2-pass: проход 1 собирает статистику (временный log удаляется автоматически), проход 2 распределяет биты по сложности сцен. Аппаратное ускорение при 2-pass отключается (CPU) — с предупреждением в очереди.';
        const tp=$('#s_2pass'); if(tp) tp.onchange=()=>{ if(tp.checked&&$('#s_hw').value!=='auto'&&$('#s_hw').value!=='none') toast('При 2-pass аппаратное ускорение будет отключено (кодирование на CPU)','error'); };
      }
      updateEstSize();
    };
    $('#s_bmode').onchange=renderBitrate;
    $('#s_vcodec').onchange=()=>{ renderBitrate(); };
    b.querySelectorAll('input,select').forEach(el=>el.addEventListener('change',updateEstSize));
    renderBitrate();
  }
  else if(t==='audio'){
    const lossless=['flac','wav'].includes(s.outputFormat);
    b.innerHTML=`<div class="grid">
      ${sel('s_format','Формат вывода',formatsFor('audio').map(f=>[f,f.toUpperCase()]),s.outputFormat)}
      ${sel('s_codec','Кодек',codecsFor('audio',s.outputFormat,'audio').map(c=>[c,codecLabel(c)]),s.codec)}
      ${sel('s_bmode','Режим битрейта',[['cbr','CBR'],['vbr','VBR']],s.bitrateMode)}
      ${num('s_kbps','Битрейт, кбит/с',s.bitrateKbps)}
      <label class="fld">VBR качество (MP3: 0–9)<input type="number" min="0" max="9" id="s_vbrq" value="${s.vbrQuality}"></label>
      ${sel('s_sr','Частота дискретизации',[['','Исходная'],['44100','44.1 кГц'],['48000','48 кГц'],['96000','96 кГц']],String(s.sampleRate||''))}
      ${num('s_srCustom','…или произвольная, Гц',s.sampleRateCustom||'')}
      ${sel('s_depth','Битность',[['16','16 бит'],['24','24 бит'],['32','32 бит']],s.bitDepth)}
      ${sel('s_ch','Каналы',[['0','Исходные'],['1','Моно'],['2','Стерео']],s.channels)}
      <label class="fld">Гейн, дБ<input type="number" step="0.5" id="s_gain" value="${s.gainDb}"></label>
      ${sel('s_norm','Нормализация',[['','Выкл'],['ebu','EBU R128'],['peak','По пику (−1 dBFS)']],s.normalize||'')}
      <label class="fld">Fade-in, с<input type="number" step="0.1" min="0" id="s_fadeIn" value="${s.fadeIn}"></label>
      <label class="fld">Fade-out, с<input type="number" step="0.1" min="0" id="s_fadeOut" value="${s.fadeOut}"></label>
      ${chk('s_tags','Сохранять теги ID3/метаданные',s.writeTags)}${chk('s_cover','Сохранять обложку',s.keepCover)}
    </div>${lossless?'<p class="hint">Для FLAC/WAV поля битрейта отключены: кодирование без потерь, битрейт не применяется.</p>':''}`;
    if(lossless){ const k=$('#s_kbps'); if(k)k.disabled=true; const m=$('#s_bmode'); if(m)m.disabled=true; const q=$('#s_vbrq'); if(q)q.disabled=true; }
  }
  else {
    const g=state.settings.general;
    b.innerHTML=`<div class="grid">
      ${sel('g_mode','Папка вывода',[['same','Та же, что исходник'],['sub','Подпапка'],['custom','Произвольная']],g.outputMode)}
      <label class="fld">Имя подпапки<input id="g_sub" value="${escapeHtml(g.outputSubfolder)}"></label>
      <label class="fld">Произвольная папка <span class="row gap"><input id="g_dir" value="${escapeHtml(g.outputDir)}"><button class="btn small" id="g_browse">…</button></span></label>
      ${sel('g_conflict','При конфликте имён',[['overwrite','Перезаписывать'],['suffix','Добавлять суффикс _1, _2…'],['skip','Пропускать']],g.conflictMode)}
      ${chk('g_keep','Сохранить структуру папок',g.keepStructure)}
      ${chk('g_rename','Переименование по шаблону',g.renameEnabled)}
      <label class="fld">Шаблон имени <input id="g_template" class="mono" value="${escapeHtml(g.renameTemplate)}"><span class="hint">{name} {codec} {res} {w}x{h} {date} {index}</span></label>
      ${chk('g_stripAll','Удалять метаданные (пакетно)',false)}
    </div>`;
    const br=$('#g_browse'); if(br) br.onclick=async e=>{ e.preventDefault(); const d=await api.dialogOutputDir(); if(d) $('#g_dir').value=d; };
  }
}
function crfHintFor(codec){ const r=(state.caps&&((state.caps.crfRanges||{})[codec]))||{min:0,max:51,recommended:'18–28',def:23}; return r; }
function updateEstSize(){
  const el=$('#s_estSize'); if(!el) return;
  const vs=collectVideo(false);
  const job=selectedJobs().find(j=>j.type==='video');
  const dur=job&&job.probe?job.probe.duration:600;
  if(vs.bitrateMode==='crf'){ el.textContent='CRF — размер зависит от сложности сцен'; return; }
  let v=vs.videoBitrateKbps||0; if(vs.totalBitrateKbps) v=Math.max(0,vs.totalBitrateKbps-(vs.audioBitrateKbps||160));
  const bytes=dur*(v+(vs.audioBitrateKbps||160))*1000/8;
  el.textContent=`~${fmtBytes(bytes)} · ${v} + ${vs.audioBitrateKbps} кбит/с × ${fmtDur(dur)}`;
}
function v(id){ const e=document.getElementById(id); return e?e.value:undefined; }
function vi(id){ const x=v(id); return x===''?null:+x; }
function vc(id){ const e=document.getElementById(id); return e?e.checked:false; }
function collectImage(){
  return {outputFormat:v('s_format'),width:vi('s_w'),height:vi('s_h'),fit:v('s_fit'),quality:+v('s_quality'),pngLevel:vi('s_pngLevel'),
    webpLossless:vc('s_webpLossless'),targetSizeKB:vi('s_target'),bitDepth:+v('s_depth'),colorProfile:v('s_profile'),interpolation:v('s_interp'),
    rotate:+v('s_rotate'),flipH:vc('s_flipH'),flipV:vc('s_flipV'),watermark:v('s_wmText')?{text:v('s_wmText'),position:v('s_wmPos'),opacity:+v('s_wmOp')}:null,
    stripMetadata:vc('s_strip'),gifFps:vi('s_gifFps')||10,gifDither:v('s_dither')};
}
function collectVideo(save=true){
  const base={...state.settings.video};
  if(!document.getElementById('s_format')) return base;
  const mode=v('s_bmode')||'crf';
  const out={...base,outputFormat:v('s_format'),videoCodec:v('s_vcodec'),audioCodec:v('s_acodec'),width:vi('s_w'),height:vi('s_h'),fit:v('s_fit'),
    fps:vi('s_fpsCustom')||vi('s_fps'),bitrateMode:mode,audioBitrateKbps:vi('s_audioKbps')||160,speed:+v('s_speed')||1,rotate:+v('s_rotate'),gop:vi('s_gop'),hwaccel:v('s_hw'),
    audioTrack:v('s_atrack')==='all'?'all':+(v('s_atrack')||0),subtitleMode:v('s_subs')};
  if(mode==='crf'){ const el=document.getElementById('s_crf'); if(el&&el.value!=='') out.crf=+el.value; if(out.crf==null||isNaN(out.crf)) out.crf=23; out.twoPass=false; }
  else { out.videoBitrateKbps=vi('s_vkbps')||5000; out.totalBitrateKbps=vi('s_total'); out.maxrateKbps=vi('s_maxrate'); out.vbvBufsizeKb=vi('s_vbv'); out.twoPass=vc('s_2pass'); out.crf=base.crf; }
  if(save) state.settings.video=out;
  return out;
}
function collectAudio(){
  return {outputFormat:v('s_format'),codec:v('s_codec'),bitrateMode:v('s_bmode'),bitrateKbps:vi('s_kbps')||192,vbrQuality:vi('s_vbrq'),
    sampleRate:vi('s_srCustom')||vi('s_sr'),bitDepth:+v('s_depth'),channels:+v('s_ch'),gainDb:+v('s_gain')||0,normalize:v('s_norm')||null,
    fadeIn:+v('s_fadeIn')||0,fadeOut:+v('s_fadeOut')||0,writeTags:vc('s_tags'),keepCover:vc('s_cover')};
}
function collectGeneral(){
  if(!document.getElementById('g_mode')) return state.settings.general;
  state.settings.general={outputMode:v('g_mode'),outputDir:v('g_dir'),outputSubfolder:v('g_sub'),conflictMode:v('g_conflict'),
    keepStructure:vc('g_keep'),renameEnabled:vc('g_rename'),renameTemplate:v('g_template')};
  if(vc('g_stripAll')){ state.settings.image.stripMetadata=true; state.settings.video.stripMetadata=true; state.settings.audio.writeTags=false; }
  return state.settings.general;
}
function collectCurrent(){
  const t=state.settingsType;
  if(t==='image') state.settings.image=collectImage();
  else if(t==='video') collectVideo(true);
  else if(t==='audio') state.settings.audio=collectAudio();
  else collectGeneral();
  if(t!=='general') collectGeneral.length; // general читается отдельно при применении
  return state.settings[t];
}
function syncSettingsTabs(){ $$('#settingsTabs button[data-stype]').forEach(x=>x.classList.toggle('active',x.dataset.stype===state.settingsType)); }
function syncPresetTabs(){ $$('#presetTabs button').forEach(x=>x.classList.toggle('active',x.dataset.ptype===state.presetType)); }

/* ---------------- Очередь (виртуализация 500+) ---------------- */
const ICONS={image:'▦',video:'▶',audio:'♪'};
function selectedJobs(){ return state.jobs.filter(j=>state.selected.has(j.id)); }
function upsertJob(job){
  const i=state.jobs.findIndex(j=>j.id===job.id);
  const merged=i>=0?{...state.jobs[i],...job}:job;
  if(i>=0) state.jobs[i]=merged; else state.jobs.push(merged);
  renderQueue(); renderSummary();
}
function renderSummary(){
  const done=state.jobs.filter(j=>j.status==='done').length, err=state.jobs.filter(j=>j.status==='error').length,
    proc=state.jobs.filter(j=>j.status==='processing').length;
  $('#summary').innerHTML=`Всего <b>${state.jobs.length}</b> · готово <b>${done}</b> · ошибок <b>${err}</b> · в работе <b>${proc}</b>${api._demo?' · ДЕМО-режим браузера':''}`;
}
function outName(job){
  const s=settingsForJob(job); return (job.input.split(/[\\/]/).pop().replace(/\.[^.]+$/,''))+'.'+(s.outputFormat||extOf(job.input));
}
function renderQueue(){
  const wrap=$('#queueWrap'), spacer=$('#queueSpacer');
  const rowH=state.virtual.rowH;
  spacer.style.height=(state.jobs.length*rowH+16)+'px';
  $('#queueEmpty').style.display=state.jobs.length?'none':'block';
  // удаляем старые строки
  wrap.querySelectorAll('.qrow').forEach(n=>n.remove());
  const st=wrap.scrollTop, vh=wrap.clientHeight||400;
  const start=Math.max(0,Math.floor(st/rowH)-3), end=Math.min(state.jobs.length,Math.ceil((st+vh)/rowH)+3);
  for(let idx=start;idx<end;idx++){
    const j=state.jobs[idx]; const row=document.createElement('div');
    if(!state._seenRows) state._seenRows=new Set();
    if(state._seenRows.has(j.id)) row.style.animation='none'; else state._seenRows.add(j.id);
    row.className='qrow'+(state.selected.has(j.id)?' selected':'')+(j.status==='processing'?' processing':'');
    row.style.top=(8+idx*rowH)+'px'; row.dataset.id=j.id;
    const p=j.probe||{}; const s=settingsForJob(j);
    const meta=[p.width?`${p.width}×${p.height}`:null,p.fps?p.fps.toFixed?+p.fps.toFixed(2)+' fps':p.fps:null,fmtDur(p.duration),fmtBytes(p.size),`${(extOf(j.input)||'?').toUpperCase()} → ${(s.outputFormat||'?').toUpperCase()}`].filter(Boolean).join(' · ');
    const trimBadge=(j.trim&&j.trim.segments&&j.trim.segments.length)?`<span class="badge">✂ Обрезан ${j.trim.segments.map(g=>`${fmtDur(g.start)}–${fmtDur(g.end)}`).join(', ')}</span>`:'';
    const est=j.estimatedSize?` · ~${fmtBytes(j.estimatedSize)} на выходе`:'';
    row.innerHTML=`
      <div class="thumb">${ICONS[j.type]||'?'}</div>
      <div class="qmain">
        <div class="qname" title="${escapeHtml(j.input)}">${escapeHtml(j.input.split(/[\\/]/).pop())} <span class="mono" style="color:var(--muted)">→ ${escapeHtml(outName(j))}</span> ${trimBadge}</div>
        <div class="qmeta mono">${escapeHtml(meta)}${est}${j.error?` · <span style="color:var(--danger)">${escapeHtml(j.error)}</span>`:''}${(j.warnings&&j.warnings.length)?` · ⚠ ${escapeHtml(j.warnings[0])}`:''}</div>
        <div class="progress"><i style="width:${j.progress||0}%"></i></div>
      </div>
      <div class="mono" style="min-width:118px;text-align:right">
        <div>${j.phase?escapeHtml(j.phase)+' · ':''}${j.progress||0}%</div>
        <div class="qmeta">${j.speed?escapeHtml(j.speed)+' · ':''}${j.etaSec!=null&&j.status==='processing'?'осталось ~'+fmtDur(j.etaSec):''}</div>
      </div>
      <span class="chip ${j.status}">${statusLabel(j)}</span>
      <div class="qbtns">
        ${(j.type==='video'||j.type==='audio')?`<button class="btn" data-act="trim" title="Обрезать">✂</button>`:''}
        ${j.status==='processing'?`<button class="btn" data-act="pause" title="Пауза">⏸</button>`:''}
        ${j.status==='paused'?`<button class="btn" data-act="resume" title="Продолжить">▶</button>`:''}
        ${j.status==='error'?`<button class="btn" data-act="retry" title="Повторить">↻</button>`:''}
        ${['queued','paused'].includes(j.status)?`<button class="btn" data-act="up" title="Выше">↑</button><button class="btn" data-act="down" title="Ниже">↓</button>`:''}
        ${!['done'].includes(j.status)?`<button class="btn" data-act="cancel" title="Отмена">✕</button>`:''}
        <button class="btn" data-act="remove" title="Удалить">🗑</button>
      </div>`;
    row.onclick=e=>{
      if(e.shiftKey||e.ctrlKey||e.metaKey){ state.selected.has(j.id)?state.selected.delete(j.id):state.selected.add(j.id); }
      else { state.selected=new Set([j.id]); state.settingsType=j.type; syncSettingsTabs(); renderSettings(); }
      renderQueue();
    };
    row.querySelectorAll('[data-act]').forEach(btn=>btn.onclick=async e=>{
      e.stopPropagation(); const act=btn.dataset.act;
      if(act==='trim') openTrim(j);
      else { await api.queueControl(j.id,act); if(act==='remove'){ state.jobs=state.jobs.filter(x=>x.id!==j.id); state.selected.delete(j.id); renderQueue(); renderSummary(); } }
    });
    wrap.appendChild(row);
  }
}
$('#queueWrap').addEventListener('scroll',()=>requestAnimationFrame(renderQueue));

/* ---------------- Импорт ---------------- */
async function addPaths(paths,rootDir){
  if(!paths||!paths.length) return;
  const items=[];
  for(const file of paths){
    const type=TYPE_BY_EXT[extOf(file)];
    if(!type){ state.jobs.push({id:'bad-'+Math.random(),input:file,type:'image',status:'error',error:'Неподдерживаемый формат файла',progress:0,settings:{},probe:null}); continue; }
    let probe=null; try{ probe=await api.probe(file); }catch{}
    if(probe&&!probe.ok){ state.jobs.push({id:'bad-'+Math.random(),input:file,type,status:'error',error:probe.error,progress:0,settings:{},probe:null}); continue; }
    items.push({input:file,type:type||(probe&&probe.type),rootDir:rootDir||null,probe,settings:{...state.settings[type],...collectGeneral()}});
  }
  if(items.length){ const wasEmpty=state.jobs.length===0; const added=await api.queueAdd(items); added.forEach(upsertJob); if(wasEmpty) $('#queueWrap').scrollTop=0; toast(`Добавлено файлов: ${items.length}`,'ok'); }
  renderQueue(); renderSummary();
}
$('#btnAddFiles').onclick=async()=>addPaths(await api.dialogFiles());
$('#btnAddFolder').onclick=async()=>{ const paths=await api.dialogFolder(); addPaths(paths,null); };
// Drag & Drop на любую область окна
let dragDepth=0;
window.addEventListener('dragenter',e=>{ e.preventDefault(); dragDepth++; $('#dropOverlay').classList.add('on'); });
window.addEventListener('dragleave',e=>{ dragDepth--; if(dragDepth<=0)$('#dropOverlay').classList.remove('on'); });
window.addEventListener('dragover',e=>e.preventDefault());
window.addEventListener('drop',async e=>{
  e.preventDefault(); dragDepth=0; $('#dropOverlay').classList.remove('on');
  const presetId=e.dataTransfer.getData('text/preset');
  if(presetId){ const p=state.presets.find(x=>x.id===presetId)||(await api.presetsList()).find(x=>x.id===presetId); if(p) applyPresetToSelection(p); return; }
  const files=[...(e.dataTransfer.files||[])];
  const paths=files.map(f=>f.path||f.name).filter(Boolean);
  if(paths.length) addPaths(api._demo?paths:await api.scan(paths));
});
$('#queueWrap').addEventListener('dragover',e=>e.preventDefault());

/* ---------------- Управление очередью ---------------- */
$('#btnStart').onclick=()=>{ state.pausedAll=false; api.pauseAll(false); toast('Обработка запущена','ok'); };
$('#btnPauseAll').onclick=e=>{ state.pausedAll=!state.pausedAll; api.pauseAll(state.pausedAll); e.currentTarget.innerHTML=state.pausedAll?'▶ Продолжить всем':'⏸ Пауза всем'; };
$('#selParallel').onchange=e=>api.setConcurrency(e.target.value==='auto'?'auto':+e.target.value);
$('#btnClearDone').onclick=async()=>{ for(const j of state.jobs.filter(x=>x.status==='done')) await api.queueControl(j.id,'remove'); state.jobs=state.jobs.filter(x=>x.status!=='done'); renderQueue(); renderSummary(); };
$('#btnOpenOut').onclick=()=>{ const j=selectedJobs()[0]||state.jobs[0]; const s=j?settingsForJob(j):state.settings.general;
  const dir=s.outputMode==='custom'&&s.outputDir?s.outputDir:(j?j.input.replace(/[\\/][^\\/]*$/,''):''); api.openFolder(dir); };
$('#btnApplySelected').onclick=async()=>{ collectCurrent(); const targets=selectedJobs();
  for(const j of targets) await api.queueUpdate(j.id,{settings:settingsForJob(j)});
  toast(`Настройки применены к выделенным (${targets.length}). Индивидуальные настройки файла имеют приоритет.`,'ok'); renderQueue(); };
$('#btnApplyAll').onclick=async()=>{ collectCurrent();
  for(const j of state.jobs) await api.queueUpdate(j.id,{settings:settingsForJob(j)});
  toast('Настройки применены ко всей очереди','ok'); renderQueue(); };

/* ---------------- Редактор обрезки ---------------- */
let trimState={segments:[],drag:null,zoom:1};
function openTrim(job){
  state.trimJob=job; trimState={segments:job.trim&&job.trim.segments?JSON.parse(JSON.stringify(job.trim.segments)):[{start:0,end:(job.probe&&job.probe.duration)||0}],drag:null,zoom:1};
  $('#trimTitle').textContent=`Обрезка — ${job.input.split(/[\\/]/).pop()}`;
  $('#trimMode').value=job.trim?job.trim.mode:'keep';
  $('#trimAccurate').value=job.trim&&job.trim.accurate===false?'0':'1';
  $('#trimExportEach').checked=!!(job.trim&&job.trim.exportEach);
  const video=$('#trimVideo'), wave=$('#trimWave'), canvas=$('#trimWaveCanvas');
  if(job.type==='video'){ video.classList.remove('hidden'); wave.classList.add('hidden'); canvas.classList.add('hidden');
    api.fileUrl(job.input).then(u=>{ if(u) video.src=u; }); }
  else { video.classList.add('hidden');
    api.waveform(job.input).then(async p=>{ if(p){ wave.src=await api.fileUrl(p); wave.classList.remove('hidden'); canvas.classList.add('hidden'); }
      else { canvas.classList.remove('hidden'); drawDemoWave(canvas); } }); }
  renderTrimTimeline(); renderSegments();
  $('#trimModal').classList.remove('hidden');
}
function drawDemoWave(canvas){ const c=canvas.getContext('2d'); c.fillStyle='#0a0d13'; c.fillRect(0,0,canvas.width,canvas.height); c.strokeStyle='#22d3ee'; c.beginPath();
  for(let x=0;x<canvas.width;x++){ const a=Math.abs(Math.sin(x/37)*Math.sin(x/9))*55; c.moveTo(x,70-a); c.lineTo(x,70+a); } c.stroke(); }
function trimDuration(){ const j=state.trimJob; return (j&&j.probe&&j.probe.duration)||100; }
function renderTrimTimeline(){
  const dur=trimDuration(), seg=trimState.segments[0]||{start:0,end:dur};
  const pct=t=>`${(t/dur*100)}%`;
  const r=$('#tlRange'); r.style.left=pct(seg.start); r.style.width=`${Math.max(0,(seg.end-seg.start)/dur*100)}%`;
  $('#tlStart').style.left=pct(seg.start); $('#tlEnd').style.left=pct(seg.end);
  $('#trimStart').value=fmtTC(seg.start); $('#trimEnd').value=fmtTC(seg.end);
  const keys=$('#tlKeys'); keys.innerHTML='';
  const p=state.trimJob.probe||{};
  for(const k of (p.keyframes||[])){ const m=document.createElement('i'); m.className='keymark'; m.style.left=pct(k); keys.appendChild(m); }
}
function renderSegments(){
  const ul=$('#segmentList'); ul.innerHTML='';
  trimState.segments.forEach((g,i)=>{ const li=document.createElement('li');
    li.innerHTML=`<span class="mono">Сегмент ${i+1}: ${fmtTC(g.start)} → ${fmtTC(g.end)} (${fmtDur(g.end-g.start)})</span>`;
    const b=document.createElement('button'); b.className='btn small'; b.textContent='✕'; b.onclick=()=>{ trimState.segments.splice(i,1); renderSegments(); renderTrimTimeline(); };
    li.appendChild(b); ul.appendChild(li); });
}
function timelineTime(clientX){ const r=$('#trimTimeline').getBoundingClientRect(); return Math.min(trimDuration(),Math.max(0,(clientX-r.left)/r.width*trimDuration())); }
function bindTimeline(){
  const tl=$('#trimTimeline'); let drag=null;
  const down=(target,e)=>{ drag=target; };
  $('#tlStart').addEventListener('pointerdown',e=>down('start',e));
  $('#tlEnd').addEventListener('pointerdown',e=>down('end',e));
  window.addEventListener('pointermove',e=>{ if(!drag)return; const t=timelineTime(e.clientX); const g=trimState.segments[0]; if(!g)return;
    if(drag==='start') g.start=Math.min(t,g.end-0.01); else g.end=Math.max(t,g.start+0.01); renderTrimTimeline(); renderSegments(); });
  window.addEventListener('pointerup',()=>drag=null);
  tl.addEventListener('click',e=>{ if(e.target.id==='trimTimeline'||e.target.id==='tlRange'){ const v=$('#trimVideo'); if(v&&state.trimJob.type==='video') v.currentTime=timelineTime(e.clientX); } });
  $('#trimStart').addEventListener('change',e=>{ const g=trimState.segments[0]; g.start=parseTC(e.target.value,(state.trimJob.probe||{}).fps||30); renderTrimTimeline(); renderSegments(); });
  $('#trimEnd').addEventListener('change',e=>{ const g=trimState.segments[0]; g.end=parseTC(e.target.value,(state.trimJob.probe||{}).fps||30); renderTrimTimeline(); renderSegments(); });
  $('#trimWave').addEventListener('wheel',e=>{ e.preventDefault(); trimState.zoom=Math.min(8,Math.max(1,trimState.zoom*(e.deltaY<0?1.2:0.85))); e.target.style.width=(trimState.zoom*100)+'%'; },{passive:false});
  $('#trimWaveCanvas').addEventListener('wheel',e=>{ e.preventDefault(); trimState.zoom=Math.min(8,Math.max(1,trimState.zoom*(e.deltaY<0?1.2:0.85))); e.target.style.width=(trimState.zoom*100)+'%'; },{passive:false});
  document.addEventListener('keydown',e=>{
    if($('#trimModal').classList.contains('hidden')||state.trimJob.type!=='video')return;
    const v=$('#trimVideo'); const fps=(state.trimJob.probe||{}).fps||30;
    if(e.key==='ArrowLeft'){ v.currentTime=Math.max(0,v.currentTime-(e.shiftKey?1:1/fps)); }
    if(e.key==='ArrowRight'){ v.currentTime=Math.min(trimDuration(),v.currentTime+(e.shiftKey?1:1/fps)); }
  });
  const v=$('#trimVideo'); v.addEventListener('timeupdate',()=>{ $('#tlPlay').style.left=`${(v.currentTime/trimDuration()*100)}%`; });
}
$('#btnAddSegment').onclick=()=>{ const g=trimState.segments[0]; if(g) trimState.segments.push({start:g.start,end:g.end}); renderSegments(); };
$('#btnTrimCancel').onclick=async()=>{ const j=state.trimJob; await api.queueUpdate(j.id,{trim:null}); j.trim=null; $('#trimModal').classList.add('hidden'); renderQueue(); toast('Обрезка отменена — исходный файл будет конвертироваться целиком'); };
$('#btnTrimApply').onclick=async()=>{
  const j=state.trimJob;
  const trim={mode:$('#trimMode').value,accurate:$('#trimAccurate').value==='1',exportEach:$('#trimExportEach').checked,segments:trimState.segments};
  if(j.type==='audio'&&!trim.accurate&&!['mp3','flac'].includes(extOf(j.input))) toast('Резка без перекодирования недоступна для этого формата — будет автоматический точный режим (перекодирование)');
  if(j.type==='audio'&&!trim.accurate) trim.accurate=!['mp3','flac'].includes(extOf(j.input))?true:trim.accurate;
  await api.queueUpdate(j.id,{trim}); j.trim=trim;
  $('#trimModal').classList.add('hidden'); renderQueue();
  toast(`Обрезка применена: ${trim.segments.map(g=>`${fmtDur(g.start)}–${fmtDur(g.end)}`).join(', ')} · фейды привязаны к краям сегментов`,'ok');
};

/* ---------------- Модалки, темы, i18n, настройки приложения ---------------- */
$$('[data-close]').forEach(b=>b.onclick=()=>$('#'+b.dataset.close).classList.add('hidden'));
$('#btnSavePreset').onclick=()=>{ collectCurrent(); openPresetDialog(null); };
$('#btnPresetReset').onclick=async()=>{ if(confirm('Сбросить все пресеты к заводским настройкам?')){ await api.presetsReset(); loadPresets(); toast('Пресеты сброшены к заводским','ok'); } };
$('#btnPresetExport').onclick=async()=>{ const p=await api.presetsExport(); if(p) toast('Пресеты экспортированы: '+p,'ok'); };
$('#btnPresetImport').onclick=async()=>{ try{ const imp=await api.presetsImport(); if(imp.length){ loadPresets(); toast(`Импортировано пресетов: ${imp.length} (конфликты имён разрешены суффиксами)`,'ok'); } }catch(e){ toast(e.message,'error'); } };
$('#presetTabs').addEventListener('click',e=>{ const b=e.target.closest('[data-ptype]'); if(!b)return; state.presetType=b.dataset.ptype; syncPresetTabs(); loadPresets(); });
$('#settingsTabs').addEventListener('click',e=>{ const b=e.target.closest('[data-stype]'); if(!b)return; collectCurrent(); state.settingsType=b.dataset.stype; syncSettingsTabs(); renderSettings(); });
$('#btnCollapseSide').onclick=()=>{ $('#sidebar').classList.add('collapsed'); $('#btnExpandSide').classList.remove('hidden'); };
$('#btnExpandSide').onclick=()=>{ $('#sidebar').classList.remove('collapsed'); $('#btnExpandSide').classList.add('hidden'); };
$('#btnTheme').onclick=()=>{ const cur=document.documentElement.dataset.theme==='light'?'dark':'light'; document.documentElement.dataset.theme=cur; api.setSettings({theme:cur}); };
$('#btnLang').onclick=e=>{ state.lang=state.lang==='ru'?'en':'ru'; e.target.textContent=state.lang.toUpperCase();
  $$('[data-i18n]').forEach(el=>{ const k=el.dataset.i18n; if(I18N[state.lang][k]) el.textContent=I18N[state.lang][k]; }); api.setSettings({language:state.lang}); };
$('#btnLog').onclick=()=>$('#logDrawer').classList.toggle('hidden');
$('#btnLogClose').onclick=()=>$('#logDrawer').classList.add('hidden');
$('#btnLogExport').onclick=async()=>{ const p=await api.exportLog(); if(p) toast('Журнал экспортирован: '+p,'ok'); };
$('#btnAppSettings').onclick=async()=>{ const s=await api.settings(); $('#asTheme').value=s.theme||'dark'; $('#asLang').value=s.language||'ru'; $('#asParallel').value=String(s.parallel||'auto'); $('#asOutDir').value=s.defaultOutputDir||''; $('#asShutdown').checked=!!s.shutdownAfterDone; $('#asFfmpeg').value=s.ffmpegPath||''; $('#appSettingsModal').classList.remove('hidden'); };
$('#asOutBrowse').onclick=async()=>{ const d=await api.dialogOutputDir(); if(d)$('#asOutDir').value=d; };
$('#btnAppSettingsSave').onclick=async()=>{ const patch={theme:$('#asTheme').value,language:$('#asLang').value,parallel:$('#asParallel').value==='auto'?'auto':+$('#asParallel').value,defaultOutputDir:$('#asOutDir').value,shutdownAfterDone:$('#asShutdown').checked,ffmpegPath:$('#asFfmpeg').value};
  await api.setSettings(patch); document.documentElement.dataset.theme=patch.theme; state.lang=patch.language; $('#btnLang').textContent=patch.language.toUpperCase();
  $('#appSettingsModal').classList.add('hidden'); toast('Настройки приложения сохранены','ok'); };

/* События из main-процесса */
api.onJob(job=>upsertJob(job));
api.onLog(e=>{ const b=$('#logBody'); b.textContent+=`[${e.time}] ${e.level.toUpperCase()} ${e.msg}\n`; b.scrollTop=b.scrollHeight; });
api.onIdle(async s=>{ renderSummary();
  toast(`Пакет завершён: успешно ${s.done}, ошибок ${s.error}, отменено ${s.cancelled}`, s.error?'error':'ok');
  if($('#chkShutdown').checked|| (await api.settings()).shutdownAfterDone){ if(confirm('Обработка завершена. Выключить систему?')) api.shutdown(); } });

/* ---------------- Инициализация ---------------- */
(async function init(){
  try{
  bindTimeline();
  try{ state.caps=await api.capabilities(); }catch{}
  const info=await api.info().catch(()=>({version:'demo'}));
  $('#appVer').textContent='v'+(info.version||'1.0.0');
  const appS=await api.settings().catch(()=>null);
  if(appS){ document.documentElement.dataset.theme=appS.theme||'dark'; state.lang=appS.language||'ru'; $('#btnLang').textContent=state.lang.toUpperCase();
    if(appS.defaultOutputDir){ state.settings.general.outputMode='custom'; state.settings.general.outputDir=appS.defaultOutputDir; }
    if(appS.parallel) $('#selParallel').value=String(appS.parallel); }
  syncPresetTabs(); syncSettingsTabs();
  await loadPresets(); renderSettings(); renderQueue(); renderSummary();
  // восстановление очереди после перезапуска
  try{ const saved=await api.queueRestore(); if(saved&&saved.length){ await api.queueAdopt(saved); state.jobs=saved.map(j=>({...j,status:j.status==='done'?'done':'queued'})); renderQueue(); renderSummary(); toast(`Очередь восстановлена после перезапуска: ${saved.length} файлов`); } }catch{}
  if(api._demo){ // демо-данные для скриншотов/превью в браузере
    await addPaths(['/demo/отпуск-4k.mp4','/demo/фото-001.jpg','/demo/трек.flac','/demo/подкаст.wav']);
  }
  api.smokeReady();
  }catch(error){
    console.error('MediaForge renderer initialization failed:',error);
    toast('Не удалось инициализировать интерфейс: '+(error&&error.message||error),'error');
    if(api.smokeError) api.smokeError(error&&error.stack||error);
  }
})();
