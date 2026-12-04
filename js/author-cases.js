const statuses={draft:'Черновик',pending:'На модерации',published:'Опубликован'};

// Saved studio previews are JPEGs on a flat backdrop. Extract only the connected
// backdrop for the catalog so even a dark photo on the case stays intact.
function fitCatalogCover(img){
  if(!img.src.startsWith('data:image/jpeg;'))return;
  const prepare=()=>{
    if(!img.isConnected||!img.naturalWidth)return;
    const canvas=document.createElement('canvas'), scale=Math.min(1,512/Math.max(img.naturalWidth,img.naturalHeight));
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

export function authorCases({sb,user,auth,apply,toast,esc,prc,pfWin,items,skins,rar,img,close,ixTile}) {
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
  function editor(root,a=resumeDraft()) {
    const m=document.createElement('div');
    m.className='au-studio';
    root.replaceChildren(m);
    m.innerHTML=`<header class="au-studio-head">
      <a href="#/cases" class="au-back">‹ Кейсы</a><h1>Создать свой кейс</h1>
      <details class="au-rules"><summary>Правила</summary><div>
        <h3>Правила размещения</h3>
        <p>Размещение стоит 500 ₽. После оплаты модератор проверит название, оформление и шансы. Цена открытия рассчитывается по выбранному дропу. Одобренный кейс появится в авторских кейсах и на бирже.</p>
        <p>При отказе 500 ₽ вернутся на ваш баланс. Кейс останется в черновиках для редактирования.</p>
        <p>За каждое оплаченное открытие другим игроком вы получаете 5% в реферальный кошелёк до продажи кейса сайту.</p>
      </div></details></header>
      <div class="au-editor"><section class="au-design" aria-label="Оформление кейса">
        ${stage('3D-модель кейса','<p data-note>Загружаем модель…</p>')}
        <div class="au-settings">
          <div class="au-tools"><label class="au-color"><input type="color" value="${esc(a.design.color)}"> Цвет корпуса</label>
          <label class="au-upload"><span aria-hidden="true">＋</span> Добавить фото<input type="file" accept="image/*" aria-label="Добавить фото"></label></div>
          <div class="au-controls" data-stickers></div>
          <label class="au-photo-size" hidden>Размер фото<input type="range" min="25" max="300" step="5" value="100" data-scale><output>100%</output></label>
          <div class="au-fields"><label>Название кейса<input data-title maxlength="60" placeholder="Введите название" value="${esc(a.title)}"></label>
          <label>Цена открытия<output class="au-auto-price" data-price aria-live="polite"></output></label></div>
          <div class="au-controls" data-mine></div>
        </div></section>
        <section class="au-catalog" aria-label="Дроп кейса">
          <header class="au-catalog-head"><h2>Дроп кейса</h2><button class="au-selected" data-filter="selected" aria-pressed="false">Выбрано <b>0</b></button></header>
          <div class="au-search"><input type="search" data-search placeholder="Найти предмет" aria-label="Найти предмет"><input data-min type="number" min="0" placeholder="От, ₽" aria-label="Минимальная цена"><input data-max type="number" min="0" placeholder="До, ₽" aria-label="Максимальная цена"></div>
          <div data-filters class="au-filters"></div><div class="au-items" data-grid></div><div class="au-pages" data-pages></div>
        </section></div>
      <footer class="au-checkout">${btn('Сохранить черновик','save')}<div class="au-total"><span>Размещение</span><strong>500 ₽</strong></div>${btn('Оплатить','submit',true)}</footer>`;
    const q=s=>m.querySelector(s);
    let model, selected=null,filter='all',page=0,busy=false;
    let quoteVersion=0, pendingPrice;
    function calculatePrice(){
      const version=++quoteVersion, names=[...a.names], output=q('[data-price]');
      a.price=null;
      output.textContent=names.length?'Считаем…':'Выберите предметы';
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
    calculatePrice();
    const pool=items.filter(s=>s.p>0&&!['gift','pass','cash'].includes(s.c));
    // Show a range of weapon models before further finishes and wear variants.
    const weapons=new Set(), finishes=new Set();
    const priority=new Map(pool.map(s=>{
      const finish=s.base||s.name;
      const rank=weapons.has(s.w)?(finishes.has(finish)?2:1):0;
      weapons.add(s.w); finishes.add(finish);
      return [s.name,rank];
    }));
    pool.sort((a,b)=>priority.get(a.name)-priority.get(b.name));
    const filters={all:'Все',jackpot:'Джекпот',...Object.fromEntries(['rare','covert','classified','restricted','milspec','uncommon','common'].map(k=>[k,rar[k].n]))};
    function render() {
      q('.au-selected b').textContent=a.names.length;
      q('.au-selected').setAttribute('aria-pressed',String(filter==='selected'));
      q('[data-filters]').innerHTML=Object.entries(filters).map(([k,v])=>`<button class="au-chip" aria-pressed="${filter===k}" data-filter="${k}">${v}</button>`).join('');
      const search=q('[data-search]').value.trim().toLowerCase(), min=+q('[data-min]').value, max=q('[data-max]').value;
      let rows=pool.filter(s=>s.p>=min&&(!max||s.p<=+max)&&s.name.toLowerCase().includes(search)&&(filter==='selected'?a.names.includes(s.name):['all','jackpot'].includes(filter)||s.r===filter));
      if(filter==='jackpot') rows.sort((a,b)=>b.p-a.p);
      const pages=Math.max(1,Math.ceil(rows.length/36)); page=Math.min(page,pages-1);
      q('[data-grid]').innerHTML=rows.slice(page*36,page*36+36).map(s=>itemCard(s.name,true,a.names.includes(s.name))).join('')||'<p>Предметов нет</p>';
      q('[data-pages]').innerHTML=pages>1?`<button type="button" aria-label="Предыдущая страница" data-action="prev" ${page?'':'disabled'}>‹</button><span>${page+1} / ${pages}</span><button type="button" aria-label="Следующая страница" data-action="next" ${page+1<pages?'':'disabled'}>›</button>`:'';
    }
    function stickers() {
      q('[data-stickers]').innerHTML=a.design.stickers.map((s,i)=>`<button class="au-chip" data-sticker="${i}" aria-pressed="${s===selected}">Фото ${i+1}</button>`).join('')+(selected?btn('Убрать фото','remove'):'');
      const sizeControl=q('.au-photo-size');
      sizeControl.hidden=!selected;
      if(selected){
        const percent=Math.round((selected.scale||1)*100);
        q('[data-scale]').value=percent;
        sizeControl.querySelector('output').value=percent+'%';
      }
      if(model)q('[data-note]').textContent=selected?'Тяните за фото, чтобы переместить его, или за корпус, чтобы повернуть кейс.':'Потяните за корпус, чтобы повернуть кейс.';
    }
    q('[data-scale]').oninput=e=>{
      if(!selected)return;
      const percent=Number(e.target.value);
      selected.scale=percent/100;
      q('.au-photo-size output').value=percent+'%';
      model?.resizeSticker(selected);
    };
    render(); stickers();
    import('./author-model.js').then(x=>x.mountCase(q('canvas'),a.design,()=>selected)).then(x=>{model=x;stickers();}).catch(()=>{q('[data-note]').textContent='Модель не загрузилась. Проверьте подключение и откройте редактор снова.';});
    if(user())list('mine').then(rows=>{
      q('[data-mine]').innerHTML=rows.length?'<b>Мои кейсы</b>'+rows.map(v=>`<button class="au-chip" data-mine-id="${v.id}">${esc(v.title||'Без названия')} · ${statuses[v.status]}</button>`).join(''):'';
    }).catch(report);
    q('input[type=color]').oninput=e=>{a.design.color=e.target.value;model?.setColor();};
    q('input[type=file]').onchange=async e=>{
      const file=e.target.files[0]; if(!file)return;
      try{
        if(a.design.stickers.length>=6)throw Error('На корпусе уже шесть фотографий');
        const bitmap=await createImageBitmap(file);
        const c=document.createElement('canvas'); c.width=c.height=256;
        const ctx=c.getContext('2d');const side=Math.min(bitmap.width,bitmap.height);
        ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256);bitmap.close();
        selected={face:'front',u:.5,v:.5,image:c.toDataURL('image/jpeg',.8)};
        a.design.stickers.push(selected);model?.refresh();stickers();
      }catch(err){report(err);}finally{e.target.value='';}
    };
    for(const el of m.querySelectorAll('[data-search],[data-min],[data-max]'))el.oninput=()=>{page=0;render();};
    m.onclick=async e=>{
      const b=e.target.closest('button');if(!b||busy)return;
      try{
        if(b.dataset.filter){filter=b.dataset.filter==='selected'&&filter==='selected'?'all':b.dataset.filter;page=0;return render();}
        if(b.dataset.item){const n=b.dataset.item;if(a.names.includes(n))a.names=a.names.filter(v=>v!==n);else if(a.names.length<100)a.names.push(n);else throw Error('Можно выбрать до 100 предметов');calculatePrice();return render();}
        if(b.dataset.sticker!=null){const sticker=a.design.stickers[+b.dataset.sticker];selected=selected===sticker?null:sticker;return stickers();}
        if(b.dataset.mineId){const [entry]=await list('mine',b.dataset.mineId);if(!m.isConnected)return;if(entry.status==='draft'){if(entry.reason)toast(esc(entry.reason),'info');return editor(root,entry);}return detail(entry,'mine');}
        switch(b.dataset.action){
          case 'reprice':return calculatePrice();
          case 'prev':page--;return render();
          case 'next':page++;return render();
          case 'remove':a.design.stickers=a.design.stickers.filter(s=>s!==selected);selected=null;model?.refresh();return stickers();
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
        if(m.isConnected){if(submit)location.hash='#/cases';else editor(root,a);}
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
      import('./author-model.js').then(x=>x.mountCase(canvas,a.design,()=>null)).then(model=>{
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
  async function queue(box) {
    try {
      const rows=await list('review');
      box.innerHTML='<h3>Авторские кейсы на модерации</h3>'+(rows.map(a=>btn(esc(a.title)+' · '+prc(a.price),a.id)).join('')||'<p>Новых заявок нет</p>');
      box.onclick=async e=>{
        const id=e.target.closest('button')?.dataset.action;
        if(!id)return;
        try{
          const [a]=await list('review',id);
          if(a)detail(a,'review',()=>queue(box));else await queue(box);
        }catch(err){report(err);}
      };
    }catch(err){box.textContent=err.message;}
  }
  async function catalog(box) {
    try{
      const rows=await list('public');
      if(!box.isConnected)return;
      box.insertAdjacentHTML('afterbegin',rows.map((a,i)=>ixTile({
        id:a.id,name:a.title,price:a.price,risk:a.risk,img:preview(a),custom:true,
        th:{a:'#84d9fd'},items:a.names.map(name=>({name}))
      },i,{author:true})).join(''));
      box.querySelectorAll('[data-author] .ca-img').forEach(fitCatalogCover);
      box.onclick=e=>{const a=rows.find(v=>v.id===e.target.closest('[data-author]')?.dataset.author);if(a)detail(a,'public');};
    }catch(err){if(box.isConnected)box.insertAdjacentHTML('beforebegin','<p role="status">Не удалось загрузить авторские кейсы</p>');}
  }
  const market=(root,id)=>import('./author-market.js').then(({mountMarket})=>mountMarket(root,id,{rpc,esc,preview}));
  return {editor,openDraft,myCases,catalog,queue,market};
}
