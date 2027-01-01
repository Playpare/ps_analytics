import { checkDates } from '../../src/shared/date-check.js';
/* eslint-disable */
/* --- from till_date_report.html · block 5ac8b7ca90 --- */
Chart.defaults.font.family="'Segoe UI', system-ui, Arial, sans-serif";
Chart.defaults.font.size=14.5;
Chart.defaults.font.weight='500';
Chart.defaults.color='#dce3ef';
Chart.defaults.plugins.legend.labels.font={family:"'Segoe UI', system-ui, Arial, sans-serif",size:15.5,weight:'500'};

/* --- from till_date_report.html · block 9985646a84 --- */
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
    let lastError;
    for(let attempt=1;attempt<=4;attempt++){
      const controller=new AbortController();
      /* Till Date reads many tabs and can exceed one minute on an Apps Script
         cold start. Let the original execution finish instead of aborting it
         and launching a second competing execution. */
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
          const err=new Error(attempt<4
            ?'Apps Script returned an HTML page instead of data - retrying.'
            :'Apps Script returned a Google sign-in page instead of data. Redeploy it with "Execute as: Me" and "Who has access: Anyone".');
          err.retryable=attempt<4;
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
        if(data.code===401||/^Unauthorized:/i.test(String(data.error||''))){
          if(attempt<4){
            try{window.parent.postMessage({type:'mss3d:need-token'},location.origin)}catch(e){}
          }else{
            try{window.parent.postMessage({type:'mss3d:session-expired'},location.origin)}catch(e){}
          }
          const err=new Error(attempt<4?'Authentication rejected - refreshing token and retrying.':'Session expired - reload the hub and sign in again.');
          err.retryable=attempt<4;
          err.authFailure=true;
          throw err;
        }
        if(!data.ok){
          const err=new Error(data.error||'Request failed');
          err.retryable=data.code>=500||/retry shortly/i.test(data.error||'');
          throw err;
        }
        return data;
      }catch(e){
        clearTimeout(timer);
        lastError=e;
        const retryable=e.retryable===true||e.name==='AbortError'||e instanceof TypeError;
        if(!retryable||attempt===4)throw e;
        setDataStatus(e?.authFailure?`Life Time authentication rejected — retrying automatically (${attempt}/4)…`:`Life Time request interrupted — retrying automatically (${attempt}/4)…`);
        await new Promise(resolve=>setTimeout(resolve,Math.min(10000,1500*Math.pow(2,attempt-1))));
      }
    }
    throw lastError||new Error('Life Time request failed');
  }
};

/* Live data only: this report ships with no baked-in dataset. Every array
   below starts empty and is filled by rebuildRawFromGoogleSheet() on load.
   If that fetch fails the report stays empty and says so in the status line,
   which is the point - a stale snapshot must never be mistaken for today. */
const RAW = {
  user_activity_us: [],
  ios_iap_us: [],
  android_iap_us: [],
  cohort_us: [],
  retention_us: [],
  network_rev: [],
  us_ftp_ios: [],
  us_ftp_android: [],
  us_ftp: [],
  ios_iap: [],
  android_iap: [],
  user_activity: [],
  cohort: [],
  /* One tab each now, with country as a column inside them. The two old
     per-country keys are gone; renderLTV and renderStickiness filter. */
  ltv_combined: [],
  stickiness_combined: [],
  whale: [],
  retention: [],
  ftp: [],
};

// Hard cutoff: no date after this is included anywhere in the report,
// across every sheet/chart — data past this point is considered
// immature/incomplete and dropped entirely. Applied here immediately to
// the static dataset baked into this file (so it's filtered even before
// any Google Sheets connection), AND again inside rowsToRecords for any
// freshly-fetched Sheets data — so both sources are always covered.

// ── UTILS ──
// Normalize any date-shaped value (ISO string, gviz "Date(y,m,d)" string,
// JS Date object, "6/1/2024", ISO with trailing time, etc.) to a clean
// "YYYY-MM-DD" ISO string. Returns the original value if it doesn't
// look like a parseable date, so non-date fields pass through untouched.
function toISODateString(v){
  if(v==null || v==='') return '';
  if(typeof v === 'string'){
    const m = v.match(/^Date\((\d+),(\d+),(\d+)/);
    if(m){
      const y=+m[1], mo=+m[2]+1, d=+m[3];
      return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    }
    /* A sheet date cell arrives as 2026-12-26T19:00:00.000Z: 27 Dec, midnight
       in Pakistan, written in UTC. Cutting the text gave 26 Dec and put every
       row a day early. Read as the Pakistan day (UTC+5, no clock changes), so
       it is the same wherever the browser is. */
    if(/^\d{4}-\d{2}-\d{2}T.*Z$/.test(v)){
      const t = Date.parse(v);
      if(!isNaN(t)) return new Date(t + 5*3600000).toISOString().slice(0,10);
    }
    if(/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0,10);
    const dt = new Date(v);
    if(!isNaN(dt)){
      const y=dt.getFullYear(), mo=dt.getMonth()+1, d=dt.getDate();
      return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    }
    return v;
  }
  if(v instanceof Date && !isNaN(v)){
    const y=v.getFullYear(), mo=v.getMonth()+1, d=v.getDate();
    return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }
  /* A SPREADSHEET SERIAL NUMBER.
     diagnoseFTP() found us_ftp_android storing its dates as plain numbers -
     46359 rather than a date cell - because the column had never been
     formatted as a date. Those rows fell straight through this function
     unchanged, and the damage was silent in the worst way: `new Date(46359)`
     is not an error, it is 46 seconds after the 1970 epoch. The row kept its
     place, passed the isNaN guard in rowsToRecords, and then sat ~57 years
     before any window the page can select, so the chart was empty and
     nothing anywhere said why.

     Sheets counts days from 1899-12-30. The range guard keeps this away from
     numbers that are not dates: 20000 is 1954 and 80000 is 2119, so a count
     or a revenue figure landing in a date column is still returned untouched
     for the isNaN check to reject, rather than being silently dressed up as
     a plausible day. */
  if(typeof v === 'number' && isFinite(v) && v > 20000 && v < 80000){
    const dt = new Date(Date.UTC(1899,11,30) + Math.floor(v)*86400000);
    const y=dt.getUTCFullYear(), mo=dt.getUTCMonth()+1, d=dt.getUTCDate();
    return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }
  return v;
}

/* A plain "2026-12-27" is read by the browser as midnight in London, which is
   still the 26th in New York. This gives the start of that day on the clock of
   whoever is looking, so everyone sees the same date. */
function dayOf(v){ return new Date(typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v+'T00:00:00' : v); }

// Given any date-shaped input (ISO string, JS Date, gviz "Date(y,m,d)"
// string, "6/1/2024", or plain-text ISO), return a short human label like
// "01 Jun 24". Uses toISODateString as a normalizer so mixed cell types
// in the source sheet — where some cells are real dates and others are
// text — all render correctly instead of producing "Invalid Date".
function fmtDate(s){
  const iso = toISODateString(s);
  const d = dayOf(iso);
  if(isNaN(d)) return String(s||''); // last-resort: at least show the raw string, not "Invalid Date"
  return d.getDate()+' '+d.toLocaleDateString('en-US',{month:'short'})+' '+String(d.getFullYear()).slice(2);
}
// Format a USD total: millions once it's >= $1M, otherwise thousands.
function fmtMoney(v){
  v=v||0;
  if(Math.abs(v)>=1e6)return '$'+(v/1e6).toFixed(2)+'M';
  return '$'+(v/1000).toFixed(0)+'K';
}
// Format a plain count: millions once >= 1M, otherwise thousands.
function fmtNum(v){
  v=v||0;
  if(Math.abs(v)>=1e6)return (v/1e6).toFixed(2)+'M';
  return (v/1000).toFixed(0)+'K';
}
function rgba(hex,a){const r=parseInt(hex.slice(1,3),16),g=parseInt(hex.slice(3,5),16),b=parseInt(hex.slice(5,7),16);return `rgba(${r},${g},${b},${a})`;}

function cv(name){return getComputedStyle(document.body).getPropertyValue(name).trim();}
const COLORS={get ios(){return cv('--ios')},get android(){return cv('--android')},get blue(){return cv('--blue')},get green(){return cv('--green')},get amber(){return cv('--amber')},get coral(){return cv('--coral')},get yellow(){return cv('--yellow')},get red(){return cv('--red')},get purple(){return cv('--purple')},get cyan(){return cv('--cyan')}};
const CARD_COLORS={
  iapRevenue:['#00e5c3','#34c759'],
  iapPayers:['#4d9fff','#5ac8fa'],
  iapRate:['#a87cf0','#ec0a9b'],
  iapArppu:['#ffb800','#ff9500'],
  adsArpdau:['#64d2ff','#00e5c3','#ffb800','#a87cf0','#ff4d6d'],
  adsViewer:'#ffb800',adsEcpm:'#4d9fff',adsImp:'#a87cf0',adsRevenue:'#00c47a',adsDau:'#ff4d6d'
};

// ── CHANGE LOG & ROLLOUT DATA (from MSS_Change_Log_Summary spreadsheet) ──
const CHANGELOGS={
  ios:[
    {date:'2026-01-06',label:'Winter Pass + Player Upgrades launch (1.25.1)'},
    {date:'2026-01-08',label:'Adjust discrepancy fix (1.25.3)'},
    {date:'2026-02-03',label:'Managers Pass + progression overhaul (1.26.2)'},
    {date:'2026-02-04',label:'iOS IAP Adjust verification fix (1.26.3)'},
    {date:'2026-02-06',label:'Store-specific IAP ID fix (1.26.4)'},
    {date:'2026-02-27',label:'License/rack progression rework (1.27.1)'},
    {date:'2026-03-13',label:'AB assignment logging fix (1.28.1)'},
    {date:'2026-03-18',label:'Remote Config logging improved (1.28.2)'},
    {date:'2026-05-03',label:'VIP Rush + Guided FTUE + cloud save (1.30.3)'},
    {date:'2026-05-15',label:'Player Upgrades + Premium Racks (1.31.0)'},
    {date:'2026-05-19',label:'Ad threshold RC update (1.31.1)'},
    {date:'2026-06-22',label:'Unity/SDK upgrade + EMS/Hot Products (1.32.3)'},
    {date:'2026-06-26',label:'Premium Racks date fix + bundles (1.34.0)'},
  ],
  android:[
    {date:'2026-01-06',label:'Storage rack pickability fix (1.25.2)'},
    {date:'2026-01-08',label:'Adjust discrepancy fix (1.25.3)'},
    {date:'2026-01-16',label:'Managers Pass + progression update (1.26.0)'},
    {date:'2026-01-20',label:'Expansion wall glitch fix (1.26.1)'},
    {date:'2026-01-24',label:'EMS + Manager Pass polish (1.26.2)'},
    {date:'2026-02-03',label:'Firebase/Adjust SDK update (1.26.3)'},
    {date:'2026-02-13',label:'License/rack progression rework (1.27.0)'},
    {date:'2026-02-13',label:'Compensation panel added (1.27.1)'},
    {date:'2026-03-02',label:'FTUE + Firebase ads test rework (1.28.0)'},
    {date:'2026-03-12',label:'AB assignment logging fix (1.28.1)'},
    {date:'2026-03-18',label:'Remote Config logging improved (1.28.2)'},
    {date:'2026-03-23',label:'VIP Rush + Guided FTUE launch (1.29.0)'},
    {date:'2026-03-31',label:'Offline controls/Gadsme fix (1.29.1)'},
    {date:'2026-04-10',label:'Cloud save + FTUE rework (1.30.0)'},
    {date:'2026-04-14',label:'Cloud sync reliability fix (1.30.1)'},
    {date:'2026-04-17',label:'Save system reliability update (1.30.2)'},
    {date:'2026-04-21',label:'Save panel user ID fix (1.30.3)'},
    {date:'2026-05-04',label:'Player Upgrades + Premium Racks (1.31.0)'},
    {date:'2026-05-16',label:'Unity/SDK upgrade + EMS/Hot Products (1.32.0)'},
    {date:'2026-05-21',label:'Price tag + ad threshold update (1.32.1)'},
    {date:'2026-05-22',label:'Loading screen improvement (1.32.2)'},
    {date:'2026-06-09',label:'AppLovin migration + JSON AB fixes (1.32.3)'},
    {date:'2026-06-13',label:'Summer Pass + immersive ads (1.33.0)'},
  ]
};
const ROLLOUTS={
  ios:[
    {name:'Love Pass',start:'2025-02-20',end:'2026-04-01'},
    {name:'VIP Rush',start:'2026-06-02',end:null},
    {name:'Anzu rollout',start:'2026-04-03',end:null},
    {name:'Premium Racks',start:'2026-06-01',end:'2026-06-19'},
    {name:'Summer Pass',start:'2026-06-23',end:null},
    {name:'Player Upgrades',start:'2026-06-18',end:null},
    {name:'Canada Day bundle',start:'2026-06-23',end:'2026-07-02'},
    {name:'Cart discount rollout',start:'2026-02-25',end:'2026-03-17'},
    {name:'Checkout guide',start:'2026-04-06',end:null},
  ],
  android:[
    {name:'Rolling offer',start:'2026-06-02',end:'2026-06-18'},
    {name:'Love Pass',start:'2026-02-20',end:'2026-02-25'},
    {name:'Compensation test',start:'2026-02-21',end:'2026-04-13'},
    {name:'Summer Pass',start:'2026-06-04',end:'2026-06-08'},
    {name:'VIP Rush Wednesday',start:'2026-06-10',end:'2026-06-12'},
    {name:'Season pass',start:'2026-01-23',end:'2026-06-17'},
    {name:'Eid ul Azha',start:'2026-05-23',end:'2026-06-18'},
    {name:'Canada Day',start:'2026-06-23',end:'2026-07-02'},
  ]
};

// Builds a Chart.js annotation config: dotted vertical lines at every changelog/rollout
// date that falls within the chart's own date axis. Only active for a single platform
// (iOS or Android) — deliberately returns {} for 'both'/'compare' so lines never show
// when both platforms are blended together.
let showChangeLogs=true, showTrendLines=true;
function globalToggle(kind,val,btn){
  if(kind==='changelog') showChangeLogs=val; else showTrendLines=val;
  const grp=kind==='changelog'?'#global-changelog-pills':'#global-trendline-pills';
  document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderActive();
}

function buildLogAnnotations(dates, plat){
  if(!showChangeLogs) return {};
  const anns={};
  // Only draw lines for a single, specific platform. When the chart is blending
  // both platforms together ('both' or 'compare'), skip annotations entirely —
  // a combined view can't attribute a line to one OS cleanly, so show nothing.
  const plats = (plat==='ios'||plat==='android') ? [plat] : [];
  let n=0;
  plats.forEach(p=>{
    const color = p==='ios' ? cv('--ios') : cv('--android');
    const ptag  = p==='ios' ? 'iOS' : 'Android';
    (CHANGELOGS[p]||[]).forEach(cl=>{
      const idx=dates.indexOf(cl.date);
      if(idx<0) return;
      const key='cl'+(n++);
      anns[key]={
        type:'line', xMin:idx, xMax:idx,
        borderColor: rgba(color,0.85), borderWidth:1.5, borderDash:[5,4],
        label:{display:false, content:['\u25CF '+ptag+' change log', cl.label], position:'start',
          backgroundColor:cv('--card2'), color:cv('--t1'), font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:13.5}, padding:7, borderRadius:6},
        enter({element}){element.label.options.display=true; return true;},
        leave({element}){element.label.options.display=false; return true;}
      };
    });
    (ROLLOUTS[p]||[]).forEach(ro=>{
      [['start',ro.start],['end',ro.end]].forEach(([k,d])=>{
        if(!d) return;
        const idx=dates.indexOf(d);
        if(idx<0) return;
        const key='ro'+(n++);
        anns[key]={
          type:'line', xMin:idx, xMax:idx,
          borderColor: rgba(color,0.85), borderWidth:1.5, borderDash:[1,3],
          label:{display:false, content:['\u25CF '+ptag+' rollout '+(k==='start'?'start':'end'), ro.name], position:'end',
            backgroundColor:cv('--card2'), color:cv('--t1'), font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:13.5}, padding:7, borderRadius:6},
          enter({element}){element.label.options.display=true; return true;},
          leave({element}){element.label.options.display=false; return true;}
        };
      });
    });
  });
  return anns;
}

