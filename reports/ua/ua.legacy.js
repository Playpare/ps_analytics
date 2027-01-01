import { checkDates } from '../../src/shared/date-check.js';
/* eslint-disable */
/* --- from ua_report.html · block 513c0113a0 --- */
/* ---- API client: URL arrives via ?api= from the hub, token via sessionStorage ---- */

const API = {
  url: new URLSearchParams(location.search).get('api') || '',
  tokenKey: 'mss3d_token',
  get token(){ return sessionStorage.getItem(API.tokenKey) || ''; },
  async call(action, params){
    if(!API.url) throw new Error('No API URL - open this report from the hub, not on its own.');
    if(!API.token){
      try{window.parent.postMessage({type:'mss3d:need-token'},location.origin)}catch(e){}
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    if(!API.token){
      try{window.parent.postMessage({type:'mss3d:session-expired'},location.origin)}catch(e){}
      throw new Error('Not signed in - open the hub and sign in.');
    }
    /* ── Two clocks, not one ──────────────────────────────────────────────
       TRANSPORT failures (dropped connection, Google's HTML throttling page,
       a redirect that re-entered the GET endpoint) are momentary: four fast
       attempts, ~10s in total.

       QUEUED answers are not failures. ua_router.gs NEVER builds inside a
       user request - a cold dataset is handed to a one-shot trigger and the
       request returns immediately with BUILDING: (build just scheduled) or
       BUSY: (one already running). A cold rebuild of every dataset takes
       roughly 40-60s.

       Nothing here recognised that string, so `retryable = data.code>=500`
       evaluated false and the raw "BUILDING: UA data is being prepared"
       text was painted as a hard error on the FIRST attempt. UA is the hub's
       default tab, so that was the first thing anyone saw on a cold morning.
       Queued answers now poll on their own ~85s budget. */
    const TRANSPORT_RETRIES=4;
    const QUEUE_POLLS=8;
    const QUEUE_WAIT_MS=[4000,6000,8000,10000,12000,15000,15000,15000];
    const isQueuedText=t=>/^(BUILDING|BUSY):/.test(String(t||''));
    let lastError,attempt=0,queuedPolls=0;
    for(;;){
      attempt++;
      const controller=new AbortController();
      /* A cold UA Apps Script execution (all datasets rebuilt after a sync)
         can exceed one minute. Aborting at 60s leaves that server execution
         running and immediately starts a duplicate retry, increasing
         contention instead of helping - same 300s ceiling as the other
         reports. */
      const timer=setTimeout(()=>controller.abort(),300000);
      try{
        const res = await fetch(API.url, {
          method: 'POST',
          /* text/plain on purpose: application/json triggers a CORS preflight
             that Apps Script web apps cannot answer. */
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ action: action, token: API.token }, params || {})),
          redirect: 'follow',
          signal: controller.signal
        });
        clearTimeout(timer);
        const body=(await res.text()).trim();
        if(!res.ok){
          const err=new Error('HTTP '+res.status+' from Apps Script');
          err.retryable=res.status===404||res.status===429||res.status>=500;
          throw err;
        }
        /* Google intermittently answers a perfectly valid request with an HTML
           page (a throttling interstitial) after 20-40 seconds. It hits even a
           no-op ping, so it is transient infrastructure behaviour rather than a
           misconfiguration - retry it instead of failing outright. */
        if(body.charAt(0)==='<'){
          const more=attempt<TRANSPORT_RETRIES;
          const err=new Error(more
            ?'Apps Script returned an HTML page instead of data - retrying.'
            :'Apps Script returned a Google sign-in page instead of data. Redeploy it with "Execute as: Me" and "Who has access: Anyone".');
          err.retryable=more;
          throw err;
        }
        let data;
        try{data=JSON.parse(body);}catch(e){
          const err=new Error('Apps Script returned an invalid JSON response');
          err.retryable=false;
          throw err;
        }
        /* A bare {error:'Unauthorized'} with no code is Apps Script's legacy
           key-gated doGet answering a redirect-downgraded POST - a transient
           routing quirk, NOT a session problem. Retry it; never sign out. */
        if(data.code===undefined&&String(data.error||'')==='Unauthorized'){
          const err=new Error('Apps Script routed the request to its GET endpoint - retrying.');
          err.retryable=true;
          throw err;
        }
        if(data.code === 401||/^Unauthorized:/i.test(String(data.error||''))){
          const more=attempt<TRANSPORT_RETRIES;
          if(more){
            try{window.parent.postMessage({type:'mss3d:need-token'},location.origin)}catch(e){}
          }else{
            try{window.parent.postMessage({type:'mss3d:session-expired'},location.origin)}catch(e){}
          }
          const err=new Error(more?'Authentication rejected - refreshing token and retrying.':'Session expired - reload the hub and sign in again.');
          err.retryable=more;
          err.authFailure=true;
          throw err;
        }
        if(!data.ok){
          const err=new Error(data.error || 'Request failed');
          /* BUILDING: the trigger has just been scheduled. BUSY: one is
             already running. Neither is a fault; both mean "come back". */
          err.queued=isQueuedText(data.error);
          err.retryable=err.queued||data.code>=500;
          throw err;
        }
        /* A complete JSON answer proves the transport is working, so earlier
           transport trouble should not still count against this call. Without
           this, `attempt` is a lifetime budget: four transient 404s spread
           across a long wait fail the load even with good responses between
           them. The queued branch below already spends nothing, by design;
           this closes the same gap for the successful ones. Weekly hit
           exactly this on 10 Sep, where its budget was two. */
        attempt=0;
        return data;
      }catch(e){
        clearTimeout(timer);
        lastError=e;

        /* Queued: poll on the long budget, and do NOT paint the status line
           red. The backend is working exactly as designed. A queued poll does
           not consume a transport attempt either - otherwise a slow build
           would exhaust the retry count and fail anyway. */
        if(e&&e.queued){
          if(queuedPolls>=QUEUE_POLLS)throw e;
          const wait=QUEUE_WAIT_MS[Math.min(queuedPolls,QUEUE_WAIT_MS.length-1)];
          queuedPolls++;attempt--;
          setStatus(`Preparing UA data — this finishes by itself (checking again in ${Math.round(wait/1000)}s)…`,false);
          await new Promise(resolve=>setTimeout(resolve,wait));
          continue;
        }

        const retryable=e?.retryable===true||e?.name==='AbortError'||e instanceof TypeError;
        if(!retryable||attempt>=TRANSPORT_RETRIES)throw e;
        setStatus(e?.authFailure?`UA authentication rejected — retrying automatically (${attempt}/${TRANSPORT_RETRIES})…`:`UA request interrupted — retrying automatically (${attempt}/${TRANSPORT_RETRIES})…`,true);
        await new Promise(resolve=>setTimeout(resolve,Math.min(10000,1500*Math.pow(2,attempt-1))));
      }
    }
    throw lastError||new Error('UA request failed');
  }
};

// Paste the deployed Google Apps Script Web App URL here.


const COLORS={blue:'#4d9fff',teal:'#00e5c3',pink:'#ec0a9b',line:'#a6b8d4',green:'#00c47a',amber:'#ffb800',coral:'#ff4d6d'};
const PIE=['#4d9fff','#00e5c3','#ec0a9b','#ff7a00','#ffb800','#78b84b','#7656d6','#19a6d8','#f06292','#a6b8d4'];
const SIDE_PIE={legend:'right',legendFont:12,legendPadding:8,radius:'99%',padding:{top:14,right:6,bottom:14,left:8}};
const charts={}; let DATA={}; let DATE_FILTER='w2',SINGLE_DATE='',RANGE_START='',RANGE_END='',GLOBAL_MAX_DATE=null;

/* ── How much history the first request asks for ──────────────────────────
   ua_router.gs has always been able to serve a PRE-TRIMMED window:

       { action:'datasets', preset:10 }  ->  ten complete Mon-Sun weeks,
                                             resolved server-side, ~1 MB

   and uaWarmCaches() builds and stores exactly that payload every morning.
   This report never sent `preset`, so uaWindowSpec_() returned null, Tier 0
   was skipped on every single load, and the response was the full history -
   which the router's own header measures at ~11 MB on this workbook. The
   warmed window payload was built daily and never read once.

   Ten weeks covers every option in the picker (2/4/6/8/10), so switching
   between presets stays a pure client-side filter with no second request.
   Single/Custom dates that reach further back trigger ONE explicit
   { full:1 } fetch, after which the report holds everything again.

   Set to null to restore the previous full-history-on-open behaviour. */
/* 22 weeks - 154 days - matching UA_STANDARD_WEEKS on the backend. Both
   sides move together or the preset is refused and the report falls back
   to asking for everything. */
const UA_WINDOW_PRESET=22;
let LOADED_WINDOW=null;      // { start, end } the payload in DATA covers
let FULL_RANGE=null;         // { start, end } the workbook actually spans
let FULL_LOADED=false;       // true once a { full:1 } payload has landed
Chart.defaults.color='#c0ccdf'; Chart.defaults.borderColor='rgba(255,255,255,.08)'; Chart.defaults.font.family='Segoe UI'; Chart.defaults.font.weight='500'; Chart.defaults.font.size=11;
Chart.defaults.plugins.legend.labels.font={family:'Segoe UI',size:12.5,weight:'400'};
Chart.defaults.plugins.legend.labels.padding=16;
Chart.defaults.plugins.title.font={family:'Segoe UI',size:12.5,weight:'400'};
const uaLegendAxisGap={
  id:'uaLegendAxisGap',
  beforeUpdate(chart){
    if(!chart.legend||chart.legend._uaAxisGapApplied)return;
    const fit=chart.legend.fit;
    chart.legend.fit=function(){fit.call(this);if(this.options.display!==false)this.height+=14;};
    chart.legend._uaAxisGapApplied=true;
  }
};
Chart.register(uaLegendAxisGap);
const $=id=>document.getElementById(id), num=v=>Number(v)||0, sum=(a,k)=>a.reduce((s,r)=>s+num(r[k]),0);
const money=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:Math.abs(v)>=100000?'compact':'standard',maximumFractionDigits:1}).format(v||0);
const tableMoney=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'standard',maximumFractionDigits:1}).format(v||0);
const moneyK=v=>{const n=Number(v||0);return(n<0?'-$':'$')+(Math.abs(n)/1000).toLocaleString('en-US',{maximumFractionDigits:1})+'K'};
const compact=v=>new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1}).format(v||0);
const pct=v=>`${(num(v)*(Math.abs(num(v))<=1?100:1)).toFixed(1)}%`;
/* One day for everyone, wherever they are. A sheet date comes as 2026-12-26T19:00:00.000Z (27 Dec, midnight in
   Pakistan, UTC+5 all year) or as plain 2026-12-27; both become the start of 27 Dec on the viewer's own clock. */
const dateVal=v=>{const t=/^\d{4}-\d{2}-\d{2}T.*Z$/.test(v)?Date.parse(v):NaN,day=isNaN(t)?v:new Date(t+5*3600000).toISOString().slice(0,10),d=new Date(/^\d{4}-\d{2}-\d{2}$/.test(day)?day+'T00:00:00':v);return isNaN(d)?null:d};
/* Pinned to en-US 12-hour rather than left to toLocaleTimeString()'s default,
   which follows the browser locale and prints 23:52:41 on a 24-hour machine.
   The three reports state the load time identically. */
const clockTime=d=>new Date(d).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true});
function rowDate(r){return dateVal(r.day||r.Date||r.date||r.Week||r.week)}
const MS_DAY=86400000, WEEK_SPAN_DAYS=6; /* set negative if a 'week' column stores the week END instead of start */
function rowDateInfo(r){const keys=['day','Date','date','Week','week'];for(const k of keys){if(r[k]!=null&&r[k]!==''){return{d:dateVal(r[k]),weekly:/^week$/i.test(k)}}}return{d:null,weekly:false}}
function rowSpan(info){const t=info.d.getTime();return info.weekly?(WEEK_SPAN_DAYS>=0?[t,t+WEEK_SPAN_DAYS*MS_DAY]:[t+WEEK_SPAN_DAYS*MS_DAY,t]):[t,t]}

/* Weeks run Monday to Sunday. weekEndSunday() returns the Sunday that closes the
   most recent COMPLETE week on or before d, so "last 2 weeks" is a whole
   Mon-Sun pair (e.g. 22 Jun - 5 Jul) rather than a rolling 14 days. Because the
   window lands exactly on week boundaries, a weekly row's 7-day span sits fully
   inside it instead of clipping a third week. */
function weekEndSunday(d){
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay());          // getDay(): 0=Sun, so Sunday stays put
  return x;
}
function weekWindow(weeks, anchor){
  const sun = weekEndSunday(anchor);
  const mon = new Date(sun); mon.setDate(mon.getDate() - (weeks * 7 - 1));
  return {
    start: new Date(mon.getFullYear(), mon.getMonth(), mon.getDate()).getTime(),
    end:   new Date(sun.getFullYear(), sun.getMonth(), sun.getDate(), 23, 59, 59, 999).getTime()
  };
}
/* A Mon-Sun week has not closed until its Sunday has finished, so the newest
   date the anchor may take is the last instant before today began. Clamping to
   now instead would let Sunday itself read as a completed week: weekEndSunday()
   returns Sunday unchanged (getDay() is 0), the window jumps a week forward,
   and the tables sit on a week the sheets have not filled in yet. */
function lastClosedInstant(){
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() - 1;
}
/* The dates the active filter actually covers, for the label beside the picker.
   The branching mirrors filterRows() so the two can never disagree - a window
   the user cannot see is what made the Sunday off-by-one so hard to spot. */
