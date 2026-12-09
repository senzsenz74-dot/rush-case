const statuses={draft:'Черновик',pending:'На модерации',published:'Опубликован'};

// Saved studio previews are JPEGs on a flat backdrop. Extract only the connected
// backdrop for the catalog so even a dark photo on the case stays intact.
function fitCatalogCover(img){
  if(!img.src.startsWith('data:image/jpeg;'))return;
  const prepare=()=>{
    if(!img.isConnected||!img.naturalWidth)return;
    const canvas=document.createElement('canvas'), scale=Math.min(1,1024/Math.max(img.naturalWidth,img.naturalHeight));   // 1024 (было 512): чёткая плитка на витрине, 09.12
    const w=canvas.width=Math.max(1,Math.round(img.naturalWidth*scale)), h=canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(img,0,0,w,h);
    const frame=ctx.getImageData(0,0,w,h), pixels=frame.data;
    const [red,green,blue]=pixels;
    const backdrop=i=>Math.max(Math.abs(pixels[i*4]-red),Math.abs(pixels[i*4+1]-green),Math.abs(pixels[i*4+2]-blue))<=13;
    if(![w-1,w*(h-1),w*h-1].every(backdrop))return;
    const queue=new Int32Array(w*h);
    let read=0,write=0;
    function clear(i){
      if(pixels[i*4+3]&&backdrop(i)){pixels[i*4+3]=0;queue[write++]=i;}
    }
    for(let x=0;x<w;x++){clear(x);clear((h-1)*w+x);}
    for(let y=1;y<h-1;y++){clear(y*w);clear(y*w+w-1);}
    while(read<write){
      const i=queue[read++], x=i%w;
      if(x)clear(i-1);
      if(x<w-1)clear(i+1);
      if(i>=w)clear(i-w);
      if(i+w<w*h)clear(i+w);
    }
    let left=w,right=-1,top=h,bottom=-1;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      if(!pixels[(y*w+x)*4+3])continue;
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=y;
    }
    if(right<left)return;
    const crop=document.createElement('canvas');
    crop.width=right-left+1;crop.height=bottom-top+1;
    crop.getContext('2d').putImageData(frame,-left,-top);
    img.src=crop.toDataURL('image/webp',.94);
  };
  if(img.complete)prepare();else img.addEventListener('load',prepare,{once:true});
}