function dsLine(label,data,color,dash){
  /* spanGaps: a missing day mid-series bridges rather than splitting the line
     in two, which reads as a rendering fault rather than absent data. */
  return {label,data,borderColor:color,backgroundColor:rgba(color,0.08),borderWidth:2.75,pointRadius:0,pointHoverRadius:5,tension:0.3,fill:false,spanGaps:true,borderDash:dash?[4,4]:undefined};
}

const BASE_CFG = {
  responsive:true, maintainAspectRatio:false,
  plugins:{
    legend:{labels:{color:cv('--t2'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15.5,weight:'500'}}},
    tooltip:{backgroundColor:cv('--card2'),borderColor:cv('--borderB'),borderWidth:1,titleColor:cv('--t1'),bodyColor:cv('--t2'),padding:10,titleFont:{family:"'Segoe UI', system-ui, Arial, sans-serif"},titleFont:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:14.5,weight:'600'},bodyFont:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:14}}
  },
  scales:{
    x:{grid:{color:cv('--grid')},ticks:{color:cv('--tick'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15,weight:'500'},maxTicksLimit:12}},
    y:{grid:{color:cv('--grid')},ticks:{color:cv('--t2'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15,weight:'500'}},beginAtZero:true}
  }
};

function mkChart(id,type,labels,datasets,yFmt,yOpts,logAnnotations){
  const el=document.getElementById(id);
  if(!el)return null;
  if(el._chart)el._chart.destroy();
  const yAxis={grid:{color:cv('--grid')},ticks:{color:cv('--t2'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15,weight:'500'},callback:yFmt||undefined},beginAtZero:true};
  if(yOpts)Object.assign(yAxis,yOpts);
  const cfg={
    responsive:true, maintainAspectRatio:false,
    plugins:{
      legend:{labels:{color:cv('--t2'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15.5,weight:'500'}}},
      tooltip:{mode:'index',intersect:false,backgroundColor:cv('--card2'),borderColor:cv('--borderB'),borderWidth:1,titleColor:cv('--t1'),bodyColor:cv('--t2'),padding:10,titleFont:{family:"'Segoe UI', system-ui, Arial, sans-serif"},titleFont:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:14.5,weight:'600'},bodyFont:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:14},callbacks:{label:function(ctx){var v=ctx.parsed.y;var s=(v==null)?'\u2014':(yFmt?yFmt(v):v.toLocaleString());return ctx.dataset.label+': '+s;}}},
      annotation:{annotations:logAnnotations||{}},
      /* the page's Trend Lines switch: src/shared/trend-line.js draws them */
      trendLine:showTrendLines?undefined:false
    },
    interaction:{mode:'index',intersect:false},
    scales:{
      x:{grid:{color:cv('--grid')},ticks:{color:cv('--tick'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15,weight:'500'},maxTicksLimit:12}},
      y:yAxis
    }
  };
  el._chart=new Chart(el,{type,data:{labels,datasets},options:cfg});
  return el._chart;
}

function computeDataMaxDate(){
  let mx=0;
  const scan=arr=>arr&&arr.forEach(r=>{
    const t=dayOf(r.date||r.install_day||r.week||r.day).getTime();
    if(Number.isFinite(t)&&t>mx)mx=t;
  });
  Object.values(RAW).forEach(scan);
  return mx ? new Date(mx) : new Date();
}
let DATA_MAX_DATE = computeDataMaxDate();
function dateInPeriod(s,per){
  const d=dayOf(s);
  if(per && typeof per==='object'){
    // Custom date range: {start,end}, both inclusive.
    if(per.start && d<dayOf(per.start))return false;
    if(per.end && d>dayOf(per.end))return false;
    return true;
  }
  if(per==='all')return true;
  if(per==='2024')return d.getFullYear()===2024;
  if(per==='2025')return d.getFullYear()===2025;
  if(per==='2026')return d.getFullYear()===2026;
  if(per==='30d'){const c=new Date(DATA_MAX_DATE);c.setDate(c.getDate()-30);return d>=c;}
  if(per==='90d'){const c=new Date(DATA_MAX_DATE);c.setDate(c.getDate()-90);return d>=c;}
  return true;
}

// ── STATE ──
let ovPlat='ios', ovPer='90d';
let ltvCountry='all', ltvMetric='d0', ltvPlat='ios';
let stickPlat='ios', stickMetric='stickiness';
let retPlat='ios', retMetric='all', ratioPlat='ios', ftpPlat='ios';
let iapPlat='ios', iapPer='90d';
let cohPlat='android', cohType='Rewarded';
let netRevPlat='android', netRevNetwork='all', netRevPer='90d';
let purRatePlat='both';

let adsPlat='ios', adsType='all', adsPer='90d';