function activeRangeLabel(){
  const span = (a, b) => shortDate(a) + ' \u2013 ' + shortDate(b);
  if(DATE_FILTER === 'all') return 'All dates';
  if(DATE_FILTER === 'single') return SINGLE_DATE ? shortDate(SINGLE_DATE) : '';
  if(DATE_FILTER === 'custom'){
    if(!RANGE_START && !RANGE_END) return '';
    return span(RANGE_START || 'start', RANGE_END || 'today');
  }
  if(!GLOBAL_MAX_DATE) return '';
  const maxMs = new Date(GLOBAL_MAX_DATE).getTime();
  const m = /^w(\d+)$/.exec(DATE_FILTER);
  if(m){
    const w = weekWindow(Number(m[1]), new Date(maxMs));
    return span(new Date(w.start), new Date(w.end));
  }
  const days = Number(DATE_FILTER);
  if(!days) return '';
  return span(new Date(maxMs - (days - 1) * MS_DAY), new Date(maxMs));
}
function weekWindowLabel(){ return activeRangeLabel(); }
function filterRows(rows){if(DATE_FILTER==='all')return rows;const dated=rows.map(r=>({r,info:rowDateInfo(r)})).filter(x=>x.info.d);if(!dated.length)return rows;let winStart,winEnd;if(DATE_FILTER==='single'){if(!SINGLE_DATE)return rows;const s=new Date(SINGLE_DATE+'T00:00:00').getTime();winStart=s;winEnd=s+MS_DAY-1}else if(DATE_FILTER==='custom'){if(!RANGE_START&&!RANGE_END)return rows;winStart=RANGE_START?new Date(RANGE_START+'T00:00:00').getTime():-8.64e15;winEnd=RANGE_END?new Date(RANGE_END+'T23:59:59').getTime():8.64e15}else{const maxMs=GLOBAL_MAX_DATE?new Date(GLOBAL_MAX_DATE).getTime():Math.max(...dated.map(x=>x.info.d.getTime()));const wm=/^w(\d+)$/.exec(DATE_FILTER);if(wm){const w=weekWindow(Number(wm[1]),new Date(maxMs));winStart=w.start;winEnd=w.end}else{const days=Number(DATE_FILTER);winEnd=maxMs+MS_DAY-1;winStart=maxMs-(days-1)*MS_DAY}}return dated.filter(x=>{const[a,b]=rowSpan(x.info);return a<=winEnd&&b>=winStart}).map(x=>x.r)}
function activePeriodBounds(rows){
  const dated=(rows||[]).map(r=>rowDateInfo(r)).filter(x=>x.d);
  if(!dated.length||DATE_FILTER==='all')return null;
  const maxMs=GLOBAL_MAX_DATE?new Date(GLOBAL_MAX_DATE).getTime():Math.max(...dated.map(x=>x.d.getTime()));
  if(DATE_FILTER==='single'){
    if(!SINGLE_DATE)return null;
    const start=new Date(SINGLE_DATE+'T00:00:00').getTime();return{start,end:start+MS_DAY-1};
  }
  if(DATE_FILTER==='custom'){
    if(!RANGE_START||!RANGE_END)return null;
    return{start:new Date(RANGE_START+'T00:00:00').getTime(),end:new Date(RANGE_END+'T23:59:59').getTime()};
  }
  const wm=/^w(\d+)$/.exec(DATE_FILTER);
  if(wm)return weekWindow(Number(wm[1]),new Date(maxMs));
  const days=Math.max(1,Number(DATE_FILTER)||1);
  return{start:maxMs-(days-1)*MS_DAY,end:maxMs+MS_DAY-1};
}
function previousPeriodRows(rows){
  const bounds=activePeriodBounds(rows);if(!bounds)return[];
  const duration=bounds.end-bounds.start+1,prevEnd=bounds.start-1,prevStart=prevEnd-duration+1;
  return (rows||[]).filter(r=>{const info=rowDateInfo(r);if(!info.d)return false;const[a,b]=rowSpan(info);return a<=prevEnd&&b>=prevStart});
}
/* Whole weeks for the dates on screen. A custom range rarely ends on a Sunday:
   only the Mon-Sun weeks that lie completely inside it count, so 14 weeks and
   3 days is 14 weeks. A single date stands for the week it falls in. */
function wholeWeekBounds(){
  if(DATE_FILTER==='single'){
    if(!SINGLE_DATE)return null;
    const mon=weekStart(new Date(SINGLE_DATE+'T00:00:00')),sun=addDays(mon,6);
    return{start:mon,end:sun};
  }
  if(DATE_FILTER==='custom'){
    if(!RANGE_START||!RANGE_END)return null;
    const from=new Date(RANGE_START+'T00:00:00'),mon=weekStart(from);
    return{start:mon<from?addDays(mon,7):mon,end:weekEndSunday(new Date(RANGE_END+'T00:00:00'))};
  }
  const m=/^w(\d+)$/.exec(DATE_FILTER);
  if(!m||!GLOBAL_MAX_DATE)return null;
  const w=weekWindow(Number(m[1]),new Date(GLOBAL_MAX_DATE));
  return{start:new Date(w.start),end:weekEndSunday(new Date(w.end))};
}
function addDays(d,n){return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n)}
/** The Mondays of those weeks, oldest first, as yyyy-mm-dd. */
function wholeWeeks(){
  const b=wholeWeekBounds(),out=[];
  if(b)for(let d=b.start;d<b.end;d=addDays(d,7))out.push(localISO(d));
  return out;
}
/* Every week the dates touch, even by one day: 7-21 Dec is three weeks, the last
   one 21-27 Dec. filterRows() counts the same weeks in a campaign's own row, so
   the weeks under a campaign add up to it. */
function touchedWeeks(){
  if(DATE_FILTER!=='custom'||!RANGE_START||!RANGE_END)return wholeWeeks();
  const out=[],end=new Date(RANGE_END+'T00:00:00');
  for(let d=weekStart(new Date(RANGE_START+'T00:00:00'));d<=end;d=addDays(d,7))out.push(localISO(d));
  return out;
}
function rowWeek(r){const d=dateVal(weekValue(r));return d?localISO(weekStart(d)):''}
/* Select the requested number of newest cohort-week buckets. */
function latestCohortWeeks(rows,count){
  const dated=rows.map(r=>({r,d:dateVal(weekValue(r))})).filter(x=>x.d);
  if(!dated.length)return rows;
  const latestKeys=[...new Set(dated.map(x=>localISO(x.d)))].sort().slice(-Math.max(1,count||6));
  const keep=new Set(latestKeys);
  return dated.filter(x=>keep.has(localISO(x.d))).map(x=>x.r);
}
function localISO(d){const y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0');return `${y}-${m}-${day}`}
/* DATE_FILTER, SINGLE_DATE and RANGE_* are what the charts are drawn from. DRAFT
   is what the picker shows. They only meet on Apply: writing the picker straight
   into the filter labelled the page with dates nobody had applied. */
const DRAFT={mode:'w2',single:'',start:'',end:'',touched:false};
let DATE_MIN='',DATE_MAX='';
function syncDateControls(){const label=activeRangeLabel();document.querySelectorAll('.date-controls').forEach(box=>{box.classList.toggle('single',DRAFT.mode==='single');box.classList.toggle('custom',DRAFT.mode==='custom');box.querySelector('select').value=DRAFT.mode;box.querySelector('.single-date').value=DRAFT.single;box.querySelector('.range-start').value=DRAFT.start;box.querySelector('.range-end').value=DRAFT.end;box.querySelectorAll('input[type="date"]').forEach(input=>{input.min=DATE_MIN;input.max=DATE_MAX});const span=box.querySelector('.date-span');if(span)span.textContent=label})}
let APPLY_SEQ=0;
/** Makes a filter the one on screen, or leaves everything as it was. */
async function applyDates(next){
  const seq=++APPLY_SEQ,before=[DATE_FILTER,SINGLE_DATE,RANGE_START,RANGE_END];
  setStatus('Applying filter\u2026');
  [DATE_FILTER,SINGLE_DATE,RANGE_START,RANGE_END]=[next.mode,next.single||SINGLE_DATE,next.start||RANGE_START,next.end||RANGE_END];
  const need=filterNeedsFrom();
  if(needsHistory(need)){
    /* the charts keep the old dates until the older rows are here */
    const wanted=[DATE_FILTER,SINGLE_DATE,RANGE_START,RANGE_END];
    [DATE_FILTER,SINGLE_DATE,RANGE_START,RANGE_END]=before;
    $('loader').classList.add('show');
    const ok=await ensureHistory(need);
    if(seq!==APPLY_SEQ)return;
    $('loader').classList.remove('show');
    if(!ok)return;
    [DATE_FILTER,SINGLE_DATE,RANGE_START,RANGE_END]=wanted;
  }
  syncDateControls();
  withFilterLoader(()=>{render();setStatus('Loaded')});
}

/* A "last N weeks" window is anchored on the newest date in the data. If any
   tab carries a forward-looking date - a planned week, a projection row - that
   anchor lands in the future and every window comes back empty. The anchor is
   therefore clamped to the last closed day; this logs each dataset's span so a
   stray future date is easy to spot. */
function logDateSpans(){
  try{
    const rows=[];
    Object.keys(DATA).forEach(k=>{
      const ds=DATA[k]; if(!ds||!ds.rows||!ds.rows.length)return;
      // Reported as covered dates, not row labels, so a weekly dataset reads
      // as the Sunday it runs to - the same basis the week anchor uses.
      const b=dataSpanBounds(ds.rows);
      if(b.max===null)return;
      rows.push({dataset:k, rows:ds.rows.length,
                 first:localISO(new Date(b.min)), last:localISO(new Date(b.max)),
                 future:b.max>Date.now()?'YES':''});
    });
    console.log('[UA] date span per dataset (anchor for week windows = '+
      (GLOBAL_MAX_DATE?localISO(GLOBAL_MAX_DATE):'none')+')');
    console.table(rows);
    const strays=rows.filter(r=>r.future);
    if(strays.length) console.warn('[UA] future-dated rows in: '+strays.map(r=>r.dataset).join(', ')+
      ' - the week anchor has been clamped to today.');
  }catch(e){}
}
/* The span of dates the loaded data actually covers, measured by the END of
   each row's period - a weekly row dated Mon 20 Jul covers through Sun 26 Jul.
   Used for the date-picker bounds and the console diagnostic. It no longer
   decides the week window; see GLOBAL_MAX_DATE below. */
function dataSpanBounds(rows){
  let min=null, max=null;
  rows.forEach(r=>{
    const info=rowDateInfo(r); if(!info.d)return;
    const [a,b]=rowSpan(info);
    if(min===null||a<min)min=a;
    if(max===null||b>max)max=b;
  });
  return {min, max};
}
/* Re-filtering is synchronous, so the browser never gets a chance to paint
   between showing the overlay and finishing the work - flipping it on and off
   in one tick displays nothing at all. Yield two frames so the spinner is
   actually drawn, and hold it briefly afterwards so a fast filter still reads
   as "something happened" instead of looking like a dead control. */
/**
 * Guarantees DATA covers everything back to `needIso` before a render.
 *
 * Presets never reach outside the loaded window, so this is a no-op for them.
 * A Single/Custom date that predates it costs ONE explicit full-history
 * request - the same payload the report used to fetch on every open, now paid
 * only by the person who actually asked for old dates, and only once.
 *
 * Returns true when the render may proceed.
 */
function needsHistory(needIso){
  return !(FULL_LOADED||!needIso||!LOADED_WINDOW||!LOADED_WINDOW.start||String(needIso)>=String(LOADED_WINDOW.start));
}
async function ensureHistory(needIso){
  if(!needsHistory(needIso))return true;
  setStatus('Loading full history for these dates…');
  try{
    const j=await API.call('datasets',{full:1});
    DATA=j.datasets||DATA;
    LOADED_WINDOW=j.window||LOADED_WINDOW;
    FULL_RANGE=j.fullRange||FULL_RANGE;
    FULL_LOADED=true;
    return true;
  }catch(e){
    setStatus('Could not load history that far back: '+(e.message||String(e)),true);
    return false;
  }
}

/** The earliest date the active filter needs, as yyyy-mm-dd. */
function filterNeedsFrom(){
  if(DATE_FILTER==='single')return SINGLE_DATE||'';
  if(DATE_FILTER==='custom')return RANGE_START||'';
  const wm=/^w(\d+)$/.exec(DATE_FILTER);
  if(wm&&GLOBAL_MAX_DATE){
    return localISO(new Date(weekWindow(Number(wm[1]),new Date(GLOBAL_MAX_DATE)).start));
  }
  return '';
}

function withFilterLoader(run){
  const el=document.getElementById('loader');
  if(!el) return run();
  el.classList.add('show');
  const started=Date.now();
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    try{ run(); }
    finally{ setTimeout(()=>el.classList.remove('show'), Math.max(0,300-(Date.now()-started))); }
  }));
}
function initDateFilters(){const allRows=Object.values(DATA).flatMap(ds=>ds?.rows||[]),bounds=dataSpanBounds(allRows);
/* The date inputs must offer the whole workbook, not just the ten weeks
   currently in memory - otherwise the window optimisation would quietly take
   away the user's ability to ASK for older dates, and ensureHistory() would
   never get the chance to fetch them. */
const min=(FULL_RANGE&&FULL_RANGE.start)||(bounds.min!==null?localISO(new Date(bounds.min)):''),
      max=(FULL_RANGE&&FULL_RANGE.end)||(bounds.max!==null?localISO(new Date(bounds.max)):'');/* "Last 2 weeks" is a calendar question, not a data question: on Mon 27 Jul it
   means 13-26 Jul, whatever the sheet happens to contain. Anchoring on the
   newest row instead made the window slide backwards whenever a tab fell
   behind - a stale sheet quietly redefined "last 2 weeks" as an older pair and
   looked like a working report. Now the window is fixed by today, so a tab
   that has not been updated shows up as a missing week rather than hiding
   itself. lastClosedInstant() keeps the in-progress week out. */
GLOBAL_MAX_DATE=new Date(lastClosedInstant());
logDateSpans();
DATE_MIN=min;DATE_MAX=max;
/* Seed Custom date with the window that is ON SCREEN, not with the workbook's
   first row. min/max are the workbook span and stay on the inputs as min= and
   max= below, so nothing older becomes unaskable - but as a PREFILL the span
   was wrong twice over: the picker opened on a date from the first year of the
   sheet, unrelated to anything the user was looking at, and pressing Apply
   without touching it asked for the entire history - the slowest request this
   report can make, and the one it made by default. */
/* This runs twice on most opens: once for the browser's saved copy, once for
   the server's rows. Until somebody picks a date the prefill follows the data,
   and the pickers' limits always do (syncDateControls): they used to keep the
   saved copy's last date, so newer days could not be chosen until a reload. */
if(!DRAFT.touched){
  const w=weekWindow(2,new Date(lastClosedInstant())),
        wStart=localISO(new Date(w.start)),wEnd=localISO(new Date(w.end));
  DRAFT.single=max;
  DRAFT.end=(max&&wEnd>max)?max:wEnd;
  /* Clamped, so a sheet starting after the window cannot prefill a From date
     with no rows behind it, nor one that stopped before it a From after To. */
  DRAFT.start=(min&&wStart<min)?min:wStart;
  if(DRAFT.start>DRAFT.end)DRAFT.start=DRAFT.end;
}
document.querySelectorAll('[data-date-range]').forEach(el=>{
  const box=document.createElement('div');
  box.className='date-controls';
  box.innerHTML='<span class="date-span" title="Dates covered by the current filter"></span><select class="date"><option value="w2">Last 2 weeks</option><option value="w4">Last 4 weeks</option><option value="w6">Last 6 weeks</option><option value="w8">Last 8 weeks</option><option value="w10">Last 10 weeks</option><option value="single">Single date</option><option value="custom">Custom date</option></select><input class="single-date" type="date"><input class="range-date range-start" type="date" title="From date"><input class="range-date range-end" type="date" title="To date"><button type="button" class="date-confirm">Apply</button>';
  const select=box.querySelector('select');
  const single=box.querySelector('.single-date'),start=box.querySelector('.range-start'),
    end=box.querySelector('.range-end'),confirm=box.querySelector('.date-confirm');
  select.onchange=()=>{
    DRAFT.mode=select.value;
    syncDateControls();
    if(DRAFT.mode!=='single'&&DRAFT.mode!=='custom')applyDates({mode:DRAFT.mode});
  };
  single.onchange=()=>{DRAFT.single=single.value;DRAFT.touched=true};
  start.onchange=()=>{DRAFT.start=start.value;DRAFT.touched=true};
  end.onchange=()=>{DRAFT.end=end.value;DRAFT.touched=true};
  confirm.onclick=()=>{
    const one=DRAFT.mode==='single',range=one?checkDates(single.value,single.value,DATE_MIN,DATE_MAX):checkDates(start.value,end.value,DATE_MIN,DATE_MAX);
    if(range.error){setStatus(range.error,true);return}
    DRAFT.touched=true;
    if(one)DRAFT.single=range.from;else{DRAFT.start=range.from;DRAFT.end=range.to}
    applyDates(one?{mode:'single',single:range.from}:{mode:'custom',start:range.from,end:range.to});
  };
  el.replaceWith(box);
});
syncDateControls();
}
/* Reads a themed colour so charts stay legible in both light and dark mode. */
function cssVar(name,fallback){
  try{const v=getComputedStyle(document.body).getPropertyValue(name).trim();return v||fallback}
  catch(e){return fallback}
}
/* Draws each slice's share on the slice itself. Slices under 3%, or too narrow
   to fit the text, are skipped - the legend already carries their number. */
