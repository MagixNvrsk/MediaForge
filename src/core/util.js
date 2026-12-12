'use strict';
const path = require('path');

const IMAGE_IN = ['jpg','jpeg','png','webp','heic','heif','tif','tiff','bmp','gif','avif','svg','jxl','ico'];
const VIDEO_IN = ['mp4','mkv','mov','avi','webm','flv','wmv','ts','m2ts','mpg','mpeg','3gp'];
const AUDIO_IN = ['mp3','wav','flac','aac','m4a','ogg','oga','opus','wma','aiff','aif','ape','mka'];

function mediaTypeOf(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (IMAGE_IN.includes(ext)) return 'image';
  if (VIDEO_IN.includes(ext)) return 'video';
  if (AUDIO_IN.includes(ext)) return 'audio';
  return null;
}
function extOf(f){ return path.extname(f).slice(1).toLowerCase(); }
function formatBytes(n){
  if(n==null||isNaN(n)) return '—';
  if(n<1024) return n+' B';
  const u=['KB','MB','GB','TB']; let v=n;
  for(const s of u){ v/=1024; if(v<1024) return v.toFixed(v>=100?0:v>=10?1:2)+' '+s; }
  return v.toFixed(2)+' TB';
}
function pad(n,l=2){ return String(n).padStart(l,'0'); }
/** seconds -> "чч:мм:сс:мс" (HH:MM:SS:mmm) */
function formatTimecode(sec){
  if(sec==null||isNaN(sec)) sec=0;
  sec=Math.max(0,sec);
  const h=Math.floor(sec/3600), m=Math.floor(sec%3600/60), s=Math.floor(sec%60);
  const ms=Math.round((sec-Math.floor(sec))*1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(ms,3)}`;
}
function formatDuration(sec){
  if(sec==null||isNaN(sec)) return '—';
  const h=Math.floor(sec/3600), m=Math.floor(sec%3600/60), s=Math.floor(sec%60);
  return h>0?`${h}:${pad(m)}:${pad(s)}`:`${m}:${pad(s)}`;
}
/**
 * Разбор ввода времени: "чч:мм:сс:мс", "мм:сс", "90", "90s", "1m30s",
 * кадры: "450f" или "00:01:00@12f" при заданном fps.
 */
function parseTimeInput(str, fps){
  if(typeof str==='number') return str;
  str=String(str||'').trim().replace(',', '.');
  if(!str) return 0;
  const frameMatch = str.match(/^(\d+(?:\.\d+)?)f$/i);
  if(frameMatch) return fps? parseFloat(frameMatch[1])/fps : parseFloat(frameMatch[1]);
  const atFrame = str.match(/^(.*)@(\d+(?:\.\d+)?)f$/i);
  if(atFrame) return parseTimeInput(atFrame[1], fps) + (fps? parseFloat(atFrame[2])/fps : 0);
  if(/^\d+(?:\.\d+)?$/.test(str)) return parseFloat(str);
  const hms = str.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if(hms && (hms[1]||hms[2]||hms[3])) return (+(hms[1]||0))*3600+(+(hms[2]||0))*60+(+(hms[3]||0));
  const parts = str.split(':').map(Number);
  if(parts.some(isNaN)) throw new Error(`Не удалось распознать время: «${str}»`);
  if(parts.length===4) return parts[0]*3600+parts[1]*60+parts[2]+parts[3]/1000; // чч:мм:сс:мс
  if(parts.length===3) return parts[0]*3600+parts[1]*60+parts[2];
  if(parts.length===2) return parts[0]*60+parts[1];
  return parts[0];
}
/** Шаблон переименования: {name} {codec} {res} {ext} {date} {index} {w}x{h} */
function applyRenameTemplate(template, ctx){
  const date = new Date();
  const map = {
    name: ctx.name||'file', codec: ctx.codec||'', res: ctx.res||'', ext: ctx.ext||'',
    date: `${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}`,
    index: ctx.index!=null? String(ctx.index): '',
    w: ctx.width||'', h: ctx.height||'', orig: ctx.name||'file'
  };
  let out = String(template||'{name}');
  for(const [k,v] of Object.entries(map)) out = out.split(`{${k}}`).join(String(v));
  return out.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/\s+/g,'_').replace(/_+/g,'_').replace(/^_|_$/g,'') || 'file';
}
function estimateOutputSize(durationSec, videoKbps, audioKbps){
  if(!durationSec) return null;
  const totalKbps=(videoKbps||0)+(audioKbps||0);
  if(!totalKbps) return null;
  return Math.round(durationSec*totalKbps*1000/8*1.02); // +2% на контейнер
}
/** Конфликт имён: overwrite | suffix | skip -> итоговый путь или null(skip) */
function resolveConflict(fs, outPath, mode){
  if(!fs.existsSync(outPath) || mode==='overwrite') return outPath;
  if(mode==='skip') return null;
  const dir=path.dirname(outPath), ext=path.extname(outPath), base=path.basename(outPath,ext);
  for(let i=1;i<10000;i++){ const p=path.join(dir,`${base}_${i}${ext}`); if(!fs.existsSync(p)) return p; }
  return outPath;
}
/** Сырой stderr FFmpeg -> человекочитаемая ошибка (RU) */
function humanizeError(stderr, exitCode){
  const s=String(stderr||'');
  const rules=[
    [/Unknown encoder|Encoder .* not found/i,'Выбранный кодек не поддерживается этой сборкой FFmpeg. Выберите другой кодек в настройках.'],
    [/Unknown decoder|Decoder .* not found/i,'Файл закодирован кодеком, который не поддерживается. Файл пропущен, остальные задания продолжаются.'],
    [/Invalid data found|moov atom not found|Invalid argument.*Invalid data/i,'Файл повреждён или его формат не поддерживается. Проверьте исходный файл.'],
    [/height|width|dimension|not divisible|mod 2|even/i,'Кодек не поддерживает это разрешение (нужны чётные ширина и высота). Измените разрешение или кодек.'],
    [/No such file or directory/i,'Исходный файл не найден — возможно, он был перемещён или удалён.'],
    [/Permission denied/i,'Нет доступа к файлу или папке вывода. Проверьте права и выбранную папку.'],
    [/Conversion failed/i,'Конвертация не удалась. Попробуйте другие настройки или кодек.'],
    [/Unsupported codec|could not find codec parameters/i,'Кодек файла не поддерживается для выбранного контейнера. Смените формат вывода.'],
    [/Queue input is backward|Non-monotonic/i,'Конвертация завершена с предупреждениями о таймингах потока.'],
  ];
  for(const [re,msg] of rules) if(re.test(s)) return msg;
  if(exitCode!=null && exitCode!==0) return `Ошибка обработки (код ${exitCode}). Подробности — в журнале сессии.`;
  return 'Неизвестная ошибка обработки. Подробности — в журнале сессии.';
}
function clamp(v,a,b){ return Math.min(b,Math.max(a,v)); }
function uid(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,8); }

module.exports={IMAGE_IN,VIDEO_IN,AUDIO_IN,mediaTypeOf,extOf,formatBytes,formatTimecode,formatDuration,
  parseTimeInput,applyRenameTemplate,estimateOutputSize,resolveConflict,humanizeError,clamp,uid,pad};