export function authorCases({sb,user,auth,apply,toast,esc,prc,pfWin,items,skins,rar,img,close,ixTile,gfxLow,deposit,sfx}) {
  const stage=(label,note='')=>`<div class="au-stage"><canvas class="au-model" aria-label="${label}"></canvas>${note}</div>`;
  const draft=()=>({id:crypto.randomUUID(),revision:0,title:'',price:0,design:{color:'#446775',stickers:[],preview:''},names:[]});
  async function rpc(fn,args) {
    if(!sb) throw Error('Нет соединения с сервером');
    const {data,error}=await sb.rpc(fn,args);
    if(error) throw Error(error.message==='not enough balance'?'Недостаточно средств':error.message.includes('schema cache')?'Сервис авторских кейсов ещё не подключён':error.message);
    if(data?.data) apply(data.data);
    return data;
  }
  const report=e=>toast(esc(e.message),'err');
  const list=(scope,id=null)=>rpc('author_list',{p_scope:scope,p_id:id});
  const preview=a=>/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(a.design.preview||'')?a.design.preview:'assets/case-build-s.webp';
  const openingPrice=price=>price==null?'Открытие недоступно':prc(price);
  const btn=(text,key,green=false)=>`<button type="button" class="au-btn ${green?'pf2-dep':''}" data-action="${key}">${text}</button>`;
  const itemCard=(name,action,active=false)=>{
    const s=skins[name];
    const wear = name.match(/\s*\(([^()]*)\)$/)?.[1] || '';
    const finish = (s?.f || name).replace(/\s*\([^()]*\)$/,'');
    return `<button title="${esc(name)}" type="button" class="au-item r-${s?.r||'common'}" ${action?'data-item="'+esc(name)+'" aria-pressed="'+active+'"':'disabled'}>
      ${s?`<img loading="lazy" src="${esc(img(s))}" alt="">`:''}<small>${esc(s?.w||'')}</small><strong>${esc(finish)}</strong><span class="au-item-foot"><span>${esc(s?.q||wear)}</span><b>${s?prc(s.p):''}</b></span></button>`;
  };
  function resumeDraft() {
    try {
      const raw=sessionStorage.getItem('rc.author.unsaved');
      if(raw){
        const saved=JSON.parse(raw);
        if(saved.revision===0&&Array.isArray(saved.names)&&Array.isArray(saved.design?.stickers))return saved;
      }
    }catch{}
    return draft();
  }
  // Мастерская: шаг 1 — оформление на 3D-подиуме, шаг 2 — выбор дропа (тот же кейс уезжает влево)
  function editor(root,a=resumeDraft()) {
    const m=document.createElement('div');
    m.className='aw';
    root.replaceChildren(m);
    m.innerHTML='<p class="aw-wait">Готовим мастерскую…</p>';
    import('./author-studio.js?v=52').then(S=>{if(m.isConnected)workshop(root,m,a,S);})
      .catch(()=>{m.innerHTML='<p class="aw-wait">Мастерская не загрузилась. Обновите страницу.</p>';});
  }
  const SWATCHES=['#f2f6f8','#c9ced4','#8a9098','#4a5058','#1b1f24','#08090b','#84d9fd','#2f8cff','#1a3cff','#6a3cff','#b04cff','#ff4fd8','#ff3b5c','#e81e1e','#8b0f0f','#ff7a1a','#ffb800','#f5e04a','#d8b45a','#9a7a35','#7dff4a','#22c55e','#0f766e','#5b4636'];
  const P=(p,c,f="matte",s=1)=>({p,c:[...c,...['#84d9fd','#f2f6f8'].slice(c.length-1)].slice(0,3),f,s,a:135,r:0});
  const PRESETS={
    'Неон':()=>({lid:P('grad',['#ff4fd8','#6a3cff'],'glow'),body:P('grad',['#6a3cff','#ff4fd8'],'glow'),leather:P('solid',['#08090b'],'gloss'),metal:P('solid',['#84d9fd'],'glow'),lock:P('solid',['#ff4fd8'],'glow')}),
    'Золото':()=>({lid:P('carbon',['#1b1f24','#3a4048'],'gloss'),body:P('carbon',['#1b1f24','#3a4048'],'gloss'),leather:P('solid',['#08090b'],'matte'),metal:P('solid',['#d8b45a'],'chrome'),lock:P('solid',['#9a7a35'],'chrome')}),
    'Кровь':()=>({lid:P('drips',['#e9edf0','#b0101a'],'gloss'),body:P('drips',['#e9edf0','#b0101a'],'gloss'),leather:P('solid',['#1b1f24'],'matte'),metal:P('solid',['#c9ced4'],'chrome'),lock:P('solid',['#8b0f0f'],'metal')}),
    'Лёд':()=>({lid:P('marble',['#e9f6ff','#5fb8e8'],'gloss'),body:P('marble',['#e9f6ff','#5fb8e8'],'gloss'),leather:P('solid',['#cfe9f7'],'holo'),metal:P('solid',['#e9f6ff'],'chrome'),lock:P('solid',['#84d9fd'],'metal')}),
    'Токсик':()=>({lid:P('splat',['#1b1f24','#7dff4a','#f5e04a']),body:P('splat',['#1b1f24','#7dff4a','#f5e04a'],'gloss'),leather:P('solid',['#22c55e'],'glow'),metal:P('solid',['#4a5058'],'metal'),lock:P('solid',['#7dff4a'],'glow')}),
    'Пустыня':()=>({lid:P('camo',['#c8a66b','#8a6a3d','#5b4636'],'matte'),body:P('camo',['#c8a66b','#8a6a3d','#5b4636'],'matte'),leather:P('solid',['#5b4636'],'matte'),metal:P('solid',['#4a5058'],'metal'),lock:P('solid',['#1b1f24'],'metal')}),
    'Пламя':()=>({lid:P('solid',['#08090b'],'gloss'),body:P('flame',['#08090b','#ff3b1a','#ffb800'],'gloss'),leather:P('solid',['#1b1f24'],'matte'),metal:P('solid',['#ffb800'],'chrome'),lock:P('solid',['#ff7a1a'],'glow')}),
    'Голограмма':()=>({lid:P('grad',['#c9ced4','#84d9fd'],'holo'),body:P('grad',['#c9ced4','#b04cff'],'holo'),leather:P('solid',['#f2f6f8'],'holo'),metal:P('solid',['#f2f6f8'],'chrome'),lock:P('solid',['#c9ced4'],'chrome')}),
  };
  // Превью узора в плитке (примерно как в 3D)
  function patCSS(id,[a,b,c]){
    switch(id){
      case 'grad':return `linear-gradient(135deg,${a},${b})`;
      case 'drips':return `linear-gradient(90deg,transparent 10%,${b} 10% 24%,transparent 24% 44%,${b} 44% 52%,transparent 52% 70%,${b} 70% 86%,transparent 86%) top/100% 70% no-repeat,radial-gradient(circle at 17% 66%,${b} 0 8%,transparent 9%),radial-gradient(circle at 78% 66%,${b} 0 9%,transparent 10%),linear-gradient(${b} 0 0) top/100% 26% no-repeat,${a}`;
      case 'splat':return `radial-gradient(circle at 25% 30%,${b} 0 16%,transparent 17%),radial-gradient(circle at 70% 65%,${b} 0 20%,transparent 21%),radial-gradient(circle at 60% 22%,${c} 0 5%,transparent 6%),radial-gradient(circle at 30% 75%,${c} 0 6%,transparent 7%),radial-gradient(circle at 85% 35%,${c} 0 4%,transparent 5%),${a}`;
      case 'camo':return `radial-gradient(ellipse 30% 22% at 30% 30%,${b} 98%,transparent),radial-gradient(ellipse 26% 30% at 72% 62%,${b} 98%,transparent),radial-gradient(ellipse 18% 14% at 64% 24%,${c} 98%,transparent),radial-gradient(ellipse 22% 16% at 26% 76%,${c} 98%,transparent),${a}`;
      case 'pixel':return `conic-gradient(${b} 25%,transparent 0 50%,${c} 0 75%,transparent 0) 0 0/14px 14px,conic-gradient(${a} 25%,${b} 0 50%,${a} 0 75%,${c} 0) 0 0/28px 28px`;
      case 'carbon':return `repeating-linear-gradient(45deg,${a} 0 3px,${b} 3px 6px),${a}`;
      case 'marble':return `linear-gradient(115deg,transparent 30%,${b} 32%,transparent 35% 58%,${b} 60%,transparent 62%),${a}`;
      case 'flame':return `radial-gradient(ellipse 18% 46% at 20% 100%,${c} 50%,${b} 70%,transparent 72%),radial-gradient(ellipse 20% 62% at 52% 100%,${c} 45%,${b} 68%,transparent 70%),radial-gradient(ellipse 16% 40% at 84% 100%,${c} 50%,${b} 70%,transparent 72%),${a}`;
      case 'tiger':return `repeating-linear-gradient(160deg,${a} 0 9px,${b} 9px 13px)`;
      default:return a;
    }
  }
  function workshop(root,m,a,S){
    const {PARTS,PATTERNS,FINISHES,WEARS,ensureParts,blankParts,LIB,LIB_BY,STICKER_GROUPS,STICKER_FINS,STICKER_MAX,TEXT_FONTS,TEXT_COLORS,stickerCanvas}=S;
    // наклейки (этап 2, 09.12): что это за наклейка и миниатюры (рисуются на canvas тем же рисовальщиком, что и на кейсе)
    const stkName=s=>s.lib?(LIB_BY[s.lib]?.name||'Наклейка'):s.text!=null?'Надпись «'+s.text+'»':'Фото';
    const thumb=(cv,s)=>stickerCanvas(s,192).then(c=>{const g=cv.getContext('2d');g.clearRect(0,0,cv.width,cv.height);g.drawImage(c,0,0,cv.width,cv.height);}).catch(()=>{});
    const SPOTS=[[.5,.55],[.27,.55],[.73,.55],[.5,.28],[.27,.28],[.73,.28],[.5,.8],[.27,.8]];
    let stkGroup='rush';
    const wearOf=v=>WEARS.find(x=>v>=x.a&&v<x.b)||WEARS[0];
    const parts=ensureParts(a.design);
    const partName=Object.fromEntries(PARTS.map(p=>[p.id,p.name]));
    const patName=Object.fromEntries(PATTERNS.map(p=>[p.id,p.name]));
    const finName=Object.fromEntries(FINISHES.map(f=>[f.id,f.name]));
    let sort='pop',part='body',all=false,tab='paint',slot=0,selected=null,model=null,busy=false,filter='all',page=0;
    m.dataset.step='1';
    m.innerHTML=`<canvas class="aw-scene" aria-label="3D-кейс: тяните, чтобы повернуть"></canvas><div class="aw-load" data-load role="status" aria-live="polite"><div class="aw-load-in"><img src="assets/logo.webp" alt="RUSH CASE"><b data-load-txt>Загружаем мастерскую…</b><div class="aw-load-bar"><i data-load-bar></i></div><small data-load-pct>0%</small><p>Первый вход дольше — грузится 3D-арена турнира. Дальше быстрее.</p></div></div><i class="aw-edge aw-edge-l" aria-hidden="true"></i><i class="aw-edge aw-edge-r" aria-hidden="true"></i>
      <header class="aw-head">
        <a href="#/cases" class="aw-back">‹ Кейсы</a><h1>Мастерская кейса</h1>
        <nav class="aw-steps" aria-label="Шаги"><button type="button" data-go="1">1 · Оформление</button><i></i><button type="button" data-go="2">2 · Дроп</button></nav>
        <details class="aw-rules"><summary>Правила</summary><div class="m-c2r">
          <h3>Правила размещения</h3>
          <p>Размещение стоит 500 ₽. После оплаты модератор проверит название, оформление и шансы. Цена открытия рассчитывается по выбранному дропу. Одобренный кейс появится в авторских кейсах и на бирже.</p>
          <p>При отказе 500 ₽ вернутся на ваш баланс. Кейс останется в черновиках для редактирования.</p>
          <p>За каждое оплаченное открытие другим игроком вы получаете 5% в реферальный кошелёк до продажи кейса сайту.</p>
        </div></details>
      </header>
      <aside class="aw-panel aw-parts" data-s1>
        <h2>Детали</h2><div class="aw-plist" data-parts></div>
        <label class="aw-all"><input type="checkbox" data-all> Красить весь кейс</label>
        <h2>Готовые стили</h2><div class="aw-presets" data-presets>${Object.keys(PRESETS).map(n=>`<button type="button" data-preset="${n}">${n}</button>`).join('')}</div>
        <div class="aw-tools"><button type="button" data-act="drop">Уронить ещё раз</button><button type="button" data-act="reset">Серый кейс</button></div>
      </aside>
      <aside class="aw-panel aw-paint" data-s1>
        <div class="aw-tabs" role="tablist"><button type="button" data-tab="paint">Раскраска</button><button type="button" data-tab="finish">Покрытие</button><button type="button" data-tab="logo">Наклейки</button></div>
        <div class="aw-body" data-tabbody></div>
      </aside>
      <p class="aw-hint" data-s1 data-note>Тяните — крутить · колесо — ближе · клик по детали — выбрать её</p>
      <section class="aw-panel aw-drop" data-s2 aria-label="Дроп кейса">
        <header class="awd-head"><div><h2>Дроп кейса</h2><small>От 1 до 100 предметов · нажмите на скин, чтобы положить его в кейс</small></div>
          <div class="awd-price"><span>Цена открытия</span><output data-price aria-live="polite"></output></div></header>
        <nav class="awd-rar" data-filters aria-label="Редкость"></nav>
        <div class="awd-tools"><input type="search" data-search placeholder="Найти скин" aria-label="Найти скин"><input data-min type="number" min="0" placeholder="От, ₽" aria-label="Минимальная цена"><input data-max type="number" min="0" placeholder="До, ₽" aria-label="Максимальная цена">
          <select data-sort aria-label="Сортировка"><option value="pop">Разные модели</option><option value="exp">Сначала дорогие</option><option value="cheap">Сначала дешёвые</option></select></div>
        <div class="awd-grid" data-grid></div>
        <div class="aw-pages" data-pages></div>
        <div class="awd-tray"><b>В кейсе <span data-count></span></b><div class="awd-tray-list" data-tray></div><button type="button" class="awd-showsel" data-filter="selected">Только выбранные</button></div>
      </section>
      <footer class="aw-foot">
        <label class="aw-name"><span>Название кейса</span><input data-title maxlength="60" placeholder="Придумайте название" value="${esc(a.title)}"></label>
        <div class="aw-act" data-s1>${btn('Сохранить черновик','save')}<button type="button" class="pf2-dep aw-next" data-go="2">Далее: дроп ›</button></div>
        <div class="aw-act" data-s2><button type="button" class="au-btn" data-go="1">‹ Оформление</button>${btn('Сохранить черновик','save')}<div class="aw-total"><span>Размещение</span><strong>500 ₽</strong></div>${btn('Оплатить','submit',true)}</div>
      </footer>`;
    const q=s=>m.querySelector(s);
    // зерно плёнки поверх всей сцены убрано (владелец 09.12: рябь только на экране с логотипом)
    const targets=()=>all?PARTS.map(p=>p.id):[part];
    const cur=()=>parts[part];
    function apply(fn){for(const t of targets())fn(parts[t]);model?.applyDesign();draw();}
    function drawParts(){
      q('[data-parts]').innerHTML=PARTS.map(p=>{const d=parts[p.id];return `<button type="button" data-part="${p.id}" aria-pressed="${all||p.id===part}"><i style="background:${patCSS(d.p,d.c)}"></i><span><b>${p.name}</b><small>${patName[d.p]} · ${finName[d.f]}</small></span></button>`;}).join('');
      q('[data-all]').checked=all;
    }
    function drawTab(){
      m.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===tab)));
      const d=cur(), who=all?'весь кейс':partName[part], pat=PATTERNS.find(p=>p.id===d.p)||PATTERNS[0];
      slot=Math.min(slot,pat.n-1);
      let h='';
      if(tab==='paint'){
        h=`<section><h3>Узор · <b>${who}</b></h3><div class="aw-pats">${PATTERNS.map(p=>`<button type="button" data-pat="${p.id}" aria-pressed="${p.id===d.p}"><i style="background:${patCSS(p.id,d.c)}"></i><span>${p.name}</span></button>`).join('')}</div></section>
          <section><h3>Цвета</h3><div class="aw-slots">${[0,1,2].slice(0,pat.n).map(i=>`<button type="button" data-slot="${i}" aria-pressed="${i===slot}"><i style="background:${d.c[i]}"></i>Цвет ${i+1}</button>`).join('')}</div>
          <div class="aw-sw">${SWATCHES.map(c=>`<button type="button" data-sw="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${c===d.c[slot]}"></button>`).join('')}<label class="aw-own" title="Свой цвет"><input type="color" data-own value="${d.c[slot]}"><span>+</span></label></div></section>
          ${d.p==='solid'?'':`<section><h3>Настройка узора</h3>
          <label class="aw-range"><span>Масштаб</span><input type="range" data-k="s" min="30" max="300" step="5" value="${Math.round((d.s||1)*100)}"><output>${Math.round((d.s||1)*100)}%</output></label>
          ${d.p==='grad'?`<label class="aw-range"><span>Угол</span><input type="range" data-k="a" min="0" max="360" step="5" value="${d.a||0}"><output>${d.a||0}°</output></label>`:''}
          ${['grad','carbon'].includes(d.p)?'':btn('Перемешать узор','seed')}</section>`}`;
      }else if(tab==='finish'){
        h=`<section><h3>Покрытие · <b>${who}</b></h3><div class="aw-fins">${FINISHES.map(f=>`<button type="button" data-fin="${f.id}" aria-pressed="${f.id===d.f}"><i class="aw-ball aw-ball-${f.id}" style="--c:${d.c[0]}"></i><span>${f.name}</span></button>`).join('')}</div></section>
          <section><h3>Износ · <b data-wname>${wearOf(+a.design.wear||0).name}</b></h3><p class="aw-tip">Для всего кейса, как флоат скина в CS2: чем больше, тем больше потёртостей до металла, царапин, грязи и пулевых отверстий.</p>
          <div class="aw-wear">${WEARS.map(x=>`<button type="button" data-wear="${x.v}" aria-pressed="${wearOf(+a.design.wear||0).id===x.id}" title="${x.name}">${x.id}</button>`).join('')}</div>
          <label class="aw-range"><span>Флоат</span><input type="range" data-wr min="0" max="1000" step="1" value="${Math.round((+a.design.wear||0)*1000)}"><output>${(+a.design.wear||0).toFixed(3)}</output></label>
          ${btn('Другие повреждения','wseed')}</section>`;
      }else{
        h=stickerTab();
      }
      q('[data-tabbody]').innerHTML=h;
      if(tab==='logo')fillThumbs();
    }
    function stickerTab(){
      const st=a.design.stickers,n=st.length,sel=selected;
      let h=`<section><h3>На кейсе · <b>${n} / ${STICKER_MAX}</b></h3>`+(n?`<div class="aw-stk">${st.map((s,i)=>`<button type="button" data-sticker="${i}" aria-pressed="${s===sel}" title="${esc(stkName(s))}"><canvas data-thumb="${i}" width="96" height="96"></canvas></button>`).join('')}</div>`
        :'<p class="aw-tip">Пока пусто. Выберите наклейку ниже — она появится спереди. Потом тяните её прямо по кейсу.</p>');
      if(sel){
        h+=`<div class="aw-sel"><p class="aw-tip">${esc(stkName(sel))} · тяните по кейсу, чтобы передвинуть</p>`;
        if(sel.text!=null)h+=`<label class="aw-text"><span>Текст</span><input data-stext maxlength="20" value="${esc(sel.text)}" placeholder="Ваш ник"></label>
          <div class="aw-fonts">${TEXT_FONTS.map(f=>`<button type="button" data-sfont="${f.id}" aria-pressed="${(sel.font||'oswald')===f.id}" style="font-family:${f.f};font-weight:${f.w}">${f.name}</button>`).join('')}</div>
          <div class="aw-sw aw-tcol">${TEXT_COLORS.map(c=>`<button type="button" data-scol="${c}" style="--c:${c==='rush'?'linear-gradient(135deg,#ffe082,#ff9a3c,#ff3d6e)':c}" aria-label="${c==='rush'?'Цвета RUSH CASE':c}" aria-pressed="${(sel.color||'#ffffff')===c}"></button>`).join('')}</div>`;
        h+=`<label class="aw-range"><span>Размер</span><input type="range" data-sk="scale" min="25" max="300" step="5" value="${Math.round((sel.scale||1)*100)}"><output>${Math.round((sel.scale||1)*100)}%</output></label>
          <label class="aw-range"><span>Поворот</span><input type="range" data-sk="rot" min="-180" max="180" step="5" value="${sel.rot||0}"><output>${sel.rot||0}°</output></label>
          <h3>Покрытие наклейки</h3><div class="aw-wear aw-sfin">${STICKER_FINS.map(f=>`<button type="button" data-sfin="${f.id}" aria-pressed="${(sel.fin||'paper')===f.id}">${f.name}</button>`).join('')}</div>
          <p class="aw-tip">Наклейки стираются вместе с кейсом — флоат на вкладке «Покрытие».</p>
          ${btn('Убрать наклейку','unstick')}</div>`;
      }
      const tabs=[...STICKER_GROUPS,{id:'text',name:'Надпись'},{id:'photo',name:'Фото'}];
      h+=`</section><section><h3>Добавить</h3><div class="aw-sgrp">${tabs.map(g=>`<button type="button" data-sgrp="${g.id}" aria-pressed="${g.id===stkGroup}">${g.name}</button>`).join('')}</div>`;
      if(stkGroup==='text')h+=`<p class="aw-tip">Свой ник или надпись до 20 знаков. Шрифт и цвет — после добавления.</p><label class="aw-text"><span>Текст</span><input data-newtext maxlength="20" placeholder="Ваш ник"></label>${btn('Добавить надпись','addtext')}`;
      else if(stkGroup==='photo')h+=`<p class="aw-tip">Своя картинка или логотип (будет квадратной).</p><label class="aw-upload"><input type="file" accept="image/*" data-file>＋ Загрузить картинку</label>`;
      else h+=`<div class="aw-lib aw-lib-${stkGroup}">${LIB.filter(x=>x.g===stkGroup).map(x=>`<button type="button" data-lib="${x.id}" title="${esc(x.name)}"><canvas data-lthumb="${x.id}" width="96" height="96"></canvas><span>${esc(x.name)}</span></button>`).join('')}</div>`;
      return h+'</section>';
    }
    function fillThumbs(){
      m.querySelectorAll('[data-thumb]').forEach(cv=>{const s=a.design.stickers[+cv.dataset.thumb];if(s)thumb(cv,s);});
      m.querySelectorAll('[data-lthumb]').forEach(cv=>thumb(cv,{lib:cv.dataset.lthumb}));
    }
    function addSticker(o){
      const st=a.design.stickers;
      if(st.length>=STICKER_MAX)throw Error(`На кейсе уже ${STICKER_MAX} наклеек — уберите одну`);
      const [u,v]=SPOTS.find(([u,v])=>!st.some(s=>s.face==='front'&&Math.abs(s.u-u)<.1&&Math.abs(s.v-v)<.1))||SPOTS[0];
      selected={face:'front',u,v,scale:1,rot:0,fin:'paper',...o};
      st.push(selected);model?.refresh();drawTab();
    }
    function draw(){drawParts();drawTab();}
    function go(step){
      m.dataset.step=String(step);
      m.querySelectorAll('.aw-steps [data-go]').forEach(b=>b.toggleAttribute('aria-current',b.dataset.go===String(step)));
      model?.takeoff(step===2);
      if(step===2)render();
    }
    // --- дроп (логика первой версии) ---
    let quoteVersion=0,pendingPrice;
    function calculatePrice(){
      const version=++quoteVersion,names=[...a.names],output=q('[data-price]');
      a.price=null;
      output.textContent=names.length?'Считаем…':'Выберите предметы';
      q('[data-count]').textContent=`${names.length} / 100`;
      pendingPrice=(names.length?rpc('author_price',{p_names:names}):Promise.resolve(0)).then(price=>{
        if(version!==quoteVersion)return;
        a.price=Number(price);
        if(names.length)output.innerHTML=prc(a.price);
      }).catch(err=>{
        if(version!==quoteVersion)return;
        output.innerHTML=btn('Повторить расчёт','reprice');
        output.title=err.message;
      });
    }
    const pool=items.filter(s=>s.p>0&&!['gift','pass','cash'].includes(s.c));
    const weapons=new Set(),finishes=new Set();
    const priority=new Map(pool.map(s=>{
      const fin=s.base||s.name;
      const rank=weapons.has(s.w)?(finishes.has(fin)?2:1):0;
      weapons.add(s.w);finishes.add(fin);
      return [s.name,rank];
    }));
    pool.sort((x,y)=>priority.get(x.name)-priority.get(y.name));
    const filters={all:'Все',jackpot:'Джекпот',...Object.fromEntries(['rare','covert','classified','restricted','milspec','uncommon','common'].map(k=>[k,rar[k].n]))};
    const RCOL={rare:1,covert:1,classified:1,restricted:1,milspec:1,uncommon:1,common:1};
    const finishOf=s=>(s.f||s.name).replace(/\s*\([^()]*\)$/,'').replace(/^.*\|\s*/,'');
    const dropCard=(s,on,i)=>`<button type="button" class="awd-card r-${s.r}" data-item="${esc(s.name)}" aria-pressed="${on}" style="--i:${i}" title="${esc(s.name)}">
      <span class="awd-glow"></span><img loading="lazy" src="${esc(img(s))}" alt=""><span class="awd-check" aria-hidden="true">✓</span>
      <span class="awd-meta"><small>${esc(s.w||'')}</small><b>${esc(finishOf(s))}</b><span class="awd-foot"><em>${esc(s.q||'')}</em><strong>${prc(s.p)}</strong></span></span><i class="awd-bar"></i></button>`;
    function side(){
      const byRar={};
      for(const n of a.names){const r=items.find(x=>x.name===n)?.r;if(r)byRar[r]=(byRar[r]||0)+1;}
      q('[data-filters]').innerHTML=Object.entries(filters).map(([k,v])=>`<button type="button" class="${RCOL[k]?'r-'+k:''}" aria-pressed="${filter===k}" data-filter="${k}">${v}${byRar[k]?`<sup>${byRar[k]}</sup>`:''}</button>`).join('');
      q('.awd-showsel').setAttribute('aria-pressed',String(filter==='selected'));
      const chosen=a.names.map(n=>items.find(x=>x.name===n)).filter(Boolean).sort((x,y)=>y.p-x.p);
      q('[data-tray]').innerHTML=chosen.length?chosen.map(s=>`<button type="button" class="awd-mini r-${s.r}" data-item="${esc(s.name)}" title="Убрать: ${esc(s.name)}"><img src="${esc(img(s))}" alt=""><strong>${prc(s.p)}</strong><span class="awd-x" aria-hidden="true">×</span><i class="awd-bar"></i></button>`).join(''):'<p class="aw-tip">пусто — нажмите на скин</p>';
    }
    // клик по скину: меняем только галочку, счётчики и ленту — сетка не перерисовывается
    function syncPicked(){side();const set=new Set(a.names);m.querySelectorAll('.awd-card[data-item]').forEach(c=>c.setAttribute('aria-pressed',String(set.has(c.dataset.item))));}
    function render(){
      side();
      const picked=new Set(a.names);
      const search=q('[data-search]').value.trim().toLowerCase(),min=+q('[data-min]').value,max=q('[data-max]').value;
      let rows=pool.filter(s=>s.p>=min&&(!max||s.p<=+max)&&s.name.toLowerCase().includes(search)&&(filter==='selected'?picked.has(s.name):['all','jackpot'].includes(filter)||s.r===filter));
      if(filter==='jackpot'||sort==='exp')rows=[...rows].sort((x,y)=>y.p-x.p);
      else if(sort==='cheap')rows=[...rows].sort((x,y)=>x.p-y.p);
      const per=24,pages=Math.max(1,Math.ceil(rows.length/per));page=Math.min(page,pages-1);
      q('[data-grid]').innerHTML=rows.slice(page*per,page*per+per).map((s,i)=>dropCard(s,picked.has(s.name),i)).join('')||'<p class="aw-tip">Ничего не нашлось</p>';
      q('[data-pages]').innerHTML=pages>1?`<button type="button" aria-label="Предыдущая страница" data-action="prev" ${page?'':'disabled'}>‹</button><span>${page+1} / ${pages}</span><button type="button" aria-label="Следующая страница" data-action="next" ${page+1<pages?'':'disabled'}>›</button>`:'';
    }
    async function addPicture(file){
      if(a.design.stickers.length>=STICKER_MAX)throw Error(`На кейсе уже ${STICKER_MAX} наклеек — уберите одну`);
      const bitmap=await createImageBitmap(file);
      const c=document.createElement('canvas');c.width=c.height=256;
      const ctx=c.getContext('2d'),side=Math.min(bitmap.width,bitmap.height);
      ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256);bitmap.close();
      addSticker({image:c.toDataURL('image/jpeg',.82)});
    }
    draw();go(1);calculatePrice();
    S.mountStudio(q('canvas'),a.design,{
      onImpact:()=>sfx?.fall?.(),
      onProgress:(l,t)=>{const bar=q('[data-load-bar]'),p=Math.max(+(bar?.dataset.p||0),Math.round(85*l/Math.max(1,t)));if(bar)bar.dataset.p=p;if(bar){bar.style.width=p+'%';q('[data-load-pct]').textContent=p+'%';q('[data-load-txt]').textContent='Загружаем арену…';}},
      onStage:()=>{const bar=q('[data-load-bar]');if(bar){bar.style.width='93%';q('[data-load-pct]').textContent='93%';q('[data-load-txt]').textContent='Готовим 3D…';}},
      onReady:()=>{sfx?.music?.();   /* музыка — только когда сцена загрузилась (владелец 09.12) */const L=q('[data-load]');if(!L)return;q('[data-load-bar]').style.width='100%';q('[data-load-pct]').textContent='100%';L.classList.add('is-done');setTimeout(()=>L.remove(),600);},   // звук падения как на Мираже — в момент удара о пол
      selectedSticker:()=>selected,
      canGrab:()=>tab==='logo',
      onStickerPick:s=>{selected=s;drawTab();},
      low:gfxLow?.(),
      onPick:id=>{part=id;all=false;if(tab==='logo')tab='paint';draw();},
      onStickerMoved:()=>{},
    }).then(x=>{model=x;setTimeout(()=>{try{x.preview();}catch{}},250);/* пробный снимок, пока уходит экран загрузки: шейдеры снимка собраны заранее, «Оплатить» не подвиснет (09.12) */go(+m.dataset.step);}).catch(()=>{q('[data-load]')?.remove();q('[data-note]').textContent='3D-модель не загрузилась. Проверьте подключение и откройте мастерскую снова.';});
    m.oninput=e=>{
      const t=e.target;
      if(t.dataset.own!=null){const v=t.value;apply(d=>{d.c[slot]=v;});return;}
      if(t.dataset.k){const v=+t.value;t.nextElementSibling.value=t.dataset.k==='s'?v+'%':v+'°';for(const id of targets())parts[id][t.dataset.k]=t.dataset.k==='s'?v/100:v;model?.applyDesign();drawParts();return;}
      if(t.dataset.wr!=null){const v=+t.value/1000;a.design.wear=v;t.nextElementSibling.value=v.toFixed(3);const w=wearOf(v);q('[data-wname]').textContent=w.name;m.querySelectorAll('[data-wear]').forEach(b=>b.setAttribute('aria-pressed',String(b.textContent===w.id)));model?.applyDesign();return;}
      if(t.dataset.stext!=null&&selected){const v=t.value.replace(/[\u0000-\u001f<>]/g,'');if(v.trim()){selected.text=v;model?.resizeSticker(selected);const i=a.design.stickers.indexOf(selected),cv=q(`[data-thumb="${i}"]`);if(cv)thumb(cv,selected);}return;}
      if(t.dataset.sk&&selected){const v=+t.value;t.nextElementSibling.value=t.dataset.sk==='scale'?v+'%':v+'°';selected[t.dataset.sk]=t.dataset.sk==='scale'?v/100:v;model?.resizeSticker(selected);return;}
      if(t.matches('[data-search],[data-min],[data-max]')){page=0;render();}
    };
    m.onchange=async e=>{
      const t=e.target;
      if(t.dataset.all!=null){all=t.checked;draw();if(!all)model?.select(part);return;}
      if(t.dataset.sort!=null){sort=t.value;page=0;return render();}
      if(t.dataset.file!=null){const f=t.files[0];t.value='';if(f)try{await addPicture(f);}catch(err){report(err);}}
    };
    m.onclick=async e=>{
      const b=e.target.closest('button');if(!b||busy)return;
      try{
        if(b.dataset.go)return go(+b.dataset.go);
        if(b.dataset.part){part=b.dataset.part;all=false;draw();return model?.select(part);}
        if(b.dataset.tab){tab=b.dataset.tab;return drawTab();}
        if(b.dataset.pat){const id=b.dataset.pat;return apply(d=>{d.p=id;});}
        if(b.dataset.slot){slot=+b.dataset.slot;return drawTab();}
        if(b.dataset.sw){const v=b.dataset.sw;return apply(d=>{d.c[slot]=v;});}
        if(b.dataset.wear){a.design.wear=+b.dataset.wear;model?.applyDesign();return drawTab();}
        if(b.dataset.fin){const id=b.dataset.fin;return apply(d=>{d.f=id;});}
        if(b.dataset.preset){Object.assign(parts,PRESETS[b.dataset.preset]());model?.applyDesign();return draw();}
        if(b.dataset.sgrp){stkGroup=b.dataset.sgrp;return drawTab();}
        if(b.dataset.lib)return addSticker({lib:b.dataset.lib});
        if(b.dataset.sfin&&selected){selected.fin=b.dataset.sfin;model?.resizeSticker(selected);return drawTab();}
        if(b.dataset.sfont&&selected){selected.font=b.dataset.sfont;model?.resizeSticker(selected);return drawTab();}
        if(b.dataset.scol&&selected){selected.color=b.dataset.scol;model?.resizeSticker(selected);return drawTab();}
        if(b.dataset.sticker!=null){const s=a.design.stickers[+b.dataset.sticker];selected=selected===s?null:s;return drawTab();}
        if(b.dataset.filter){filter=b.dataset.filter==='selected'&&filter==='selected'?'all':b.dataset.filter;page=0;return render();}
        if(b.dataset.item){const n=b.dataset.item;if(a.names.includes(n))a.names=a.names.filter(v=>v!==n);else if(a.names.length<100)a.names.push(n);else throw Error('Можно выбрать до 100 предметов');calculatePrice();return filter==='selected'?render():syncPicked();}
        switch(b.dataset.action||b.dataset.act){
          case 'drop':return model?.drop();
          case 'reset':Object.assign(parts,blankParts());model?.applyDesign();return draw();
          case 'wseed':a.design.ws=Math.round(Math.random()*997)/10;return model?.applyDesign();
          case 'seed':return apply(d=>{d.r=Math.round(Math.random()*1000)/10;});
          case 'addtext':{const v=(q('[data-newtext]')?.value||'').replace(/[\u0000-\u001f<>]/g,'').trim();if(!v)throw Error('Напишите текст надписи');return addSticker({text:v.slice(0,20),font:'unb',color:'#ffffff'});}
          case 'unstick':a.design.stickers=a.design.stickers.filter(s=>s!==selected);selected=null;model?.refresh();return drawTab();
          case 'reprice':return calculatePrice();
          case 'prev':page--;return render();
          case 'next':page++;return render();
          case 'save':case 'submit':break;
          default:return;
        }
        a.title=q('[data-title]').value.trim();
        if(!user()){
          if(!a.revision)sessionStorage.setItem('rc.author.unsaved',JSON.stringify(a));
          return auth();
        }
        const submit=b.dataset.action==='submit';
        if(submit&&!model)throw Error('Дождитесь загрузки 3D-модели');
        if(submit&&!a.title)throw Error('Придумайте название кейса');
        busy=true;b.disabled=true;
        await pendingPrice;
        if(a.price===null)throw Error('Повторите расчёт цены открытия');
        if(model)a.design.preview=model.preview();
        a.revision=await rpc('author_save',{p_id:a.id,p_revision:a.revision,p_title:a.title,p_price:a.price,p_design:a.design,p_names:a.names});
        sessionStorage.removeItem('rc.author.unsaved');
        if(submit){
          try{await rpc('author_submit',{p_id:a.id,p_revision:a.revision});}
          catch(err){throw Error('Черновик сохранён. '+err.message);}
        }
        toast(submit?'Кейс отправлен на модерацию':'Черновик сохранён');
        if(submit&&m.isConnected)location.hash='#/profile';   // свой кейс — в инвентаре (страница «Мои кейсы» убрана 09.12)
      }catch(err){if(/цен[аы]|расчёт/i.test(err.message))calculatePrice();report(err);}finally{busy=false;b.disabled=false;}
    };
  }
  function loginPrompt(root,message) {
    root.innerHTML=`<p>${message}</p>${btn('Войти','login')}`;
    root.querySelector('button').onclick=auth;
  }
  async function openDraft(root,id) {
    if(!user())return loginPrompt(root,'Войдите, чтобы редактировать черновик.');
    try{
      const [entry]=await list('mine',id);
      if(!root.isConnected)return;
      if(entry?.status!=='draft')throw Error('Черновик недоступен');
      if(entry.reason)toast(esc(entry.reason),'info');
      editor(root,entry);
    }catch(err){root.textContent=err.message;}
  }
  async function myCases(root) {
    root.innerHTML=`<div class="au-studio au-dashboard">
      <header class="au-studio-head"><a href="#/cases" class="au-back">‹ Кейсы</a><h1>Мои кейсы</h1><a class="au-back au-head-link" href="#/case-market">Биржа кейсов</a></header>
      <section class="au-report" aria-label="Статистика авторских кейсов"><div data-report aria-live="polite">Загружаем статистику…</div></section>
    </div>`;
    const box=root.querySelector('[data-report]');
    if(!user())return loginPrompt(box,'Войдите, чтобы посмотреть свои кейсы и статистику открытий.');
    try {
      const stats=await rpc('author_my_stats');
      if(!box.isConnected)return;
      const count=n=>Number(n).toLocaleString('ru-RU');
      box.innerHTML=`<h2>За всё время</h2><dl class="au-metrics">
        <div><dt>Открытий</dt><dd>${count(stats.opens)}</dd></div>
        <div><dt>Потрачено на открытия</dt><dd>${prc(stats.spent)}</dd></div>
        <div><dt>Начислено в реферальный кошелёк</dt><dd>${prc(stats.earned)}</dd></div></dl>
        ${stats.cases.length?`<table class="au-case-stats"><caption>По кейсам</caption>
        <thead><tr><th scope="col">Кейс</th><th scope="col">Открытий</th><th scope="col">Потрачено</th><th scope="col">Начислено</th></tr></thead>
        <tbody>${stats.cases.map(c=>`<tr><th scope="row">
          ${c.status==='draft'?`<a href="#/author-editor/${esc(c.id)}">${esc(c.title||'Без названия')}</a>`:c.status==='published'?`<a href="#/case-market/${esc(c.id)}">${esc(c.title||'Без названия')}</a>`:esc(c.title||'Без названия')}
          <small>${c.sold_at?'Продан сайту · '+prc(c.sale_price):c.status==='published'?'График на бирже':statuses[c.status]}</small></th><td>${count(c.opens)}</td><td>${prc(c.spent)}</td><td>${prc(c.earned)}</td></tr>`).join('')}</tbody></table>`
        :'<p>У вас пока нет авторских кейсов.</p><a class="au-back" href="#/author-editor">Создать свой кейс</a>'}`;
    }catch(err){
      if(!box.isConnected)return;
      box.innerHTML=`<p>${esc(err.message)}</p>${btn('Повторить','retry')}`;
      box.querySelector('button').onclick=()=>myCases(root);
    }
  }
  function detail(a,scope,done) {
    const reviewing=scope==='review', available=scope==='public';
    const total=(a.odds||[]).reduce((s,x)=>s+Number(x.w),0);
    const m=pfWin({k:reviewing?'Модерация авторских кейсов':'Авторский кейс',t:esc(a.title),cls:'au-window',body:`<div class="au-detail"><img class="au-cover" src="${preview(a)}" alt="Оформление кейса"><p>${statuses[a.status]} · <span data-opening-price>${openingPrice(a.price)}</span></p><div class="au-items">${a.names.map(n=>itemCard(n,false)).join('')}</div>
      ${reviewing?`<p>Средняя стоимость дропа · ${prc(a.odds.reduce((s,x)=>s+x.price*x.w/total,0))}</p><ul>${a.odds.map(x=>`<li>${esc(x.name)} · ${(100*x.w/total).toLocaleString('ru',{maximumSignificantDigits:5})}%</li>`).join('')}</ul><label>Причина отказа<input data-reason maxlength="300"></label>`:''}
      <div data-result role="status"></div></div>`,foot:reviewing?btn('Вернуть в черновики','reject')+btn('Одобрить','approve',true):available&&a.price!=null?btn('Открыть · '+prc(a.price),'open',true):''});
    if(reviewing){
      const cover=m.querySelector('.au-cover');
      cover.insertAdjacentHTML('afterend',stage('Осмотр корпуса на модерации'));
      const canvas=m.querySelector('.au-stage canvas');
      const approve=m.querySelector('[data-action=approve]');approve.disabled=true;
      import('./author-model.js?v=3').then(x=>x.mountCase(canvas,a.design,()=>null)).then(model=>{
        if(model)approve.disabled=false;
      }).catch(()=>{canvas.replaceWith('Модель не загрузилась. Откройте заявку ещё раз.');});
    }
    let busy=false,request=crypto.randomUUID();
    m.onclick=async e=>{
      const b=e.target.closest('[data-action]');if(!b||busy)return;
      busy=true;b.disabled=true;
      try {
        if(available){
          if(!user())return auth();
          const r=await rpc('author_open',{p_id:a.id,p_request:request,p_expected_price:a.price});
          request=crypto.randomUUID();m.querySelector('[data-result]').innerHTML='<b>Ваш дроп</b>'+itemCard(r.item,false);
        }else if(reviewing){
          await rpc('author_review',{p_id:a.id,p_revision:a.revision,p_approve:b.dataset.action==='approve',p_reason:m.querySelector('[data-reason]').value});
          if(m.isConnected)close();done();toast(b.dataset.action==='approve'?'Кейс опубликован':'500 ₽ возвращены автору');
        }
      }catch(err){
        if(available&&/цена открытия|недоступно после обновления/.test(err.message)){
          try{
            const [fresh]=await list('public',a.id);
            a.price=fresh?.price??null;
            if(m.isConnected){
              m.querySelector('[data-opening-price]').innerHTML=openingPrice(a.price);
              b.innerHTML=a.price==null?'Открытие недоступно':'Открыть · '+prc(a.price);
            }
          }catch(refreshError){report(refreshError);}
        }
        report(err);
      }finally{busy=false;b.disabled=available&&a.price==null;}
    };
  }
  // ---- модерация (09.12, новый стиль): список заявок карточками и окно заявки с живым 3D, проверкой надписей/фото и составом
  const ago=t=>{const m=Math.max(0,Math.round((Date.now()-new Date(t))/60000));return m<1?'только что':m<60?m+' мин назад':m<1440?Math.round(m/60)+' ч назад':Math.round(m/1440)+' дн назад';};
  const avaBox=(name,ava)=>`<i class="amod-ava">${ava?`<img src="${esc(ava)}" alt="">`:esc(String(name||'?').trim()[0]||'?').toUpperCase()}</i>`;
  async function queue(box) {
    try{
      const rows=await list('review');
      box.innerHTML=`<div class="amq-h"><h3>Авторские кейсы на модерации</h3><b class="amq-n${rows.length?' on':''}">${rows.length}</b><button type="button" class="amq-refresh" data-refresh title="Перерисовать картинки всех опубликованных кейсов тем же 3D — чётко, 1200×800">Обновить снимки витрины</button></div>`+(rows.length?`<div class="amq-list">${rows.map(a=>`<button type="button" class="amq-card" data-review="${esc(a.id)}">
          <img src="${preview(a)}" alt="" data-crop><span class="amq-t"><b>${esc(a.title||'Без названия')}</b><small>${avaBox(a.author,a.ava)}${esc(a.author||'Игрок')} · ${a.submitted?ago(a.submitted):''}</small></span>
          <span class="amq-p">${a.price==null?'—':prc(a.price)}<small>${(a.names||[]).length} скинов</small></span><span class="amq-go">Проверить ›</span></button>`).join('')}</div>`:'<p class="amq-empty">Новых заявок нет — когда игрок оплатит размещение, заявка появится здесь.</p>');
      box.querySelectorAll('img[data-crop]').forEach(fitCatalogCover);
      box.onclick=async e=>{
        const rb=e.target.closest('[data-refresh]');if(rb)return refreshShots(rb);
        const id=e.target.closest('[data-review]')?.dataset.review;if(!id)return;
        try{const [a]=await list('review',id);if(a)review(a,()=>queue(box));else await queue(box);}catch(err){report(err);}
      };
    }catch(err){box.textContent=err.message;}
  }
  function review(a,done){
    const odds=(a.odds||[]).map(x=>({...x,w:+x.w,price:+x.price})),total=odds.reduce((s,x)=>s+x.w,0)||1;
    const avg=odds.reduce((s,x)=>s+x.price*x.w/total,0),payback=odds.filter(x=>x.price>=+a.price).reduce((s,x)=>s+x.w,0)/total;
    const st=(a.design?.stickers)||[],texts=st.filter(s=>s.text!=null),photos=st.filter(s=>s.image);
    const pct=v=>(Math.round(v*1000)/10).toLocaleString('ru-RU')+'%';
    const rows=[...odds].sort((x,y)=>y.w-x.w).map(x=>{const s=items.find(i=>i.name===x.name)||{name:x.name};
      return `<tr class="r-${esc(s.r||'common')}"><td><img loading="lazy" src="${s.r?esc(img(s)):'assets/case-build-s.webp'}" alt=""></td><td>${esc(x.name)}</td><td>${prc(x.price)}</td><td>${pct(x.w/total)}</td></tr>`;}).join('');
    const ov=document.createElement('div');ov.className='amod';ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');ov.setAttribute('aria-label','Модерация кейса '+(a.title||''));
    ov.innerHTML=`<div class="amod-box">
      <header class="amod-head"><div><small>Модерация · заявка</small><h2>${esc(a.title||'Без названия')}</h2>
        <span class="amod-by">${avaBox(a.author,a.ava)}${esc(a.author||'Игрок')}${a.submitted?' · подана '+ago(a.submitted):''}</span></div><button type="button" class="amod-x" data-close aria-label="Закрыть">×</button></header>
      <div class="amod-grid">
        <div class="amod-stage"><div class="mk-cover"><img src="${preview(a)}" alt="Кейс ${esc(a.title||'')}" data-crop></div><small>3D — как увидят игроки. Потяните, чтобы повернуть</small></div>
        <div class="amod-info">
          <dl class="amod-kpi"><div><dt>Цена открытия</dt><dd>${a.price==null?'—':prc(a.price)}</dd></div><div><dt>Средний дроп</dt><dd>${prc(avg)}</dd></div>
            <div><dt>Шанс окупить</dt><dd class="${payback<.15?'bad':payback>.6?'bad':''}">${pct(payback)}</dd></div><div><dt>Скинов</dt><dd>${odds.length}</dd></div></dl>
          <h3>Проверьте глазами</h3>
          <ul class="amod-check"><li><span>Название</span><b>«${esc(a.title||'')}»</b></li>
            <li><span>Надписи игрока</span>${texts.length?texts.map(s=>`<b class="amod-txt">${esc(s.text)}</b>`).join(''):'<em>нет</em>'}</li>
            <li><span>Фото игрока</span>${photos.length?`<span class="amod-photos">${photos.map(s=>`<img src="${esc(s.image)}" alt="">`).join('')}</span>`:'<em>нет</em>'}</li></ul>
          <h3>Состав и шансы</h3>
          <div class="amod-odds"><table><thead><tr><th></th><th>Скин</th><th>Цена</th><th>Шанс</th></tr></thead><tbody>${rows}</tbody></table></div>
        </div>
      </div>
      <footer class="amod-foot"><input data-reason maxlength="300" placeholder="Причина отказа — её увидит автор"><button type="button" class="amod-no" data-act="reject">Отклонить · вернуть 500 ₽</button><button type="button" class="pf2-dep amod-ok" data-act="approve">Одобрить и опубликовать</button></footer>
    </div>`;
    document.body.append(ov);ov.querySelectorAll('img[data-crop]').forEach(fitCatalogCover);
    let viewer=null,busy=false;
    const shut=()=>{viewer?.dispose();ov.remove();removeEventListener('keydown',esc_);};
    const esc_=e=>{if(e.key==='Escape')shut();};addEventListener('keydown',esc_);
    import('./author-view.js?v=10').then(m=>m.mountView()).then(v=>{
      if(!ov.isConnected)return v.dispose();viewer=v;const cov=ov.querySelector('.mk-cover');cov.prepend(v.canvas);
      v.show(a.design,a.id).then(()=>cov.classList.add('is-3d'));
    }).catch(()=>{});
    ov.onclick=async e=>{
      if(e.target===ov||e.target.closest('[data-close]'))return shut();
      const b=e.target.closest('[data-act]');if(!b||busy)return;
      const approve=b.dataset.act==='approve',reason=ov.querySelector('[data-reason]').value.trim();
      if(!approve&&!reason){ov.querySelector('[data-reason]').focus();return toast('Напишите причину отказа — её увидит автор','err');}
      busy=true;ov.querySelectorAll('[data-act]').forEach(x=>x.disabled=true);
      try{await rpc('author_review',{p_id:a.id,p_revision:a.revision,p_approve:approve,p_reason:reason});
        toast(approve?'Кейс опубликован — он уже на витрине и на бирже':'Заявка отклонена, автору вернули 500 ₽');shut();done?.();}
      catch(err){report(err);busy=false;ov.querySelectorAll('[data-act]').forEach(x=>x.disabled=false);}
    };
  }
  const reviewList=()=>list('review');
  // «Обновить снимки витрины» (09.12): каждый опубликованный кейс перерисовывается 3D (как preview мастерской, 1200×800) и сохраняется
  async function refreshShots(b){
    if(b.disabled)return;b.disabled=true;
    try{
      const {snapshot}=await import('./author-view.js?v=10');
      const rows=await list('public');let n=0;
      for(const [i,r] of rows.entries()){
        b.textContent=`Снимки ${i+1} / ${rows.length}…`;
        const [full]=await list('public',r.id);if(!full?.design)continue;
        await rpc('author_set_preview',{p_id:r.id,p_preview:await snapshot(full.design)});n++;
      }
      toast(`Обновлено снимков: ${n} — витрина и биржа покажут их после обновления страницы`);
    }catch(err){report(err);}
    finally{b.disabled=false;b.textContent='Обновить снимки витрины';}
  }
  async function catalog(box) {
    try{
      const rows=await list('public');
      if(!box.isConnected)return;
      box.insertAdjacentHTML('afterbegin',rows.map((a,i)=>ixTile({
        id:a.id,name:a.title,price:a.price,pop:a.pop,by:{name:a.author,ava:a.ava},img:preview(a),custom:true,
        th:{a:'#84d9fd'},items:a.names.map(name=>({name}))
      },i,{author:true})).join(''));
      box.querySelectorAll('[data-author] .ca-img').forEach(fitCatalogCover);
      box.onclick=e=>{const a=rows.find(v=>v.id===e.target.closest('[data-author]')?.dataset.author);if(a)location.hash='#/case/a-'+a.id;};   // обычная сцена открытия
    }catch(err){if(box.isConnected)box.insertAdjacentHTML('beforebegin','<p role="status">Не удалось загрузить авторские кейсы</p>');}
  }
  const market=(root,id)=>import('./author-market.js?v=19').then(({mountMarket})=>mountMarket(root,id,{rpc,esc,preview,prc,img,skin:n=>items.find(x=>x.name===n),cover:fitCatalogCover,low:gfxLow,user,auth,deposit}));
  async function publicCase(id){const [a]=await list('public',id);return a&&a.status==='published'?a:null;}
  // инвентарь (09.12): мои кейсы предметами — стоимость, % за сутки, статус; продажа сайту
  async function invList(){
    return (await list('mine')).filter(a=>!a.sold_at).map(a=>({id:a.id,title:a.title,status:a.status,img:preview(a),value:a.value,prev:a.prev,price:a.price}));
  }
  const invSell=(id,expected)=>rpc('author_sell',{p_id:id,p_expected:expected});
  return {editor,openDraft,myCases,catalog,queue,reviewList,market,publicCase,invList,invSell,cover:fitCatalogCover};
}