// ── IAP ──
function iapFilter(v,btn){
  iapPlat=v;
  document.querySelectorAll('#iap-plat-pills .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderIAP();
}
function iapPeriod(v,btn){
  iapPer=v;
  document.querySelectorAll('#iap-period-pills .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderIAP();
}
function iapRangeApply(){
  const s=document.getElementById('iap-range-start').value, e=document.getElementById('iap-range-end').value;
  if(!s && !e) return;
  iapPer={start:s||null, end:e||null};
  document.querySelectorAll('#iap-period-pills .pill').forEach(p=>p.classList.remove('active'));
  renderIAP();
}
function iapRangeClear(){
  document.getElementById('iap-range-start').value='';
  document.getElementById('iap-range-end').value='';
  iapPer='all';
  document.querySelectorAll('#iap-period-pills .pill').forEach(p=>p.classList.remove('active'));
  document.querySelector('#iap-period-pills .pill').classList.add('active');
  renderIAP();
}
function purRateFilter(v,btn){
  purRatePlat=v;
  document.querySelectorAll('#purrate-plat-pills .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderPurRate();
}

/* Daily series for a KPI card's wave. Only the report theme reads data-spark
   (src/shared/report-pro.js); without it the attribute is inert. */
function SP(a,d){
  const v=[],ds=[];
  (a||[]).forEach((x,i)=>{ if(x==null)return; x=Number(x); /* Number(null) is 0: a missing day is not a zero day */ if(x!==null&&isFinite(x)){ v.push(+x.toPrecision(6)); ds.push((d&&d[i])||''); } });
  return v.length>1 ? ' data-spark="'+v.join(',')+'"'+(d?' data-spark-dates="'+ds.join(',')+'"':'') : '';
}

function renderIAP(){
  const isUSiOS = iapPlat==='us_ios', isUSAnd = iapPlat==='us_android';
  const effPlat = isUSiOS ? 'ios' : isUSAnd ? 'android' : iapPlat;
  const iosSrc = isUSiOS ? (RAW.ios_iap_us||[]) : (isUSAnd ? [] : RAW.ios_iap);
  const andSrc = isUSAnd ? (RAW.android_iap_us||[]) : (isUSiOS ? [] : RAW.android_iap);
  const ios=iosSrc.filter(r=>dateInPeriod(r.date,iapPer));
  const and=andSrc.filter(r=>dateInPeriod(r.date,iapPer));

  // Build a unified, date-aligned view so "Both" can be summed correctly.
  const dates=Array.from(new Set([...ios.map(r=>r.date),...and.map(r=>r.date)])).sort();
  const iMap={}, aMap={};
  ios.forEach(r=>iMap[r.date]=r);
  and.forEach(r=>aMap[r.date]=r);
  const labels=dates.map(fmtDate);

  // KPIs
  const el=document.getElementById('iap-kpis');
  if(effPlat==='both'){
    const iRev=ios.reduce((s,r)=>s+(r.proceeds||0),0);
    const aRev=and.reduce((s,r)=>s+(r.proceeds||0),0);
    const iPay=ios.reduce((s,r)=>s+(r.paying_users||0),0);
    const aPay=and.reduce((s,r)=>s+(r.buyers||0),0);
    el.innerHTML=`
      <div class="kpi-card"${SP(dates.map(d=>((iMap[d]||{}).proceeds||0)+((aMap[d]||{}).proceeds||0)),dates)}><div class="kpi-label">Total IAP Revenue</div><div class="kpi-value">${fmtMoney(iRev+aRev)}</div><div class="kpi-sub">iOS + Android</div></div>
      <div class="kpi-card"${SP(ios.map(r=>r.proceeds),ios.map(r=>r.date))}><div class="kpi-label">iOS Total Revenue</div><div class="kpi-value">${fmtMoney(iRev)}</div><div class="kpi-sub">${ios.length} days</div></div>
      <div class="kpi-card"${SP(and.map(r=>r.proceeds),and.map(r=>r.date))}><div class="kpi-label">Android Total Revenue</div><div class="kpi-value">${fmtMoney(aRev)}</div><div class="kpi-sub">${and.length} days</div></div>
      <div class="kpi-card"${SP(dates.map(d=>((iMap[d]||{}).paying_users||0)+((aMap[d]||{}).buyers||0)),dates)}><div class="kpi-label">Total Paying Users</div><div class="kpi-value">${fmtNum(iPay+aPay)}</div><div class="kpi-sub">iOS + Android</div></div>`;
  } else if(effPlat==='ios'){
    const iRev=ios.reduce((s,r)=>s+(r.proceeds||0),0);
    const iPurch=ios.reduce((s,r)=>s+(r.purchases||0),0);
    const avgAR=ios.reduce((s,r)=>s+(r.arppu||0),0)/ios.length;
    const avgPR=ios.reduce((s,r)=>s+(r.purchase_rate||0),0)/ios.length*100;
    const lbl=isUSiOS?'US iOS':'iOS';
    el.innerHTML=`
      <div class="kpi-card"${SP(ios.map(r=>r.proceeds),ios.map(r=>r.date))}><div class="kpi-label">${lbl} Total Revenue</div><div class="kpi-value">${fmtMoney(iRev)}</div><div class="kpi-sub">${ios.length} days</div></div>
      <div class="kpi-card"${SP(ios.map(r=>r.purchases),ios.map(r=>r.date))}><div class="kpi-label">${lbl} Total Purchases</div><div class="kpi-value">${fmtNum(iPurch)}</div><div class="kpi-sub">transactions</div></div>
      <div class="kpi-card"${SP((effPlat==='ios'?ios:and).map(r=>r.arppu),(effPlat==='ios'?ios:and).map(r=>r.date))}><div class="kpi-label">${lbl} Avg ARPPU</div><div class="kpi-value">$${avgAR.toFixed(2)}</div><div class="kpi-sub">per paying user/day</div></div>
      <div class="kpi-card"${SP(ios.map(r=>r.purchase_rate),ios.map(r=>r.date))}><div class="kpi-label">${lbl} Avg Purchase Rate</div><div class="kpi-value">${avgPR.toFixed(2)}%</div><div class="kpi-sub">payers / active users</div></div>`;
  } else {
    const aRev=and.reduce((s,r)=>s+(r.proceeds||0),0);
    const aBuyers=and.reduce((s,r)=>s+(r.buyers||0),0);
    const avgAR=and.reduce((s,r)=>s+(r.arppu||0),0)/and.length;
    const avgPR=and.reduce((s,r)=>s+(r.purchase_rate||0),0)/and.length*1000;
    const lbl=isUSAnd?'US Android':'Android';
    el.innerHTML=`
      <div class="kpi-card"${SP(and.map(r=>r.proceeds),and.map(r=>r.date))}><div class="kpi-label">${lbl} Total Revenue</div><div class="kpi-value">${fmtMoney(aRev)}</div><div class="kpi-sub">${and.length} days</div></div>
      <div class="kpi-card"${SP(and.map(r=>r.buyers),and.map(r=>r.date))}><div class="kpi-label">${lbl} Avg Buyers/Day</div><div class="kpi-value">${(aBuyers/and.length).toFixed(0)}</div><div class="kpi-sub">avg daily buyers</div></div>
      <div class="kpi-card"${SP((effPlat==='ios'?ios:and).map(r=>r.arppu),(effPlat==='ios'?ios:and).map(r=>r.date))}><div class="kpi-label">${lbl} Avg ARPPU</div><div class="kpi-value">$${avgAR.toFixed(2)}</div><div class="kpi-sub">per paying user/day</div></div>
      <div class="kpi-card"${SP(and.map(r=>r.purchase_rate),and.map(r=>r.date))}><div class="kpi-label">${lbl} Purchase Rate</div><div class="kpi-value">${avgPR.toFixed(3)}&permil;</div><div class="kpi-sub">buyers / active users</div></div>`;
  }

  // Charts
  const iSer=f=>dates.map(dt=>iMap[dt]?f(iMap[dt]):null);
  const aSer=f=>dates.map(dt=>aMap[dt]?f(aMap[dt]):null);

  const ds_arppu=[];
  if(effPlat!=='android') ds_arppu.push(dsLine(isUSiOS?'US iOS':'iOS',iSer(r=>r.arppu),CARD_COLORS.iapArppu[0]));
  if(effPlat!=='ios')     ds_arppu.push(dsLine(isUSAnd?'US Android':'Android',aSer(r=>r.arppu),CARD_COLORS.iapArppu[1]));
  mkChart('c-arppu','line',labels,ds_arppu,v=>'$'+v.toFixed(2),null,buildLogAnnotations(dates,effPlat));

  const ds_p=[];
  if(effPlat!=='android') ds_p.push(dsLine((isUSiOS?'US iOS':'iOS')+' Paying Users',iSer(r=>r.paying_users),CARD_COLORS.iapPayers[0]));
  if(effPlat!=='ios')     ds_p.push(dsLine((isUSAnd?'US Android':'Android')+' Paying Users',aSer(r=>r.buyers),CARD_COLORS.iapPayers[1]));
  mkChart('c-purchases','line',labels,ds_p,v=>v.toLocaleString(),null,buildLogAnnotations(dates,effPlat));

  const ds_pr=[];
  if(effPlat!=='android') ds_pr.push(dsLine((isUSiOS?'US iOS':'iOS')+' Revenue',iSer(r=>r.proceeds),CARD_COLORS.iapRevenue[0]));
  if(effPlat!=='ios')     ds_pr.push(dsLine((isUSAnd?'US Android':'Android')+' Revenue',aSer(r=>r.proceeds),CARD_COLORS.iapRevenue[1]));
  mkChart('c-proceeds','line',labels,ds_pr,v=>'$'+v.toFixed(0),null,buildLogAnnotations(dates,effPlat));

  renderPurRate();
}

function renderPurRate(){
  if(purRatePlat==='us_ios' || purRatePlat==='us_android'){
    const src = purRatePlat==='us_ios' ? RAW.ios_iap_us : RAW.android_iap_us;
    const rows=(src||[]).filter(r=>dateInPeriod(r.date,iapPer));
    const dates=rows.map(r=>r.date);
    const labels=dates.map(fmtDate);
    const wantPlat = purRatePlat==='us_ios' ? 'iOS' : 'Android';
    const ds_us=[dsLine('US '+wantPlat+' Purchase Rate %',rows.map(r=>(r.purchase_rate||0)*100),CARD_COLORS.iapRate[purRatePlat==='us_ios'?0:1])];
    mkChart('c-purrate','line',labels,ds_us,v=>v.toFixed(3)+'%',null,buildLogAnnotations(dates,purRatePlat));
    return;
  }
  const ios2=RAW.ios_iap.filter(r=>dateInPeriod(r.date,iapPer));
  const and2=RAW.android_iap.filter(r=>dateInPeriod(r.date,iapPer));
  const dates2=Array.from(new Set([...ios2.map(r=>r.date),...and2.map(r=>r.date)])).sort();
  const iMap2={}, aMap2={};
  ios2.forEach(r=>iMap2[r.date]=r);
  and2.forEach(r=>aMap2[r.date]=r);
  const labels2=dates2.map(fmtDate);
  const iSer2=f=>dates2.map(dt=>iMap2[dt]?f(iMap2[dt]):null);
  const aSer2=f=>dates2.map(dt=>aMap2[dt]?f(aMap2[dt]):null);
  const ds_rate=[];
  if(purRatePlat!=='android') ds_rate.push(dsLine('iOS %',iSer2(r=>r.purchase_rate!=null?r.purchase_rate*100:null),CARD_COLORS.iapRate[0]));
  if(purRatePlat!=='ios')     ds_rate.push(dsLine('Android \u2030',aSer2(r=>r.purchase_rate!=null?r.purchase_rate*1000:null),CARD_COLORS.iapRate[1]));
  mkChart('c-purrate','line',labels2,ds_rate,v=>v.toFixed(3),null,buildLogAnnotations(dates2,purRatePlat));
}

// ── OVERVIEW ──
function ovFilter(axis,v,btn){
  if(axis==='plat') ovPlat=v; else ovPer=v;
  const grp=axis==='plat'?'#ov-plat-pills':'#ov-period-pills';
  document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderOverview();
}
function ovRangeApply(){
  const s=document.getElementById('ov-range-start').value, e=document.getElementById('ov-range-end').value;
  if(!s && !e) return;
  ovPer={start:s||null, end:e||null};
  document.querySelectorAll('#ov-period-pills .pill').forEach(p=>p.classList.remove('active'));
  renderOverview();
}
function ovRangeClear(){
  document.getElementById('ov-range-start').value='';
  document.getElementById('ov-range-end').value='';
  ovPer='all';
  document.querySelectorAll('#ov-period-pills .pill').forEach(p=>p.classList.remove('active'));
  document.querySelector('#ov-period-pills .pill').classList.add('active');
  renderOverview();
}

// Compute ARPDAU series + totals for a platform selection ('both'|'ios'|'android').
function ovSeries(sel, dates){
  const wantIos=sel!=='android', wantAnd=sel!=='ios';
  const iapByDate={};
  if(wantIos) RAW.ios_iap.forEach(r=>{ iapByDate[r.date]=(iapByDate[r.date]||0)+(r.proceeds||0); });
  if(wantAnd) RAW.android_iap.forEach(r=>{ iapByDate[r.date]=(iapByDate[r.date]||0)+(r.proceeds||0); });

  const adRevByDate={}, dauByApp={};
  RAW.user_activity.forEach(r=>{
    if(r.ad_type!=='ALL')return; // use the pre-aggregated ALL rows directly as the overall total
    const isIos=r.app&&r.app.includes('iOS');
    if(isIos&&!wantIos)return;
    if(!isIos&&!wantAnd)return;
    adRevByDate[r.date]=(adRevByDate[r.date]||0)+(r.est_revenue||0);
    if(!dauByApp[r.date])dauByApp[r.date]={};
    dauByApp[r.date][r.app]=Math.max(dauByApp[r.date][r.app]||0, r.dau||0);
  });
  const dauByDate={};
  Object.keys(dauByApp).forEach(dt=>{ dauByDate[dt]=Object.values(dauByApp[dt]).reduce((s,v)=>s+v,0); });

  /* Where each source reports, per platform. A day with no row is MISSING, not
     zero: ads and IAP come from different places and stop on different days. */
  const has={};
  if(wantIos) has['iOS IAP']=dateFlags(RAW.ios_iap);
  if(wantAnd) has['Android IAP']=dateFlags(RAW.android_iap);
  const adRows=RAW.user_activity.filter(r=>r.ad_type==='ALL'&&r.app);
  if(wantIos) has['iOS ads']=dateFlags(adRows.filter(r=>r.app.includes('iOS')));
  if(wantAnd) has['Android ads']=dateFlags(adRows.filter(r=>!r.app.includes('iOS')));
  const iapKeys=Object.keys(has).filter(k=>/IAP$/.test(k)), adKeys=Object.keys(has).filter(k=>/ads$/.test(k));
  const hasIap=dt=>iapKeys.every(k=>has[k][dt]), hasAd=dt=>adKeys.every(k=>has[k][dt]);

  /* Only days with ads, IAP and DAU. IAP alone over DAU is not ARPDAU. */
  const arpdau=dates.map(dt=>{
    const dau=dauByDate[dt]||0;
    if(!dau||!hasIap(dt)||!hasAd(dt))return null;
    return ((iapByDate[dt]||0)+(adRevByDate[dt]||0))/dau;
  });
  const totIap=dates.reduce((s,dt)=>s+(iapByDate[dt]||0),0);
  const totAd=dates.reduce((s,dt)=>s+(adRevByDate[dt]||0),0);
  /* Per-day values for the card graphs: null where the source has no row. */
  const iapDays=dates.map(dt=>hasIap(dt)?(iapByDate[dt]||0):null);
  const adDays=dates.map(dt=>hasAd(dt)?(adRevByDate[dt]||0):null);
  return {arpdau, totIap, totAd, iapDays, adDays, revDays:addDays(iapDays,adDays),
    iapNote:ovGapNote(has,iapKeys,dates), adNote:ovGapNote(has,adKeys,dates)};
}

/* The gap note goes first: a card shows one line and cuts off the end of it. */
function ovSub(note,text){ return note ? note+' &middot; '+text : text; }
/* iOS and Android notes as one, without saying the same thing twice. */
function ovBoth(i,a){ return i===a ? i : [i&&'iOS '+i,a&&'Android '+a].filter(Boolean).join(', '); }

function dateFlags(rows){ const o={}; (rows||[]).forEach(r=>{ if(r.date) o[r.date]=1; }); return o; }
function addDays(a,b){ return a.map((v,i)=>v==null||b[i]==null?null:v+b[i]); }
function sumDays(a){ return a.reduce((s,v)=>s+(v||0),0); }

/* "ads to 9 Dec": says which source does not cover the whole axis, so a short
   total is never read as a complete one. Empty when every source covers it. */
function ovGapNote(has,keys,dates){
  const shortDate=d=>{ const x=new Date(d+'T00:00:00'); return x.getDate()+' '+x.toLocaleDateString('en-US',{month:'short'}); };
  return keys.map(k=>{
    const on=dates.filter(d=>has[k][d]);
    const name=keys.length>1 ? k : k.replace(/^(iOS|Android) /,'');
    if(!dates.length||on.length===dates.length) return '';
    if(!on.length) return 'no '+name;
    const first=on[0], last=on[on.length-1];
    if(last!==dates[dates.length-1]) return (first!==dates[0]?name+' '+shortDate(first)+' to ':name+' to ')+shortDate(last);
    if(first!==dates[0]) return name+' from '+shortDate(first);
    return name+' missing '+(dates.length-on.length)+' days';
  }).filter(Boolean).join(', ');
}

function renderOverview(){
  // Build the full date axis (union across platforms) for the chosen period.
  const dateSet={};
  /* Every source counts, not user_activity alone: when that tab stopped on
     9 Dec, all IAP revenue after it vanished from the totals with no warning. */
  const inAxis=r=>{ if(r.date&&dateInPeriod(r.date,ovPer)) dateSet[r.date]=1; };
  RAW.user_activity.forEach(inAxis);
  if(ovPlat!=='android') RAW.ios_iap.forEach(inAxis);
  if(ovPlat!=='ios') RAW.android_iap.forEach(inAxis);
  const dates=Object.keys(dateSet).sort();
  const labels=dates.map(fmtDate);

  if(ovPlat==='compare'){
    const ios=ovSeries('ios',dates), and=ovSeries('android',dates);
    const totIap=ios.totIap+and.totIap, totAd=ios.totAd+and.totAd, totRev=totIap+totAd;
    const iapDays=addDays(ios.iapDays,and.iapDays), adDays=addDays(ios.adDays,and.adDays), revDays=addDays(iapDays,adDays);
    /* Shares only from days every source reports, or the source that stopped
       first would look small. */
    const both=sumDays(revDays), share=arr=>both? sumDays(arr.map((v,i)=>revDays[i]==null?0:v))/both*100 : 0;
    const iapShare=share(iapDays), adShare=share(adDays);
    /* Compare pairs every other measure by platform, but revenue was only ever
       shown combined - so the one question this view exists to answer, which
       platform the money came from, had no card. The IAP tab splits it, but
       that is IAP alone; this is IAP + Ad, the same total the card above it
       reports. */
    const iosRev=ios.totIap+ios.totAd, andRev=and.totIap+and.totAd;
    const iosShare=share(ios.revDays), andShare=share(and.revDays);
    const join=(...n)=>n.filter(Boolean).join(', ');
    const iosNote=join(ios.adNote,ios.iapNote), andNote=join(and.adNote,and.iapNote);
    const iapNote=ovBoth(ios.iapNote,and.iapNote), adNote=ovBoth(ios.adNote,and.adNote);
    const of=iosNote||andNote ? '% on shared days' : '% of total';
    const v=arr=>arr.filter(x=>x!=null&&isFinite(x));
    const mean=arr=>{const f=v(arr);return f.reduce((s,x)=>s+x,0)/(f.length||1);};
    document.getElementById('ov-kpis').innerHTML=`
      <div class="kpi-card"${SP(ios.arpdau,dates)}><div class="kpi-label">Avg ARPDAU &mdash; iOS</div><div class="kpi-value">$${mean(ios.arpdau).toFixed(4)}</div><div class="kpi-sub">(IAP + Ad) / DAU</div></div>
      <div class="kpi-card"${SP(and.arpdau,dates)}><div class="kpi-label">Avg ARPDAU &mdash; Android</div><div class="kpi-value">$${mean(and.arpdau).toFixed(4)}</div><div class="kpi-sub">(IAP + Ad) / DAU</div></div>
      <div class="kpi-card"${SP(ios.revDays,dates)}><div class="kpi-label">Total Revenue &mdash; iOS</div><div class="kpi-value">${fmtMoney(iosRev)}</div><div class="kpi-sub">${ovSub(iosNote,'IAP + Ad &middot; '+iosShare.toFixed(1)+of)}</div></div>
      <div class="kpi-card"${SP(and.revDays,dates)}><div class="kpi-label">Total Revenue &mdash; Android</div><div class="kpi-value">${fmtMoney(andRev)}</div><div class="kpi-sub">${ovSub(andNote,'IAP + Ad &middot; '+andShare.toFixed(1)+of)}</div></div>
      <div class="kpi-card"${SP(revDays,dates)}><div class="kpi-label">Total Revenue</div><div class="kpi-value">${fmtMoney(totRev)}</div><div class="kpi-sub">${ovSub(join(adNote,iapNote),'iOS + Android, period')}</div></div>
      <div class="kpi-card"${SP(iapDays,dates)}><div class="kpi-label">Total IAP Revenue</div><div class="kpi-value">${fmtMoney(totIap)}</div><div class="kpi-sub">${ovSub(iapNote,'iOS + Android &middot; '+iapShare.toFixed(1)+of)}</div></div>
      <div class="kpi-card"${SP(adDays,dates)}><div class="kpi-label">Total Ad Revenue</div><div class="kpi-value">${fmtMoney(totAd)}</div><div class="kpi-sub">${ovSub(adNote,'iOS + Android &middot; '+adShare.toFixed(1)+of)}</div></div>`;
    mkChart('c-ov-arpdau','line',labels,[
      dsLine('ARPDAU \u2014 iOS', ios.arpdau, COLORS.ios),
      dsLine('ARPDAU \u2014 Android', and.arpdau, COLORS.android),
    ],v2=>'$'+v2.toFixed(4),null,buildLogAnnotations(dates,'compare'));
    renderLTV();
    renderStickiness();
    renderOverviewExtras();
    return;
  }

  const s=ovSeries(ovPlat,dates);
  /* Today is still being written, so it stays out of the line and the average.
     Only today: this used to drop the last day of any range, which cut a
     finished day off every chart and left a single date at $0. */
  const today=toISODateString(new Date().toISOString());
  const arpdau=s.arpdau.map((v,i)=> dates[i]>=today ? null : v);

  // KPIs
  const valid=arpdau.filter(v=>v!=null&&isFinite(v));
  const avgArpdau=valid.reduce((s,v)=>s+v,0)/(valid.length||1);
  const totIap=s.totIap, totAd=s.totAd, totRev=totIap+totAd;
  /* Shares only from days both sources report, see Compare above. */
  const both=sumDays(s.revDays), share=arr=>both? sumDays(arr.map((v,i)=>s.revDays[i]==null?0:v))/both*100 : 0;
  const iapShare=share(s.iapDays), adShare=share(s.adDays);
  const gaps=[s.adNote,s.iapNote].filter(Boolean).join(', ');
  const of=gaps ? '% on shared days' : '% of total';
  const platLbl=ovPlat==='both'?'iOS + Android':ovPlat==='ios'?'iOS':'Android';
  document.getElementById('ov-kpis').innerHTML=`
    <div class="kpi-card"${SP(arpdau,dates)}><div class="kpi-label">Avg Blended ARPDAU</div><div class="kpi-value">$${avgArpdau.toFixed(4)}</div><div class="kpi-sub">(IAP + Ad) / DAU</div></div>
    <div class="kpi-card"${SP(s.revDays,dates)}><div class="kpi-label">Total Revenue</div><div class="kpi-value">${fmtMoney(totRev)}</div><div class="kpi-sub">${ovSub(gaps,'IAP + Ad, period')}</div></div>
    <div class="kpi-card"${SP(s.iapDays,dates)}><div class="kpi-label">Total IAP Revenue</div><div class="kpi-value">${fmtMoney(totIap)}</div><div class="kpi-sub">${ovSub(s.iapNote,platLbl+' &middot; '+iapShare.toFixed(1)+of)}</div></div>
    <div class="kpi-card"${SP(s.adDays,dates)}><div class="kpi-label">Total Ad Revenue</div><div class="kpi-value">${fmtMoney(totAd)}</div><div class="kpi-sub">${ovSub(s.adNote,'all ad types, est. &middot; '+adShare.toFixed(1)+of)}</div></div>`;

  mkChart('c-ov-arpdau','line',labels,[dsLine('Blended ARPDAU',arpdau,COLORS.cyan)],v=>'$'+v.toFixed(4),null,buildLogAnnotations(dates,ovPlat));


  renderLTV();
  renderStickiness();
  renderOverviewExtras();
}

// ── Stickiness (lives on Overview, respects Period filter) ──
function stickFilter(axis,v,btn){
  if(axis==='plat') stickPlat=v; else stickMetric=v;
  const grp=axis==='plat'?'#stick-plat-pills':'#stick-metric-pills';
  document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderStickiness();
}

function renderStickiness(){
  const isUS = stickPlat==='us_ios' || stickPlat==='us_android';
  /* One tab now; country is a column. Same shape as the LTV split above. */
  const src = (RAW.stickiness_combined||[]).filter(r =>
    r.country===(isUS ? COUNTRY_US : COUNTRY_ALL));
  const effPlat = stickPlat==='us_ios' ? 'ios' : stickPlat==='us_android' ? 'android' : stickPlat;
  const wantIos=effPlat!=='android', wantAnd=effPlat!=='ios';
  // MAU is a trailing 30-day metric, so during the first ~month after each platform's
  // launch it is artificially low and inflates stickiness. Skip that ramp-up per platform
  // (Android launched Jun 2024, iOS ~late Jul 2024) so the axis stays readable.
  const START_IOS='2024-09-04', START_AND='2024-07-01';
  // For a combined view, start where both have matured (the later of the two).
  const STICK_START = effPlat==='ios' ? START_IOS
                    : effPlat==='android' ? START_AND
                    : (START_IOS>START_AND?START_IOS:START_AND);
  const byDate={};
  (src||[]).forEach(r=>{
    if(r.plat==='ios'&&!wantIos)return;
    if(r.plat==='android'&&!wantAnd)return;
    if(r.date<STICK_START)return;
    if(!dateInPeriod(r.date,ovPer))return;
    const b=byDate[r.date]||(byDate[r.date]={dau:0,mau:0});
    b.dau+=(r.dau||0); b.mau+=(r.mau||0);
  });
  const dates=Object.keys(byDate).sort();
  const labels=dates.map(fmtDate);

  let ds, fmt, yOpts;
  if(stickMetric==='dau'){
    ds=[dsLine('DAU', dates.map(dt=>byDate[dt].dau), COLORS.blue)];
    fmt=v=>v.toLocaleString();
  } else if(stickMetric==='mau'){
    ds=[dsLine('MAU', dates.map(dt=>byDate[dt].mau), COLORS.amber)];
    fmt=v=>v.toLocaleString();
  } else {
    ds=[dsLine('Stickiness % (DAU/MAU)', dates.map(dt=>byDate[dt].mau? (byDate[dt].dau/byDate[dt].mau)*100 : null), COLORS.green)];
    fmt=v=>v.toFixed(1)+'%';
    yOpts={beginAtZero:false}; // auto-scale around the actual range so changes are visible
  }
  mkChart('c-ov-stick','line',labels,ds,fmt,yOpts,buildLogAnnotations(dates,stickPlat));
}

// ── Overview extras: retention, D7/D30 ratio, FTP conversion ──
// The Whale Revenue Share card was removed on request; the `whale` tab is
// still loaded, so bringing the card back needs only its markup and a render.
function pillActive(grp,btn){document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));btn.classList.add('active');}
function retFilter(axis,v,btn){if(axis==='plat')retPlat=v;else retMetric=v;pillActive(axis==='plat'?'#ret-plat-pills':'#ret-metric-pills',btn);renderRetention();}
function ftpFilter(v,btn){ftpPlat=v;pillActive('#ftp-plat-pills',btn);renderFTP();}

function renderOverviewExtras(){ renderRetention(); renderFTP(); }

/* ── Saying why a chart is empty, instead of drawing nothing ───────────
   A card whose series comes out empty used to render as blank axes, which
   reads as "the metric is zero" when it almost always means the data never
   arrived. chartNote replaces the canvas with the reason; chartNoteClear
   puts the canvas back when there is something to draw. */
function chartNote(id,msg){
  const el=document.getElementById(id);
  if(!el) return;
  if(el._chart){ el._chart.destroy(); el._chart=null; }
  el.style.display='none';
  const box=el.parentNode;
  let note=box.querySelector('.chart-note');
  if(!note){
    note=document.createElement('div');
    note.className='chart-note';
    note.style.cssText='display:flex;align-items:center;justify-content:center;height:100%;'
      +'padding:18px 22px;box-sizing:border-box;text-align:center;line-height:1.6;'
      +'font-size:14px;color:var(--t2)';
    box.appendChild(note);
  }
  note.innerHTML=msg;
  note.style.display='flex';
}
function chartNoteClear(id){
  const el=document.getElementById(id);
  if(!el) return;
  el.style.display='';
  const note=el.parentNode.querySelector('.chart-note');
  if(note) note.style.display='none';
}
function maxDateOf(rows){
  let mx='';
  (rows||[]).forEach(r=>{ const d=r.date||''; if(d>mx) mx=d; });
  return mx;
}

// helper: aggregate weekly rows across platforms with a revenue/payer-weighted or simple approach
const WEEKLY_START='2026-01-12'; // first week with meaningful (non-noise) data
function weeklyPlatFilter(rows,plat){
  const wi=plat!=='android', wa=plat!=='ios';
  return rows.filter(r=>r.week>=WEEKLY_START && ((r.plat==='ios'&&wi)||(r.plat==='android'&&wa)));
}

function renderRetention(){
  const isUS = retPlat==='us_ios' || retPlat==='us_android';
  const src = isUS ? RAW.retention_us : RAW.retention;
  const effPlat = retPlat==='us_ios' ? 'ios' : retPlat==='us_android' ? 'android' : retPlat;
  /* This chart has no picker, so it keeps the opening window: older rows fetched
     for another section's dates must not stretch it. */
  const newest=(src||[]).reduce((m,r)=>r.week>m?r.week:m,'');
  const oldest=newest && new Date(new Date(newest+'T00:00:00Z').getTime()-(LOAD_STAGES[0]+6)*86400000).toISOString().slice(0,10);
  const rows=weeklyPlatFilter(src||[], effPlat).filter(r=>r.week>=oldest);
  // payer-weighted average across platforms per week
  /* A blank cell in the tab means that week has not reached day N yet, but
     rowsToRecords hands it over as 0. Each metric therefore keeps its own
     payer weight and leaves those cells out: the line stops at the last
     finished week instead of dropping to 0%. */
  const byWeek={};
  rows.forEach(r=>{
    const b=byWeek[r.week]||(byWeek[r.week]={w:{},s:{},rd7:0,rd30:0});
    const p=r.payers||0;
    ['d1','d3','d7','d30'].forEach(k=>{
      if(!(r[k]>0)) return;
      b.w[k]=(b.w[k]||0)+p; b.s[k]=(b.s[k]||0)+r[k]*p;
    });
    if(r.ret_d7>0&&r.ret_d30>0){ b.rd7+=r.ret_d7; b.rd30+=r.ret_d30; }
  });
  const weeks=Object.keys(byWeek).sort();
  const labels=weeks.map(fmtDate);
  const ser=(k)=>weeks.map(w=>byWeek[w].w[k]? byWeek[w].s[k]/byWeek[w].w[k] : null);
  const d7d30=weeks.map(w=>{const b=byWeek[w];return b.rd7>0? (b.rd30/b.rd7)*100 : null;});
  const METS=[['d1','D1',COLORS.cyan],['d3','D3',COLORS.yellow],['d7','D7',COLORS.ios],['d30','D30',COLORS.purple]];
  let ds;
  if(retMetric==='d7d30'){
    ds=[dsLine('D7\u2192D30 Stickiness %', d7d30, COLORS.red)];
  } else {
    const shown=retMetric==='all'?METS:METS.filter(m=>m[0]===retMetric);
    ds=shown.map(m=>dsLine('Retention '+m[1], ser(m[0]), m[2]));
  }
  mkChart('c-ov-ret','line',labels,ds,v=>v.toFixed(1)+'%',null,buildLogAnnotations(weeks,retPlat));
}

/* ── First-Time Payer Conversion ───────────────────────────────────────
   This card was drawing nothing, and a blank chart here is worse than an
   error: "0.000%" and "no rows arrived" look identical.

   There are three ways it can come out empty, and they need three
   different fixes, so the card now names which one happened.

   The quiet one is staleness. ovPer defaults to '90d', and '90d' is
   measured back from DATA_MAX_DATE - which computeDataMaxDate takes as
   the newest date in ANY tab, not in this one. So if the `ftp` tab stops
   being written while every other tab stays fresh, the window slides off
   the end of this tab's data and the whole series falls outside it. Every
   other chart keeps working, and this one goes blank with no complaint.
   That is the 'stale' branch below, and it reports both dates so the
   answer is visible on the card: last row 12 Aug, window starts 4 Sep.

   The tab is filled by ftp.js in the till-date Apps Script project
   (syncAllFTP, daily at 06:00, trailing LOOKBACK_DAYS=10). A stale tab
   almost always means that trigger stopped, not that the page is wrong. */
function renderFTP(){
  const ID='c-ov-ftp';

  if(ftpPlat==='us_ios'||ftpPlat==='us_android'){
    const src=(ftpPlat==='us_ios'?RAW.us_ftp_ios:RAW.us_ftp_android)||[];
    const label=ftpPlat==='us_ios'?'US iOS First-Time Payer Conversion %':'US Android First-Time Payer Conversion %';
    const tab=ftpPlat==='us_ios'?'us_ftp_ios':'us_ftp_android';
    const rows=src.filter(r=>dateInPeriod(r.date,ovPer));
    if(!rows.length){ chartNote(ID, ftpEmptyReason(src,tab)); return; }
    chartNoteClear(ID);
    const dates=rows.map(r=>r.date);
    const labels=dates.map(fmtDate);
    /* `rate` is already on the percentage scale: ftp.js writes
       apiConvRate * 100 into the sheet. Multiplying again here put the
       line 100x too high - 0.21% was drawn as 21%. */
    const conv=rows.map(r=>r.rate);
    mkChart(ID,'line',labels,[dsLine(label,conv,COLORS.coral)],v=>v.toFixed(3)+'%',null,buildLogAnnotations(dates,ftpPlat));
    return;
  }

  const wi=ftpPlat!=='android', wa=ftpPlat!=='ios';
  const src=(RAW.ftp||[]).filter(r=>!(r.plat==='ios'&&!wi)&&!(r.plat==='android'&&!wa));
  const byDate={};
  src.forEach(r=>{
    if(!dateInPeriod(r.date,ovPer))return;
    const b=byDate[r.date]||(byDate[r.date]={fp:0,inst:0});
    b.fp+=r.first_payers; b.inst+=r.installs;
  });
  const dates=Object.keys(byDate).sort();
  if(!dates.length){ chartNote(ID, ftpEmptyReason(src,'ftp')); return; }
  const conv=dates.map(dt=>byDate[dt].inst? (byDate[dt].fp/byDate[dt].inst)*100 : null);
  if(conv.every(v=>v==null)){
    chartNote(ID,'The <code>ftp</code> tab has rows in this period, but every one of them '
      +'reports <strong>zero installs</strong>, so a conversion rate cannot be divided out. '
      +'Check the installs column in the tab.');
    return;
  }
  chartNoteClear(ID);
  const labels=dates.map(fmtDate);
  mkChart(ID,'line',labels,[dsLine('First-Time Payer Conversion %',conv,COLORS.coral)],v=>v.toFixed(3)+'%',null,buildLogAnnotations(dates,ftpPlat));
}

/* Which of the two empty cases this is, said in full. `rows` is the tab's
   data for the selected platform BEFORE the period filter. */
function ftpEmptyReason(rows,tab){
  const tabName='<code>'+tab+'</code>';
  if(!rows||!rows.length){
    return 'No rows reached this chart from the '+tabName+' tab. Either the tab is empty or '
      +'it did not load &mdash; open the console and check '
      +'<code>__mss3dDiagnostics.'+tab+'</code>, which reports the tab’s row count and headers.';
  }
  const last=maxDateOf(rows);
  const cut=new Date(DATA_MAX_DATE);
  if(ovPer==='30d') cut.setDate(cut.getDate()-30);
  else if(ovPer==='90d') cut.setDate(cut.getDate()-90);
  const cutISO=toISODateString(cut);
  const windowText=(ovPer==='30d'||ovPer==='90d')
    ? 'the selected '+ovPer+' window starts <strong>'+fmtDate(cutISO)+'</strong>'
    : 'the selected period';
  return 'The '+tabName+' tab is <strong>stale</strong>. Its newest row is '
    +'<strong>'+fmtDate(last)+'</strong>, and '+windowText+', so nothing falls inside it. '
    +'Other cards still look fine because the window is measured from the newest date in '
    +'<em>any</em> tab, not this one. Widen the period to see the older data, and check the '
    +'<code>syncAllFTP</code> trigger in the till-date Apps Script project.';
}

function ltvFilter(axis,v,btn){
  if(axis==='country') ltvCountry=v;
  else if(axis==='plat') ltvPlat=v;
  else ltvMetric=v;
  const grp=axis==='country'?'#ltv-country-pills':axis==='plat'?'#ltv-plat-pills':'#ltv-metric-pills';
  document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderLTV();
}

// Linearly interpolates over interior null/undefined gaps in a numeric series
// (e.g. a date where the raw metric came back as 0/missing from the source
// pipeline). Leading/trailing nulls are left alone — there's nothing to
// interpolate between. This avoids broken/gapped lines for isolated bad days.
function fillGaps(arr){
  const out=arr.slice();
  let i=0;
  while(i<out.length){
    if(out[i]==null){
      let j=i;
      while(j<out.length && out[j]==null) j++;
      if(i>0 && j<out.length){
        const a=out[i-1], b=out[j], span=j-(i-1);
        for(let k=i;k<j;k++) out[k]=a+(b-a)*((k-(i-1))/span);
      }
      i=j;
    } else i++;
  }
  return out;
}

function renderLTV(){
  /* One tab now, split here: Country and LTV Type are columns, and the
     platform is derived from the app name because there is no plat column. */
  const wantCountry = ltvCountry==='us' ? COUNTRY_US : COUNTRY_ALL;
  const src = (RAW.ltv_combined||[]).filter(r =>
    r.country===wantCountry && r.ltv_type===LTV_TYPE);

  // Build per-platform, per-date averaged values across the chosen period.
  function platData(plat){
    const byDate={};
    src.forEach(r=>{
      if(ltvPlatOf(r.app)!==plat)return;
      if(!dateInPeriod(r.date,ovPer))return;
      const b=byDate[r.date]||(byDate[r.date]={d0:[],d7:[],d28:[]});
      if(r.d0)b.d0.push(r.d0);
      if(r.d7)b.d7.push(r.d7);
      if(r.d28)b.d28.push(r.d28);
    });
    return byDate;
  }
  const avg=arr=>arr&&arr.length?arr.reduce((s,v)=>s+v,0)/arr.length:null;

  if(ltvPlat==='compare'){
    const iosD=platData('ios'), andD=platData('android');
    const dates=Array.from(new Set([...Object.keys(iosD),...Object.keys(andD)])).sort();
    const labels=dates.map(fmtDate);
    // In compare mode show a single horizon for clarity (All falls back to D0).
    const metric = ltvMetric==='all' ? 'd0' : ltvMetric;
    const mlbl={d0:'D0',d7:'D7',d28:'D28'}[metric];
    const ser=(d)=>fillGaps(dates.map(dt=>d[dt]?avg(d[dt][metric]):null));
    const ds=[
      dsLine('LTV '+mlbl+' \u2014 iOS', ser(iosD), COLORS.ios),
      dsLine('LTV '+mlbl+' \u2014 Android', ser(andD), COLORS.android),
    ];
    mkChart('c-ov-ltv','line',labels,ds,v=>'$'+v.toFixed(3),null,buildLogAnnotations(dates,'compare'));
    return;
  }

  const byDate=platData(ltvPlat);
  const dates=Object.keys(byDate).sort();
  const labels=dates.map(fmtDate);
  const series=m=>fillGaps(dates.map(dt=>avg(byDate[dt][m])));

  let ds;
  if(ltvMetric==='all'){
    ds=[
      dsLine('LTV D0', series('d0'),  COLORS.blue),
      dsLine('LTV D7', series('d7'),  COLORS.yellow),
      dsLine('LTV D28',series('d28'), COLORS.purple),
    ];
  } else {
    const lbl={d0:'LTV D0',d7:'LTV D7',d28:'LTV D28'}[ltvMetric];
    const col={d0:COLORS.blue,d7:COLORS.yellow,d28:COLORS.purple}[ltvMetric];
    ds=[dsLine(lbl, series(ltvMetric), col)];
  }
  mkChart('c-ov-ltv','line',labels,ds,v=>'$'+v.toFixed(3),null,buildLogAnnotations(dates,ltvPlat));
}

// ── COHORT ──
function cohFilter(axis,v,btn){
  if(axis==='plat') cohPlat=v; else cohType=v;
  const grp=axis==='plat'?'#coh-plat-pills':'#coh-type-pills';
  document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderCohort();
}

// ── NETWORK REVENUE SHARE ──
const NETREV_PALETTE=['#5AC8FA','#34C759','#FF9F0A','#FF375F','#BF5AF2','#64D2FF','#FFD60A','#30D158','#FF6482','#AC8AFA','#40C8E0','#FF9500','#66D4CF','#D0A6FF','#8E8E93'];
function netRevFilter(axis,v,btn){
  if(axis==='plat'){
    netRevPlat=v;
    document.querySelectorAll('#netrev-plat-pills .pill').forEach(p=>p.classList.remove('active'));
    btn.classList.add('active');
  } else if(axis==='per'){
    netRevPer=v;
    document.querySelectorAll('#netrev-period-pills .pill').forEach(p=>p.classList.remove('active'));
    btn.classList.add('active');
  } else {
    netRevNetwork=v;
  }
  renderNetRev();
}
function netRevRangeApply(){
  const s=document.getElementById('netrev-range-start').value, e=document.getElementById('netrev-range-end').value;
  if(!s && !e) return;
  netRevPer={start:s||null, end:e||null};
  document.querySelectorAll('#netrev-period-pills .pill').forEach(p=>p.classList.remove('active'));
  renderNetRev();
}
function netRevRangeClear(){
  document.getElementById('netrev-range-start').value='';
  document.getElementById('netrev-range-end').value='';
  netRevPer='all';
  document.querySelectorAll('#netrev-period-pills .pill').forEach(p=>p.classList.remove('active'));
  document.querySelector('#netrev-period-pills .pill').classList.add('active');
  renderNetRev();
}
function renderNetRev(){
  const appStr=netRevPlat==='android'?'Android':'iOS';
  const rows=RAW.network_rev.filter(r=>r.app&&r.app.includes(appStr)&&dateInPeriod(r.date,netRevPer));

  const totals={};
  rows.forEach(r=>{ totals[r.network]=(totals[r.network]||0)+(r.revenue||0); });
  const grandTotal=Object.values(totals).reduce((s,v)=>s+v,0);

  // Populate the network <select> once per platform's available network list.
  const sel=document.getElementById('netrev-network-select');
  const wantOptions=['all',...Object.keys(totals).sort((a,b)=>totals[b]-totals[a])];
  const haveOptions=Array.from(sel.options).map(o=>o.value);
  if(JSON.stringify(haveOptions)!==JSON.stringify(wantOptions)){
    const keep=sel.value;
    sel.innerHTML='<option value="all">All Networks</option>'+
      Object.keys(totals).sort((a,b)=>totals[b]-totals[a]).map(n=>`<option value="${n}">${n}</option>`).join('');
    sel.value = wantOptions.includes(keep) ? keep : 'all';
    netRevNetwork = sel.value;
  }

  /* per day: the revenue, and how many networks earned any */
  const perDay={};
  rows.forEach(r=>{ const x=perDay[r.date]||(perDay[r.date]={}); x[r.network]=(x[r.network]||0)+(r.revenue||0); });
  const nDays=Object.keys(perDay).sort(), earned=k=>Object.values(perDay[k]);
  document.getElementById('netrev-kpis').innerHTML=
    `<div class="kpi-card"${SP(nDays.map(k=>earned(k).reduce((a,v)=>a+v,0)),nDays)}><div class="kpi-label">Total Ad Revenue</div><div class="kpi-value">${fmtMoney(grandTotal)}</div><div class="kpi-sub">${netRevPlat==='android'?'Android':'iOS'}, selected period</div></div>`+
    `<div class="kpi-card"${SP(nDays.map(k=>earned(k).filter(v=>v>0).length),nDays)}><div class="kpi-label">Networks Active</div><div class="kpi-value">${Object.keys(totals).length}</div><div class="kpi-sub">with revenue &gt; 0</div></div>`;

  let entries;
  if(netRevNetwork==='all'){
    entries=Object.entries(totals).sort((a,b)=>b[1]-a[1]);
  } else {
    entries=[[netRevNetwork, totals[netRevNetwork]||0]];
  }

  const labels=entries.map(([n])=>n);
  const shareData=entries.map(([,v])=>grandTotal? (v/grandTotal)*100 : 0);
  const colors=labels.map((l,i)=> NETREV_PALETTE[i%NETREV_PALETTE.length]);
  const maxShare=Math.max(0,...shareData);

  const barLabelPlugin={
    id:'netrevBarLabels',
    afterDatasetsDraw(chart){
      const {ctx}=chart;
      const meta=chart.getDatasetMeta(0);
      ctx.save();
      ctx.font="400 14px 'Segoe UI', system-ui, sans-serif";
      ctx.fillStyle=cv('--t1');
      ctx.textBaseline='middle';
      meta.data.forEach((bar,i)=>{
        const v=shareData[i];
        ctx.fillText(v.toFixed(2)+'%', bar.x+6, bar.y);
      });
      ctx.restore();
    }
  };

  const el=document.getElementById('c-netrev-share');
  if(el._chart) el._chart.destroy();
  el._chart=new Chart(el,{
    type:'bar',
    data:{labels, datasets:[{label:'Revenue Share %', data:shareData, backgroundColor:colors, borderRadius:4, maxBarThickness:28}]},
    plugins:[barLabelPlugin],
    options:{
      indexAxis:'y', responsive:true, maintainAspectRatio:false,
      layout:{padding:{right:40}},
      plugins:{
        legend:{display:false},
        tooltip:{backgroundColor:cv('--card2'),borderColor:cv('--borderB'),borderWidth:1,titleColor:cv('--t1'),bodyColor:cv('--t2'),padding:10,titleFont:{family:"'Segoe UI', system-ui, Arial, sans-serif"},titleFont:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:14.5,weight:'600'},bodyFont:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:14},
          callbacks:{label:ctx=>{
            const [,rev]=entries[ctx.dataIndex];
            return ctx.parsed.x.toFixed(2)+'% \u2014 '+fmtMoney(rev);
          }}
        }
      },
      scales:{
        x:{grid:{color:cv('--grid')},ticks:{color:cv('--t2'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15,weight:'500'},callback:v=>v+'%'},beginAtZero:true, suggestedMax:maxShare*1.15},
        y:{grid:{color:cv('--grid')},ticks:{color:cv('--tick'),font:{family:"'Segoe UI', system-ui, Arial, sans-serif",size:15,weight:'500'}}}
      }
    }
  });
}