const uaPiePercentLabels={
  id:'uaPiePercentLabels',
  afterDatasetsDraw(chart){
    const type=chart.config&&chart.config.type;
    if(type!=='pie'&&type!=='doughnut')return;
    const ctx=chart.ctx,ds=chart.data.datasets[0],vals=(ds&&ds.data)||[];
    const total=vals.reduce((s,v)=>s+(Number(v)||0),0);
    if(total<=0)return;
    chart.getDatasetMeta(0).data.forEach((arc,i)=>{
      const share=(Number(vals[i])||0)/total*100;
      if(share<3)return;
      const text=share.toFixed(1)+'%';
      ctx.save();
      ctx.font='500 14px Segoe UI,system-ui,sans-serif';
      const w=ctx.measureText(text).width;
      if((arc.endAngle-arc.startAngle)*arc.outerRadius<w+10){ctx.restore();return}
      const ang=(arc.startAngle+arc.endAngle)/2;
      const r=arc.innerRadius+(arc.outerRadius-arc.innerRadius)*0.62;
      const x=arc.x+Math.cos(ang)*r,y=arc.y+Math.sin(ang)*r;
      ctx.textAlign='center';ctx.textBaseline='middle';
      /* Plain black on the slice: the palette is light enough to read against
         in both themes, and the pill that used to sit behind it read as a
         smudge on thin slices. */
      ctx.fillStyle='#000';
      ctx.fillText(text,x,y);
      ctx.restore();
    });
  }
};
function appIs(row,platform){const s=String(row.app||'').toLowerCase();return platform==='ios'?/(ios|iphone|apple)/.test(s):/(and|android)/.test(s)}
function destroy(id){if(charts[id]) charts[id].destroy()}
function grouped(rows,key,limit){const m=new Map;rows.forEach(r=>{const label=String(r[key]??'Unknown');const x=m.get(label)||{label,cost:0,revenue:0,installs:0};x.cost+=num(r.cost??r.network_cost);x.revenue+=num(r.all_revenue??r.revenue);x.installs+=num(r.installs);m.set(label,x)});return [...m.values()].sort((a,b)=>(dateVal(a.label)||0)-(dateVal(b.label)||0)).slice(-(limit||999))}
function combo(id,items){destroy(id);const el=$(id);if(!el)return;const roiValues=items.map(x=>x.roi??(x.cost?x.revenue/x.cost:0)).filter(v=>Number.isFinite(v)&&v>0),roiMax=roiValues.length?Math.ceil((Math.max(...roiValues)+.02)*10)/10:1;const moneyValues=items.flatMap(x=>[x.revenue,x.cost,x.profit??(x.revenue-x.cost)]).filter(Number.isFinite),moneyMax=Math.max(0,...moneyValues),moneyMin=Math.min(0,...moneyValues),moneyStep=Math.max(1,Math.pow(10,Math.floor(Math.log10(Math.max(1,moneyMax)))-1)*5),yMax=Math.ceil(moneyMax/moneyStep)*moneyStep,yMin=Math.floor(moneyMin/moneyStep)*moneyStep,belowZero=yMin<0&&yMax>0?(-yMin)/(yMax-yMin):0,roiMin=belowZero?-roiMax*belowZero/(1-belowZero):0;charts[id]=new Chart(el,{data:{labels:items.map(x=>shortDate(x.label)),datasets:[{type:'bar',label:'Revenue',data:items.map(x=>x.revenue),backgroundColor:COLORS.blue},{type:'bar',label:'Cost',data:items.map(x=>x.cost),backgroundColor:COLORS.teal},{type:'bar',label:'Profit',data:items.map(x=>x.profit??(x.revenue-x.cost)),backgroundColor:COLORS.pink},{type:'line',label:'ROI',data:roiValues.length?items.map(x=>x.roi??(x.cost?x.revenue/x.cost:0)):[],borderColor:COLORS.line,backgroundColor:COLORS.line,yAxisID:'roi',tension:.15,pointRadius:3}]},options:{maintainAspectRatio:false,interaction:{mode:'index',intersect:false},animation:{duration:450},plugins:{legend:{position:'top',align:'start'},tooltip:{callbacks:{label:c=>{const name=c.dataset.label||'';return name+': '+(name==='ROI'?Number(c.raw).toFixed(2)+'x':'$'+Number(c.raw).toLocaleString('en-US',{maximumFractionDigits:2}))}}}},scales:{x:{ticks:{autoSkip:true,maxTicksLimit:14,maxRotation:0}},y:{min:yMin,max:yMax,ticks:{callback:v=>compact(v)}},roi:{position:'right',min:roiMin,max:roiMax,grid:{drawOnChartArea:false},ticks:{callback:v=>(Math.abs(v)<.000001?0:v).toFixed(2)+'x'}}}}})}
/* Chart.js draws each legend entry as one run of text, so a percentage can only
   ever trail the label and the column wanders with label length. The legend is
   therefore HTML: a grid pins the number, swatch, name and percentage to their
   own columns, so the percentages line up no matter how long the names run. */
/* Puts .piebox and its legend side by side in a flex row. The legend is a
   SIBLING of .piebox, never a child: Chart.js sizes the canvas from its parent,
   so a legend inside that parent feeds its own height back into the canvas and
   the chart resizes forever. The row is built before the chart so the canvas is
   never moved in the DOM after it has been drawn. */
function ensurePieRow(id){
  const canvas=$(id); if(!canvas) return null;
  const box=canvas.parentElement; if(!box) return null;
  let row=box.parentElement;
  if(!row||!row.classList.contains('pie-row')){
    row=document.createElement('div'); row.className='pie-row';
    box.insertAdjacentElement('beforebegin',row); row.appendChild(box);
  }
  let el=row.querySelector(':scope > .pie-legend');
  if(!el){ el=document.createElement('div'); el.className='pie-legend'; row.appendChild(el); }
  return el;
}
/* Card headings shipped with the window baked into the text ("Last 6 Weeks"),
   so they kept claiming six weeks whatever the picker said. The first pass
   stores the part before the separator, and every render re-derives the rest
   from the active filter. */
function filterName(){
  if(DATE_FILTER==='all') return 'All dates';
  if(DATE_FILTER==='single') return 'Single date';
  if(DATE_FILTER==='custom') return 'Custom range';
  const m=/^w(\d+)$/.exec(DATE_FILTER);
  if(m) return 'Last '+m[1]+' Week'+(m[1]==='1'?'':'s');
  return Number(DATE_FILTER)?('Last '+DATE_FILTER+' Days'):'';
}
function syncCardTitles(){
  const name=filterName(), span=activeRangeLabel();
  document.querySelectorAll('h2').forEach(h=>{
    let base=h.dataset.titleBase;
    if(base===undefined){
      base=h.textContent.split('·')[0].trim();
      const legacyDxd=!!h.closest('#legacy')&&/DxD$/.test(base);
      if(!/^Cost & Revenue/.test(base)&&!legacyDxd) return;   // leave every other heading alone
      h.dataset.titleBase=base;
    }
    h.textContent=base+(name?' · '+name:'')+(span&&span!==name?' · '+span:'');
  });
}
/* Share charts are donuts now: the legend sits under the ring as
   "name [share%]" with the chip in the slice colour (src/shared/donut.js). */
function renderPieLegend(id,chart){
  const el=ensurePieRow(id); if(!el) return;
  const ds=chart.data.datasets[0]||{data:[]};
  const cols=Array.isArray(ds.backgroundColor)?ds.backgroundColor:[ds.backgroundColor];
  if(window.__donut){
    el.classList.add('dl'); el.classList.remove('two-col');
    el.parentElement.classList.add('donut-row');
    el.innerHTML=window.__donut.donutLegendHTML(chart.data.labels||[],ds.data||[],cols);
    return;
  }
  renderPieLegendList(el,chart);
}
/* the older numbered list, kept as the fallback if the donut module is absent */
function renderPieLegendList(el,chart){
  const ds=chart.data.datasets[0]||{data:[]}, vals=ds.data||[];
  const total=vals.reduce((s,v)=>s+(Number(v)||0),0);
  const cols=Array.isArray(ds.backgroundColor)?ds.backgroundColor:[ds.backgroundColor];
  const names=chart.data.labels||[];
  /* Beside the chart the legend column is narrow, so stay single-column until
     the list is long enough that one column would overrun the chart height. */
  el.classList.toggle('two-col',names.length>20);
  const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
  el.innerHTML=names.map((label,i)=>{
    const share=total?(Number(vals[i])||0)/total*100:0;
    return '<div class="pl-row" title="'+esc(label)+' - '+share.toFixed(1)+'%">'
      +'<span class="pl-n">'+(i+1)+'</span>'
      +'<span class="pl-sw" style="background:'+cols[i%cols.length]+'"></span>'
      +'<span class="pl-lb">'+esc(label)+'</span>'
      +'<span class="pl-pc">'+share.toFixed(1)+'%</span></div>';
  }).join('');
}
/* What the number in the middle of a donut is a total of. */
function donutCaption(title){
  const t=String(title||'');
  if(/IAP|In-App/i.test(t)&&!/IAA/i.test(t)) return 'Total IAP revenue';
  if(/Ad Revenue Share/i.test(t)) return 'Total ad revenue';
  if(/Spend/i.test(t)) return 'Total spend';
  return 'Total revenue';
}
/* Share charts are donuts: a ring with gaps between slices, the total in the
   hole (src/shared/donut.js) and the legend underneath. Shares live in the
   legend chips, so nothing is printed on the slices any more. */
function pie(id,labels,values,title,opts){opts=opts||{};destroy(id);if(!$(id))return;ensurePieRow(id);charts[id]=new Chart($(id),{type:'doughnut',data:{labels,datasets:[{data:values,backgroundColor:PIE,borderWidth:0,spacing:3,borderRadius:5,hoverOffset:6,radius:'94%',cutout:'66%'}]},options:{maintainAspectRatio:false,layout:{padding:{top:8,right:8,bottom:8,left:8}},animation:{duration:500},plugins:{donutCenter:{label:donutCaption(title)},legend:{display:false},tooltip:{enabled:true,displayColors:true,callbacks:{label:ctx=>{const values=ctx.dataset.data,total=values.reduce((s,v)=>s+(Number(v)||0),0),value=Number(ctx.raw)||0,percentage=total?value/total*100:0;return ` ${percentage.toFixed(2)}%`}}},title:{display:false}}}});renderPieLegend(id,charts[id])}
function shortDate(v){const d=dateVal(v);return d?d.toLocaleDateString('en-US',{day:'numeric'})+' '+d.toLocaleDateString('en-US',{month:'short'}):String(v)}
function channelAgg(rows,valueKey='cost'){const m={};rows.forEach(r=>{const k=r.channel||'Unknown';m[k]=(m[k]||0)+num(r[valueKey])});return Object.entries(m).sort((a,b)=>b[1]-a[1])}
/* The legend displays one decimal place. Drop entries whose dynamic share
   would round to 0.0%, rather than merely checking whether their raw value is
   positive. Recalculated on every render/date/channel filter change. */
