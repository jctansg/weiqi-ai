/*
 * Weiqi AI — game + application logic
 *
 * ES module. Imports { t, applyStaticI18n } from ./i18n.js and translates the
 * static markup on boot. All user-facing strings go through t(); AI prompt
 * and system strings intentionally remain English.
 *
 * Game: full weiqi (baduk) rules on 9×9 and 13×13 boards — liberties, group
 * capture, suicide and ko legality, passes, and area scoring with komi 7.5 —
 * plus a built-in random-playout engine as the zero-setup offline opponent.
 * Playable offline against the built-in engine.
 *
 * Optional AI opponent via any OpenAI-compatible chat-completions endpoint
 * (BYOK — bring your own key); every AI move is validated against the legal
 * move list before being applied, with up to three re-asks on illegal replies.
 * Storage: localStorage key 'weiqi-ai' (kept for save compatibility).
 */

import { t, applyStaticI18n } from './i18n.js';
const AI_LANG_NAME={en:'English',zh:'Chinese',hi:'Hindi',es:'Spanish',fr:'French',id:'Indonesian',pt:'Portuguese',ru:'Russian',ar:'Arabic',ja:'Japanese',ko:'Korean',vn:'Vietnamese'}[(document.documentElement.lang||'en').slice(0,2).toLowerCase()]||'English';
const AI_LANG_NOTE='\nWrite the "thought" field in '+AI_LANG_NAME+'.';


applyStaticI18n();