// The d0,d1,...,d7,d10,d14,d18,d21,d24,d27,d30 fields in RAW.cohort are
// per-day (not cumulative) values, sampled only at those specific days since
// install. Days in between (8,9,11,12,13,15,16,17,19,20,22,23,25,26) are
// missing. To get a true cumulative total through day N, we linearly
// interpolate the missing days between each pair of known sample points
// (following the local growth trend) and then sum every day 0..N.
const COHORT_SAMPLE_DAYS=[0,1,2,3,4,5,6,7,10,14,18,21,24,27,30];
function cohortDailySeries(r){
  const known=COHORT_SAMPLE_DAYS.map(d=>({day:d,val:r['d'+d]||0}));
  const daily=new Array(31).fill(0);
  known.forEach(k=>{daily[k.day]=k.val;});
  for(let i=0;i<known.length-1;i++){
    const a=known[i], b=known[i+1];
    const span=b.day-a.day;
    if(span>1){
      for(let d=a.day+1; d<b.day; d++){
        const t=(d-a.day)/span;
        daily[d]=a.val+(b.val-a.val)*t;
      }
    }
  }
  return daily;
}
function cumulate(r){
  const daily=cohortDailySeries(r);
  const sumTo=n=>{let s=0; for(let d=0;d<=n;d++) s+=daily[d]; return s;};
  return {cumD0:sumTo(0), cumD7:sumTo(7), cumD27:sumTo(27)};
}