function visibleShareEntries(entries,valueAt){
  valueAt=valueAt||((x)=>x[1]);
  const total=entries.reduce((s,x)=>s+Math.max(0,num(valueAt(x))),0);
  return total?entries.filter(x=>Math.max(0,num(valueAt(x)))/total*100>=0.05):[];
}
function rankScales(rows,cols){const out={};cols.forEach(c=>{out[c]=[...new Set(rows.map(r=>Number(r[c])).filter(Number.isFinite))].sort((a,b)=>a-b)});return out}
function rankShade(value,values,rgb){const v=Number(value);if(!Number.isFinite(v)||!values?.length)return'';const rank=values.indexOf(v),t=values.length>1?rank/(values.length-1):1;return`background:rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(0.36-0.20*t).toFixed(3)})`}
function table(target,rows,columns){const el=$(target);if(!el)return;if(!rows.length){el.innerHTML='<div class="empty">No rows returned for this dataset</div>';return}const cols=columns||Object.keys(rows[0]),numericList=cols.filter(c=>rows.some(r=>typeof r[c]==='number')),numericCols=new Set(numericList),ranks=rankScales(rows,numericList);el.innerHTML='<table><thead><tr>'+cols.map(c=>`<th class="${numericCols.has(c)?'num':''}">${label(c)}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+cols.map(c=>`<td class="${numericCols.has(c)?'num ':''}" style="${numericCols.has(c)?rankShade(r[c],ranks[c],colHue(c,target)):''}">${formatCell(c,r[c])}</td>`).join('')+'</tr>').join('')+'</tbody></table>'}
/* Title-casing turns 'ecpm' into 'Ecpm'. Only acronyms that would read wrong
   are overridden; every other header keeps the existing behaviour. */
const LABEL_OVERRIDES={ecpm:'eCPM'};
function label(s){const k=String(s).toLowerCase();if(LABEL_OVERRIDES[k])return LABEL_OVERRIDES[k];return String(s).replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase())}
function heat(c){c=String(c);if(/cost|spend/.test(c))return'heat-blue';if(/install/.test(c))return'heat-teal';if(/ad_revenue/.test(c))return'heat-pink';if(/^revenue|all_revenue|iap/.test(c))return'heat-amber';if(/roi|roas/.test(c))return'heat-green';return''}
function formatCell(k,v){if(v==null||v==='')return'-';const key=String(k).toLowerCase();if(typeof v!=='number'){if(/week|date|day/.test(key)&&dateVal(v))return shortDate(v);return String(v)}if(key==='roi')return v.toFixed(2);if(key==='cpi'||key==='ecpi'||key==='ecpm'||/cost|revenue|spend/.test(key))return tableMoney(v);if(/roas|retention|share|rate/.test(key))return (v*100).toFixed(1)+'%';return new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(v)}
function field(row,name){const wanted=name.toLowerCase().replace(/[^a-z0-9]/g,'');const key=Object.keys(row||{}).find(k=>k.toLowerCase().replace(/[^a-z0-9]/g,'')===wanted);return key==null?null:row[key]}
function firstField(row,names){for(const name of names){const value=field(row,name);if(value!==null&&value!=='')return value}return 0}
function analysisRoi(platform){const rows=filterRows(DATA.rev_cost_analysis?.rows||[]);let revenueGroups,costGroups;if(platform==='android'){revenueGroups=[['And_Revenue','And_Reveue']];costGroups=[['And_Cost']]}else if(platform==='ios'){revenueGroups=[['IOS_Revenue','IOS_Reveue']];costGroups=[['IOS_Cost']]}else{revenueGroups=[['And_Revenue','And_Reveue'],['IOS_Revenue','IOS_Reveue']];costGroups=[['And_Cost'],['IOS_Cost']]}const revenue=rows.reduce((s,r)=>s+revenueGroups.reduce((x,names)=>x+num(firstField(r,names)),0),0),cost=rows.reduce((s,r)=>s+costGroups.reduce((x,names)=>x+num(firstField(r,names)),0),0);return cost?revenue/cost:0}
/* 'overall' means both platforms merged, not "not android" - without this the
   isAndroid test below silently read the IOS_ columns for the combined tiles. */
function analysisItems(platform,period){if(platform!=='android'&&platform!=='ios')return combinedAnalysis(period);const rows=filterRows(DATA.rev_cost_analysis?.rows||[]),isAndroid=platform==='android',revenueNames=isAndroid?['And_Revenue','And_Reveue']:['IOS_Revenue','IOS_Reveue'],costNames=isAndroid?['And_Cost']:['IOS_Cost'],profitNames=isAndroid?['And_Profit']:['IOS_Profit'],roiNames=isAndroid?['And_ROI','AND_ROI']:['IOS_ROI'];const raw=rows.map(r=>({label:period==='weekly'?(field(r,'Weeks')||field(r,'Week')||field(r,'Date')):(field(r,'Date')||field(r,'day')),revenue:num(firstField(r,revenueNames)),cost:num(firstField(r,costNames)),profit:num(firstField(r,profitNames)),roi:num(firstField(r,roiNames))})).filter(x=>x.label!=null&&x.label!==''&&(x.revenue||x.cost||x.profit||x.roi));/* No fixed tail: the rows arrive already trimmed by the date filter, and a
   hard slice here silently capped a 4- or 10-week window at 14 days / 6 weeks
   regardless of what the picker said. */
if(period!=='weekly')return raw.sort((a,b)=>(dateVal(a.label)||0)-(dateVal(b.label)||0));const groups=new Map;raw.forEach(x=>{const key=String(x.label),g=groups.get(key)||{label:x.label,revenue:0,cost:0,profit:0,roiWeighted:0,roiWeight:0};g.revenue+=x.revenue;g.cost+=x.cost;g.profit+=x.profit;g.roiWeighted+=x.roi*x.cost;g.roiWeight+=x.cost;groups.set(key,g)});return [...groups.values()].map(g=>({label:g.label,revenue:g.revenue,cost:g.cost,profit:g.profit,roi:g.roiWeight?g.roiWeighted/g.roiWeight:(g.cost?g.revenue/g.cost:0)})).filter(x=>x.revenue||x.cost||x.profit||x.roi).sort((a,b)=>(dateVal(a.label)||0)-(dateVal(b.label)||0))}
/* ONE source, no fallback. Every tile here reads rev&cost analysis - the same
   rows the WxW/DxD charts directly beneath them use, and what the ROI tile has
   always used, so a card can never contradict the chart under it.

   There is deliberately no second source. Revenue and Profit used to fall back
   to sums of 'Networks overview', which carries zero-cost buckets ('Untrusted
   Devices', 'Organic') and put $10.7M on the Android revenue tile against
   $145K of spend. Falling back to that on a window rev&cost analysis does not
   cover would silently bring those numbers back, and a wrong number that looks
   plausible is worse than a blank one. A window with no analysis rows shows a
   dash instead. */
function setKpis(prefix,platform){
  const dash=()=>['Spend','Revenue','Profit','Roi'].forEach(k=>{
    const el=$(prefix+k);
    if(el){ el.textContent='—'; el.classList.remove('neg'); }
  });
  const items=analysisItems(platform,'daily');
  if(!items.length) return dash();
  const cost=items.reduce((s,x)=>s+x.cost,0),
        revenue=items.reduce((s,x)=>s+x.revenue,0),
        profit=items.reduce((s,x)=>s+(x.profit||(x.revenue-x.cost)),0);
  if(!cost&&!revenue) return dash();
  const roi=analysisRoi(platform)||(cost?revenue/cost:0);
  $(prefix+'Spend').textContent=money(cost);
  $(prefix+'Roi').textContent=roi?roi.toFixed(2):'—';
  setMoneyKpi(prefix+'Revenue',revenue);
  setMoneyKpi(prefix+'Profit',profit,moneyK);
  const dates=items.map(x=>x.label);
  setKpiSpark(prefix+'Spend',items.map(x=>x.cost),dates);
  setKpiSpark(prefix+'Revenue',items.map(x=>x.revenue),dates);
  setKpiSpark(prefix+'Profit',items.map(x=>x.profit||(x.revenue-x.cost)),dates);
  setKpiSpark(prefix+'Roi',items.map(x=>x.roi||(x.cost?x.revenue/x.cost:null)),dates);
}
/* Give the shared KPI treatment the real daily values behind each tile. */
function setKpiSpark(id,values,dates){
  const card=$(id)?.closest('.kpi');if(!card)return;
  const pairs=(values||[]).map((v,i)=>({v:Number(v),d:(dates||[])[i]})).filter(x=>Number.isFinite(x.v));
  if(pairs.length<2){card.removeAttribute('data-spark');card.removeAttribute('data-spark-dates');return}
  card.setAttribute('data-spark',pairs.map(x=>+x.v.toPrecision(8)).join(','));
  card.setAttribute('data-spark-dates',pairs.map(x=>x.d||'').join(','));
}
function analysisTotalsFromRows(rows,platform){
  const isAndroid=platform==='android',isIos=platform==='ios';
  const revenueNames=isAndroid?['And_Revenue','And_Reveue']:isIos?['IOS_Revenue','IOS_Reveue']:null;
  const costNames=isAndroid?['And_Cost']:isIos?['IOS_Cost']:null;
  const profitNames=isAndroid?['And_Profit']:isIos?['IOS_Profit']:null;
  const read=(r,names)=>names.reduce((s,n)=>s+num(firstField(r,[n])),0);
  let cost=0,revenue=0,profit=0;
  (rows||[]).forEach(r=>{
    if(revenueNames){revenue+=read(r,revenueNames);cost+=read(r,costNames);profit+=read(r,profitNames)}
    else{
      revenue+=read(r,['And_Revenue','And_Reveue'])+read(r,['IOS_Revenue','IOS_Reveue']);
      cost+=read(r,['And_Cost'])+read(r,['IOS_Cost']);
      profit+=read(r,['And_Profit'])+read(r,['IOS_Profit']);
    }
  });
  return{cost,revenue,profit,roi:cost?revenue/cost:0};
}
function previousKpiValue(id,value){
  if(/(roi|roas)$/i.test(id))return value.toFixed(2);   /* at the end only: "andROId" contains it too */
  if(/install/i.test(id))return compact(value);
  if(/spend|cost|revenue|profit/i.test(id))return money(value);
  return new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(value);
}
function setKpiDelta(id,current,previous,higherIsBetter=true){
  const value=$(id),card=value?.closest('.kpi');if(!card)return;
  let detail=card.querySelector('.d');if(!detail){detail=document.createElement('div');detail.className='d';card.appendChild(detail)}
  detail.classList.remove('delta-up','delta-down','delta-flat');
  if(!Number.isFinite(current)||!Number.isFinite(previous)||previous===0){
    detail.textContent='No prior-period baseline';detail.classList.add('delta-flat');return;
  }
  const change=(current-previous)/Math.abs(previous),up=change>0,flat=Math.abs(change)<0.0005;
  detail.textContent=(flat?'• ':up?'▲ ':'▼ ')+Math.abs(change*100).toFixed(1)+'% vs '+previousKpiValue(id,previous);
  detail.classList.add(flat?'delta-flat':((up===higherIsBetter)?'delta-up':'delta-down'));
}
function renderPrimaryKpiDeltas(){
  const analysisRaw=DATA.rev_cost_analysis?.rows||[],currentAnalysis=filterRows(analysisRaw),previousAnalysis=previousPeriodRows(analysisRaw);
  ['overall','android','ios'].forEach(p=>{
    const current=analysisTotalsFromRows(currentAnalysis,p),previous=analysisTotalsFromRows(previousAnalysis,p);
    setKpiDelta(p+'Spend',current.cost,previous.cost,false);
    setKpiDelta(p+'Revenue',current.revenue,previous.revenue,true);
    setKpiDelta(p+'Profit',current.profit,previous.profit,true);
    setKpiDelta(p+'Roi',current.roi,previous.roi,true);
  });
  const overallRaw=DATA.overall_data?.rows||[];
  const installs=rows=>sum(rows.filter(r=>overviewInstallChannelAllowed(r.channel)),'installs');
  setKpiDelta('overallInstalls',installs(filterRows(overallRaw)),installs(previousPeriodRows(overallRaw)),true);
}
function renderSupplementalKpiDeltas(){
  const campaignRaw=DATA.campaigns_data?.rows||[];
  const googleTotals=rows=>{rows=rows.filter(googleAds);const cost=sum(rows,'cost'),revenue=sum(rows,'all_revenue')||sum(rows,'revenue');return{cost,revenue,installs:sum(rows,'installs'),roas:cost?revenue/cost:0}};
  const googleNow=googleTotals(filterRows(campaignRaw)),googlePrev=googleTotals(previousPeriodRows(campaignRaw));
  setKpiDelta('googleCost',googleNow.cost,googlePrev.cost,false);
  setKpiDelta('googleRevenue',googleNow.revenue,googlePrev.revenue,true);
  setKpiDelta('googleInstalls',googleNow.installs,googlePrev.installs,true);
  setKpiDelta('googleRoas',googleNow.roas,googlePrev.roas,true);

  const legacyRaw=DATA.legacy_totals?.rows||[];
  const legacyTotals=rows=>{
    let andCost=0,andRevenue=0,andProfit=0,iosCost=0,iosRevenue=0,iosProfit=0,totalCost=0,totalRevenue=0;
    rows.forEach(r=>{
      andCost+=num(field(r,'And Total Daily Cost'));andRevenue+=num(field(r,'And Total Revenue'));andProfit+=num(field(r,'And Profit'));
      iosCost+=num(field(r,'IOS Total Daily Cost'));iosRevenue+=num(field(r,'IOS Total Revenue'));iosProfit+=num(field(r,'IOS Profit'));
      totalCost+=num(field(r,'Total Cost'));totalRevenue+=num(field(r,'Total Revenue'));
    });
    return{andCost,andRevenue,andProfit,andRoi:andCost?andRevenue/andCost:0,iosCost,iosRevenue,iosProfit,iosRoi:iosCost?iosRevenue/iosCost:0,totalRevenue,totalRoi:totalCost?totalRevenue/totalCost:0};
  };
  let legacyNow,legacyPrev;
  if(legacyRaw.length){
    legacyNow=legacyTotals(filterRows(legacyRaw));legacyPrev=legacyTotals(previousPeriodRows(legacyRaw));
  }else{
    const raw=DATA.networks_overview?.rows||[],summarize=rows=>{
      const legacy=rows.filter(r=>!supermarket(r)),and=legacy.filter(r=>appIs(r,'android')),ios=legacy.filter(r=>appIs(r,'ios'));
      const andCost=sum(and,'network_cost'),andRevenue=sum(and,'all_revenue'),iosCost=sum(ios,'network_cost'),iosRevenue=sum(ios,'all_revenue');
      return{andCost,andRevenue,andProfit:andRevenue-andCost,andRoi:andCost?andRevenue/andCost:0,iosCost,iosRevenue,iosProfit:iosRevenue-iosCost,iosRoi:iosCost?iosRevenue/iosCost:0,totalRevenue:andRevenue+iosRevenue,totalRoi:(andCost+iosCost)?(andRevenue+iosRevenue)/(andCost+iosCost):0};
    };
    legacyNow=summarize(filterRows(raw));legacyPrev=summarize(previousPeriodRows(raw));
  }
  [['legacyRevenue','totalRevenue',true],['legacyTotalRoi','totalRoi',true],['legacyAndroidCost','andCost',false],['legacyAndroidRoi','andRoi',true],['legacyAndroidProfit','andProfit',true],['legacyAndroidRevenue','andRevenue',true],['legacyIosCost','iosCost',false],['legacyIosRoi','iosRoi',true],['legacyIosProfit','iosProfit',true],['legacyIosRevenue','iosRevenue',true]].forEach(([id,key,better])=>setKpiDelta(id,legacyNow[key],legacyPrev[key],better));
}
/* Writes a currency KPI and flags a negative value, so a loss is obvious. */
function setMoneyKpi(id,value,formatter=money){const el=$(id);if(!el)return;el.textContent=formatter(value);el.classList.toggle('neg',Number(value)<0)}
function revenueMix(rows){const ad=sum(rows,'ad_revenue'),iap=sum(rows,'revenue');return{ad,iap,total:ad+iap}}
function supermarket(row){return /supermarket/i.test(String(row.app||row.campaign_network||''))}
function googleAds(row){return /google/i.test(String(row.channel||''))}
function weekStart(d){const x=new Date(d);const off=(x.getDay()+6)%7;x.setDate(x.getDate()-off);x.setHours(0,0,0,0);return x}
function groupedWeekly(rows,limit){const m=new Map;rows.forEach(r=>{const d=dateVal(r.day||r.date||r.Date||r.week||r.Week);if(!d)return;const key=localISO(weekStart(d));const x=m.get(key)||{label:key,cost:0,revenue:0,installs:0};x.cost+=num(r.cost??r.network_cost);x.revenue+=num(r.all_revenue??r.revenue);x.installs+=num(r.installs);m.set(key,x)});return [...m.values()].sort((a,b)=>(dateVal(a.label)||0)-(dateVal(b.label)||0)).slice(-(limit||6))}
function combinedAnalysis(period){const a=analysisItems('android',period),i=analysisItems('ios',period);const m=new Map;[...a,...i].forEach(x=>{const key=String(x.label),g=m.get(key)||{label:x.label,revenue:0,cost:0,profit:0};g.revenue+=x.revenue;g.cost+=x.cost;g.profit+=x.profit;m.set(key,g)});return [...m.values()].map(g=>({label:g.label,revenue:g.revenue,cost:g.cost,profit:g.profit,roi:g.cost?g.revenue/g.cost:0})).sort((a,b)=>(dateVal(a.label)||0)-(dateVal(b.label)||0))}
/* Confirms each page is summing only its own platform. Any row landing in
   neither bucket, or in both, is reported. */
function logPlatformSplit(rows){
  try{
    const both=rows.filter(r=>appIs(r,'ios')&&appIs(r,'android'));
    const none=rows.filter(r=>!appIs(r,'ios')&&!appIs(r,'android'));
    const sumC=rs=>rs.reduce((s,r)=>s+num(r.network_cost??r.cost),0);
    const sumR=rs=>rs.reduce((s,r)=>s+num(r.all_revenue??r.revenue),0);
    const ios=rows.filter(r=>appIs(r,'ios')),and=rows.filter(r=>appIs(r,'android'));
    console.table([
      {page:'iOS',rows:ios.length,cost:Math.round(sumC(ios)),revenue:Math.round(sumR(ios))},
      {page:'Android',rows:and.length,cost:Math.round(sumC(and)),revenue:Math.round(sumR(and))},
      {page:'(neither)',rows:none.length,cost:Math.round(sumC(none)),revenue:Math.round(sumR(none))},
      {page:'(both - bug)',rows:both.length,cost:Math.round(sumC(both)),revenue:Math.round(sumR(both))}
    ]);
    if(both.length)console.warn('[UA] rows matching BOTH platforms:',[...new Set(both.map(r=>r.app))]);
    if(none.length)console.warn('[UA] rows matching NEITHER platform:',[...new Set(none.map(r=>r.app))]);
  }catch(e){}
}
function render(){syncCardTitles();const overall=filterRows(DATA.overall_data?.rows||[]), daily=filterRows(DATA.networks_overview?.rows||[]);const cw=combinedAnalysis('weekly'),cd=combinedAnalysis('daily');combo('overallWeekly',cw.length?cw:groupedWeekly(daily,6));combo('overallDaily',cd.length?cd:grouped(daily,'day',14));setKpis('overall','overall');$('overallInstalls').textContent=compact(sum(overall.filter(r=>overviewInstallChannelAllowed(r.channel)),'installs'));const installDays=grouped(overall.filter(r=>overviewInstallChannelAllowed(r.channel)),'day');setKpiSpark('overallInstalls',installDays.map(x=>x.installs),installDays.map(x=>x.label));
  /* The Overall tiles are set by the setKpis('overall', …) call above, which now
     reads the same merged rev&cost analysis rows the overall charts use. They
     used to be overwritten at the end of this function by sums of 'Networks
     overview' - which is why Overall read $14.2M revenue against $426.9K spend
     while Android + iOS added up to ~$594K. That tab carries zero-cost buckets
     ('Untrusted Devices', 'Organic') that are not UA performance. */
  ['android','ios'].forEach(p=>{const ow=overall.filter(r=>appIs(r,p)),dd=daily.filter(r=>appIs(r,p)&&platformChannelAllowed(p,r.channel)),spendShareRows=daily.filter(r=>appIs(r,p)&&(platformChannelAllowed(p,r.channel)||googleAds(r))),weeklyAnalysis=analysisItems(p,'weekly').filter(r=>platformChannelAllowed(p,field(r,'channel'))),dailyAnalysis=analysisItems(p,'daily').filter(r=>platformChannelAllowed(p,field(r,'channel')));combo(p+'Weekly',weeklyAnalysis.length?weeklyAnalysis:groupedWeekly(dd,6));combo(p+'Daily',dailyAnalysis.length?dailyAnalysis:grouped(dd,'day',14));setKpis(p,p);const shares=visibleShareEntries(channelAgg(spendShareRows,'network_cost'));pie(p+'SpendShare',shares.map(x=>x[0]),shares.map(x=>x[1]),'Spend Share',SIDE_PIE);renderPlatformNetwork(p,ow,dd);/* Deliberately not awaited: a second backend must not delay this slide. */renderAdNetworks(p)});logPlatformSplit(daily);
  const rs=DATA.revenue_share||{};renderCurrentWeekPies(overall);renderPlatformRevenuePies(rs);
  const networks=daily;table('networkTable',networks,['day','app','channel','network_cost','all_revenue','roas_all_d0','all_revenue_total_d0','roas_ad_d0','ad_revenue']);const na=channelAgg(overall,'all_revenue');table('networkShareTable',na.map(([channel,total])=>({channel,total})),['channel','total']);pie('networkIapShare',na.slice(0,10).map(x=>x[0]),na.slice(0,10).map(x=>x[1]),'Revenue Share');table('revCostTable',filterRows(DATA.rev_cost_analysis?.rows||[]));
  renderGoogleAds(filterRows(DATA.campaigns_data?.rows||[]));renderLegacy();renderPrimaryKpiDeltas();renderSupplementalKpiDeltas();updateDates([...overall,...daily]);}
function renderGoogleAds(campaigns){const rows=campaigns.filter(googleAds);const weekly=grouped(rows,'week',14),daily=grouped(rows,'day');combo('googleAdsTrend',weekly);combo('googleAdsCost',weekly);const cost=sum(rows,'cost'),revenue=sum(rows,'all_revenue')||sum(rows,'revenue');$('googleCost').textContent=money(cost);$('googleRevenue').textContent=money(revenue);$('googleInstalls').textContent=compact(sum(rows,'installs'));$('googleRoas').textContent=cost?(revenue/cost).toFixed(2)+'x':'-';const dates=daily.map(x=>x.label);setKpiSpark('googleCost',daily.map(x=>x.cost),dates);setKpiSpark('googleRevenue',daily.map(x=>x.revenue),dates);setKpiSpark('googleInstalls',daily.map(x=>x.installs),dates);setKpiSpark('googleRoas',daily.map(x=>x.cost?x.revenue/x.cost:null),dates);table('googleCampaignTable',rows)}

/* ===========================================================================
   AD NETWORKS - ad revenue by mediation network

   READ THIS BEFORE READING THE NUMBERS. Everything else on these slides is
   cut by CHANNEL: where installs were bought. This is cut by NETWORK: who
   paid for the ad impressions. Several names appear in both lists - Unity and
   Mintegral sell installs and also buy inventory - and when they do, the two
   numbers against that name are not the same number and do not add up to
   anything meaningful.

   WHY IT ARRIVES FROM SOMEWHERE ELSE

   UA's workbook has no Network tab. The data lives in the game-analytics
   workbook, so it comes from that project's backend through its `adNetworks`
   action, with the URL handed over by the shell as ?gameApi= - the same way
   the Negative Spend tab already receives ?negativeApi=.

   The two alternatives were worse. UA's own backend could openById across to
   that workbook, but its debug.js records that cross-workbook open as
   measurably slow, and the aggregation - the network aliases, and fill rate as
   responses over attempts rather than a mean of per-row rates - would then
   exist in two places and drift apart the first time either changed. Or the
   tab could be synced into UA's workbook, which buys a second copy of the
   data and a staleness problem to go with it.

   It is fetched WITHOUT BLOCKING the rest of the slide. The pies above render
   from data already in hand; these two cards fill in when the second request
   returns. A slow, missing or unauthorised endpoint therefore costs two cards
   and explains itself inside them, rather than holding up the page.
   =========================================================================== */

const AD_NET = {
  url: new URLSearchParams(location.search).get('gameApi') || '',
  key: new URLSearchParams(location.search).get('gameKey') || '',
  /* The same sessionStorage entry API.token reads. One sign-in covers both
     backends, because both verify the same shared signature rather than each
     issuing its own. */
  get token(){ return sessionStorage.getItem('mss3d_token') || ''; }
};

const adNetEsc = s => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');

/* The window this slide is showing, as the ISO pair the backend requires.
   It refuses a half-given range rather than widening it - a silently widened
   window returns a plausible table for the wrong dates, and nothing in the
   numbers would say so - so both are sent, or neither is. */
function adNetWindow(){
  const rows = (DATA.networks_overview && DATA.networks_overview.rows)
            || (DATA.overall_data && DATA.overall_data.rows) || [];
  const b = activePeriodBounds(rows);
  if(!b) return null;
  return { from: localISO(new Date(b.start)), to: localISO(new Date(b.end)) };
}

async function fetchAdNetworks(plat){
  if(!AD_NET.url){
    return { error:'Opened without a gameApi URL, so the ad network data cannot be reached. Open this report from the hub.' };
  }
  if(!AD_NET.token) return { error:'Not signed in - open the hub and sign in.' };

  const win = adNetWindow();
  const params = [
    'action=adNetworks',
    'gameId=' + encodeURIComponent(plat === 'ios' ? 'mss_ios' : 'mss_android'),
    'token='  + encodeURIComponent(AD_NET.token),
    AD_NET.key ? 'key=' + encodeURIComponent(AD_NET.key) : '',
    win ? 'from=' + encodeURIComponent(win.from) : '',
    win ? 'to='   + encodeURIComponent(win.to)   : '',
    '_cb=' + Date.now()
  ].filter(Boolean).join('&');

  try{
    const res = await fetch(AD_NET.url + '?' + params, { redirect:'follow', cache:'no-store' });
    if(!res.ok) return { error:'HTTP ' + res.status + ' from the game backend' };
    const data = await res.json();
    /* That backend reports its refusals in the body with a 200, so the status
       alone proves nothing: an access problem and a quiet window look
       identical from out here until the body is read. */
    if(data && data.error) return { error:data.error };
    return data || { error:'The game backend returned an empty response' };
  }catch(e){
    return { error:String((e && e.message) || e) };
  }
}

/* An error is written into BOTH cards. Putting it only in the table would
   leave an empty circle above it, and an empty pie reads as "no ad revenue" -
   a very different statement from "this did not load". */
function adNetFail(plat, text){
  destroy(plat + 'AdNetPie');
  const box = $(plat + 'AdNetBox');
  if(box) box.innerHTML = '<div class="empty">' + adNetEsc(text) + '</div>';
  const tbl = $(plat + 'AdNetTable');
  if(tbl) tbl.innerHTML = '<div class="empty">' + adNetEsc(text) + '</div>';
}

/* adNetFail may have replaced the canvas with a message, so it is put back
   before drawing rather than assumed to still be there. */
function adNetCanvas(plat){
  const box = $(plat + 'AdNetBox');
  if(!box) return false;
  if(!$(plat + 'AdNetPie')) box.innerHTML = '<canvas id="' + plat + 'AdNetPie"></canvas>';
  return true;
}

async function renderAdNetworks(plat){
  const data = await fetchAdNetworks(plat);
  if(data.error){ adNetFail(plat, data.error); return; }

  const nets = data.networks || [];
  if(!nets.length){
    /* The backend explains an empty result - which tab, which date, which
       platform - so the card can say why instead of just reading zero. */
    adNetFail(plat, data.networksNote || 'No ad network rows in this range');
    return;
  }

  if(adNetCanvas(plat)){
    const entries = visibleShareEntries(nets.map(n => [n.network, num(n.revenue)]));
    pie(plat + 'AdNetPie', entries.map(x => x[0]), entries.map(x => x[1]),
        'Ad Revenue Share', SIDE_PIE);
  }

  /* fill_rate is handed over as a FRACTION. formatCell multiplies anything
     whose column name matches /rate/ by 100, so passing the backend's 94.2
     straight through would print 9420.0% - a wrong number that looks like a
     formatting quirk rather than a bug. */
  table(plat + 'AdNetTable', nets.map(n => ({
    network:     n.network,
    revenue:     num(n.revenue),
    impressions: num(n.impressions),
    ecpm:        n.ecpm     == null ? null : num(n.ecpm),
    fill_rate:   n.fillRate == null ? null : num(n.fillRate) / 100
  })), ['network','revenue','impressions','ecpm','fill_rate']);
}

function installPlatformNetworkSections(){const androidIap=$('androidIap');if(androidIap)androidIap.closest('.kpi')?.remove();['android','ios'].forEach(p=>{const body=document.querySelector(`#${p} .sb`);if(!body||$(`${p}NetworkTable`))return;const title=p==='android'?'Android':'iOS';const section=document.createElement('section');section.className='platform-network mt';section.innerHTML=`<article class="card"><div class="card-head"><h2>${title} Network Overview · 35% Deduction</h2><select id="${p}OverviewChannel" class="chan-filter" title="Filter by channel"><option value="all">All channels</option></select></div><div id="${p}NetworkTable" class="tablewrap"></div></article><div class="two mt"><article class="card"><h2>UA Network Share · IAA vs IAP</h2><div id="${p}NetworkShareTable" class="tablewrap share-table"></div></article><article class="card"><h2 id="${p}CurrentWeekTitle">${title} · Revenue Mix</h2><div class="piebox"><canvas id="${p}CurrentWeekPie"></canvas></div></article></div><article class="card mt"><div class="card-head"><h2>DxD Spend & D0 ROAS</h2><select id="${p}DxdChannel" class="chan-filter" title="Filter by channel"><option value="all">All channels</option></select></div><div class="chartbox dxd-chart"><canvas id="${p}RoasDaily"></canvas></div></article><article class="card mt"><div class="card-head"><h2>Weekly Campaign Performance</h2><select id="${p}CampaignChannel" class="chan-filter" title="Filter by channel"><option value="all">All channels</option></select></div><div id="${p}CampaignTable" class="tablewrap"></div></article><article class="card mt"><div class="card-head"><h2 id="${p}CohortTitle">ROAS Cohorts · Latest 6 Available Weeks</h2><select id="${p}CohortChannel" class="chan-filter" title="Filter by channel"><option value="all">All channels</option></select></div><div id="${p}CohortTable" class="tablewrap cohort-table"></div></article>`;body.appendChild(section);$(`${p}OverviewChannel`).addEventListener('change',e=>{PLATFORM_FILTER[p].overview=e.target.value;refreshPlatform(p)});$(`${p}DxdChannel`).addEventListener('change',e=>{PLATFORM_FILTER[p].dxd=e.target.value;refreshPlatform(p)});$(`${p}CampaignChannel`).addEventListener('change',e=>{PLATFORM_FILTER[p].dxd=e.target.value;refreshPlatform(p)});$(`${p}CohortChannel`).addEventListener('change',e=>{PLATFORM_FILTER[p].dxd=e.target.value;refreshPlatform(p)})})}
const PLATFORM_FILTER={android:{overview:'all',dxd:'all',campaignSort:'desc'},ios:{overview:'all',dxd:'all',campaignSort:'desc'}};
function installCampaignSortControls(){
  ['android','ios'].forEach(p=>{
    const channel=$(`${p}CampaignChannel`);if(!channel||$(`${p}CampaignSort`))return;
    const controls=document.createElement('div');controls.className='campaign-controls';
    channel.parentNode.insertBefore(controls,channel);controls.appendChild(channel);
    const sort=document.createElement('select');sort.id=`${p}CampaignSort`;sort.className='chan-filter';sort.title='Sort campaigns by spend';
    sort.innerHTML='<option value="desc">Spend: High to low</option><option value="asc">Spend: Low to high</option>';
    controls.appendChild(sort);sort.value=PLATFORM_FILTER[p].campaignSort;
    sort.addEventListener('change',e=>{PLATFORM_FILTER[p].campaignSort=e.target.value;refreshPlatform(p)});
  })
}
const EXCLUDED_PLATFORM_CHANNELS={
  ios:new Set(['ironsource','untrusted device','untrusted devices','organic','nativax','natiavax','google ads','liftoff','inmobi']),
  android:new Set(['ironsource','untrusted device','untrusted devices','xiaomi global','unknown device','unknown devices','unity ads','organic','oppo','nativax','google ads','moloco','liftoff','google organic search','apple'])
};
/* The combined Overview installs tile represents paid UA installs. Google Ads
   remains part of that total even though it is intentionally hidden from the
   platform tables. Organic/device-attribution and the other removed sources
   must not inflate the KPI. */
const EXCLUDED_OVERVIEW_INSTALL_CHANNELS=new Set([
  'ironsource','untrusted device','untrusted devices','organic',
  'nativax','natiavax','liftoff','inmobi','xiaomi global',
  'unknown device','unknown devices','unity ads','oppo','moloco',
  'google organic search','apple'
]);
function channelKey(v){return String(v||'').trim().toLowerCase().replace(/\s+/g,' ')}
function overviewInstallChannelAllowed(v){
  const key=channelKey(v),compact=key.replace(/[^a-z0-9]/g,'');
  if(compact.includes('nativex')||compact.includes('nativax')||compact.includes('natiavax'))return false;
  return !EXCLUDED_OVERVIEW_INSTALL_CHANNELS.has(key)
}
function platformChannelAllowed(p,v){
  const key=channelKey(v),compact=key.replace(/[^a-z0-9]/g,'');
  if(p==='ios'&&(compact.includes('nativex')||compact.includes('nativax')||compact.includes('natiavax')))return false;
  return !EXCLUDED_PLATFORM_CHANNELS[p].has(key)
}
function campaignChannelAllowed(p,v){return platformChannelAllowed(p,v)&&channelKey(v)!=='google ads'}
function overviewChannelAllowed(p,v){
  const key=channelKey(v);
  return !(p==='android'&&key==='apple')
}
const LAST_ROWS={};
function refreshPlatform(p){const r=LAST_ROWS[p];if(r)renderPlatformNetwork(p,r.overallRows,r.dailyRows)}
function populateChannelSelect(id,channels,current){const sel=$(id);if(!sel)return;sel.innerHTML='<option value="all">All channels</option>'+channels.map(c=>`<option value="${c}">${c}</option>`).join('');sel.value=(current&&(current==='all'||channels.includes(current)))?current:'all'}
function colHue(c,target){c=String(c).toLowerCase().replace(/[^a-z0-9]/g,'');const cohort=String(target).endsWith('CohortTable');if(cohort&&(/^(roasad)(d0|d7|d14|d30)$/.test(c)||/^roas(d0|d7|d14|d30)$/.test(c)))return[118,205,72];if(/allrevenue/.test(c))return[255,107,74];if(/adrevenue|adshare/.test(c))return[236,10,155];if(/cost|spend|cpi/.test(c))return cohort?[25,170,135]:[0,229,195];if(/install/.test(c))return[77,159,255];if(/iap|^revenue/.test(c))return[255,184,0];if(/roas.*d7|roid7/.test(c))return[118,205,72];if(/roi|roas/.test(c))return[0,196,122];if(/retention.*d7|rated7/.test(c))return[160,116,255];if(/retention|rate|d1/.test(c))return[120,86,214];return[166,184,212]}
function weekValue(row){const k=Object.keys(row||{}).find(k=>/^weeks?$/.test(String(k).toLowerCase().replace(/[^a-z0-9]/g,'')));return k==null?null:row[k]}
function weekSorter(rows){const keys=Object.keys(rows[0]||{}),ck=keys.find(k=>/cost|spend/i.test(k)&&rows.some(r=>typeof r[k]==='number'))||null;return(a,b)=>{const da=dateVal(weekValue(a)),db=dateVal(weekValue(b)),ta=da?da.getTime():null,tb=db?db.getTime():null;if(ta!==tb)return(ta??Infinity)-(tb??Infinity);return ck?num(b[ck])-num(a[ck]):0}}
/** One campaign, whatever week the row is from. */
function campaignId(r){
  const k=Object.keys(r||{}).find(k=>/campaign/i.test(k));
  return channelKey(field(r,'channel'))+'\u0000'+String(k==null?'':r[k]??'').trim();
}
/* Campaigns opened by the reader, so a sort, a filter or a background refresh
   does not close them. */
const OPEN_CAMPAIGNS={android:new Set,ios:new Set};
/* Click a campaign to see it week by week, in the same columns. `campaigns` is
   the table's rows in the order drawn, `source` the weekly rows behind them. */
function installCampaignWeeks(p,campaigns,source){
  const el=$(p+'CampaignTable'),cols=el&&el.richCols;
  if(!cols||!campaigns.length)return;
  const weeks=touchedWeeks(),open=OPEN_CAMPAIGNS[p],byCampaign=new Map;
  source.forEach(r=>{const id=campaignId(r);if(!byCampaign.has(id))byCampaign.set(id,[]);byCampaign.get(id).push(r)});
  const nameCol=cols.find(c=>/campaign/i.test(c)),weekCol=cols.find(c=>/^channel$/i.test(c));
  const weekRows=id=>{
    const rows=byCampaign.get(id)||[];
    const span=w=>{const d=dateVal(w);return shortDate(d)+' \u2013 '+shortDate(addDays(d,6))};
    return weeks.map((w,i)=>{
      const own=rows.filter(r=>rowWeek(r)===w),r=own.length?aggregateCampaignRows(own)[0]:null;
      return `<tr class="camp-week${r?'':' camp-none'}"><td class="idx"></td>`+cols.map(c=>
        c===weekCol?`<td>Week ${i+1}</td>`:
        c===nameCol?`<td class="camp-dates">${span(w)}</td>`:
        `<td class="num">${r?formatCell(c,r[c]):'-'}</td>`).join('')+'</tr>';
    }).join('');
  };
  [...el.querySelectorAll('tbody tr')].forEach((tr,i)=>{
    const id=campaignId(campaigns[i]),cell=tr.children[1+Math.max(0,cols.indexOf(nameCol))];
    if(!cell)return;
    const btn=document.createElement('button');
    btn.type='button';btn.className='camp-toggle';btn.title='Show week by week';
    btn.append(...cell.childNodes);cell.append(btn);tr.classList.add('camp-row');
    const paint=()=>{
      const on=open.has(id);
      while(tr.nextElementSibling&&tr.nextElementSibling.classList.contains('camp-week'))tr.nextElementSibling.remove();
      btn.setAttribute('aria-expanded',String(on));tr.classList.toggle('open',on);
      if(on)tr.insertAdjacentHTML('afterend',weekRows(id));
    };
    tr.addEventListener('click',()=>{open.has(id)?open.delete(id):open.add(id);paint()});
    paint();
  });
}
function aggregateCampaignRows(rows){
  if(!rows.length)return[];
  const keys=[...new Set(rows.flatMap(Object.keys))],norm=k=>String(k).toLowerCase().replace(/[^a-z0-9]/g,'');
  const channelKeyName=keys.find(k=>norm(k)==='channel'),campaignKey=keys.find(k=>/campaign.*network|campaign/.test(norm(k)));
  const costKey=keys.find(k=>/^(cost|spend)$|networkcost/.test(norm(k))),installKey=keys.find(k=>/^installs?$/.test(norm(k)));
  const additive=k=>/cost|spend|adrevenue|^revenue$|allrevenue|^installs?$/.test(norm(k));
  const groups=new Map;
  rows.forEach(r=>{
    const id=channelKey(r[channelKeyName])+'\u0000'+String(r[campaignKey]||'').trim();let g=groups.get(id);
    if(!g){g={row:{},counts:{}};keys.forEach(k=>{if(typeof r[k]!=='number'&&r[k]!=null)g.row[k]=r[k]});groups.set(id,g)}
    keys.forEach(k=>{const v=r[k];if(typeof v!=='number'||!Number.isFinite(v))return;g.row[k]=(g.row[k]||0)+v;g.counts[k]=(g.counts[k]||0)+1})
  });
  return [...groups.values()].map(g=>{
    keys.forEach(k=>{if(g.counts[k]&&!additive(k))g.row[k]/=g.counts[k]});
    keys.filter(k=>/ecpi|cpi/.test(norm(k))).forEach(k=>{g.row[k]=num(g.row[installKey])?num(g.row[costKey])/num(g.row[installKey]):0});
    return g.row
  })
}
/* Keep each network's campaigns together. Networks are ranked by their best
   spending row; campaigns inside a network are then ranked by spend. */
function campaignNetworkSorter(rows,direction){
  const keys=Object.keys(rows[0]||{}),costKey=keys.find(k=>/cost|spend/i.test(k)&&rows.some(r=>typeof r[k]==='number'));
  const channelKeyName=keys.find(k=>/^channel$|network/i.test(k));
  const maxima=new Map;
  rows.forEach(r=>{const c=String(r[channelKeyName]||'').trim();maxima.set(c,Math.max(maxima.get(c)||0,num(r[costKey]))) });
  const sign=direction==='asc'?-1:1;
  return(a,b)=>{const ac=String(a[channelKeyName]||'').trim(),bc=String(b[channelKeyName]||'').trim();return sign*((maxima.get(bc)||0)-(maxima.get(ac)||0))||ac.localeCompare(bc)||sign*(num(b[costKey])-num(a[costKey]))}
}
function addCampaignSeparators(id,rows){
  const trs=document.querySelectorAll(`#${id} tbody tr`);let previous='';
  rows.forEach((r,i)=>{const current=channelKey(field(r,'channel'));if(i&&current!==previous)trs[i]?.classList.add('channel-break');previous=current})
}
const shareBarLabels={
  id:'shareBarLabels',
  afterDatasetsDraw(chart){
    /* Share written in the middle of each segment: white on magenta, near-black
       on gold. Segments too thin to hold the text (<10%) are left clean - the
       tooltip still has them. */
    const ctx=chart.ctx;ctx.save();ctx.font="700 14.5px 'Segoe UI',system-ui,sans-serif";ctx.textAlign='center';ctx.textBaseline='middle';
    chart.data.datasets.forEach((ds,di)=>chart.getDatasetMeta(di).data.forEach((bar,i)=>{const value=Number(ds.data[i])||0;if(value<.1)return;const p=bar.getProps(['x','base','y'],true),label=(value*100).toFixed(1)+'%';ctx.fillStyle=di===0?'#ffffff':'#1a1300';ctx.fillText(label,(p.x+p.base)/2,p.y)}));
    ctx.restore()
  }
};
function renderNetworkShareBar(id,rows){
  const el=$(id);if(!el)return;const chartId=id+'Chart';destroy(chartId);
  el.classList.remove('share-table');el.classList.add('share-chart');el.innerHTML=`<canvas id="${chartId}"></canvas>`;
  const sorted=rows.slice().sort((a,b)=>b.IAP_Share-a.IAP_Share),textColor=cssVar('--t1','#edf2ff'),gridColor=cssVar('--border','rgba(255,255,255,.08)');
  /* Cleaner 100% bars: same magenta / gold, solid with no outline, thinner
     with breathing room between rows, and rounded only at the two outer ends
     of each bar (a bar that is all one colour is rounded on both). */
  const R=7,adR=c=>{const iap=Number(sorted[c.dataIndex]?.IAP_Share)||0;return{topLeft:R,bottomLeft:R,topRight:iap?0:R,bottomRight:iap?0:R}},
        iapR=c=>{const ad=Number(sorted[c.dataIndex]?.Ad_Share)||0;return{topRight:R,bottomRight:R,topLeft:ad?0:R,bottomLeft:ad?0:R}};
  charts[chartId]=new Chart($(chartId),{type:'bar',data:{labels:sorted.map(x=>x.channel),datasets:[{label:'Ad Share',data:sorted.map(x=>x.Ad_Share),backgroundColor:'rgba(236,10,155,.86)',hoverBackgroundColor:'#ec0a9b',borderWidth:0,borderSkipped:false,borderRadius:adR,barPercentage:.86,categoryPercentage:.92},{label:'IAP Share',data:sorted.map(x=>x.IAP_Share),backgroundColor:'rgba(255,184,0,.86)',hoverBackgroundColor:'#ffb800',borderWidth:0,borderSkipped:false,borderRadius:iapR,barPercentage:.86,categoryPercentage:.92}]},options:{indexAxis:'y',maintainAspectRatio:false,layout:{padding:{top:4,right:6}},interaction:{mode:'index',axis:'y',intersect:true},plugins:{legend:{position:'top',align:'end',labels:{color:textColor,usePointStyle:true,pointStyle:'rectRounded',boxWidth:14,boxHeight:14,padding:20,font:{size:16,weight:'600'}}},tooltip:{mode:'index',axis:'y',intersect:true,position:'nearest',xAlign:'left',yAlign:'center',caretPadding:10,callbacks:{label:ctx=>`${ctx.dataset.label}: ${(Number(ctx.raw)*100).toFixed(1)}%`}}},scales:{x:{stacked:true,min:0,max:1,border:{display:false,dash:[4,4]},ticks:{color:textColor,stepSize:.25,padding:6,callback:v=>(v*100).toFixed(0)+'%'},grid:{color:gridColor,drawTicks:false}},y:{stacked:true,border:{display:false},ticks:{color:textColor,autoSkip:false,padding:12,font:{size:16,weight:'600'}},grid:{display:false}}}},plugins:[shareBarLabels]})
}
/* Collapse channel-level cohorts into one row per week. Currency/count metrics
   are additive; ROAS, ROI, rates, shares and CPI-style metrics are averaged. */
function aggregateCohortsByWeek(rows){
  if(!rows.length)return[];
  const keys=[...new Set(rows.flatMap(Object.keys))],weekKey=keys.find(k=>/^weeks?$/.test(String(k).toLowerCase().replace(/[^a-z0-9]/g,'')));
  const channelKeys=new Set(keys.filter(k=>/^channel$|network/i.test(k))),groups=new Map;
  rows.forEach(r=>{const wk=r[weekKey],id=String(wk??'');let g=groups.get(id);if(!g){g={row:{[weekKey]:wk},counts:{}};groups.set(id,g)}keys.forEach(k=>{if(k===weekKey||channelKeys.has(k)||/^app$/i.test(k))return;const v=r[k];if(typeof v==='number'&&Number.isFinite(v)){g.row[k]=(g.row[k]||0)+v;g.counts[k]=(g.counts[k]||0)+1}else if(g.row[k]==null&&v!=null&&v!=='')g.row[k]=v})});
  const averageMetric=k=>/roas|roi|rate|retention|share|cpi|ecpi|ratio|percent/i.test(k);
  return [...groups.values()].map(g=>{Object.keys(g.counts).forEach(k=>{if(averageMetric(k))g.row[k]/=g.counts[k]});return g.row}).sort((a,b)=>(dateVal(weekValue(a))||0)-(dateVal(weekValue(b))||0))
}
function richTable(target,rows,opts){opts=opts||{};const el=$(target);if(!el)return;el.richCols=null;if(!rows||!rows.length){el.innerHTML='<div class="empty">'+(opts.empty||'No rows returned for this dataset')+'</div>';return}const norm=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'');const excl=(opts.exclude||[]).map(norm);let cols=(opts.columns||Object.keys(rows[0])).filter(c=>!excl.includes(norm(c)));const wcol=cols.find(c=>/^weeks?$/.test(norm(c)))||null;if(wcol)cols=[wcol,...cols.filter(c=>c!==wcol)];const numericCols=cols.filter(c=>c!==wcol&&rows.some(r=>typeof r[c]==='number'));const numSet=new Set(numericCols);let sortCol=(opts.sortBy&&cols.includes(opts.sortBy))?opts.sortBy:null;if(!sortCol){const pri=[/spend|cost/,/allrevenue|^revenue|iaprevenue/,/roas|roi/,/install/];for(const rx of pri){const f=numericCols.find(c=>rx.test(norm(c)));if(f){sortCol=f;break}}if(!sortCol)sortCol=numericCols[0]}const data=rows.slice();if(typeof opts.sort==='function')data.sort(opts.sort);else if(sortCol)data.sort((a,b)=>num(b[sortCol])-num(a[sortCol]));const ranks=rankScales(data,numericCols);const bg=(c,v)=>numSet.has(c)?rankShade(v,ranks[c],colHue(c,target)):'';const showNum=opts.number!==false;const head='<tr>'+(showNum?'<th class="idx">#</th>':'')+cols.map(c=>`<th class="${numSet.has(c)?'num':''}">${label(c)}</th>`).join('')+'</tr>';let prevWeek=null;const bodyHtml=data.map((r,i)=>{const wk=wcol?String(r[wcol]??''):null;const brk=wcol&&i>0&&wk!==prevWeek;prevWeek=wk;return `<tr class="${brk?'wk-break':''}">`+(showNum?`<td class="idx">${i+1}</td>`:'')+cols.map(c=>`<td class="${numSet.has(c)?'num':''}${c===wcol?' wk':''}" style="${bg(c,r[c])}">${formatCell(c,r[c])}</td>`).join('')+'</tr>'}).join('');el.innerHTML=`<table><thead>${head}</thead><tbody>${bodyHtml}</tbody></table>`;el.richCols=cols}
function aggregateOverviewRows(rows){
  const groups=new Map;
  rows.forEach(r=>{
    const key=channelKey(r.channel)||'unknown';
    const x=groups.get(key)||{channel:String(r.channel||'Unknown').trim()||'Unknown',Spend:0,Installs:0,Ad_Revenue:0,IAP_Revenue:0,All_Revenue:0,ROI_total:0,ROAS_D0_total:0,Retention_D1_total:0,Retention_D7_total:0,count:0};
    x.Spend+=num(r.Spend);x.Installs+=num(r.Installs);x.Ad_Revenue+=num(r.Ad_Revenue);x.IAP_Revenue+=num(r.IAP_Revenue);x.All_Revenue+=num(r.All_Revenue);
    x.ROI_total+=num(r.ROI);x.ROAS_D0_total+=num(r.ROAS_D0);x.Retention_D1_total+=num(r.Retention_D1);x.Retention_D7_total+=num(r.Retention_D7);x.count++;
    groups.set(key,x);
  });
  return [...groups.values()].map(x=>({channel:x.channel,Spend:x.Spend,Installs:x.Installs,Ad_Revenue:x.Ad_Revenue,IAP_Revenue:x.IAP_Revenue,All_Revenue:x.All_Revenue,CPI:x.Installs?x.Spend/x.Installs:0,ROI:x.count?x.ROI_total/x.count:0,ROAS_D0:x.count?x.ROAS_D0_total/x.count:0,Retention_D1:x.count?x.Retention_D1_total/x.count:0,Retention_D7:x.count?x.Retention_D7_total/x.count:0}));
}
function renderPlatformNetwork(p,overallRows,dailyRows){
  overallRows=overallRows||[];
  const allowedOverallRows=overallRows.filter(r=>platformChannelAllowed(p,r.channel));
  dailyRows=(dailyRows||[]).filter(r=>platformChannelAllowed(p,r.channel));
  LAST_ROWS[p]={overallRows,dailyRows};
  const fOv=PLATFORM_FILTER[p].overview,fDx=PLATFORM_FILTER[p].dxd;
  const overviewAll=aggregateOverviewRows(overallRows.filter(r=>overviewChannelAllowed(p,r.channel)).map(r=>({channel:r.channel,Spend:num(r.cost),Installs:num(r.installs),Ad_Revenue:num(r.ad_revenue),IAP_Revenue:num(r.revenue),All_Revenue:num(r.all_revenue),ROI:num(r.custom_roas),ROAS_D0:num(r.roas_d0),Retention_D1:num(r.retention_rate_d1),Retention_D7:num(r.retention_rate_d7)})));
  const allowedOverviewAll=allowedOverallRows.map(r=>({channel:r.channel,Spend:num(r.cost),Installs:num(r.installs),Ad_Revenue:num(r.ad_revenue),IAP_Revenue:num(r.revenue),All_Revenue:num(r.all_revenue),CPI:num(r.ecpi_all),ROI:num(r.custom_roas),ROAS_D0:num(r.roas_d0),Retention_D1:num(r.retention_rate_d1),Retention_D7:num(r.retention_rate_d7)}));
  const ovChannels=[...new Set(overviewAll.map(r=>r.channel).filter(Boolean).map(String))].sort();
  populateChannelSelect(p+'OverviewChannel',ovChannels,fOv);
  const overviewRows=fOv==='all'?overviewAll:overviewAll.filter(r=>String(r.channel)===fOv);
  richTable(p+'NetworkTable',overviewRows,{columns:['channel','Spend','Installs','Ad_Revenue','IAP_Revenue','All_Revenue','CPI','ROI','ROAS_D0','Retention_D1','Retention_D7'],number:true,sortBy:'Spend'});
  const channelTotals={};overviewAll.forEach(r=>{const c=r.channel||'Unknown',x=channelTotals[c]||(channelTotals[c]={channel:c,Ad_Revenue:0,IAP_Revenue:0});x.Ad_Revenue+=r.Ad_Revenue;x.IAP_Revenue+=r.IAP_Revenue});
  const shares=Object.values(channelTotals).map(r=>{const total=r.Ad_Revenue+r.IAP_Revenue;return{channel:r.channel,Ad_Share:total?r.Ad_Revenue/total:0,IAP_Share:total?r.IAP_Revenue/total:0,IAP_Revenue:r.IAP_Revenue}});
  renderNetworkShareBar(p+'NetworkShareTable',shares);
  const sByIap=visibleShareEntries(shares,x=>x.IAP_Revenue).sort((a,b)=>b.IAP_Revenue-a.IAP_Revenue);pie(p+'IapNetworkShare',sByIap.map(x=>x.channel),sByIap.map(x=>x.IAP_Revenue),'IAP Revenue Share',SIDE_PIE);
  const dxSource=dailyRows&&dailyRows.length?dailyRows:allowedOverallRows;
  const campaignSource=filterRows(DATA.campaigns_data?.rows||[]).filter(r=>appIs(r,p)&&campaignChannelAllowed(p,field(r,'channel')));
  let campaigns=aggregateCampaignRows(campaignSource);
  const cohortAll=(DATA.weekly_network?.rows||[]).filter(r=>appIs(r,p)&&campaignChannelAllowed(p,field(r,'channel')));
  const cohortWeekMatch=/^w(\d+)$/.exec(DATE_FILTER);
  /* A custom range shows every whole week inside it, however many that is. */
  const customWeeks=DATE_FILTER==='custom'?new Set(wholeWeeks()):null;
  const cohortSource=cohortWeekMatch?cohortAll:customWeeks?cohortAll.filter(r=>customWeeks.has(rowWeek(r))):filterRows(cohortAll);
  const cohortWeekCount=cohortWeekMatch?Math.max(6,Number(cohortWeekMatch[1])):customWeeks?Math.max(1,customWeeks.size):6;
  const dxChannels=[...new Set(dxSource.map(r=>r.channel).filter(Boolean).map(String))].sort();
  const tableChannels=[...new Set([...campaigns,...cohortSource].map(r=>field(r,'channel')).filter(Boolean).map(String))].sort();
  const sharedChannels=[...new Set([...dxChannels,...tableChannels])].sort();
  populateChannelSelect(p+'DxdChannel',sharedChannels,fDx);populateChannelSelect(p+'CampaignChannel',sharedChannels,fDx);
  const roasRows=fDx==='all'?dxSource:dxSource.filter(r=>channelKey(r.channel)===channelKey(fDx));renderPlatformRoas(p+'RoasDaily',roasRows);
  if(fDx!=='all')campaigns=campaigns.filter(r=>channelKey(field(r,'channel'))===channelKey(fDx));
  const cohorts=latestCohortWeeks(fDx==='all'?cohortSource:cohortSource.filter(r=>channelKey(field(r,'channel'))===channelKey(fDx)),cohortWeekCount);
  const cohortDates=cohorts.map(r=>dateVal(weekValue(r))).filter(Boolean).sort((a,b)=>a-b);
  const cohortTitle=$(p+'CohortTitle'),cohortShown=customWeeks?new Set(cohorts.map(rowWeek)).size:cohortWeekCount;
  if(cohortTitle)cohortTitle.textContent='ROAS Cohorts'+(cohortShown?' · Latest '+cohortShown+' Available Week'+(cohortShown===1?'':'s'):'')+(cohortDates.length?' · '+shortDate(cohortDates[0])+' – '+shortDate(new Date(cohortDates.at(-1).getTime()+WEEK_SPAN_DAYS*MS_DAY)):'');
  const campaignSorter=campaignNetworkSorter(campaigns,PLATFORM_FILTER[p].campaignSort),orderedCampaigns=campaigns.slice().sort(campaignSorter);
  richTable(p+'CampaignTable',campaigns,{exclude:['app','Week','Weeks','Network Cost Diff'],number:true,sort:campaignSorter});
  addCampaignSeparators(p+'CampaignTable',orderedCampaigns);
  installCampaignWeeks(p,orderedCampaigns,campaignSource);
  richTable(p+'CohortTable',aggregateCohortsByWeek(cohorts),{exclude:['app','channel','network'],number:true,sort:weekSorter(cohorts),empty:customWeeks&&!customWeeks.size?'No full Monday\u2013Sunday week in the selected dates':''});
}/* "DxD" is day-by-day, but this grouped on the week column, so a two-week
   window produced two bars. Bucket by day where the rows carry one, and fall
   back to the week column for datasets that only have weekly granularity. */
function renderPlatformRoas(id,rows){const byWeek=new Map;rows.forEach(r=>{const label=r.day??r.Date??r.date??r.Week??r.week;if(label==null||label==='')return;const x=byWeek.get(String(label))||{label,cost:0,d0Revenue:0,weightedRoas:0};const cost=num(r.cost??r.network_cost);x.cost+=cost;x.d0Revenue+=num(r.all_revenue_total_d0);x.weightedRoas+=num(r.roas_d0??r.roas_all_d0)*cost;byWeek.set(String(label),x)});const g=[...byWeek.values()].sort((a,b)=>(dateVal(a.label)||0)-(dateVal(b.label)||0));destroy(id);if(!$(id))return;charts[id]=new Chart($(id),{data:{labels:g.map(x=>shortDate(x.label)),datasets:[{type:'bar',label:'Spend',data:g.map(x=>x.cost),backgroundColor:COLORS.teal},{type:'line',label:'D0 ROAS',data:g.map(x=>x.cost?(x.d0Revenue?x.d0Revenue/x.cost:x.weightedRoas/x.cost):0),borderColor:COLORS.line,backgroundColor:COLORS.line,yAxisID:'roi',tension:.15,pointRadius:3}]},options:{maintainAspectRatio:false,interaction:{mode:'index',intersect:false},plugins:{legend:{position:'top',align:'start',labels:{padding:26}},tooltip:{callbacks:{label:c=>c.dataset.label==='Spend'?'Spend: $'+Number(c.raw).toLocaleString('en-US',{maximumFractionDigits:2}):'D0 ROAS: '+(Number(c.raw)*100).toFixed(2)+'%'}}},scales:{y:{beginAtZero:true,ticks:{callback:compact}},roi:{position:'right',beginAtZero:true,grid:{drawOnChartArea:false},ticks:{callback:v=>pct(v)}}}}})}
function revenueDetail(rs,p){return (rs.details||[]).find(d=>String(d.platform).toLowerCase()===(p==='ios'?'ios':'android'))}
function currentRevenueShare(rs,p){const rows=rs.rows||[];const target=p==='ios'?'ios':'android';return rows.find(r=>String(r.platform||'').toLowerCase()===target&&String(r.label).toLowerCase()==='current week')}
function renderPlatformRevenuePies(rs){['android','ios'].forEach(p=>{const detail=revenueDetail(rs,p),rows=detail?.rows||[];if(!rows.length)return;const channelMap={};rows.forEach(r=>{const channel=field(r,'channel')||field(r,'network')||'Unknown';channelMap[channel]=(channelMap[channel]||0)+num(field(r,'IAP_Revenue'))});const entries=visibleShareEntries(Object.entries(channelMap)).sort((a,b)=>b[1]-a[1]);pie(`${p}IapNetworkShare`,entries.map(x=>x[0]),entries.map(x=>x[1]),'IAP Revenue Share',SIDE_PIE)})}
function renderLegacy(){const raw=DATA.legacy_totals?.rows||[];if(!raw.length){const daily=filterRows(DATA.networks_overview?.rows||[]);const legacy=daily.filter(r=>!supermarket(r));const and=legacy.filter(r=>appIs(r,'android')),ios=legacy.filter(r=>appIs(r,'ios'));combo('legacyAndroid',grouped(and,'day',14));combo('legacyIos',grouped(ios,'day',14));combo('legacyCombined',grouped(legacy,'day',14));const aC=sum(and,'network_cost'),aR=sum(and,'all_revenue'),iC=sum(ios,'network_cost'),iR=sum(ios,'all_revenue');$('legacyAndroidCost').textContent=money(aC);$('legacyAndroidRoi').textContent=aC?(aR/aC).toFixed(2)+'x':'-';$('legacyAndroidRevenue').textContent=money(aR);$('legacyAndroidProfit').textContent=money(aR-aC);$('legacyIosCost').textContent=money(iC);$('legacyIosRoi').textContent=iC?(iR/iC).toFixed(2)+'x':'-';$('legacyIosRevenue').textContent=money(iR);$('legacyIosProfit').textContent=money(iR-iC);$('legacyRevenue').textContent=money(aR+iR);$('legacyTotalRoi').textContent=(aC+iC)?((aR+iR)/(aC+iC)).toFixed(2)+'x':'-';return}const toItem=r=>({date:field(r,'Date'),andRev:num(field(r,'And Total Revenue')),andCost:num(field(r,'And Total Daily Cost')),andProfit:num(field(r,'And Profit')),iosRev:num(field(r,'IOS Total Revenue')),iosCost:num(field(r,'IOS Total Daily Cost')),iosProfit:num(field(r,'IOS Profit')),totRev:num(field(r,'Total Revenue')),totCost:num(field(r,'Total Cost')),totProfit:num(field(r,'Total Profit'))});const valid=x=>x.date!=null&&x.date!==''&&dateVal(x.date);const hasData=x=>x.andRev||x.andCost||x.iosRev||x.iosCost||x.totRev||x.totCost;const byDate=(a,b)=>(dateVal(a.date)||0)-(dateVal(b.date)||0);let items;if(DATE_FILTER==='all'){const all=raw.map(toItem).filter(valid).sort(byDate);items=all.filter(hasData).slice(-15)}else{const fr=filterRows(raw);items=fr.map(toItem).filter(valid).sort(byDate)}combo('legacyAndroid',items.map(x=>({label:x.date,revenue:x.andRev,cost:x.andCost,profit:x.andProfit,roi:x.andCost?x.andRev/x.andCost:0})));combo('legacyIos',items.map(x=>({label:x.date,revenue:x.iosRev,cost:x.iosCost,profit:x.iosProfit,roi:x.iosCost?x.iosRev/x.iosCost:0})));combo('legacyCombined',items.map(x=>({label:x.date,revenue:x.totRev,cost:x.totCost,profit:x.totProfit,roi:x.totCost?x.totRev/x.totCost:0})));const kpi=DATE_FILTER==='all'?raw.map(toItem).filter(valid):items;const andCost=kpi.reduce((s,x)=>s+x.andCost,0),andRev=kpi.reduce((s,x)=>s+x.andRev,0),andProfit=kpi.reduce((s,x)=>s+x.andProfit,0),iosCost=kpi.reduce((s,x)=>s+x.iosCost,0),iosRev=kpi.reduce((s,x)=>s+x.iosRev,0),iosProfit=kpi.reduce((s,x)=>s+x.iosProfit,0),totRev=kpi.reduce((s,x)=>s+x.totRev,0),totCost=kpi.reduce((s,x)=>s+x.totCost,0);$('legacyAndroidCost').textContent='$'+compact(andCost);$('legacyAndroidRoi').textContent=andCost?(andRev/andCost).toFixed(2)+'x':'-';$('legacyAndroidRevenue').textContent='$'+compact(andRev);$('legacyAndroidProfit').textContent='$'+compact(andProfit);$('legacyIosCost').textContent='$'+compact(iosCost);$('legacyIosRoi').textContent=iosCost?(iosRev/iosCost).toFixed(2)+'x':'-';$('legacyIosRevenue').textContent='$'+compact(iosRev);$('legacyIosProfit').textContent='$'+compact(iosProfit);$('legacyRevenue').textContent='$'+compact(totRev);$('legacyTotalRoi').textContent=totCost?(totRev/totCost).toFixed(2)+'x':'-'}
function renderRoas(rows){const g=grouped(rows,'day',14);destroy('roasDaily');charts.roasDaily=new Chart($('roasDaily'),{data:{labels:g.map(x=>shortDate(x.label)),datasets:[{type:'bar',label:'Network cost',data:g.map(x=>x.cost),backgroundColor:COLORS.teal},{type:'line',label:'ROAS D0',data:g.map(x=>x.cost?x.revenue/x.cost:0),borderColor:COLORS.line,yAxisID:'roi'}]},options:{maintainAspectRatio:false,scales:{y:{beginAtZero:true,ticks:{callback:compact}},roi:{position:'right',beginAtZero:true,grid:{drawOnChartArea:false},ticks:{callback:v=>pct(v)}}}}})}
function renderCurrentWeekPies(filteredOverall){
  const range=activeRangeLabel();
  ['android','ios'].forEach(p=>{
    const title=p==='android'?'Android':'iOS';
    const rows=(filteredOverall||[]).filter(r=>appIs(r,p)&&platformChannelAllowed(p,r.channel));
    const ad=sum(rows,'ad_revenue'),iap=sum(rows,'revenue');
    const heading=$(`${p}CurrentWeekTitle`);
    if(heading)heading.textContent=`${title} · Revenue Mix · ${range}`;
    pie(`${p}CurrentWeekPie`,['Ad Revenue (IAA)','In-App Revenue (IAP)'],[ad,iap],`${title} · ${range}`);
  })
}
function updateDates(rows){const ds=rows.map(r=>dateVal(r.day||r.Week||r.week)).filter(Boolean).sort((a,b)=>a-b);if(!ds.length)return;const text=`${shortDate(ds[0])} - ${shortDate(ds.at(-1))}`;document.querySelectorAll('[data-date-range]').forEach(e=>e.textContent=text)}
let CONNECTING=false;

/* ── How UA remembers what it already has ────────────────────────────────
   UA was the fastest report to USE and the slowest to OPEN, for one reason:
   it never persisted anything. The file ended with a bare connect() call, so
   every reload, every new tab and every fresh session refetched roughly a
   megabyte of rows that had not changed since the morning sync.

   It was not an oversight. Weekly persists to localStorage, and the hub plus
   all four reports share ONE ~5MB localStorage quota - a 1MB UA payload
   simply would not fit alongside everything else, which is why the attempt
   was never made. IndexedDB has no such ceiling.

   The boot sequence is now:
     1. read IndexedDB
     2. verified after this morning's data hour?  ->  paint, send NOTHING
     3. otherwise paint the stored copy anyway, then ask { action:'stamp' }
     4. stamp matches?  ->  mark verified, done. ~120 bytes.
     5. stamp differs?  ->  the SAME { action:'datasets', preset:10 } request
                            this report has always made, then store it.

   Step 5 is unchanged from the old code. Nothing about how UA builds, trims
   or filters its data is different; the megabyte just moves once per data
   change instead of once per page load. */

const UA_STORE='ua';

/** The last stamp the server gave us, so Refresh can tell when it moves. */
let UA_STAMP='';

/** Puts a datasets response into the module globals and paints. */
function applyDatasets(j){
  DATA          = j.datasets || {};
  LOADED_WINDOW = j.window || null;
  FULL_RANGE    = j.fullRange || j.window || null;
  FULL_LOADED   = !UA_WINDOW_PRESET;
  initDateFilters();
  render();
  /* A reload brings back only the usual weeks. If older dates are on screen,
     fetch those rows again rather than leave the charts part empty. */
  if(needsHistory(filterNeedsFrom()))ensureHistory(filterNeedsFrom()).then(ok=>{if(ok){render();setStatus('Loaded')}});
}

/** The full payload request. Unchanged from the original connect(). */
async function fetchDatasets(force){
  const params=UA_WINDOW_PRESET?{preset:UA_WINDOW_PRESET}:{};
  if(force)params.force='1';
  return API.call('datasets', params);
}

/**
 * force=true is the deliberate "the sheet changed, go and look again" action.
 *
 * force=1 makes the backend skip its window cache, republish the fingerprint
 * and rebuild. uaForceAllowed_() throttles it to once every five minutes, so
 * leaning on the button cannot start a stampede.
 */
let UA_PAINTED=false;      // the report has been drawn at least once
async function connect(force){
  if(CONNECTING)return;
  CONNECTING=true;
  const btn=$('connectBtn');
  if(btn)btn.disabled=true;

  /* The overlay is now only for loads that will actually take time. A paint
     from IndexedDB finishes in a few milliseconds, and a spinner that appears
     and vanishes inside two frames reads as nothing having happened. */
  const showLoader=()=>$('loader').classList.add('show');
  const hideLoader=()=>$('loader').classList.remove('show');

  try{
    if(force){
      setStatus('Rebuilding from the sheet…');
      showLoader();
      const j=await fetchDatasets(true);
      applyDatasets(j);
      /* The backend throttles rebuilds - they are expensive and anyone with a
         session can ask for one. When it refuses, it now says so, and that has
         to reach the person who pressed the button: otherwise Refresh returns
         ok:true with the rows they already had and looks broken. */
      if(j.forceRefused){
        /* The wording matters more than it looks. This said "Showing the last
           build - a rebuild was requested too recently", which reads as
           "you are seeing the latest build" - the exact opposite of what it
           means. Somebody changed a value, pressed Refresh, read that, and
           reasonably concluded the new value had not saved.

           It has to say three things and the first is the one that was
           missing: the refresh did NOT run, what is on screen is older than
           the sheet, and when to try again. */
        const mins=Math.max(1,Math.ceil((j.forceRetryAfterMs||300000)/60000));
        setStatus(`Refresh did NOT run — one was requested less than ${mins} min ago. `
                  + `These numbers are from the previous build and may not include `
                  + `your latest change. Try again in up to ${mins} min.`, true);
        CONNECTING=false; if(btn)btn.disabled=false; hideLoader();
        return;
      }
      /* A rebuild republishes the stamp, so read it back rather than
         assuming - if the warm has not finished, the stamp has not moved and
         the next load will correctly check again. */
      try{
        const s=await API.call('stamp',{});
        UA_STAMP=(s&&s.data&&s.data.stamp)||(s&&s.stamp)||'';
      }catch(e){ UA_STAMP=''; }
      await SnapshotStore.put(UA_STORE,{
        stamp:UA_STAMP, builtAt:Date.now(), checkedAt:UA_STAMP?Date.now():0,
        data:{datasets:j.datasets,window:j.window,fullRange:j.fullRange,updated:j.updated}
      });
      setStatus('Rebuilt - '+clockTime(Date.now()));
      try{window.parent.postMessage({type:'mss3d:report-ready',report:'ua'},location.origin)}catch(e){}
      return;
    }

    /* Nothing on screen yet: loading from the first moment, not only once the
       server has said there is something to fetch. render() ends it, so a saved
       copy is shown at once and newer rows replace it without a second
       loading screen. */
    if(!UA_PAINTED)showLoader();
    await SnapshotBoot.load({
      name:UA_STORE,

      /* One tiny request. Reads a Script Property on the server; it never
         opens the workbook and never builds. */
      request:async(stamp)=>{
        let serverStamp='';
        try{
          const s=await API.call('stamp',{});
          serverStamp=(s&&s.data&&s.data.stamp)||(s&&s.stamp)||'';
        }catch(e){
          /* A FAILED CHECK IS NOT A REASON TO FETCH EVERYTHING.
             This used to swallow the error and leave serverStamp empty,
             which falls through to fetchDatasets below - so a cheap request
             that failed turned into the most expensive one, and it is that
             request the user then saw fail: "UA request interrupted".

             It mattered little while this ran once a day. Every load asks
             now, so every transient failure of the stamp call became a full
             refetch, and Apps Script answers /exec with a 302 whose
             follow-up intermittently 404s.

             When we have stored rows, the right answer is to keep them.
             Rethrowing hands that to SnapshotBoot, which already paints the
             saved copy and says "could not reach the server" as a warning
             rather than an error - the behaviour this wanted all along.

             With nothing stored there is nothing to keep, so fall through
             and fetch: a first load has to try. */
          if(stamp) throw e;
          serverStamp='';
        }

        /* A stamp we already hold means our stored rows are still exactly
           right. Nothing else is sent. */
        if(serverStamp&&stamp&&serverStamp===stamp){
          return {unchanged:true, stamp:serverStamp, builtAt:Date.now()};
        }

        /* Either the data moved or we have nothing. Same request as always. */
        const j=await fetchDatasets(false);
        return {
          unchanged:false,
          stamp:serverStamp,
          builtAt:Date.now(),
          /* No stamp published yet means the server cannot tell us when this
             stops being current, so it is stored but never marked verified -
             the next load checks again rather than trusting it all day. */
          complete:!!serverStamp,
          datasets:{datasets:j.datasets,window:j.window,fullRange:j.fullRange,updated:j.updated}
        };
      },

      extract:(res)=>res.datasets,

      render:(payload,meta)=>{
        UA_STAMP=meta.stamp||UA_STAMP;
        applyDatasets(payload);
        UA_PAINTED=true;
        hideLoader();
        setStatus('Loaded');
        try{window.parent.postMessage({type:'mss3d:report-ready',report:'ua'},location.origin)}catch(e){}
      },

      onStatus:(text,kind)=>{ if(text)setStatus(text,kind==='error'); }
    });

  }catch(e){ setStatus(e.message || String(e), true); }
  finally{
    CONNECTING=false;
    if(btn)btn.disabled=false;
    hideLoader();
  }
}

function setStatus(s,error){$('status').textContent=s;$('status').classList.toggle('error',!!error)}
function promotePieSections(){document.querySelectorAll('.view').forEach(view=>{if(view.id==='android'||view.id==='ios')return;const body=view.querySelector('.sb');if(!body)return;const pieCards=[...view.querySelectorAll('canvas')].filter(canvas=>/pie|share/i.test(canvas.id)).map(canvas=>canvas.closest('.card')).filter((card,index,all)=>card&&all.indexOf(card)===index);if(!pieCards.length)return;const row=document.createElement('section');row.className='page-pies';pieCards.forEach(card=>row.appendChild(card));body.prepend(row);view.querySelectorAll('.piegrid,.two,.stack').forEach(container=>{if(!container.children.length)container.remove()})})}
function openNegativeSpend(){
  const frame=$('negativeSpendFrame');
  if(!frame||frame.getAttribute('src'))return;
  const api=new URLSearchParams(location.search).get('negativeApi')||'';
  if(!api){setStatus('Negative Spend URL is missing from the hub.',true);return}
  /* A sibling page in the multi-page build now, not a file sitting next to
     this one. The cache stamp comes from the build instead of the hand-edited
     string it used to be. */
  frame.src='../negative-spend/?v='+encodeURIComponent(import.meta.env.VITE_BUILD_ID||'dev')+
            '&api='+encodeURIComponent(api);
  frame.addEventListener('load',()=>{
    const resize=()=>{
      try{
        const doc=frame.contentDocument;
        if(doc)frame.style.height=Math.max(window.innerHeight-58,doc.documentElement.scrollHeight,doc.body?doc.body.scrollHeight:0)+'px';
      }catch(e){}
    };
    resize();
    try{new ResizeObserver(resize).observe(frame.contentDocument.documentElement)}catch(e){}
  },{once:true});
}
window.addEventListener('message',ev=>{
  const frame=$('negativeSpendFrame');
  if(!frame||ev.source!==frame.contentWindow||!ev.data)return;
  if(/^mss3d:/.test(String(ev.data.type||''))){
    try{window.parent.postMessage(ev.data,location.origin)}catch(e){}
  }
});
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('[data-view]').forEach(x=>x.classList.toggle('active',x===b));
  document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===b.dataset.view));
  if(b.dataset.view==='negative-spend')openNegativeSpend();
  else Object.values(charts).forEach(c=>c.resize());
});
installPlatformNetworkSections();
installCampaignSortControls();
promotePieSections();
$('connectBtn').onclick=()=>connect(true);
/* Legacy keys from when the API URL was typed into the page. They are dead
   weight in the shared 5MB origin quota that the hub's auth token also uses. */
try{localStorage.removeItem('ua_api_url');localStorage.removeItem('ua_api_key');}catch(e){}
connect();
