const statuses={draft:'Черновик',pending:'На модерации',published:'Опубликован'};
export function authorCases({sb,user,auth,apply,toast,esc,prc,pfWin,items,skins,rar,img,close}) {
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
  const btn=(text,key,green=false)=>`<button type="button" class="c2-btn ${green?'c2-green':''}" data-action="${key}">${text}</button>`;
  const itemCard=(name,action,active=false)=>{
    const s=skins[name];
    return `<button type="button" class="au-item r-${s?.r||'common'}" ${action?'data-item="'+esc(name)+'" aria-pressed="'+active+'"':'disabled'}>
      ${s?`<img loading="lazy" src="${esc(img(s))}" alt="">`:''}<span>${esc(name)}</span><b>${s?prc(s.p):''}</b></button>`;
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
  async function editor(a=resumeDraft()) {
    const m=pfWin({k:'Авторские кейсы',t:'Создать свой кейс',cls:'au-window',body:`<div class="au-editor"><section>
      <canvas class="au-model" aria-label="3D-модель кейса"></canvas><p data-note>Загружаем модель…</p>
      <div class="au-controls"><label>Корпус <input type="color" value="${esc(a.design.color)}"></label><label class="c2-btn">Добавить фото<input type="file" accept="image/*" hidden></label></div>
      <div class="au-controls" data-stickers></div><label>Название<input data-title maxlength="60" value="${esc(a.title)}"></label>
      <label>Цена открытия, ₽<input data-price type="number" min="0.01" step=".01" value="${a.price||''}"></label>
      <p>Ваш доход — 5% от каждого оплаченного открытия другим игроком. Начисления поступают в реферальный кошелёк.</p>
      </section><section><div class="au-controls"><input data-search placeholder="Название предмета" aria-label="Название предмета"><input data-min type="number" min="0" placeholder="От, ₽" aria-label="Минимальная цена"><input data-max type="number" min="0" placeholder="До, ₽" aria-label="Максимальная цена"></div>
      <div data-filters class="au-controls"></div><div class="au-items" data-grid></div><div class="au-controls" data-pages></div></section></div>
      <div class="au-controls" data-mine></div>`,foot:btn('Сохранить черновик','save')+btn('На модерацию · 500 ₽','submit',true)});
    const q=s=>m.querySelector(s);
    let model, selected=null,filter='all',page=0,busy=false;
    const pool=items.filter(s=>s.p>0&&!['gift','pass','cash'].includes(s.c));
    const filters={all:'Все',selected:'Выбрано',jackpot:'Джекпот',...Object.fromEntries(['rare','covert','classified','restricted','milspec','uncommon','common'].map(k=>[k,rar[k].n]))};
    function render() {
      q('[data-filters]').innerHTML=Object.entries(filters).map(([k,v])=>`<button class="au-chip" aria-pressed="${filter===k}" data-filter="${k}">${v}${k==='selected'?' · '+a.names.length:''}</button>`).join('');
      const search=q('[data-search]').value.trim().toLowerCase(), min=+q('[data-min]').value, max=q('[data-max]').value;
      let rows=pool.filter(s=>s.p>=min&&(!max||s.p<=+max)&&s.name.toLowerCase().includes(search)&&(filter==='selected'?a.names.includes(s.name):['all','jackpot'].includes(filter)||s.r===filter));
      if(filter==='jackpot') rows.sort((a,b)=>b.p-a.p);
      const pages=Math.max(1,Math.ceil(rows.length/36)); page=Math.min(page,pages-1);
      q('[data-grid]').innerHTML=rows.slice(page*36,page*36+36).map(s=>itemCard(s.name,true,a.names.includes(s.name))).join('')||'<p>Предметов нет</p>';
      q('[data-pages]').innerHTML=(page?btn('Назад','prev'):'')+`<span>${page+1} / ${pages}</span>`+(page+1<pages?btn('Дальше','next'):'');
    }
    function stickers() {
      q('[data-stickers]').innerHTML=btn('Вращать кейс','rotate')+a.design.stickers.map((s,i)=>`<button class="au-chip" data-sticker="${i}" aria-pressed="${s===selected}">Фото ${i+1}</button>`).join('')+(selected?btn('Убрать фото','remove'):'');
      if(model)q('[data-note]').textContent=selected?'Перетащите фото на нужное место корпуса.':'Потяните за корпус, чтобы повернуть кейс.';
    }
    render(); stickers();
    import('./author-model.js').then(x=>x.mountCase(q('canvas'),a.design,()=>selected)).then(x=>{model=x;stickers();}).catch(()=>{q('[data-note]').textContent='Модель не загрузилась. Проверьте подключение и откройте редактор снова.';});
    if(user())list('mine').then(rows=>{
      q('[data-mine]').innerHTML=rows.length?'<b>Мои кейсы</b>'+rows.map(v=>`<button class="au-chip" data-mine-id="${v.id}">${esc(v.title||'Без названия')} · ${statuses[v.status]}</button>`).join(''):'';
    }).catch(report);
    q('input[type=color]').oninput=e=>{a.design.color=e.target.value;model?.refresh();};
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
        if(b.dataset.filter){filter=b.dataset.filter;page=0;return render();}
        if(b.dataset.item){const n=b.dataset.item;if(a.names.includes(n))a.names=a.names.filter(v=>v!==n);else if(a.names.length<100)a.names.push(n);else throw Error('Можно выбрать до 100 предметов');return render();}
        if(b.dataset.sticker!=null){selected=a.design.stickers[+b.dataset.sticker];return stickers();}
        if(b.dataset.mineId){const [entry]=await list('mine',b.dataset.mineId);if(!m.isConnected)return;if(entry.status==='draft'){if(entry.reason)toast(esc(entry.reason),'info');return editor(entry);}return detail(entry,'mine');}
        switch(b.dataset.action){
          case 'prev':page--;return render();
          case 'next':page++;return render();
          case 'rotate':selected=null;return stickers();
          case 'remove':a.design.stickers=a.design.stickers.filter(s=>s!==selected);selected=null;model?.refresh();return stickers();
          case 'save':case 'submit':break;
          default:return;
        }
        a.title=q('[data-title]').value.trim();a.price=Number(q('[data-price]').value);
        if(!user()){
          if(!a.revision)sessionStorage.setItem('rc.author.unsaved',JSON.stringify(a));
          return auth();
        }
        const submit=b.dataset.action==='submit';
        if(submit&&!model)throw Error('Дождитесь загрузки 3D-модели');
        busy=true;b.disabled=true;
        if(model)a.design.preview=model.preview();
        a.revision=await rpc('author_save',{p_id:a.id,p_revision:a.revision,p_title:a.title,p_price:a.price,p_design:a.design,p_names:a.names});
        sessionStorage.removeItem('rc.author.unsaved');
        if(submit){
          try{await rpc('author_submit',{p_id:a.id,p_revision:a.revision});}
          catch(err){throw Error('Черновик сохранён. '+err.message);}
        }
        toast(submit?'Кейс отправлен на модерацию':'Черновик сохранён');
        if(m.isConnected){if(submit)close();else editor(a);}
      }catch(err){report(err);}finally{busy=false;b.disabled=false;}
    };
  }
  function detail(a,scope,done) {
    const reviewing=scope==='review', available=scope==='public';
    const total=(a.odds||[]).reduce((s,x)=>s+Number(x.w),0);
    const m=pfWin({k:reviewing?'Модерация авторских кейсов':'Авторский кейс',t:esc(a.title),cls:'au-window',body:`<div class="au-detail"><img class="au-cover" src="${preview(a)}" alt="Оформление кейса"><p>${statuses[a.status]} · ${prc(a.price)}</p><div class="au-items">${a.names.map(n=>itemCard(n,false)).join('')}</div>
      ${reviewing?`<p>Средняя стоимость дропа · ${prc(a.odds.reduce((s,x)=>s+x.price*x.w/total,0))}</p><ul>${a.odds.map(x=>`<li>${esc(x.name)} · ${(100*x.w/total).toLocaleString('ru',{maximumSignificantDigits:5})}%</li>`).join('')}</ul><label>Причина отказа<input data-reason maxlength="300"></label>`:''}
      <div data-result role="status"></div></div>`,foot:reviewing?btn('Вернуть в черновики','reject')+btn('Одобрить','approve',true):available?btn('Открыть · '+prc(a.price),'open',true):''});
    if(reviewing){
      const cover=m.querySelector('.au-cover'),canvas=document.createElement('canvas');
      canvas.className='au-model';canvas.setAttribute('aria-label','Осмотр корпуса на модерации');
      cover.after(canvas);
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
          const r=await rpc('author_open',{p_id:a.id,p_request:request});
          request=crypto.randomUUID();m.querySelector('[data-result]').innerHTML='<b>Ваш дроп</b>'+itemCard(r.item,false);
        }else if(reviewing){
          await rpc('author_review',{p_id:a.id,p_revision:a.revision,p_approve:b.dataset.action==='approve',p_reason:m.querySelector('[data-reason]').value});
          if(m.isConnected)close();done();toast(b.dataset.action==='approve'?'Кейс опубликован':'500 ₽ возвращены автору');
        }
      }catch(err){report(err);}finally{busy=false;b.disabled=false;}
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
      box.innerHTML=rows.map(a=>`<button type="button" class="ix" data-author="${a.id}" data-price="${a.price}" data-q="${esc(a.title.toLowerCase())}"><span class="ix-c"><span class="ix-img"><img src="${preview(a)}" loading="lazy" alt=""></span><span class="ix-info"><b class="ix-name">${esc(a.title)}</b><span class="ix-price">${prc(a.price)}</span></span></span></button>`).join('');
      box.onclick=e=>{const a=rows.find(v=>v.id===e.target.closest('[data-author]')?.dataset.author);if(a)detail(a,'public');};
    }catch(err){box.textContent='Не удалось загрузить авторские кейсы';}
  }
  return {editor,catalog,queue};
}