function renderCohort(){
  const isUS = cohPlat==='us_android' || cohPlat==='us_ios';
  const src = isUS ? (RAW.cohort_us||[]) : RAW.cohort;
  const appStr=(cohPlat==='android'||cohPlat==='us_android')?'Android':'iOS';
  let rows=src.filter(r=>r.app&&r.app.includes(appStr)&&r.ad_type===cohType);
  rows=rows.filter(r=>dateInPeriod(r.install_day,adsPer));
  rows.sort((a,b)=>a.install_day.localeCompare(b.install_day));

  // Each of D0/D7/D27 matures at a different point after install (0, 7, and
  // 27 days respectively). Rather than dropping a whole install-day cohort
  // until D27 is complete, keep every cohort and only null out the metrics
  // that aren't mature yet for that install day — so D0 extends up through
  // the most recent install day, D7 extends up through ~7 days ago, and D27
  // extends up through ~27 days ago.
  const elapsed=r=>Math.round((DATA_MAX_DATE-dayOf(r.install_day))/86400000);
  rows=rows.filter(r=>elapsed(r)>=0);

  const dlabels=rows.map(r=>fmtDate(r.install_day));
  const rawDates=rows.map(r=>r.install_day);
  const cum=rows.map(cumulate);
  const d0v =rows.map((r,i)=>elapsed(r)>=0  ? cum[i].cumD0  : null);
  const d7v =rows.map((r,i)=>elapsed(r)>=7  ? cum[i].cumD7  : null);
  const d27v=rows.map((r,i)=>elapsed(r)>=27 ? cum[i].cumD27 : null);
  mkChart('c-coh-trend','line',dlabels,[
    dsLine('D0',d0v,COLORS.cyan),
    dsLine('D7',d7v,COLORS.ios),
    dsLine('D27',d27v,COLORS.yellow),
  ],v=>v.toFixed(2),null,buildLogAnnotations(rawDates,cohPlat));
}


// ── ADS ──
function adsFilter(axis,v,btn){
  if(axis==='plat') adsPlat=v; else if(axis==='type') adsType=v; else adsPer=v;
  const grp=axis==='plat'?'#ads-plat-pills':axis==='type'?'#ads-type-pills':'#ads-period-pills';
  document.querySelectorAll(grp+' .pill').forEach(p=>p.classList.remove('active'));
  btn.classList.add('active');
  renderAds();
}
function adsRangeApply(){
  const s=document.getElementById('ads-range-start').value, e=document.getElementById('ads-range-end').value;
  if(!s && !e) return;
  adsPer={start:s||null, end:e||null};
  document.querySelectorAll('#ads-period-pills .pill').forEach(p=>p.classList.remove('active'));
  renderAds();
}
function adsRangeClear(){
  document.getElementById('ads-range-start').value='';
  document.getElementById('ads-range-end').value='';
  adsPer='all';
  document.querySelectorAll('#ads-period-pills .pill').forEach(p=>p.classList.remove('active'));
  document.querySelector('#ads-period-pills .pill').classList.add('active');
  renderAds();
}

