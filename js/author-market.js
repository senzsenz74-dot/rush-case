const periods = {'7d':'Неделя','30d':'Месяц','90d':'3 мес.','180d':'6 мес.','1y':'Год',all:'Всё время'};
const rub = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
const shortDate = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short'});
const fullDate = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
const money=n=>rub.format(n);
const date=(formatter,p)=>formatter.format(new Date(p.at));

function drawChart(container,points){
  const first=points[0], last=points.at(-1), prices=points.map(p=>Number(p.value));
  const low=Math.min(...prices), high=Math.max(...prices);
  const pad=Math.max((high-low)*.12,.5), top=high+pad, bottom=Math.max(0,low-pad);
  const volumeMax=Math.max(1,...points.map(p=>p.volume));
  const svg=container.querySelector('svg'), tooltip=container.querySelector('output');
  let active=null, width=0, right=0;
  const left=10, yMin=18, yMax=168, baseline=223;
  const x=i=>left+(right-left)*(points.length===1?0:i/(points.length-1));
  const y=p=>yMax-(Number(p.value)-bottom)/(top-bottom)*(yMax-yMin);
  function highlight(index){
    active=index;
    const cursor=svg.querySelector('.am-cursor');
    tooltip.hidden=index===null;
    cursor.setAttribute('visibility',index===null?'hidden':'visible');
    if(index===null)return;
    const p=points[index], pos=x(index);
    cursor.querySelector('line').setAttribute('x1',pos);
    cursor.querySelector('line').setAttribute('x2',pos);
    cursor.querySelector('circle').setAttribute('cx',pos);
    cursor.querySelector('circle').setAttribute('cy',y(p));
    tooltip.textContent=date(fullDate,p)+' · '+money(p.value)+' · Открытий: '+p.volume;
    tooltip.style.left=Math.max(0,Math.min(width-tooltip.offsetWidth,pos+12))+'px';
  }
  function paint(){
    width=Math.max(260,container.clientWidth); right=width-(width<500?61:84);
    svg.setAttribute('viewBox','0 0 '+width+' 250');
    const line=points.map((p,i)=>(i?'L':'M')+x(i).toFixed(2)+','+y(p).toFixed(2)).join(' ');
    const grid=Array.from({length:4},(_,i)=>{
      const value=bottom+(top-bottom)*i/3, py=y({value});
      return '<path class="am-gridline" d="M'+left+' '+py+'H'+right+'"/><text x="'+(right+6)+'" y="'+(py+4)+'">'+money(value)+'</text>';
    }).join('');
    const bars=points.map((p,i)=>p.volume?'<line x1="'+x(i)+'" x2="'+x(i)+'" y1="'+baseline+'" y2="'+(baseline-34*p.volume/volumeMax)+'"/>':'').join('');
    const indices=[...new Set(Array.from({length:width<490?3:6},(_,i)=>Math.round(i*(points.length-1)/(width<490?2:5))))];
    const intraday=new Date(last.at)-new Date(first.at)<86400000;
    const tickFmt=intraday?new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'}):shortDate;
    const labels=indices.map((i,j)=>'<text x="'+x(i)+'" y="244" text-anchor="'+(j===0?'start':j===indices.length-1?'end':'middle')+'">'+date(tickFmt,points[i])+'</text>').join('');
    svg.innerHTML='<defs><linearGradient id="amFill" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#b7da5d" stop-opacity=".28"/><stop offset="1" stop-color="#96b54d" stop-opacity=".02"/></linearGradient></defs>'+grid+
      '<path fill="url(#amFill)" d="'+line+' L'+right+','+yMax+' L'+left+','+yMax+' Z"/><path class="am-line" d="'+line+'"/>'+
      '<path class="am-gridline" d="M'+left+' '+baseline+'H'+right+'"/><g class="am-bars" stroke-width="'+Math.max(1,Math.min(8,(right-left)/points.length*.6))+'">'+bars+'</g>'+labels+
      '<g class="am-cursor" visibility="hidden"><line y1="'+yMin+'" y2="'+baseline+'"/><circle r="4"/></g>';
    highlight(active);
  }
  svg.onpointermove=e=>highlight(Math.max(0,Math.min(points.length-1,Math.round((e.clientX-svg.getBoundingClientRect().left-left)/(right-left)*(points.length-1)))));
  svg.onpointerleave=()=>{if(document.activeElement!==svg)highlight(null);};
  svg.onfocus=()=>highlight(active??points.length-1);
  svg.onblur=()=>highlight(null);
  svg.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    highlight(e.key==='Home'?0:e.key==='End'?points.length-1:Math.max(0,Math.min(points.length-1,(active??points.length-1)+(e.key==='ArrowRight'?1:-1))));
  };
  paint();
  // Observe only while the chart belongs to the active route.
  const resize=new ResizeObserver(()=>{if(container.isConnected)paint();else resize.disconnect();});
  resize.observe(container);
  return ()=>resize.disconnect();
}