(function(){
'use strict';

/* ===== RULES START ===== */
/* Go notation skips I so columns read A B C D E F G H J ... */
const LETTERS='ABCDEFGHJKLMNOPQRSTUVWXYZ';
const KOMI=7.5;
const SIZES={9:{n:9,komi:7.5,label:'9 × 9'},13:{n:13,komi:7.5,label:'13 × 13'}};

/* neighbour tables per board size */
const NBTAB={};
function nb(n){
  if(NBTAB[n]) return NBTAB[n];
  const out=[];
  for(let i=0;i<n*n;i++){
    const x=i%n, y=(i/n)|0, list=[];
    if(x>0) list.push(i-1);
    if(x<n-1) list.push(i+1);
    if(y>0) list.push(i-n);
    if(y<n-1) list.push(i+n);
    out.push(list);
  }
  NBTAB[n]=out;
  return out;
}

/* Reusable scratch buffers avoid allocating arrays for every group walk. */
const BUF={};
function buf(n){
  if(!BUF[n]) BUF[n]={seen:new Int32Array(n*n),lib:new Int32Array(n*n),stack:new Int32Array(n*n),stamp:0};
  return BUF[n];
}
const tmpGroup=[];

function colorName(c){ return c===1?t('color.black'):t('color.white'); }
function pointName(i,n){
  const x=i%n, y=(i/n)|0;
  return LETTERS[x]+(n-y);
}
function keyOf(cells){ return cells.join(''); }

function initialState(n){
  const cells=new Int8Array(n*n);
  const key=keyOf(cells);
  return {n:n,cells:cells,turn:1,passes:0,hist:[key,key],komi:(SIZES[n]||{}).komi||KOMI,captures:[0,0,0]};
}

/* fill tmpGroup with the group at i; return its liberty count */
function groupAt(cells,n,i){
  const b=buf(n), nbz=nb(n);
  /* stamp marks visited stones/libs without clearing the shared arrays. */
  const stamp=++b.stamp, seen=b.seen, lmark=b.lib, stack=b.stack;
  const color=cells[i];
  let sp=0, libs=0;
  stack[sp++]=i; seen[i]=stamp;
  tmpGroup.length=0;
  while(sp){
    const p=stack[--sp];
    tmpGroup.push(p);
    const list=nbz[p];
    for(let k=0;k<list.length;k++){
      const q=list[k], c=cells[q];
      if(c===0){ if(lmark[q]!==stamp){ lmark[q]=stamp; libs++; } }
      else if(c===color && seen[q]!==stamp){ seen[q]=stamp; stack[sp++]=q; }
    }
  }
  return libs;
}

function removeGroup(cells,n,i){
  const b=buf(n), nbz=nb(n);
  const stamp=++b.stamp, seen=b.seen, stack=b.stack;
  const color=cells[i];
  let sp=0, count=0;
  stack[sp++]=i; seen[i]=stamp;
  while(sp){
    const p=stack[--sp];
    cells[p]=0; count++;
    const list=nbz[p];
    for(let k=0;k<list.length;k++){
      const q=list[k];
      if(cells[q]===color && seen[q]!==stamp){ seen[q]=stamp; stack[sp++]=q; }
    }
  }
  return count;
}

/* a real move: returns null on success-bookkeeping, or {err} */
function tryPlay(st,i,color){
  const n=st.n, cells=st.cells;
  if(i<0||i>=n*n) return {err:'off'};
  if(cells[i]) return {err:'occupied'};
  cells[i]=color;
  const opp=3-color, taken=[];
  const around=nb(n)[i];
  for(let k=0;k<around.length;k++){
    const q=around[k];
    if(cells[q]!==opp) continue;
    if(groupAt(cells,n,q)===0){
      for(let g=0;g<tmpGroup.length;g++){
        const s=tmpGroup[g];
        if(taken.indexOf(s)<0) taken.push(s);
      }
    }
  }
  for(let k=0;k<taken.length;k++) cells[taken[k]]=0;
  /* A move is suicide only if it captures nothing and its own group has no liberty. */
  if(!taken.length && groupAt(cells,n,i)===0){
    cells[i]=0;
    return {err:'suicide'};
  }
  const newKey=keyOf(cells);
  /* hist[0] is the position before the last move; matching it is a ko retake. */
  if(newKey===st.hist[0]){
    cells[i]=0;
    for(let k=0;k<taken.length;k++) cells[taken[k]]=opp;
    return {err:'ko'};
  }
  return {taken:taken,key:newKey};
}

/* playMove records enough state for exact undo, including ko history. */
function playMove(st,i,color){
  const res=tryPlay(st,i,color);
  if(!res||res.err) return null;
  const prevHist=st.hist.slice(), prevPasses=st.passes;
  st.hist=[st.hist[1],res.key];
  st.passes=0;
  st.captures[color]+=res.taken.length;
  st.turn=3-color;
  const taken=res.taken.map(function(s){ return [s,3-color]; });
  return {
    taken:taken.length,
    undo:function(){
      st.cells[i]=0;
      for(let k=0;k<taken.length;k++) st.cells[taken[k][0]]=taken[k][1];
      st.turn=color;
      st.passes=prevPasses;
      st.captures[color]-=taken.length;
      st.hist=prevHist;
    }
  };
}

/* fast capture for playouts: returns captured count, or -1 if illegal */
function playFast(cells,n,i,color){
  if(cells[i]) return -1;
  cells[i]=color;
  const opp=3-color, around=nb(n)[i];
  let taken=0;
  for(let k=0;k<around.length;k++){
    const q=around[k];
    if(cells[q]!==opp) continue;
    if(groupAt(cells,n,q)===0) taken+=removeGroup(cells,n,q);
  }
  if(!taken && groupAt(cells,n,i)===0){ cells[i]=0; return -1; }
  return taken;
}

/* empty point surrounded by its own colour: not worth playing into */
function isEye(cells,n,i,color){
  if(cells[i]) return false;
  const around=nb(n)[i];
  for(let k=0;k<around.length;k++) if(cells[around[k]]!==color) return false;
  const x=i%n, y=(i/n)|0;
  let own=0, total=0;
  const diag=[[-1,-1],[-1,1],[1,-1],[1,1]];
  for(let k=0;k<4;k++){
    const dx=x+diag[k][0], dy=y+diag[k][1];
    if(dx<0||dx>=n||dy<0||dy>=n) continue;
    total++;
    if(cells[dy*n+dx]===color) own++;
  }
  return total>0 ? own===total : true;
}

function candidateMoves(st,color,limit){
  const n=st.n, out=[];
  const near=[];
  /* tryPlay runs on a cloned board so legality probes never mutate the game. */
  const cells=st.cells;
  for(let i=0;i<n*n;i++){
    if(cells[i]) continue;
    if(isEye(cells,n,i,color)) continue;
    const test=tryPlay({n:n,cells:cells.slice(),turn:color,hist:st.hist,passes:0,captures:[0,0,0]},i,color);
    if(!test||test.err) continue;
    let touching=false;
    const around=nb(n)[i];
    for(let k=0;k<around.length;k++) if(cells[around[k]]){ touching=true; break; }
    /* Moves next to stones are tried before isolated points when sampling. */
    (touching?out:near).push(i);
  }
  let list=out.concat(near);
  if(limit && list.length>limit){
    for(let k=list.length-1;k>0;k--){
      const j=(Math.random()*(k+1))|0;
      const t=list[k]; list[k]=list[j]; list[j]=t;
    }
    list=list.slice(0,limit);
  }
  return list;
}

/* Area scoring counts stones plus empty regions touching only one colour. */
function scoreArea(st){
  const n=st.n, cells=st.cells, nbz=nb(n);
  let black=0, white=0;
  const seen=new Uint8Array(n*n);
  for(let i=0;i<n*n;i++){
    if(cells[i]===1){ black++; continue; }
    if(cells[i]===2){ white++; continue; }
    if(seen[i]) continue;
    const stack=[i]; seen[i]=1;
    let count=0, touchB=false, touchW=false;
    while(stack.length){
      const p=stack.pop(); count++;
      const list=nbz[p];
      for(let k=0;k<list.length;k++){
        const q=list[k];
        if(cells[q]===0){ if(!seen[q]){ seen[q]=1; stack.push(q); } }
        else if(cells[q]===1) touchB=true;
        else touchW=true;
      }
    }
    if(touchB&&!touchW) black+=count;
    else if(touchW&&!touchB) white+=count;
  }
  return {black:black,white:white};
}

/* Random playouts approximate game value without a real search tree. */
function playout(cells,n,turn,komi){
  let passes=0, guard=0, color=turn;
  const limit=n*n*4;
  while(passes<2 && guard++<limit){
    let played=false;
    for(let tries=0;tries<12;tries++){
      const i=(Math.random()*n*n)|0;
      if(cells[i]) continue;
      if(isEye(cells,n,i,color)) continue;
      if(playFast(cells,n,i,color)>=0){ played=true; break; }
    }
    if(played){ passes=0; color=3-color; continue; }
    passes++; color=3-color;
  }
  const sc=scoreArea({n:n,cells:cells});
  return (sc.white+komi)>sc.black;
}

/* Monte Carlo choice: sample random playouts for each candidate within budget. */
function aiChoose(st,budget){
  const n=st.n, color=st.turn, komi=st.komi;
  const cands=candidateMoves(st,color,24);
  if(!cands.length) return {pass:true};
  const wins=new Array(cands.length).fill(0);
  const plays=new Array(cands.length).fill(0);
  const deadline=performance.now()+(budget||700);
  let rounds=0;
  while(performance.now()<deadline && rounds<80){
    let any=false;
    for(let k=0;k<cands.length;k++){
      if(performance.now()>deadline) break;
      const cells=st.cells.slice();
      if(playFast(cells,n,cands[k],color)<0) continue;
      any=true;
      const whiteWins=playout(cells,n,3-color,komi);
      const winner=whiteWins?2:1;
      if(winner===color) wins[k]++;
      plays[k]++;
    }
    if(!any) break;
    rounds++;
  }
  let best=-1, bestRate=-1;
  for(let k=0;k<cands.length;k++){
    if(!plays[k]) continue;
    const rate=wins[k]/plays[k];
    /* Equal win rates prefer the candidate sampled more often. */
    if(rate>bestRate || (rate===bestRate && plays[k]>plays[best])){ bestRate=rate; best=k; }
  }
  if(best<0) return {pass:true};
  return {to:cands[best],rate:bestRate,plays:plays[best]};
}
/* ===== RULES END ===== */

/* ------------------------------------------------------------------ *
 * Config (same conventions as the other aikit tools)
 * ------------------------------------------------------------------ */
const $=(s,r)=>(r||document).querySelector(s);
const $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

const LS_KEY='weiqi-ai';
const DEFAULT_CFG={baseUrl:'',apiKey:'',model:'',temperature:0.3,undoAi:false};
const S={cfg:Object.assign({},DEFAULT_CFG),size:9};

function saveCfg(){ try{ localStorage.setItem(LS_KEY,JSON.stringify({cfg:S.cfg,size:S.size})); }catch(e){} }
function loadCfg(){
  let d=null;
  try{ d=JSON.parse(localStorage.getItem(LS_KEY)||'null'); }catch(e){ d=null; }
  if(d && d.cfg) S.cfg=Object.assign({},DEFAULT_CFG,d.cfg);
  if(d && SIZES[d.size]) S.size=d.size;
}
function modelReady(){
  /* Custom endpoints may be keyless; OpenAI's hosted API requires a key. */
  const c=S.cfg;
  if(!String(c.baseUrl||'').trim() || !String(c.model||'').trim()) return false;
  if(c.apiKey && c.apiKey.trim()) return true;
  return !/api\.openai\.com/i.test(c.baseUrl);
}
function resolveEndpoint(raw){
  let u=String(raw||'').trim().replace(/\s+/g,'');
  if(!u) return '';
  u=u.replace(/\/+$/,'');
  if(/\/chat\/completions$/i.test(u)) return u;
  if(/\/v\d+[a-z0-9]*$/i.test(u)) return u+'/chat/completions';
  return u+'/v1/chat/completions';
}
function modelsEndpoint(){ return resolveEndpoint(S.cfg.baseUrl).replace(/\/chat\/completions$/i,'')+'/models'; }
function authHeaders(cfg){
  const h={'Content-Type':'application/json'};
  if(cfg.apiKey && cfg.apiKey.trim()) h.Authorization='Bearer '+cfg.apiKey.trim();
  return h;
}
function describeFetchError(err){
  if(err && err.name==='AbortError') return t('err.timeout');
  if(err && err.status) return err.message;
  if(err instanceof TypeError) return t('err.unreachable');
  return (err && err.message) || t('err.generic');
}

async function chat(messages,opts){
  opts=opts||{};
  const url=resolveEndpoint(S.cfg.baseUrl);
  if(!url) throw new Error(t('err.noEndpoint'));
  const body={
    model:S.cfg.model,
    messages:messages,
    temperature: opts.temperature!=null ? opts.temperature : Number(S.cfg.temperature),
    max_tokens: opts.maxTokens || 220,
    stream:false
  };
  const ctrl=typeof AbortController!=='undefined' ? new AbortController() : null;
  const timer=ctrl ? setTimeout(function(){ ctrl.abort(); },25000) : null;
  let res;
  try{
    res=await fetch(url,{method:'POST',headers:authHeaders(S.cfg),body:JSON.stringify(body),signal:ctrl?ctrl.signal:undefined});
  }catch(err){
    if(timer) clearTimeout(timer);
    throw new Error(describeFetchError(err));
  }
  if(timer) clearTimeout(timer);
  if(!res.ok){
    let detail='';
    try{
      const txt=await res.text();
      try{
        const j=JSON.parse(txt);
        detail=(j && j.error && (j.error.message||j.error)) || j.message || '';
      }catch(e2){ detail=txt; }
    }catch(e3){}
    const err=new Error(t('err.requestFailed',{status:res.status})+(detail?': '+String(detail).slice(0,240):''));
    err.status=res.status;
    throw err;
  }
  let data;
  try{ data=await res.json(); }
  catch(e4){ throw new Error(t('err.notJson')); }
  const msg=data && data.choices && data.choices[0] && data.choices[0].message;
  let content=msg ? msg.content : '';
  if(Array.isArray(content)) content=content.map(c=>(c && (c.text||c.content)) || '').join('');
  content=String(content||'').trim();
  if(!content) throw new Error(t('err.emptyReply'));
  return content;
}

/* ------------------------------------------------------------------ *
 * Game state
 * ------------------------------------------------------------------ */
const G={
  n:9,
  st:initialState(9),
  player:1,
  started:false,
  over:false,
  winner:null,
  last:-1,
  moves:[],
  thinking:false,
  note:'',
  thought:''
};

let aiTimer=null;
const stoneEls=new Map();

function stoneName(c){ return c===1?'black':'white'; }

/* ------------------------------------------------------------------ *
 * Board furniture
 * ------------------------------------------------------------------ */
function starsFor(n){
  const out=[];
  if(n===9){
    [[2,2],[2,6],[6,2],[6,6],[4,4]].forEach(function(p){ out.push(p[0]*n+p[1]); });
  }else if(n===13){
    [[3,3],[3,9],[9,3],[9,9],[6,6]].forEach(function(p){ out.push(p[0]*n+p[1]); });
  }else if(n===19){
    [[3,3],[3,9],[3,15],[9,3],[9,9],[9,15],[15,3],[15,9],[15,15]].forEach(function(p){ out.push(p[0]*n+p[1]); });
  }
  return out;
}

function drawBoard(){
  const n=G.n, N=n+1;
  $('#board').style.setProperty('--nn',String(N));
  const g=$('#grid');
  const parts=[];
  for(let k=1;k<=n;k++){
    parts.push('<line x1="1" y1="'+k+'" x2="'+n+'" y2="'+k+'"/>');
    parts.push('<line x1="'+k+'" y1="1" x2="'+k+'" y2="'+n+'"/>');
  }
  const stars=starsFor(n);
  for(let k=0;k<stars.length;k++){
    const i=stars[k];
    parts.push('<circle cx="'+((i%n)+1)+'" cy="'+(((i/n)|0)+1)+'" r=".085"/>');
  }
  g.setAttribute('viewBox','0 0 '+N+' '+N);
  g.innerHTML=parts.join('');

  const coords=[];
  for(let c=0;c<n;c++){
    coords.push('<span class="coord" style="left:'+((c+1)*100/N)+'%;top:'+(0.5*100/N)+'%">'+LETTERS[c]+'</span>');
    coords.push('<span class="coord" style="left:'+(0.5*100/N)+'%;top:'+((c+1)*100/N)+'%">'+(n-c)+'</span>');
  }
  $('#coords').innerHTML=coords.join('');
  $('#board').setAttribute('aria-label',t('board.ariaSize',{size:SIZES[n].label}));
  $('#brandSub').textContent=t('brand.sub',{size:SIZES[n].label});
  stoneEls.forEach(function(el){ if(el.parentNode) el.parentNode.removeChild(el); });
  stoneEls.clear();
  renderStones(true);
}

function renderStones(instant){
  const n=G.n, N=n+1, cells=G.st.cells;
  const live={};
  for(let i=0;i<n*n;i++){
    const c=cells[i];
    if(!c) continue;
    live[i]=1;
    let el=stoneEls.get(i);
    if(!el){
      el=document.createElement('div');
      el.className='stone '+stoneName(c)+(instant?'':' enter');
      el.style.setProperty('--x',(i%n)+1);
      el.style.setProperty('--y',(((i/n)|0)+1));
      $('#stones').appendChild(el);
      stoneEls.set(i,el);
    }
  }
  stoneEls.forEach(function(el,i){
    if(live[i]) return;
    el.classList.add('dead');
    stoneEls.delete(i);
    setTimeout(function(){ if(el.parentNode) el.parentNode.removeChild(el); },200);
  });
}

function renderMarks(){
  const N=G.n+1;
  if(G.last<0){ $('#marks').innerHTML=''; return; }
  const x=(G.last%G.n)+1, y=(((G.last/G.n)|0)+1);
  $('#marks').innerHTML='<i class="mark" style="--x:'+x+';--y:'+y+'"></i>';
}

function renderStatus(){
  const dot=$('#turnDot'), chip=$('#turnChip'), sub=$('#turnSub');
  const st=G.st;
  const mine=st.turn===G.player;
  const moveNo=G.moves.filter(function(m){ return !m.pass; }).length;

  if(!G.started){
    chip.textContent=t('status.ready');
    sub.textContent=t('status.choose');
    dot.className='turnDot';
  }else if(G.over){
    chip.textContent = G.winner ? (G.winner===G.player?t('result.youWin'):t('result.aiWin')) : t('result.draw');
    sub.textContent = t('status.finalScore');
    dot.className='turnDot done';
  }else{
    chip.textContent = mine ? t('status.yourMove') : (G.thinking?t('status.aiThinking'):t('status.aiToMove'));
    sub.textContent = colorName(st.turn)+' · '+t('status.moveNum',{n:moveNo+1});
    dot.className='turnDot '+(st.turn===1?'black':'white')+(G.thinking?' thinking':'');
  }

  $('#capBlackLine').textContent=t('cap.black',{n:st.captures[1]});
  $('#capWhiteLine').textContent=t('cap.white',{n:st.captures[2]});

  const active=G.started && !G.over && !G.thinking && mine;
  $('#turnBadge').hidden=!active;
  $('#passBtn').disabled=!active;
  $('#undoBtn').disabled=!G.moves.length || G.thinking;

  $('#hintLine').textContent = !G.started
    ? t('hint.tap')
    : (G.over ? t('hint.over')
      : (G.thinking ? t('hint.thinking')
        : (active ? t('hint.tapPass') : t('hint.aiChoosing'))));

  const thought=$('#thought');
  if(G.note){
    thought.hidden=false;
    thought.innerHTML='<b>AI</b>'+esc(G.note);
  }else if(G.thought && G.started && !G.over){
    thought.hidden=false;
    thought.innerHTML='<b>AI</b>'+esc(G.thought);
  }else{
    thought.hidden=true;
    thought.textContent='';
  }
}

function glyph(c){ return c===1?'●':'◉'; }

function renderLog(){
  const list=$('#moveList');
  if(!G.moves.length){
    list.innerHTML='<li class="mvEmpty">'+esc(t('moves.empty'))+'</li>';
  }else{
    const rows=[];
    for(let k=0;k<G.moves.length;k+=2){
      const a=G.moves[k], b=G.moves[k+1];
      rows.push('<li class="mv"><span class="mvNo">'+(k/2+1)+'.</span>'
        +'<span class="mvGlyph '+stoneName(a.color)+'">'+glyph(a.color)+'</span>'
        +'<span class="mvTxt'+(a.pass?' pass':'')+'">'+esc(a.text)+(a.note?' <span class="mvNote">'+esc(a.note)+'</span>':'')+'</span>'
        +(b ? '<span class="mvGlyph '+stoneName(b.color)+'">'+glyph(b.color)+'</span><span class="mvTxt'+(b.pass?' pass':'')+'">'+esc(b.text)+(b.note?' <span class="mvNote">'+esc(b.note)+'</span>':'')+'</span>' : '<span class="mvTxt"></span>')
        +'</li>');
    }
    list.innerHTML=rows.join('');
    list.scrollTop=list.scrollHeight;
  }
  $('#moveCount').textContent=G.moves.length;
}

/* the player's own groups, with their stone lists and liberty points */
function playerGroups(){
  const n=G.n, cells=G.st.cells, color=G.player, nbz=nb(n);
  const seen=new Uint8Array(n*n), groups=[];
  for(let i=0;i<n*n;i++){
    if(cells[i]!==color || seen[i]) continue;
    const stack=[i], stones=[], libs=[];
    seen[i]=1;
    while(stack.length){
      const p=stack.pop();
      stones.push(p);
      const list=nbz[p];
      for(let k=0;k<list.length;k++){
        const q=list[k];
        if(!cells[q]){ if(libs.indexOf(q)<0) libs.push(q); }
        else if(cells[q]===color && !seen[q]){ seen[q]=1; stack.push(q); }
      }
    }
    groups.push({stones:stones,libs:libs});
  }
  return groups;
}

/* subtle safety net: ring the player's groups in atari and, under the board,
   say how many liberties the tightest group has left. Purely informational. */
function renderLibertyHint(){
  const hint=$('#libertyHint');
  if(!hint) return;
  stoneEls.forEach(function(el){ el.classList.remove('atari'); });
  if(!G.started || G.over){
    hint.hidden=true; hint.textContent=''; hint.className='libertyHint';
    return;
  }
  const groups=playerGroups();
  const atari=groups.filter(function(g){ return g.libs.length===1; });
  const tight=groups.filter(function(g){ return g.libs.length===2; });
  if(atari.length){
    atari.forEach(function(g){
      for(let k=0;k<g.stones.length;k++){
        const el=stoneEls.get(g.stones[k]);
        if(el) el.classList.add('atari');
      }
    });
    const libs=atari.reduce(function(a,g){ return a.concat(g.libs); },[])
      .map(function(i){ return pointName(i,G.n); });
    hint.hidden=false;
    hint.className='libertyHint';
    hint.textContent = atari.length===1
      ? t('liberty.one',{libs:libs.join(', ')})
      : t('liberty.many',{n:atari.length,libs:libs.join(', ')});
    return;
  }
  if(tight.length){
    const libs=tight[0].libs.map(function(i){ return pointName(i,G.n); });
    hint.hidden=false;
    hint.className='libertyHint quiet';
    hint.textContent=t('liberty.two',{libs:libs.join(', ')});
    return;
  }
  hint.hidden=true; hint.textContent=''; hint.className='libertyHint';
}

function renderAll(){
  renderStones(false);
  renderMarks();
  renderStatus();
  renderLibertyHint();
  renderLog();
}

/* ------------------------------------------------------------------ *
 * Playing
 * ------------------------------------------------------------------ */
function pointFromEvent(ev){
  const n=G.n, N=n+1;
  /* Stones sit on intersections, so snap the click to the nearest grid point. */
  const r=$('#board').getBoundingClientRect();
  const fx=(ev.clientX-r.left)/r.width*N;
  const fy=(ev.clientY-r.top)/r.height*N;
  const col=Math.round(fx)-1, row=Math.round(fy)-1;
  if(col<0||col>=n||row<0||row>=n) return -1;
  return row*n+col;
}

/* legality of a point without touching the live board */
function checkPoint(i,color){
  const st=G.st;
  if(i<0||i>=G.n*G.n) return {err:'off'};
  if(st.cells[i]) return {err:'occupied'};
  return tryPlay({n:st.n,cells:st.cells.slice(),turn:color,hist:st.hist.slice(),passes:0,captures:[0,0,0]},i,color);
}

function attemptPlay(i){
  if(i<0) return;
  const st=G.st, color=st.turn;
  const check=checkPoint(i,color);
  if(check.err==='occupied'){ toast(t('toast.occupied')); return; }
  if(check.err==='suicide'){ toast(t('toast.suicide')); return; }
  if(check.err==='ko'){ toast(t('toast.ko')); return; }
  if(check.err){ toast(t('toast.cannot')); return; }

  const res=playMove(st,i,color);
  if(!res){ toast(t('toast.cannot')); return; }
  G.moves.push({
    text:pointName(i,G.n),
    note:res.taken?t('move.captured',{n:res.taken}):'',
    color:color,
    undo:res.undo
  });
  G.last=i;
  G.note='';
  renderAll();
  finishTurn();
}

function finishTurn(){
  if(G.over) return;
  renderStatus();
  maybeAI();
}

function doPass(byAI){
  if(G.over) return;
  const st=G.st, who=st.turn;
  const prevPasses=st.passes, prevHist=st.hist.slice();
  st.passes++;
  /* Repeating the current key keeps ko history stable across a pass. */
  st.hist=[st.hist[1],st.hist[1]];
  st.turn=3-who;
  G.moves.push({
    text:t('move.pass'),
    note:'',
    color:who,
    pass:true,
    undo:function(){
      st.turn=who;
      st.passes=prevPasses;
      st.hist=prevHist;
    }
  });
  G.last=-1;
  G.note='';
  renderAll();
  if(st.passes>=2){ endGame(); return; }
  toast(byAI?t('toast.passAI',{color:colorName(who)}):t('toast.passYou',{color:colorName(who)}));
  renderStatus();
  maybeAI();
}

function endGame(){
  G.over=true;
  G.thinking=false;
  const sc=scoreArea(G.st);
  const komi=G.st.komi;
  /* Area score adds stones and territory, then gives White the komi bonus. */
  const black=sc.black, white=sc.white+komi;
  const winner = black>white ? 1 : (white>black ? 2 : 0);
  G.winner = winner||null;
  renderAll();

  const diff=Math.abs(black-white);
  const headline = winner ? (winner===G.player?t('result.youWin'):t('end.aiWin')) : t('result.draw');
  const body = G.winner
    ? t('end.bodyWin',{color:colorName(winner),diff:diff,black:black,white:white,komi:komi})
    : t('end.bodyDraw',{black:black,white:white,komi:komi});

  $('#endKicker').textContent=t('end.kicker');
  $('#endHeadline').textContent=headline;
  $('#endBody').textContent=body;
  $('#endHint').textContent=t('end.hintScoring');
  $('#endDialog').hidden=false;
  $('#endClose').focus();
}

/* ------------------------------------------------------------------ *
 * AI
 * ------------------------------------------------------------------ */
function maybeAI(){
  if(!G.started || G.over || G.thinking) return;
  if(G.st.turn===G.player) return;
  clearTimeout(aiTimer);
  aiTimer=setTimeout(function(){ aiMove(); },380);
}

async function aiMove(){
  if(!G.started || G.over || G.thinking || G.st.turn===G.player) return;
  G.thinking=true;
  G.note='';
  renderStatus();

  const started=performance.now();
  let choice=null, note='';

  if(modelReady()){
    try{
      const legal=candidateMoves(G.st,G.st.turn,null);
      const reply=await requestModelMove(legal);
      if(reply){ choice=reply.move; note=reply.thought||''; }
      else{
        G.note=t('toast.modelNoLegal');
        toast(t('toast.modelIllegal'));
      }
    }catch(err){
      G.note=t('note.endpointError',{err:describeFetchError(err)});
      toast(t('toast.endpointFail',{err:describeFetchError(err)}));
    }
  }

  if(!choice){
    G.note=G.note||t('note.engineReading');
    renderStatus();
    await sleep(40);
    choice=aiChoose(G.st,700);
  }

  /* Pad fast playouts so the opponent still has a human-feeling delay. */
  const wait=Math.max(0,540-(performance.now()-started));
  if(wait>0) await sleep(wait);

  G.thinking=false;
  G.thought=note||G.thought;
  G.note='';

  if(!choice || choice.pass){ doPass(true); return; }
  const idx=choice.to;
  if(typeof idx!=='number' || !certify(idx)){
    G.note=t('note.rejected');
    renderStatus();
    const again=aiChoose(G.st,400);
    if(!again || again.pass){ G.note=''; doPass(true); return; }
    G.note='';
    attemptAIMove(again.to);
    return;
  }
  attemptAIMove(idx);
}

function certify(i){
  const check=checkPoint(i,G.st.turn);
  return !!(check && !check.err);
}

function attemptAIMove(i){
  const st=G.st, color=st.turn;
  const res=playMove(st,i,color);
  if(!res){ doPass(true); return; }
  G.moves.push({
    text:pointName(i,G.n),
    note:res.taken?t('move.captured',{n:res.taken}):'',
    color:color,
    undo:res.undo
  });
  G.last=i;
  renderAll();
  finishTurn();
}

/* ------------------------------------------------------------------ *
 * Asking the model
 * ------------------------------------------------------------------ */
function aiSystem(){
  return [
    'You are a strong weiqi (baduk) player.',
    'Players alternate placing one stone on an empty point. Connected stones of one colour form a group; a group with no empty adjacent points (liberties) is captured and removed. You may not play a move that leaves your own group without liberties, and you may not immediately retake in a ko. Passing is allowed, and two passes in a row end the game.',
    'Scoring is area scoring: stones on the board plus empty points surrounded by one colour only; White receives komi 7.5.',
    'You will be given the position and a list of legal points in coordinates (D4, Q16). Choose exactly one of them, or the word pass.',
    'Reply with one JSON object and nothing else: {"move":"<point or pass>","thought":"<12 words at most>"}'
  ].join('\n');
}

function boardText(st){
  const n=st.n;
  const rows=['    '+LETTERS.slice(0,n).split('').join(' ')+' '];
  for(let y=0;y<n;y++){
    let line=String(n-y).padStart(2,' ')+'  ';
    for(let x=0;x<n;x++){
      const c=st.cells[y*n+x];
      line+=(c===0?'.':(c===1?'X':'O'))+' ';
    }
    rows.push(line);
  }
  return rows.join('\n');
}

function aiPrompt(legal){
  const st=G.st, n=st.n;
  const mine=st.turn;
  const list=legal.map(function(i){ return pointName(i,n); }).join(' ');
  const recent=G.moves.slice(-10).map(function(m){ return m.text; }).join(' ');
  const sc=scoreArea(st);
  return [
    'Weiqi on '+SIZES[n].label+'. You are playing '+(mine===1?'Black':'White')+' and it is your turn.',
    '',
    'POSITION — X is Black, O is White, . is empty.',
    boardText(st),
    '',
    'CAPTURES: Black took '+st.captures[1]+', White took '+st.captures[2]+'. Stones on the board: black '+sc.black+', white '+sc.white+'.',
    'RECENT MOVES: '+(recent||'(none)'),
    '',
    'LEGAL POINTS (copy exactly one, or answer pass):',
    list||'(none — you should pass)',
    '',
    'Corners and edges make eyes cheaply; do not fill your own eyes, and connect weak stones.',
    'Reply with JSON only: {"move":"<point or pass>","thought":"<12 words>"}'
  ].join('\n');
}

function parseMoveReply(raw){
  const s=String(raw||'').replace(/```(?:json)?/gi,'');
  let obj=null;
  const start=s.indexOf('{');
  if(start>=0){
    let depth=0, end=-1;
    for(let i=start;i<s.length;i++){
      if(s[i]==='{') depth++;
      else if(s[i]==='}'){ depth--; if(!depth){ end=i; break; } }
    }
    if(end>start){ try{ obj=JSON.parse(s.slice(start,end+1)); }catch(e){ obj=null; } }
  }
  let move=obj && (obj.move||obj.point||obj.bestmove||obj.best_move);
  const thought=obj && (obj.thought||obj.reason||obj.why||'');
  if(!move){
    const pm=s.match(/\b(pass|stop)\b/i);
    if(pm) move=pm[0];
    else{
      const m=s.match(/[A-HJ-T]\s*\d{1,2}/i);
      if(m) move=m[0];
    }
  }
  return {move:String(move||'').trim(),thought:String(thought||'').slice(0,180)};
}

function matchLegal(str,legal){
  const n=G.n;
  const s=String(str||'').trim();
  if(/^pass$/i.test(s)||/^stop$/i.test(s)) return {pass:true};
  const m=s.toUpperCase().match(/^([A-HJ-T])\s*(\d{1,2})$/);
  if(!m) return null;
  const col=LETTERS.indexOf(m[1]);
  const rank=Number(m[2]);
  if(col<0||col>=n||rank<1||rank>n) return null;
  const idx=(n-rank)*n+col;
  return legal.indexOf(idx)>=0 ? {to:idx} : null;
}

async function requestModelMove(legal){
  const msgs=[
    {role:'system',content:aiSystem()+AI_LANG_NOTE},
    {role:'user',content:aiPrompt(legal)}
  ];
  const example=legal.length?pointName(legal[0],G.n):'pass';
  for(let attempt=1;attempt<=3;attempt++){
    const raw=await chat(msgs,{temperature:Number(S.cfg.temperature),maxTokens:200});
    const parsed=parseMoveReply(raw);
    const mv=matchLegal(parsed.move,legal);
    if(mv) return {move:mv,thought:parsed.thought};

    G.note=t('note.attempt',{n:attempt,move:String(parsed.move||'no move').slice(0,18)});
    renderStatus();
    msgs.push({role:'assistant',content:String(raw).slice(0,400)});
    msgs.push({role:'user',content:'That point is not legal here (occupied, suicide, or ko) and has been refused. Reply with one point copied verbatim from the LEGAL POINTS list (for example "'+example+'"), or pass. Reply with JSON only.'});
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * New game / undo
 * ------------------------------------------------------------------ */
function resetBoardState(){
  clearTimeout(aiTimer);
  G.st=initialState(G.n);
  G.over=false;
  G.winner=null;
  G.last=-1;
  G.moves=[];
  G.thinking=false;
  G.note='';
  G.thought='';
  $('#endDialog').hidden=true;
}

function setSize(n){
  S.size=n;
  G.n=n;
  if(!G.started){
    G.st=initialState(n);
    drawBoard();
    renderAll();
  }
  $$('.vChip').forEach(function(b){ b.classList.toggle('on', Number(b.dataset.size)===n); });
  saveCfg();
}

function resetToStart(){
  resetBoardState();
  G.started=false;
  G.player=1;
  drawBoard();
  $('#startOverlay').hidden=false;
  renderAll();
}

function startGame(playerColor){
  resetBoardState();
  G.player=playerColor;
  G.started=true;
  drawBoard();
  $('#startOverlay').hidden=true;
  renderAll();
  toast(playerColor===1?t('toast.youFirst',{color:colorName(playerColor)}):t('toast.youSecond',{color:colorName(playerColor)}));
  if(G.st.turn!==G.player) maybeAI();
}

function undo(){
  if(!G.started || G.thinking || !G.moves.length) return;
  clearTimeout(aiTimer);
  let count=0;
  if(S.cfg.undoAi){
    G.moves.pop().undo();
    count=1;
  }else{
    do{
      G.moves.pop().undo();
      count++;
    } while(G.moves.length && G.st.turn!==G.player);
  }
  const last=G.moves[G.moves.length-1];
  /* Rebuild the last marker from move text; passes have no point. */
  G.last=last && !last.pass ? (function(){
    const n=G.n, col=LETTERS.indexOf(last.text[0]), rank=Number(last.text.slice(1));
    return (n-rank)*n+col;
  })() : -1;
  G.over=false;
  G.winner=null;
  G.note='';
  G.thought='';
  $('#endDialog').hidden=true;
  renderAll();
  toast(count>1 ? t('toast.roundBack') : (G.st.turn===G.player ? t('toast.moveBack') : t('toast.aiBack')));
  if(G.st.turn!==G.player) maybeAI();
}

/* ------------------------------------------------------------------ *
 * Toast & settings
 * ------------------------------------------------------------------ */
let toastTimer=null;
function toast(msg,ms){
  const el=$('#toast');
  el.textContent=msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ el.classList.remove('show'); },ms||2800);
}

function syncAiLabels(){
  const ready=modelReady();
  const name=ready ? String(S.cfg.model||'AI') : t('status.local');
  $('#statusText').textContent=name;
  $('#statusPill').classList.toggle('on',ready);
  $('#statusPill').hidden=!ready;
  $('#settingsBtn').hidden=!ready;
  $('#connectBtn').hidden=ready;
  $('#aiBadge').textContent=ready?t('ai.badgeModel'):t('ai.badgeLocal');
  $('#aiLine').textContent=ready
    ? t('ai.lineModel',{name:name})
    : t('ai.lineLocal');
}

function openSettings(){
  $('#cfgUrl').value=S.cfg.baseUrl||'';
  $('#cfgKey').value=S.cfg.apiKey||'';
  $('#cfgModel').value=S.cfg.model||'';
  $('#cfgTemp').value=String(S.cfg.temperature);
  $('#cfgTempVal').textContent=Number(S.cfg.temperature).toFixed(2);
  $('#cfgResolved').textContent=resolveEndpoint(S.cfg.baseUrl)||'—';
  $('#cfgUndoAi').checked=!!S.cfg.undoAi;
  $('#testResult').textContent='';
  $('#testResult').className='testResult';
  $('#modelChips').hidden=true;
  $('#modelChips').innerHTML='';
  $('#cfgKey').type='password';
  $('#toggleKey').textContent=t('settings.show');
  $('#settingsSheet').hidden=false;
}
function closeSettings(){ $('#settingsSheet').hidden=true; }

function saveSettings(){
  S.cfg={
    baseUrl:$('#cfgUrl').value.trim()||DEFAULT_CFG.baseUrl,
    apiKey:$('#cfgKey').value,
    model:$('#cfgModel').value.trim()||DEFAULT_CFG.model,
    temperature:Number($('#cfgTemp').value),
    undoAi:$('#cfgUndoAi').checked
  };
  saveCfg();
  syncAiLabels();
  closeSettings();
  toast(modelReady() ? t('toast.savedAI',{model:S.cfg.model}) : t('toast.savedLocal'));
}

async function testConnection(){
  const btn=$('#testConn'), out=$('#testResult');
  const cfg={baseUrl:$('#cfgUrl').value.trim(),apiKey:$('#cfgKey').value,model:$('#cfgModel').value.trim(),temperature:0.2};
  if(!cfg.baseUrl || !cfg.model){
    out.textContent=t('settings.testNeedBoth');
    out.className='testResult bad';
    return;
  }
  const prev=Object.assign({},S.cfg);
  S.cfg=cfg;
  btn.disabled=true;
  out.textContent=t('settings.testing');
  out.className='testResult';
  try{
    await chat([{role:'user',content:'Reply with the single word: ready'}],{maxTokens:12,temperature:0});
    out.textContent=t('settings.connected');
    out.className='testResult ok';
  }catch(err){
    out.textContent=describeFetchError(err);
    out.className='testResult bad';
  }finally{
    S.cfg=prev;
    btn.disabled=false;
  }
}

async function fetchModels(){
  const btn=$('#fetchModels'), box=$('#modelChips');
  btn.disabled=true;
  try{
    const res=await fetch(modelsEndpoint(),{headers:authHeaders(S.cfg)});
    if(!res.ok) throw new Error(t('err.requestFailed',{status:res.status}));
    const data=await res.json();
    const ids=(data && data.data ? data.data : []).map(function(m){ return m && m.id; }).filter(Boolean).slice(0,60);
    if(!ids.length){ toast(t('toast.noModels')); return; }
    box.innerHTML=ids.map(function(id){ return '<button type="button" data-model="'+esc(id)+'">'+esc(id)+'</button>'; }).join('');
    box.hidden=false;
    $$('#modelChips button').forEach(function(b){ b.onclick=function(){ $('#cfgModel').value=b.dataset.model; }; });
  }catch(err){
    toast(describeFetchError(err));
  }finally{
    btn.disabled=false;
  }
}

/* ------------------------------------------------------------------ *
 * Wiring & boot
 * ------------------------------------------------------------------ */
function wire(){
  $('#settingsBtn').onclick=openSettings;
  $('#connectBtn').onclick=openSettings;
  $('#statusPill').onclick=openSettings;
  $('#aiSettingsBtn').onclick=openSettings;
  $('#newBtn').onclick=resetToStart;
  $('#undoBtn').onclick=undo;
  $('#passBtn').onclick=function(){
    if(!G.started || G.over || G.thinking || G.st.turn!==G.player) return;
    doPass(false);
  };
  $('#board').addEventListener('click',function(ev){
    if(!G.started){ return; }
    if(G.over){ toast(t('toast.over')); return; }
    if(G.thinking || G.st.turn!==G.player){ toast(t('toast.waitAI')); return; }
    attemptPlay(pointFromEvent(ev));
  });
  $$('[data-close-settings]').forEach(function(b){ b.onclick=closeSettings; });
  $('#settingsForm').addEventListener('submit',function(ev){ ev.preventDefault(); saveSettings(); });
  $('#toggleKey').onclick=function(){
    const k=$('#cfgKey');
    k.type = k.type==='password' ? 'text' : 'password';
    $('#toggleKey').textContent = k.type==='password' ? t('settings.show') : t('settings.hide');
  };
  $('#cfgTemp').oninput=function(){ $('#cfgTempVal').textContent=Number($('#cfgTemp').value).toFixed(2); };
  $('#cfgUrl').oninput=function(){ $('#cfgResolved').textContent=resolveEndpoint($('#cfgUrl').value)||'—'; };
  $('#testConn').onclick=testConnection;
  $('#fetchModels').onclick=fetchModels;
  $$('.vChip').forEach(function(b){ b.onclick=function(){ setSize(Number(b.dataset.size)); }; });
  $$('.startBtns [data-first]').forEach(function(b){
    b.onclick=function(){ startGame(b.dataset.first==='white'?2:1); };
  });
  $('#endClose').onclick=function(){ $('#endDialog').hidden=true; };
  $('#endNew').onclick=function(){ $('#endDialog').hidden=true; resetToStart(); };
  $$('[data-close-end]').forEach(function(b){ b.onclick=function(){ $('#endDialog').hidden=true; }; });
  document.addEventListener('keydown',function(ev){
    if(ev.key!=='Escape') return;
    if(!$('#settingsSheet').hidden){ closeSettings(); return; }
    if(!$('#endDialog').hidden){ $('#endDialog').hidden=true; }
  });
}

loadCfg();
G.n=S.size||9;
G.st=initialState(G.n);
drawBoard();
syncAiLabels();
wire();
setSize(G.n);
resetToStart();



  /* ---------- Language selector ---------- */
  // Each language is a separate HTML file; picking one navigates to it.
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    const langBtn = langSelect.querySelector('.lang-btn');
    const langMenu = langSelect.querySelector('.lang-menu');
    const langItems = [...langMenu.querySelectorAll('li')];
    const langFull = langBtn.querySelector('.lang-full');
    const langCode = langBtn.querySelector('.lang-code');
    const curFile = location.pathname.split('/').pop() || 'index.html';
    const markLang = () => {
      langItems.forEach(li => {
        const on = li.dataset.value === curFile;
        li.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) { langFull.textContent = li.dataset.full; langCode.textContent = li.dataset.code; }
      });
    };
    const closeLang = () => { langMenu.hidden = true; langBtn.setAttribute('aria-expanded', 'false'); };
    markLang();
    langBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = langMenu.hidden;
      langMenu.hidden = !open;
      langBtn.setAttribute('aria-expanded', String(open));
    });
    langItems.forEach(li => li.addEventListener('click', () => { location.href = li.dataset.value; }));
    document.addEventListener('click', e => { if (!langSelect.contains(e.target)) closeLang(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLang(); });
  }

  /* ---------- Share ---------- */
  async function sharePage(){
    const data = { title: document.title, url: location.href };
    try {
      if (navigator.share) { await navigator.share(data); }
      else {
        await navigator.clipboard.writeText(location.href);
        toast(t('nav.copied'));
      }
    } catch (e) {}
  }
  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', sharePage);
  const footShare = document.getElementById('footShare');
  if (footShare) footShare.addEventListener('click', sharePage);

  /* ---------- Contact dialog ---------- */
  const contactSheet = document.getElementById('contactSheet');
  const contactForm = document.getElementById('contactForm');
  const contactStatus = document.getElementById('contactStatus');
  const cfSend = document.getElementById('cfSend');
  function closeContact(){ if (contactSheet) contactSheet.hidden = true; }
  $$('[data-contact-open]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if (!contactSheet) return;
      contactStatus.hidden = true; contactStatus.textContent = '';
      contactStatus.className = 'cStatus';
      contactSheet.hidden = false;
      const n = document.getElementById('cfName'); if (n) n.focus();
    });
  });
  $$('[data-close-contact]').forEach(function(el){ el.addEventListener('click', closeContact); });
  document.addEventListener('keydown', function(ev){
    if (ev.key === 'Escape' && contactSheet && !contactSheet.hidden) closeContact();
  });
  if (contactForm) contactForm.addEventListener('submit', async function(ev){
    ev.preventDefault();
    if (cfSend.disabled) return;
    function status(msg, ok){
      contactStatus.hidden = false;
      contactStatus.textContent = msg;
      contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
    }
    const name = document.getElementById('cfName').value.trim();
    const email = document.getElementById('cfEmail').value.trim();
    const message = document.getElementById('cfMessage').value.trim();
    if (!name) { status(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status(t('contact.errEmail'), false); return; }
    if (message.length < 10) { status(t('contact.errMessage'), false); return; }
    cfSend.disabled = true;
    const sendLabel = cfSend.querySelector('span');
    const oldLabel = sendLabel ? sendLabel.textContent : '';
    if (sendLabel) sendLabel.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name: name, email: email, message: message,
        website: contactForm.querySelector('[name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: body
      });
      const data = await res.json().catch(function(){ return {}; });
      if (res.ok && data.ok) {
        contactForm.reset();
        status(t('contact.success'), true);
        setTimeout(closeContact, 2200);
      } else {
        status(t('contact.error'), false);
      }
    } catch (e) {
      status(t('contact.error'), false);
    } finally {
      cfSend.disabled = false;
      if (sendLabel) sendLabel.textContent = oldLabel;
    }
  });
})();