function renderAds(){
  const isUS = adsPlat==='us_ios' || adsPlat==='us_android';
  let d = isUS ? (RAW.user_activity_us||[]) : RAW.user_activity;
  if(adsPlat==='ios'||adsPlat==='us_ios') d=d.filter(r=>r.app&&r.app.includes('iOS'));
  else if(adsPlat==='android'||adsPlat==='us_android') d=d.filter(r=>r.app&&r.app.includes('Android'));
  d=d.filter(r=> adsType==='all' ? r.ad_type==='ALL' : r.ad_type===adsType);
  d=d.filter(r=>dateInPeriod(r.date,adsPer));

  const byDate={};
  d.forEach(r=>{
    if(!byDate[r.date])byDate[r.date]={avr:0,n_avr:0,ecpm:0,n_ecpm:0,imp:0,n_imp:0,rev:0,dau:0};
    const x=byDate[r.date];
    x.avr+=(r.ad_viewer_rate||0); x.n_avr++;
    x.ecpm+=(r.ecpm||0); x.n_ecpm++;
    x.imp+=(r.imp_dau||0); x.n_imp++;
    x.rev+=(r.est_revenue||0);
    x.dau=Math.max(x.dau,r.dau||0);
  });

  let dates=Object.keys(byDate).sort();
  // Drop trailing dates where this filter's ad metrics are all zero — this
  // happens on the most recent 1-2 days because the ad-network pipeline
  // hasn't finished processing yet, not because performance actually
  // dropped. Only trims from the end (immature days), never from the middle.
  while(dates.length>1){
    const last=byDate[dates[dates.length-1]];
    const isImmature = last.avr===0 && last.ecpm===0 && last.imp===0;
    if(isImmature) dates.pop(); else break;
  }
  const labels=dates.map(fmtDate);
  const avr=dates.map(dt=>(byDate[dt].avr/byDate[dt].n_avr)*100);
  const ecpm=dates.map(dt=>byDate[dt].ecpm/byDate[dt].n_ecpm);
  const imp=dates.map(dt=>byDate[dt].imp/byDate[dt].n_imp);
  const rev=dates.map(dt=>byDate[dt].rev);
  const dau=dates.map(dt=>byDate[dt].dau);

  const avgAVR=avr.filter(Boolean).reduce((s,v)=>s+v,0)/(avr.filter(Boolean).length||1);
  const avgECPM=ecpm.filter(Boolean).reduce((s,v)=>s+v,0)/(ecpm.filter(Boolean).length||1);
  const avgImp=imp.filter(Boolean).reduce((s,v)=>s+v,0)/(imp.filter(Boolean).length||1);
  const totalRev=dates.reduce((s,dt)=>s+(byDate[dt].rev||0),0);

  document.getElementById('ads-kpis').innerHTML=`
    <div class="kpi-card"${SP(rev,dates)}><div class="kpi-label">Total Ad Revenue</div><div class="kpi-value">$${(totalRev/1e6).toFixed(2)}M</div><div class="kpi-sub">est. period total</div></div>
    <div class="kpi-card"${SP(avr,dates)}><div class="kpi-label">Avg Ad Viewer Rate</div><div class="kpi-value">${avgAVR.toFixed(1)}%</div><div class="kpi-sub">DAV / DAU</div></div>
    <div class="kpi-card"${SP(ecpm,dates)}><div class="kpi-label">Avg eCPM</div><div class="kpi-value">$${avgECPM.toFixed(2)}</div><div class="kpi-sub">per 1,000 impressions</div></div>
    <div class="kpi-card"${SP(imp,dates)}><div class="kpi-label">Avg Imp / DAU</div><div class="kpi-value">${avgImp.toFixed(2)}</div><div class="kpi-sub">impressions per user</div></div>`;

  const col=adsPlat==='ios'?COLORS.ios:adsPlat==='android'?COLORS.android:COLORS.purple;
  // Ad Viewer Rate chart: start from 2024-07-26 onward (earlier dates excluded from this chart only).
  const avrStart='2024-07-26';
  const avrDates=dates.filter(dt=>dt>=avrStart);
  const avrLabels=avrDates.map(fmtDate);
  const avrVals=avrDates.map(dt=>(byDate[dt].avr/byDate[dt].n_avr)*100);
  renderAvrByType(avrStart);

  const ecpmStart='2024-07-24';
  const ecpmDates=dates.filter(dt=>dt>=ecpmStart);
  const ecpmLabels=ecpmDates.map(fmtDate);
  const ecpmVals=ecpmDates.map(dt=>byDate[dt].ecpm/byDate[dt].n_ecpm);
  mkChart('c-ecpm','line',ecpmLabels,[dsLine('eCPM USD',ecpmVals,CARD_COLORS.adsEcpm)],v=>'$'+v.toFixed(2),null,buildLogAnnotations(ecpmDates,adsPlat));

  // Imp per DAU chart: start from 2024-07-26 onward (earlier dates excluded from this chart only).
  const impStart='2024-07-26';
  const impDates=dates.filter(dt=>dt>=impStart);
  const impLabels=impDates.map(fmtDate);
  const impVals=impDates.map(dt=>byDate[dt].imp/byDate[dt].n_imp);
  mkChart('c-impdau','line',impLabels,[dsLine('Imp per DAU',impVals,CARD_COLORS.adsImp)],v=>v.toFixed(2),null,buildLogAnnotations(impDates,adsPlat));
  mkChart('c-adrev','line',labels,[dsLine('Est. Revenue $',rev,CARD_COLORS.adsRevenue)],v=>'$'+v.toFixed(0),null,buildLogAnnotations(dates,adsPlat));
  mkChart('c-dau','line',labels,[dsLine('DAU',dau,CARD_COLORS.adsDau)],v=>v.toLocaleString(),null,buildLogAnnotations(dates,adsPlat));

  renderArpdauByType();
  renderRevShare();

  // Cohort impressions chart lives in this page now, with its own filters
  renderCohort();

  // Network revenue share chart, also lives in this page with its own filters
  renderNetRev();
}

// ── Revenue Share by Ad Type (each type's % of the ALL total) ──
function renderRevShare(){
  let d=RAW.user_activity;
  if(adsPlat==='ios') d=d.filter(r=>r.app&&r.app.includes('iOS'));
  else if(adsPlat==='android') d=d.filter(r=>r.app&&r.app.includes('Android'));
  d=d.filter(r=>dateInPeriod(r.date,adsPer));

  const TYPES=['Rewarded','Interstitial','Banner','App Open'];
  const totals={};
  d.forEach(r=>{ totals[r.ad_type]=(totals[r.ad_type]||0)+(r.est_revenue||0); });
  const allTotal=totals['ALL']||0;

  /* each day's share, for the graph on the card */
  const byDay={};
  d.forEach(r=>{ const x=byDay[r.date]||(byDay[r.date]={}); x[r.ad_type]=(x[r.ad_type]||0)+(r.est_revenue||0); });
  const days=Object.keys(byDay).sort().filter(k=>byDay[k].ALL>0);
  const cards=TYPES.map(t=>{
    const share=allTotal? (totals[t]||0)/allTotal*100 : 0;
    return `<div class="kpi-card"${SP(days.map(k=>(byDay[k][t]||0)/byDay[k].ALL*100),days)}><div class="kpi-label">${t} Revenue Share</div><div class="kpi-value">${share.toFixed(1)}%</div><div class="kpi-sub">${fmtMoney(totals[t]||0)} of ${fmtMoney(allTotal)}</div></div>`;
  }).join('');
  document.getElementById('ads-revshare-kpis').innerHTML=cards;
}

// ── ARPDAU per ad type (compares all four types; uses Platform + Period only) ──
/* Ad Viewer Rate by ad type - the same shape as ARPDAU by Ad Type: one line
   per type, each sourced only from rows whose ad_type matches that exact name
   (ALL<-ALL, Rewarded<-Rewarded ...), never re-derived from the others. A
   day's rate per type is the mean of that type's ad_viewer_rate across apps,
   the same rule the single-line chart used, so the ALL line is unchanged.
   Honours Platform, Ad Type and the date filter. */
function renderAvrByType(avrStart){
  const isUS = adsPlat==='us_ios' || adsPlat==='us_android';
  let d = isUS ? (RAW.user_activity_us||[]) : RAW.user_activity;
  if(adsPlat==='ios'||adsPlat==='us_ios') d=d.filter(r=>r.app&&r.app.includes('iOS'));
  else if(adsPlat==='android'||adsPlat==='us_android') d=d.filter(r=>r.app&&r.app.includes('Android'));
  d=d.filter(r=>dateInPeriod(r.date,adsPer) && r.date>=avrStart);

  const TYPES=['ALL','Rewarded','Interstitial','Banner','App Open'];
  const TCOL={ALL:CARD_COLORS.adsArpdau[0],Rewarded:CARD_COLORS.adsArpdau[1],Interstitial:CARD_COLORS.adsArpdau[2],Banner:CARD_COLORS.adsArpdau[3],'App Open':CARD_COLORS.adsArpdau[4]};
  const shown = (adsType==='all') ? TYPES : TYPES.filter(t=>t===adsType);

  const byDate={};
  d.forEach(r=>{
    if(shown.indexOf(r.ad_type)<0) return;
    const b=byDate[r.date]||(byDate[r.date]={});
    const x=b[r.ad_type]||(b[r.ad_type]={sum:0,n:0});
    x.sum+=(r.ad_viewer_rate||0); x.n++;
  });
  const dates=Object.keys(byDate).sort();
  // trailing days the ad pipeline has not finished yet read as zero, not as a drop
  while(dates.length>1){
    const last=byDate[dates[dates.length-1]];
    if(shown.every(t=>!(last[t]&&last[t].sum>0))) dates.pop(); else break;
  }
  const labels=dates.map(fmtDate);
  const ds=shown.map(t=>dsLine(t==='ALL'?'All types':t, dates.map(dt=>{
    const x=byDate[dt][t]; return x&&x.n ? (x.sum/x.n)*100 : null;
  }), TCOL[t]));
  mkChart('c-avr','line',labels,ds,v=>v.toFixed(1)+'%',null,buildLogAnnotations(dates,adsPlat));
}

function renderArpdauByType(){
  const isUS = adsPlat==='us_ios' || adsPlat==='us_android';
  let d = isUS ? (RAW.user_activity_us||[]) : RAW.user_activity;
  if(adsPlat==='ios'||adsPlat==='us_ios') d=d.filter(r=>r.app&&r.app.includes('iOS'));
  else if(adsPlat==='android'||adsPlat==='us_android') d=d.filter(r=>r.app&&r.app.includes('Android'));
  d=d.filter(r=>dateInPeriod(r.date,adsPer));
  d=d.filter(r=>r.date!=='2026-07-06'); // excluded: immature/incomplete data for this date across all ad types

  const TYPES=['ALL','Rewarded','Interstitial','Banner','App Open'];
  const TCOL={ALL:CARD_COLORS.adsArpdau[0],Rewarded:CARD_COLORS.adsArpdau[1],Interstitial:CARD_COLORS.adsArpdau[2],Banner:CARD_COLORS.adsArpdau[3],'App Open':CARD_COLORS.adsArpdau[4]};
  // Honor the Ad Type filter: one line when a type is selected, all five on 'all'.
  // Each line is sourced only from rows whose ad_type column matches that exact name
  // (Rewarded<-Rewarded, Banner<-Banner, ALL<-ALL) — never re-derived from the others.
  const shown = (adsType==='all') ? TYPES : TYPES.filter(t=>t===adsType);

  // Per date: total DAU (max per app, summed across apps) and per-ad_type revenue.
  const byDate={};
  d.forEach(r=>{
    const b=byDate[r.date]||(byDate[r.date]={rev:{},dauByApp:{}});
    b.rev[r.ad_type]=(b.rev[r.ad_type]||0)+(r.est_revenue||0);
    b.dauByApp[r.app]=Math.max(b.dauByApp[r.app]||0, r.dau||0);
  });
  const dates=Object.keys(byDate).sort();
  // Drop trailing dates where every shown ad type has zero revenue that day —
  // the ad-network pipeline hasn't finished processing yet for that day, so
  // it isn't real data, just an artifact of an immature/incomplete day.
  while(dates.length>1){
    const last=byDate[dates[dates.length-1]];
    const isImmature = shown.every(t=>!(last.rev[t]>0));
    if(isImmature) dates.pop(); else break;
  }
  const labels=dates.map(fmtDate);
  const dauOf=dt=>Object.values(byDate[dt].dauByApp).reduce((s,v)=>s+v,0);

  const ds=shown.map(t=>dsLine(t, dates.map(dt=>{
    const dau=dauOf(dt); if(!dau)return null;
    return (byDate[dt].rev[t]||0)/dau;
  }), TCOL[t]));
  mkChart('c-arpdau-type','line',labels,ds,v=>'$'+v.toFixed(4),null,buildLogAnnotations(dates,adsPlat));
}

// ── NAV ──
let activeSection='overview';
function renderActive(){
  /* text the charts don't colour explicitly follows the page's secondary
     grey for the current theme */
  const t2=cv('--t2'); if(t2) Chart.defaults.color=t2;
  if(activeSection==='overview') renderOverview();
  else if(activeSection==='iap') renderIAP();
  else if(activeSection==='ads') renderAds();
}
function showSection(id,btn){
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('nav button').forEach(b=>b.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  btn.classList.add('active');
  activeSection=id;
  renderActive();
}


// ── DATA SOURCE (Excel) ──
const SHEET_TO_RAW_KEY = {
  user_activity:'user_activity', ios_iap:'ios_iap', android_iap:'android_iap',
  cohort:'cohort', network_rev:'network_rev',
  /* Consolidated in the workbook; country became a column inside each. The RAW
     key keeps the plain name and renderLTV / renderStickiness do the split. */
  ltv_combined:'ltv_combined', stickiness_combined:'stickiness_combined',
  /* A rename only - payer_retention has exactly the headers renderRetention
     already reads, so it lands on the RAW key that function expects and needs
     no other change. retention_us was not renamed and is still its own tab. */
  payer_retention:'retention',
  whale:'whale', ftp:'ftp',
  us_ftp_ios:'us_ftp_ios', us_ftp_android:'us_ftp_android',
  user_activity_us:'user_activity_us', ios_iap_us:'ios_iap_us', android_iap_us:'android_iap_us',
  cohort_us:'cohort_us', retention_us:'retention_us'
};
// Maps a sheet's human-readable column headers to the internal field names the
// report's chart code reads. Only sheets whose headers differ from the internal
// names need an entry here — everything else is passed through as-is.
const SHEET_HEADER_MAP = {
  user_activity: {
    'Day':'date', 'Application':'app', 'Ad Type':'ad_type', 'DAU':'dau', 'DAV':'dav',
    'ARPDAU':'arpdau', 'Est. Revenue':'est_revenue', 'eCPM':'ecpm',
    'Ad Viewer Rate':'ad_viewer_rate', 'Req/dau':'req_dau', 'Imp/dau':'imp_dau'
  },
  user_activity_us: {
    'Day':'date', 'Application':'app', 'Ad Type':'ad_type', 'DAU':'dau', 'DAV':'dav',
    'ARPDAU':'arpdau', 'Est. Revenue':'est_revenue', 'eCPM':'ecpm',
    'Ad Viewer Rate':'ad_viewer_rate', 'Req/dau':'req_dau', 'Imp/dau':'imp_dau'
  },
  /* ltv_overall and ltv_us used to be two tabs carrying one LTV number each.
     They are one tab now, with Country and LTV Type as columns - a row is
     identified by three things where it used to be identified by which sheet
     it came from. */
  ltv_combined: {
    'Install Date':'date', 'App Name':'app', 'Country':'country',
    'Cohort Size':'cohort_size', 'LTV Type':'ltv_type',
    'D0':'d0', 'D1':'d1', 'D3':'d3', 'D7':'d7', 'D14':'d14', 'D21':'d21',
    'D28':'d28', 'D30':'d30', 'D40':'d40', 'D45':'d45', 'D50':'d50'
  },
  /* Only 'platform' differs from what renderStickiness reads; date, dau and mau
     already match. country is new, and is what the split now uses. */
  stickiness_combined: {
    'platform':'plat'
  },
  /* network_rev had NO entry here, and every field renderNetRev reads was
     therefore undefined:

       sheet   Date | Application | Package Name | Network | ... | Est. Revenue
       read    r.date  r.app                       r.network       r.revenue

     rowsToRecords does `headerMap[h] || h`, so without a map the record keys
     are the raw headings. The first thing renderNetRev does is

       RAW.network_rev.filter(r => r.app && r.app.includes(appStr) && ...)

     and `undefined && ...` is falsy for every row, so the filter returned an
     empty array and the Network Revenue section showed nothing at all. No
     error, no empty-state - a total of zero and a dropdown with one option.

     Same family as the LTV and Stickiness sections that were blank earlier
     this month: a tab whose shape moved while the map that reads it did not.
     Only four columns are mapped because renderNetRev reads exactly four -
     checked against the whole function, not a sample of it. */
  network_rev: {
    'Date':'date', 'Application':'app', 'Network':'network',
    'Est. Revenue':'revenue'
  },
  /* THE INSTALLS COLUMN IS CALLED "New Users" IN THE SHEET.
     Found by diagnoseFTP() on 2026-12-04:

       sheet   date | plat | New Users | first_payers | conv
       read    r.date r.plat  r.installs  r.first_payers

     renderFTP sums `r.installs`, which was undefined on every row, so
     `b.inst += undefined` made NaN, and `inst ? fp/inst : null` then made
     the conversion null for every single day. The chart drew an empty line
     and said nothing - the tab was never stale, it was being read with the
     wrong key the whole time. Same family as network_rev above, and as LTV
     and Stickiness before it.

     BOTH SPELLINGS ARE MAPPED. ftp.gs writes this column by POSITION, not
     by header, so whoever renamed it broke nothing on the writing side and
     nothing will rename it back on its own. Mapping both means the card
     survives it being renamed again in either direction. */
  ftp: {
    'New Users':'installs', 'installs':'installs'
  },
  /* ANDROID BOOKS GROSS SALES, iOS BOOKS NET PROCEEDS.
     Android's Total IAP Revenue read $0K while its Total Ad Revenue carried
     the whole of Total Revenue. iap_automation.js writes both tabs BY
     POSITION, and its own column list says what column B is in each:

       ios_iap      A date | B proceeds | C paying_users | D purchases | ...
       android_iap  A date | B sales    | C buyers       | D active_users | ...

     Every reader here asks for r.proceeds. On Android that was undefined on
     every row, `+ (r.proceeds||0)` added nothing, and the KPI printed $0 -
     which looks like a real number, and is why this sat unnoticed.

     The two columns are not the same measure either, so mapping sales
     straight onto proceeds would have been wrong in the other direction:
     Apple's figure is already net of the store's cut, Google's is not. The
     cut is applied in deriveRecords below, once, where it is visible.

     Both spellings are mapped: the writer goes by position, so the heading
     can be renamed without anything on the writing side noticing. */
  android_iap: {
    'sales':'sales', 'Sales':'sales', 'proceeds':'proceeds'
  },
  android_iap_us: {
    'sales':'sales', 'Sales':'sales', 'proceeds':'proceeds'
  }
};

/* What the Play Store keeps, as the figure the dashboard is asked to show.
   android_iap carries GROSS sales; every revenue number on this page is
   meant to be money actually received, the way ios_iap's proceeds already
   are. One constant, named, so the assumption is findable - and so that
   changing it changes every Android revenue figure at once rather than
   some of them.

   Google's published rate is 30%, and 15% on the first $1M a year. 0.35 is
   what was asked for here, which is the more conservative of the two. */
const ANDROID_STORE_CUT = 0.35;

/* Which of the three LTV kinds the chart shows.

   Total, confirmed rather than inferred. The old ltv_overall tab had no LTV
   Type column, so which kind it carried was not recoverable from the data -
   that tab no longer exists. Asked, and the answer was Total, with Ad and IAP
   to be broken out separately when a chart needs them rather than by changing
   what this one means.

   Measured values in the sheet: Ad LTV, IAP LTV, Total LTV, 229 rows each. */
const LTV_TYPE = 'Total LTV';

/* Country as the sheets spell it, measured rather than assumed: ltv_combined
   has ALL and US, stickiness_combined has ALL and US. A filter written against
   a value that is not there matches nothing and renders the same empty chart
   this change exists to fix.

   What ALL means was also asked rather than guessed: it is every country
   INCLUDING the US, with US broken out alongside it - not the rest of the
   world. So the report's 'all' view is global, which is what its label says.
   Had it meant non-US, every chart on that setting would have been mislabelled
   while looking perfectly reasonable. */
const COUNTRY_ALL = 'ALL', COUNTRY_US = 'US';

/* The LTV tab has no plat column - the platform is inside the app name, and
   the only two values present are 'PS_iOS_My Supermarket Simulator' and
   'PS_Android_My Supermarket Simulator'. */
function ltvPlatOf(app){
  const s = String(app||'');
  return /_ios_/i.test(s) ? 'ios' : /_android_/i.test(s) ? 'android' : '';
}
const NUMERIC_FIELDS = new Set(['dau','dav','arpdau','req_dau','est_revenue','ecpm','ad_viewer_rate','imp_dau','proceeds','paying_users',
  'purchases','active_users','arppu','purchase_rate','buyers','installs','sales','d0','d1','d2','d3','d4','d5','d6','d7',
  'd10','d14','d18','d21','d24','d27','d28','d30','revenue','mau','whale_share','total_rev','whale_rev',
  'whale_count','total_payers','ret_d7','ret_d30','payers','first_payers','conv','rate','active','payers']);

const AD_TYPE_CANON = {'all':'ALL','rewarded':'Rewarded','interstitial':'Interstitial','banner':'Banner','app open':'App Open'};
const PLAT_CANON = {'ios':'ios','android':'android','and':'android'}; // 'and' = known typo for android
function normalizeAdType(v){ return (typeof v==='string') ? (AD_TYPE_CANON[v.trim().toLowerCase()] || v) : v; }
function normalizePlat(v){ return (typeof v==='string') ? (PLAT_CANON[v.trim().toLowerCase()] || v) : v; }
/* Repairs "MSS3D(R)" when the sheet hands the registered-sign back already
   mis-decoded. U+00AE is the character that belongs there; its UTF-8 bytes
   are C2 AE, and the two ways they come back wrong are:
       U+00AC U+00C6   those bytes read as Mac Roman
       U+00C2 U+00AE   those bytes read as Latin-1
   Both are rewritten to a real U+00AE.

   Everything here is escapes and ASCII on purpose. Spelled as literal
   characters, these patterns are themselves mojibake — so any editor or tool
   that saved this file in a non-UTF-8 encoding would mangle them a second
   time and the repair would quietly stop matching, which is exactly the
   failure it exists to fix. */
function fixAppName(v){
  return (typeof v === 'string')
    ? v.replace(/3D\u00AC\u00C6/g, '3D\u00AE').replace(/3D\u00C2\u00AE/g, '3D\u00AE')
    : v;
}

function setDataStatus(msg){
  const el=document.getElementById('dataStatus');
  if(el) el.textContent=msg;
}

/* Pinned to en-US 12-hour rather than left to toLocaleTimeString()'s default,
   which follows the browser locale and prints 23:52:41 on a 24-hour machine.
   The three reports state the load time identically. */
const clockTime=d=>new Date(d).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true});