export async function mountMarket(root,id,{rpc,esc,preview}){
  if(!root.isConnected)return;
  root.innerHTML=`<div class="au-studio am-studio"><header class="au-studio-head"><a class="au-back" href="#/cases">‹ Кейсы</a><h1>Биржа кейсов</h1><a class="au-back au-head-link" href="#/my-cases">Мои кейсы</a></header>
    <div class="am-layout"><aside class="am-list"><h2>Авторские кейсы</h2><input type="search" maxlength="60" placeholder="Найти кейс" aria-label="Найти кейс на бирже"><nav aria-label="Кейсы на бирже"></nav><button type="button" class="au-btn" data-more hidden>Показать ещё</button></aside>
    <section class="am-detail" aria-live="polite">Загружаем биржу…</section></div></div>`;
  const detail=root.querySelector('.am-detail'), nav=root.querySelector('nav'), search=root.querySelector('input');
  const more=root.querySelector('[data-more]'), pageSize=24;
  let rows=[], currentId=id, period='30d', version=0, listVersion=0, searchTimer, disconnect, selling=false;
  function showList(){
    nav.innerHTML=rows.map(c=>
      `<a href="#/case-market/${esc(c.id)}" ${c.id===currentId?'aria-current="page"':''}><img src="${preview(c)}" loading="lazy" alt=""><span><strong>${esc(c.title)}</strong><small>${money(c.value)}</small></span></a>`).join('')||'<p>Кейсов не найдено</p>';
  }
  async function fetchPage(append=false){
    const request=++listVersion;
    more.disabled=true;
    const page=await rpc('author_market_list',{p_search:search.value.trim(),p_offset:append?rows.length:0});
    if(request!==listVersion||!nav.isConnected)return;
    rows=(append?rows:[]).concat(page.slice(0,pageSize));
    more.hidden=page.length<=pageSize;
    more.disabled=false;
    showList();
  }
  async function updateList(append){
    try{await fetchPage(append);}
    catch(err){if(!nav.isConnected)return;nav.textContent=err.message;more.hidden=false;more.disabled=false;}
  }
  try{
    await fetchPage();
    if(!detail.isConnected)return;
    if(!rows.length){root.querySelector('aside').hidden=true;detail.innerHTML='<h2>На бирже пока нет кейсов</h2><p>Здесь появятся авторские кейсы, прошедшие модерацию.</p><a class="au-back" href="#/author-editor">Создать свой кейс</a>';return;}
    currentId=id||rows[0].id;
    showList();
    more.onclick=()=>updateList(true);
    search.oninput=()=>{
      ++listVersion;clearTimeout(searchTimer);more.hidden=true;rows=[];nav.textContent='Ищем…';
      searchTimer=setTimeout(()=>{if(nav.isConnected)updateList(false);},180);
    };
  }catch(err){
    detail.innerHTML='<p>'+esc(err.message)+'</p><button class="au-btn" type="button">Повторить</button>';
    detail.querySelector('button').onclick=()=>mountMarket(root,id,{rpc,esc,preview});return;
  }
  async function load(showConfirmation=false,notice=''){
    const request=++version;
    disconnect?.();
    detail.setAttribute('aria-busy','true');
    try{
      const data=await rpc('author_market_chart',{p_id:currentId,p_period:period});
      if(!detail.isConnected||request!==version)return;
      const pts=data.points, end=pts.at(-1), value=Number(end.value), delta=value-Number(pts[0].value);
      const entry=rows.find(c=>c.id===currentId);
      if(entry){entry.value=value;showList();}
      const change=(delta>0?'+':'')+money(delta), volume=pts.reduce((n,p)=>n+Number(p.volume),0);
      detail.innerHTML=`<div class="am-hero"><div class="am-cover"><img src="${preview(data)}" alt="Оформление кейса ${esc(data.title)}"></div>
        <div class="am-summary"><h2>${esc(data.title)}</h2><span class="am-label">Цена выкупа сайтом</span><strong class="am-price">${money(value)}</strong>
        <span class="am-change ${delta<0?'is-down':delta>0?'is-up':''}">${change} за период</span>
        <div class="am-opening">Цена открытия <b>${data.price==null?'Недоступно':money(data.price)}</b></div>
        ${data.sold_at?'<div class="am-ownership">Выкуплен сайтом'+(data.mine?' за '+money(data.sale_price):'')+'</div>':data.mine&&!showConfirmation&&value>0?'<button type="button" class="au-btn am-sell" data-sell>Продать сайту</button>':''}</div></div>
        ${notice?'<p role="status">'+esc(notice)+'</p>':''}
        ${showConfirmation&&data.mine&&!data.sold_at&&value>0?`<section class="am-confirm"><h3>Продать кейс за ${money(value)}?</h3><p>Сумма поступит на основной баланс. Кейс перейдёт сайту. Уже заработанные 5% останутся в реферальном кошельке, будущие открытия больше не принесут начислений.</p><button type="button" class="au-btn" data-confirm>Подтвердить продажу</button> <button type="button" class="au-btn" data-cancel>Отмена</button></section>`:''}
        <section class="am-history"><header><div><h3>История стоимости</h3><p>${date(shortDate,pts[0])} — ${date(shortDate,end)}</p></div><div class="am-periods" role="group" aria-label="Период графика">${Object.entries(periods).map(([k,v])=>`<button type="button" data-period="${k}" aria-pressed="${period===k}">${v}</button>`).join('')}</div></header>
        <div class="am-chart"><svg role="img" aria-label="Цена выкупа и оплаченные открытия. Стрелками можно выбрать точку графика." tabindex="0"></svg><output hidden></output></div>
        <footer><span><i></i>Цена выкупа, ₽</span><span><i></i>Открытия другими игроками</span><b>${volume.toLocaleString('ru-RU')} за период</b></footer></section>
        <details class="am-info"><summary>Как меняется цена выкупа</summary><p>При публикации стартовая оценка составляет 500 ₽. За 30 дней она плавно снижается до нуля. К ней прибавляется 5% оборота кейса за последние 30 дней, умноженные на его долю среди оплаченных открытий авторских кейсов. Собственные открытия авторов в расчёт не входят.</p></details>`;
      disconnect=drawChart(detail.querySelector('.am-chart'),pts);
      detail.onclick=async e=>{
        const b=e.target.closest('button');
        if(!b||selling)return;
        if(b.dataset.period){period=b.dataset.period;return load();}
        if(b.hasAttribute('data-sell')){b.disabled=true;return load(true);}
        if(b.hasAttribute('data-cancel'))return load();
        if(b.hasAttribute('data-confirm')){
          selling=true;b.disabled=true;
          try{
            const sale=await rpc('author_sell',{p_id:currentId,p_expected:value});
            if(detail.isConnected)await load(false,'Кейс продан. На основной баланс начислено '+money(sale.amount)+'.');
          }catch(err){if(detail.isConnected)await load(false,err.message);}
          finally{selling=false;}
        }
      };
    }catch(err){
      if(!detail.isConnected||request!==version)return;
      detail.innerHTML='<p>'+esc(err.message)+'</p><button type="button" class="au-btn">Повторить</button>';
      detail.onclick=()=>load();
    }finally{if(request===version)detail.removeAttribute('aria-busy');}
  }
  await load();
}