// Pull the Sheet ID out of a full Google Sheets URL, or accept a bare ID typed directly.

// Google Sheets' gviz endpoint returns any single tab in either CSV or JSON,
// selected by tab name (no gid lookup needed). Details in fetchTabRowsJSONP below.

// Google's gviz endpoint supports two flavors: CSV (via fetch, requires
// CORS) and JSONP (via <script> tag, no CORS needed). When this report is
// opened as a local file (file:// origin), some browsers block the CSV
// fetch even though the sheet is public. JSONP works from anywhere because
// <script src> requests aren't subject to CORS at all.
function fetchTabRowsJSONP(sheetId, tabName){
  return new Promise((resolve, reject)=>{
    const cbName = '_gviz_cb_' + Math.random().toString(36).slice(2);
    const url = `hidden`;
    const script = document.createElement('script');
    let done = false;
    const cleanup = ()=>{ delete window[cbName]; script.remove(); };
    const timer = setTimeout(()=>{ if(!done){ done=true; cleanup(); reject(new Error('timeout')); } }, 20000);
    window[cbName] = (resp)=>{
      done = true; clearTimeout(timer); cleanup();
      if(!resp || resp.status !== 'ok'){ reject(new Error((resp && resp.errors && resp.errors[0] && resp.errors[0].detailed_message) || 'gviz error')); return; }
      // Convert gviz's JSON shape into the same 2-D array format
      // rowsToRecords already expects (title/desc/blank/headers/data).
      // Date cells come back in one of several shapes depending on the
      // sheet: `.v` may be the string "Date(2024,5,1)" (month 0-indexed),
      // a JS Date object, or already a formatted string; `.f` is the
      // human-readable formatted value if present. Normalize everything
      // to a "YYYY-MM-DD" ISO string so downstream chart code stays simple.
      const toISO = (v) => {
        if(v==null || v==='') return '';
        // Case 1: gviz "Date(y,m,d,...)" string form
        if(typeof v === 'string'){
          const m = v.match(/^Date\((\d+),(\d+),(\d+)/);
          if(m){
            const y = +m[1], mo = +m[2]+1, d = +m[3];
            return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
          }
          // Case 2: already an ISO string ("2024-06-01" or similar) — keep it
          if(/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0,10);
          // Case 3: some other date-looking string (e.g. "6/1/2024") — try Date
          const dt = new Date(v);
          if(!isNaN(dt)){
            const y=dt.getFullYear(), mo=dt.getMonth()+1, d=dt.getDate();
            return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
          }
          return v;
        }
        // Case 4: real Date object
        if(v instanceof Date && !isNaN(v)){
          const y = v.getFullYear(), mo = v.getMonth()+1, d = v.getDate();
          return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        }
        return v;
      };
      // The workbook now puts real column headers on ROW 1 (no title or
      // description rows above them), so gviz's own `resp.table.cols[].label`
      // IS the header row — exactly what we want. Data rows follow.
      const headers = resp.table.cols.map(c => (c && (c.label || c.id) || '').toString().trim());
      const dataRows = resp.table.rows.map(r=>r.c.map(c=>{
        if(!c) return '';
        // Prefer `.f` (formatted string) when present — it's a clean, stable
        // string across every cell type, including dates. Fall back to `.v`.
        if(c.f!=null && c.f!=='') return c.f;
        if(c.v!=null) return c.v;
        return '';
      }));
      resolve({headers, dataRows});
    };
    script.onerror = ()=>{ if(!done){ done=true; clearTimeout(timer); cleanup(); reject(new Error('script load failed')); } };
    script.src = url;
    document.head.appendChild(script);
  });
}
async function fetchTabRows(sheetId, tabName){
  return await fetchTabRowsJSONP(sheetId, tabName);
}

const DATE_FIELDS = new Set(['date','install_day','week']);
// MAX_INCLUDED_DATE is already declared right after the RAW dataset above.

/* Fields a tab does not carry, computed from the ones it does.
   Kept apart from the header map because a map can only RENAME a column -
   it cannot convert one. Runs once at load, so every reader sees the same
   number and no render function has to remember the rule. */
function deriveRecords(sheetName, records){
  if(sheetName==='android_iap' || sheetName==='android_iap_us'){
    records.forEach(r=>{
      /* Only derive it when the tab has not supplied it. If a proceeds
         column is ever added, the sheet wins - deriving over the top of a
         real figure would silently replace it with an estimate. */
      if(r.proceeds===undefined || r.proceeds===''){
        r.proceeds = (r.sales||0) * (1 - ANDROID_STORE_CUT);
      }
    });
  }
  return records;
}

function rowsToRecords(payload, headerMap){
  // The workbook puts headers on ROW 1, so gviz hands them to us directly
  // as `headers`, and every row in `dataRows` is real data.
  const {headers, dataRows} = payload;
  const records = [];
  for(let ri=0; ri<dataRows.length; ri++){
    const row = dataRows[ri];
    if(!row || row.every(v=>v===''||v==null)) continue;
    const out={};
    let hasData=false;
    let hasBadDate=false;
    headers.forEach((h,ci)=>{
      if(!h) return;
      const k = headerMap[h] || h;
      let v = row[ci];
      if(v===undefined || v==='') v = NUMERIC_FIELDS.has(k) ? 0 : '';
      else if(NUMERIC_FIELDS.has(k)) v = Number(v);
      else if(DATE_FIELDS.has(k)){
        // Normalize whatever date shape arrives (ISO text, JS Date, gviz
        // "Date(y,m,d)", "6/1/2024", ...) into a clean "YYYY-MM-DD" string.
        // Rows whose date can't be parsed at all are dropped, so a single
        // bad cell can't put "Invalid Date" on every chart axis.
        const iso = toISODateString(v);
        if(!iso || isNaN(new Date(iso))) hasBadDate = true;
        v = iso;
      }
      if(v!==0 && v!=='') hasData=true;
      out[k]=v;
    });
    if(!hasData || hasBadDate) continue;
    if('ad_type' in out) out.ad_type = normalizeAdType(out.ad_type);
    if('plat' in out) out.plat = normalizePlat(out.plat);
    if('app' in out) out.app = fixAppName(out.app);
    records.push(out);
  }
  return records;
}



/* isCurrent: a late answer must not overwrite rows a newer load has put there. */
async function rebuildRawFromGoogleSheet(windowDays, isCurrent){
  let sheetsLoaded=0, errors=[];
  const names = Object.keys(SHEET_TO_RAW_KEY);
  const diagnostics = {};
  const res = await API.call('tabs', windowDays>0?{days:windowDays}:undefined);
  if(isCurrent && !isCurrent()) return null;
  names.forEach(sheetName=>{
    const payload = res.tabs[sheetName];
    if(!payload || payload.missing){ errors.push(sheetName); diagnostics[sheetName]={error:'tab not found'}; return; }
    const headerMap = SHEET_HEADER_MAP[sheetName]||{};
    const records = deriveRecords(sheetName, rowsToRecords(payload, headerMap));
    RAW[SHEET_TO_RAW_KEY[sheetName]] = records;
    sheetsLoaded++;
    diagnostics[sheetName] = {
      rawRowsFromSheet: payload.dataRows.length,
      recordsBuilt: records.length,
      firstRecord: records[0] || null,
      sheetHeaders: payload.headers,
    };
  });
  DATA_MAX_DATE = computeDataMaxDate();
  // Expose diagnostics so you can inspect from the DevTools console
  window.__mss3dDiagnostics = diagnostics;
  console.log('[MSS3D] Loaded from Google Sheet. Sample of parsed data per tab:');
  console.table(Object.entries(diagnostics).map(([tab,d])=>({
    tab,
    rawRows: d.rawRowsFromSheet,
    records: d.recordsBuilt,
    headers: d.sheetHeaders ? d.sheetHeaders.join(', ') : '',
    firstDate: d.firstRecord && (d.firstRecord.date || d.firstRecord.install_day || d.firstRecord.week),
    error: d.error||''
  })));
  console.log('[MSS3D] Full sample records:', diagnostics);
  return {sheetsLoaded, errors, diagnostics};
}

/* ── Staged load ────────────────────────────────────────────────────────────
   Stage 1 asks the backend for only the last 30 days of every tab - a small
   payload the server slices out of its own cache, so it arrives and parses
   in a fraction of the full-history time - and paints the report from that.
   Stage 2 widens to 90 days in the background. Full history is deliberately
   not downloaded during startup. The generation counter stops a stale
   background fetch from clobbering a newer Refresh. */
/* Life Time opens on 90 days, so the first request IS the 90-day window -
   no 30-day first paint that would sit under a "Last 90 days" label. */
const LOAD_STAGES = [90];
let loadGeneration = 0;

/* How far back RAW reaches, in days; 0 is everything. It opens on 90 and widens
   only when somebody asks for older dates. Without this the calendar stopped 90
   days back and "All dates" quietly meant the last 90. */
let historyDays = LOAD_STAGES[0];
let widening = Promise.resolve();
function widenHistory(days){
  /* One at a time: two pickers may ask together, and the wider answer serves both. */
  const run = widening.then(async ()=>{
    while(historyDays!==0 && (days===0 || days>historyDays)){
      const generation = ++loadGeneration;
      if(await rebuildRawFromGoogleSheet(days, ()=>generation===loadGeneration)) historyDays = days;
      /* null: Refresh was pressed meanwhile, so ask again */
    }
  });
  widening = run.catch(()=>{});
  return run;
}

async function refreshData(){
  // No sheet to connect to any more - the API is always the source.
  const generation = ++loadGeneration;
  setDataStatus('Loading...');
  try{
    await rebuildRawFromGoogleSheet(historyDays, ()=>generation===loadGeneration);
    if(generation!==loadGeneration) return;
    renderActive();
    setDataStatus('Loaded');
    try{window.parent.postMessage({type:'mss3d:report-ready',report:'tilldate'},location.origin)}catch(e){}
    loadRemainingStages(generation, 1);
  }catch(e){
    if(generation!==loadGeneration) return;
    /* The windowed request failed - fall back to the single full request so
       one bad slice can never take the whole report down. */
    try{
      await rebuildRawFromGoogleSheet(0, ()=>generation===loadGeneration);
      if(generation!==loadGeneration) return;
      historyDays = 0;
      renderActive();
      setDataStatus('Loaded');
      try{window.parent.postMessage({type:'mss3d:report-ready',report:'tilldate'},location.origin)}catch(err){}
    }catch(e2){
      if(generation!==loadGeneration) return;
      // No fallback dataset exists, so a failure means the report is showing
      // nothing at all — say that outright instead of leaving a blank page.
      setDataStatus('Load failed — no data is being shown. Open this report from the hub and sign in, then retry. Error: '+(e2.message||e2));
    }
  }
}

/* Gap before each background stage.

   Apps Script throttles a burst of requests to the same deployment: it
   answers slowly and sometimes drops the connection outright, which is what
   "request interrupted" reports. The three stages used to fire back to back,
   which is exactly that burst. Nothing on screen waits for a background
   stage - the report is already usable from the first paint - so spacing
   them out costs the viewer nothing and makes a dropped stage far less
   likely. */
const STAGE_GAP_MS = 5000;

/* Runs detached from refreshData so the loader overlay comes down after the
   first paint instead of holding for the full transfer. Each stage swaps in
   a strictly wider dataset and re-renders in place. */
async function loadRemainingStages(generation, stageIndex){
  if(stageIndex>=LOAD_STAGES.length) return;
  const days = LOAD_STAGES[stageIndex];
  try{
    await new Promise(resolve=>setTimeout(resolve,STAGE_GAP_MS));
    /* Re-checked after the wait as well as after the fetch: a Refresh during
       the gap makes this stage's result obsolete before it is even asked for. */
    if(generation!==loadGeneration) return;
    await rebuildRawFromGoogleSheet(days, ()=>generation===loadGeneration);
    if(generation!==loadGeneration) return;   // a newer load owns the page now
    renderActive();
    /* Tell the date-filter layer the dataset bounds moved, so preset windows
       re-measure against the real earliest/latest dates. */
    try{window.dispatchEvent(new CustomEvent('mss3d:dataset-updated'))}catch(e){}
    setDataStatus('Loaded');
    loadRemainingStages(generation, stageIndex+1);
  }catch(e){
    if(generation!==loadGeneration) return;
    /* Whatever stage is on screen is correct for its own window; keep it and
       say the wider span is missing rather than erasing a working page. */
    console.warn('[MSS3D] background stage load ('+(days||'full')+') failed:', e);
    setDataStatus('Showing a partial window - the wider history failed to load. Refresh to retry.');
  }
}

window.addEventListener('DOMContentLoaded',()=>{
  // Nothing is rendered before the live fetch: RAW is empty at this point, so
  // painting first would only draw blank charts and, if it threw on an empty
  // array, would take refreshData() down with it.
  setDataStatus('Loading...');
  try{ localStorage.removeItem('mss3d_sheet_id'); }catch(e){}
  /* Deferred by one tick on purpose. The date-filter module further down the
     page wraps window.refreshData in its own DOMContentLoaded handler, and
     that wrapper is what re-applies the selected period once data lands.
     Calling refreshData() directly here would run the unwrapped original and
     leave every section filtered against the pre-load window. */
  setTimeout(()=>window.refreshData(), 0);
});

/* --- from till_date_report.html · block 3c89f5a214 --- */
/* ── UA-style date filter controls ──────────────────────────────────────────
   Pure UI layer: every option below drives the report's own existing period
   / custom-range functions. No filtering logic is duplicated or changed here.  */
(function(){
  const MS_DAY = 86400000;
  const SCOPES = {
    ov:     {pills:'#ov-period-pills',     start:'ov-range-start',     end:'ov-range-end',     apply:'ovRangeApply',     clear:'ovRangeClear'},
    iap:    {pills:'#iap-period-pills',    start:'iap-range-start',    end:'iap-range-end',    apply:'iapRangeApply',    clear:'iapRangeClear'},
    ads:    {pills:'#ads-period-pills',    start:'ads-range-start',    end:'ads-range-end',    apply:'adsRangeApply',    clear:'adsRangeClear'},
    netrev: {pills:'#netrev-period-pills', start:'netrev-range-start', end:'netrev-range-end', apply:'netRevRangeApply', clear:'netRevRangeClear'}
  };
  /* dropdown value -> the report's own period token, clicked on its (hidden) pill */
  const PRESET = {all:'all'};   // only All dates maps to one of the report's own pills


/* Weeks run Monday to Sunday. weekEndSunday() returns the Sunday closing the
   most recent COMPLETE week on or before d, so "last 2 weeks" is a whole
   Mon-Sun pair (22 Jun - 5 Jul), never a rolling 14 days ending mid-week. */
function weekEndSunday(d){
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay());      // getDay(): 0=Sun, so a Sunday stays put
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

  const localISO = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');

  function dataMax(){
    try{ const d = new Date(DATA_MAX_DATE); return isNaN(d) ? new Date() : d; }catch(e){ return new Date(); }
  }
  /* Date pickers and rolling day presets are allowed through today even when
     the newest source tab is a few days behind. Data availability and filter
     availability are separate concerns: an empty tail must not lock the user
     to the latest row date. */
  function filterMax(){
    const now = new Date(), sheetMax = dataMax();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return sheetMax > today ? sheetMax : today;
  }
  /* A Mon-Sun week has not closed until its Sunday has finished, so the week
     anchor may never reach today. Without this, viewing on a Sunday makes
     weekEndSunday() return that same Sunday (getDay() is 0, so it subtracts
     nothing), the window jumps a week forward, and the newest slot is a week
     still being written. Only the wN presets use this; the day-count presets
     stay on dataMax(), where a partial today is legitimately in range. */
  function weekAnchor(){
    const t = new Date();
    const lastClosed = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() - 1;
    return new Date(lastClosed);
  }
  function dataMin(){
    let mn = Infinity;
    try{
      ['ios_iap','android_iap','user_activity','cohort'].forEach(k=>{
        (RAW[k]||[]).forEach(r=>{ const t = dayOf(r.date||r.install_day).getTime(); if(t && t < mn) mn = t; });
      });
    }catch(e){}
    return isFinite(mn) ? new Date(mn) : new Date(dataMax().getTime() - 365*MS_DAY);
  }

  /* box is optional and only carries the label; every caller that has one
     passes it so the picker can show the dates the filter resolves to. */
  function setSpan(box, from, to){
    const el = box && box.querySelector('.date-span');
    if(!el) return;
    el.textContent = (from && to) ? shortDay(from) + ' – ' + shortDay(to) : (from || '');
  }
  const shortDay = s => {
    const d = new Date(s + 'T00:00:00');
    return isNaN(d) ? String(s) : d.getDate()+' '+d.toLocaleDateString('en-US', {month:'short'});
  };

  function apply(cfg, value, single, rangeStart, rangeEnd, box){
    if(PRESET[value] !== undefined){
      const group = document.querySelector(cfg.pills);
      const pill = group && group.querySelector('[onclick*="\''+PRESET[value]+'\'"]');
      if(pill) pill.click();
      setSpan(box, 'All dates', null);
      return;
    }
    let from, to;
    if(value === 'single'){ from = single; to = single; }
    else if(value === 'custom'){ from = rangeStart; to = rangeEnd; }
    else if(/^w\d+$/.test(value)){
      const w = weekWindow(Number(value.slice(1)), weekAnchor());
      from = localISO(new Date(w.start)); to = localISO(new Date(w.end));
    }
    else {
      const mx = filterMax();
      to = localISO(mx);
      from = localISO(new Date(mx.getTime() - (Number(value)-1)*MS_DAY));
    }
    document.getElementById(cfg.start).value = from;
    document.getElementById(cfg.end).value = to;
    setSpan(box, from, to);
    window[cfg.apply]();
  }

  function build(box){
    const cfg = SCOPES[box.dataset.scope];
    if(!cfg) return;
    box.innerHTML =
      '<span class="date-span" title="Dates covered by the current filter"></span>'
      + '<select class="date">'
      + '<option value="w2">Last 2 weeks</option>'
      + '<option value="15">Last 15 days</option>'
      + '<option value="30">Last 30 days</option>'
      + '<option value="60">Last 60 days</option>'
      + '<option value="90">Last 90 days</option>'
      + '<option value="all">All dates</option>'
      + '<option value="single">Single date</option>'
      + '<option value="custom">Custom date</option>'
      + '</select>'
      + '<input class="single-date" type="date">'
      + '<input class="range-date range-start" type="date" title="From date">'
      + '<input class="range-date range-end" type="date" title="To date">'
      + '<button type="button" class="date-confirm">Apply</button>';

    const select  = box.querySelector('select'),
          single  = box.querySelector('.single-date'),
          start   = box.querySelector('.range-start'),
          end     = box.querySelector('.range-end'),
          confirm = box.querySelector('.date-confirm');

    seed(box);

    /* Life Time always opens on the last 90 days - the same window the
       first server request loads. */
    select.value = '90';
    box.classList.remove('single','custom');

    select.onchange = () => {
      const v = select.value;
      box.classList.toggle('single', v === 'single');
      box.classList.toggle('custom', v === 'custom');
      if(v !== 'single' && v !== 'custom') choose(cfg, v, '', '', box);
    };
    confirm.onclick = () => {
      const v = select.value, one = v === 'single', limit = localISO(filterMax());
      const range = one ? checkDates(single.value, single.value, '', limit) : checkDates(start.value, end.value, '', limit);
      if(range.error){ setDataStatus(range.error); return; }
      if(one) single.value = range.from; else { start.value = range.from; end.value = range.to; }
      choose(cfg, v, range.from, range.to, box);
    };
  }

  /* The dates the pickers open on: the last two complete weeks. Older days can
     be asked for, so there is no lower limit until all of history is loaded. */
  function seed(box){
    const w = weekWindow(2, weekAnchor()), q = s => box.querySelector(s);
    q('.range-start').value = localISO(new Date(w.start));
    q('.range-end').value = q('.single-date').value = localISO(new Date(w.end));
    limits(box);
  }
  function limits(box){
    box.querySelectorAll('input[type="date"]').forEach(i=>{
      i.min = historyDays === 0 ? localISO(dataMin()) : '';
      i.max = localISO(filterMax());
    });
  }

  /* Loads older rows first when the choice needs them, then filters. Each of the
     four pickers is its own; asking for older dates in one moves no other. */
  const latest = {};
  async function choose(cfg, value, from, to, box){
    const seq = latest[box.dataset.scope] = (latest[box.dataset.scope] || 0) + 1;
    const days = value === 'all' ? 0 : from ? Math.ceil((Date.now() - new Date(from + 'T00:00:00').getTime()) / MS_DAY) + 1 : 1;
    if(historyDays !== 0 && (days === 0 || days > historyDays)){
      const el = document.getElementById('loader');
      if(el) el.classList.add('show');
      setDataStatus('Loading older dates...');
      let ok = false;
      try{ await widenHistory(days); ok = true; }
      catch(e){ setDataStatus('Older dates could not be loaded: ' + (e.message || e)); }
      if(el) el.classList.remove('show');
      document.querySelectorAll('.date-controls[data-scope]').forEach(limits);
      if(!ok) return;
      setDataStatus('Loaded');
    }
    if(seq !== latest[box.dataset.scope]) return;
    withFilterLoader(() => apply(cfg, value, from, from, to, box));
  }

  /* Re-filtering is synchronous, so the browser never paints between showing
     the overlay and finishing the work - flipping it on and off in one tick
     displays nothing at all. Yield two frames so the spinner is actually
     drawn, and hold it briefly afterwards so a fast filter reads as
     "something happened" rather than a dead control. Only user-driven changes
     go through here; applyCurrent() after a data load does not, because
     refreshData's own overlay is already up at that point. */
  function withFilterLoader(run){
    const el = document.getElementById('loader');
    if(!el) return run();
    el.classList.add('show');
    const started = Date.now();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      try{ run(); }
      finally{ setTimeout(() => el.classList.remove('show'), Math.max(0, 300 - (Date.now() - started))); }
    }));
  }

  /* loader overlay around the existing sheet calls (UA parity, no logic change) */
  function withLoader(name){
    const fn = window[name];
    if(typeof fn !== 'function') return;
    window[name] = function(){
      const el = document.getElementById('loader');
      if(el) el.classList.add('show');
      const done = () => { if(el) el.classList.remove('show'); };
      try{
        const out = fn.apply(this, arguments);
        if(out && typeof out.finally === 'function') return out.finally(done);
        done();
        return out;
      }catch(e){ done(); throw e; }
    };
  }

  /* Apply whatever each control is set to. Run after data lands, so the window
     is measured against the real latest date rather than the bundled sample. */
  function applyCurrent(){
    document.querySelectorAll('.date-controls[data-scope]').forEach(box=>{
      const cfg = SCOPES[box.dataset.scope], sel = box.querySelector('select');
      if(cfg && sel && sel.value !== 'single' && sel.value !== 'custom') apply(cfg, sel.value, null, null, null, box);
    });
  }

  /* The inputs are built before any data exists, so their min/max bounds start
     at the epoch. Re-point them once real rows land, without disturbing
     whatever period the user has already chosen. */
  function refreshBounds(){
    document.querySelectorAll('.date-controls[data-scope]').forEach(limits);
  }

  window.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.date-controls[data-scope]').forEach(build);
    withLoader('refreshData');
    const fn = window.refreshData;
    if(typeof fn === 'function'){
      window.refreshData = function(){
        const settle = () => { refreshBounds(); applyCurrent(); };
        const out = fn.apply(this, arguments);
        if(out && typeof out.finally === 'function') return out.finally(settle);
        settle();
        return out;
      };
    }
    /* The background full-history load lands after refreshData has settled.
       When it swaps RAW, re-measure the date bounds and re-apply whatever
       period each control is on, exactly as the wrapper above does. */
    window.addEventListener('mss3d:dataset-updated', () => { refreshBounds(); applyCurrent(); });
    /* No applyCurrent() on load any more. With no bundled dataset to measure
       against, it resolved every window against an empty RAW - DATA_MAX_DATE
       is the epoch, so "Last 2 weeks" became a 1969 range that filtered out
       the live rows the moment they arrived. That is why the report came up
       blank until Refresh was clicked: the button ran the wrapped version
       below, which re-applies the period AFTER data has landed. */
  });
})();


/* ---------------------------------------------------------------------------
 * Global shims for this report's inline event handlers.
 *
 * index.html wires 105 controls with onclick="ovFilter(...)" and friends. An
 * inline handler is compiled in global scope, so it can only see functions on
 * `window`. In the original document that happened for free: this code was an
 * inline <script>, and a top-level `function foo(){}` there IS a window
 * property. Inside an ES module it is not - module scope is not global - so
 * every one of those buttons would throw "foo is not defined".
 *
 * Republishing them here keeps the markup working untouched. The better fix is
 * to replace the inline handlers with addEventListener bindings and delete
 * this block; until then, this is the line that makes the migration safe.
 * ------------------------------------------------------------------------- */
Object.assign(window, {
  adsFilter, adsRangeApply, adsRangeClear,
  cohFilter, ftpFilter, globalToggle,
  iapFilter, iapPeriod, iapRangeApply, iapRangeClear,
  ltvFilter,
  netRevFilter, netRevRangeApply, netRevRangeClear,
  ovFilter, ovRangeApply, ovRangeClear,
  purRateFilter, refreshData, retFilter,
  showSection, stickFilter,
});
