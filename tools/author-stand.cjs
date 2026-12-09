// Стенд «Свой кейс» с тестовой базой (PGlite в памяти, только 127.0.0.1): node tools/author-stand.cjs 5196 → http://localhost:5196/#/author-editor
// Основа — стенд Codex (.claude/author-market-preview.cjs). 09.12: вместо «Северного порта» и др. — 5 образцов в стиле мастерской
// (tools/author-demo.json, снимки tools/author-demo/<n>.jpg — node tools/author-demo-covers.cjs), биржа «как акции» (author_market_tops).
// Ничего не выкладывается: вход — сразу как игрок ids[0] (автор первого образца), деньги и кейсы живут до перезапуска.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),dep='C:/Users/Admin/AppData/Local/Temp/rush-author-verify/node_modules';
process.env.NODE_PATH=dep;require('module').Module._initPaths();process.chdir(root);
const {createDb}=require(path.join(root,'tools/author-cases-test.cjs'));
const port=Number(process.argv[2]||5195);
const original=port===5196 && process.argv.includes('--share-original')?'http://127.0.0.1:5195':null;
const base='http://127.0.0.1:'+port, read=f=>fs.readFileSync(path.join(root,f),'utf8');
const ids=Array.from({length:6},()=>crypto.randomUUID());   // 0–4 авторы образцов, 5 — покупатель
async function start(){
 const db=await createDb();
 const catalogMap=new Map();
 const data={window:{}};
 for(const file of ['skins','wears','extra'])vm.runInNewContext(read('js/'+file+'.js'),data);
 const wears={FN:['Прямо с завода','Factory New'],MW:['Немного поношенное','Minimal Wear'],FT:['После полевых испытаний','Field-Tested'],WW:['Поношенное','Well-Worn'],BS:['Закалённое в боях','Battle-Scarred']};
 function item(name,price,c,lang){
   if(typeof price==='object'){for(const [k,p] of Object.entries(price))if(wears[k])item(name+' ('+wears[k][lang]+')',p,c,lang);return;}
   if(price>0&&!catalogMap.has(name))catalogMap.set(name,{n:name,p:price,c});
 }
 for(const [name,v] of Object.entries(data.window.SKINS))item(name,data.window.WEARS[name]||v.p,'skin',0);
 for(const [name,,p,,c] of data.window.EXTRA)item(name,p,c,1);
 const catalog=[...catalogMap.values()];
 await db.query('insert into catalog select * from jsonb_to_recordset($1::jsonb) as x(n text,p numeric,c text)',[JSON.stringify(catalog)]);
 for(const uid of ids)await db.query("insert into profiles(id,data) values($1,'{\"balance\":15000,\"stats\":{\"dep\":1000}}')",[uid]);   // все «пополняли» — для прогнозов (09.12)
 // образцы: оформление из tools/author-demo.json, 8 скинов по ценовым ступеням, своя история открытий
 // (base — открытий в день, burst — во сколько раз больше за последние сутки, stop — сколько дней назад перестали открывать)
 const demo=JSON.parse(read('tools/author-demo.json'));
 const bands=[[15,40],[40,90],[90,180],[180,400],[400,900],[900,2000],[2000,5000],[5000,15000]];
 for(const [n,d] of demo.entries()){
   const cid='4ba55a00-0000-4000-8000-0000000000'+(10+n), owner=ids[n];
   await db.query('update profiles set name=$2,ava=$3 where id=$1',[owner,d.author,d.ava||null]);
   const names=bands.map(([lo,hi],j)=>{const l=catalog.filter(x=>x.p>=lo&&x.p<hi);return l.length?l[(n*13+j*7)%l.length].n:null;}).filter(Boolean);
   const shot=path.join(root,'tools/author-demo/'+n+'.jpg');
   const design={...d.design,preview:fs.existsSync(shot)?'data:image/jpeg;base64,'+fs.readFileSync(shot).toString('base64'):''};
   await db.query("insert into author_cases(id,owner_id,title,names,price,design,status,market_since) values($1,$2,$3,$4,author_price($4),$5,'published',now()-$6*interval '24 hours')",[cid,owner,d.title,names,design,d.days]);
   await db.query(`insert into author_openings(case_id,buyer,request_id,item,fee,paid,opened_at)
     select a.id,$2,gen_random_uuid(),a.names[1],round(a.price*.05,2),a.price,a.market_since+(dd+(j-.5)/s.n)*interval '24 hours'
     from author_cases a cross join generate_series(0,ceil($3::float)::int-1) dd
     cross join lateral (select greatest(0,round($4::float*(1+.5*sin(dd*.7+$5::float))
       *case when dd>=$3::float-1 then $6::float else 1 end*case when $7::float>0 and dd>=$3::float-$7::float then 0 else 1 end)::int) n) s
     cross join lateral generate_series(1,greatest(s.n,1)) j
     where a.id=$1 and s.n>0 and a.market_since+(dd+(j-.5)/s.n)*interval '24 hours'<now()`,[cid,ids[5],d.days,d.base,d.phase,d.burst,d.stop]);
 }
 await db.exec('insert into ref_users(uid,bal,earned) select a.owner_id,sum(o.fee),sum(o.fee) from author_openings o join author_cases a on a.id=o.case_id group by a.owner_id');
 const signatures={author_market_list:['p_search','p_offset'],author_market_tops:[],author_bets_view:['p_id'],author_bet:['p_id','p_span','p_side','p_amount'],author_market_chart:['p_id','p_period'],author_price:['p_names'],author_list:['p_scope','p_id'],author_my_stats:[],author_save:['p_id','p_revision','p_title','p_price','p_design','p_names'],author_submit:['p_id','p_revision'],author_review:['p_id','p_revision','p_approve','p_reason'],author_set_preview:['p_id','p_preview'],author_sell:['p_id','p_expected'],author_open:['p_id','p_request','p_expected_price']};
 const publicCalls=new Set(['author_market_list','author_market_tops','author_bets_view','author_market_chart','author_price','author_list']);
 const client=`{rpc:async(fn,args)=>{const res=await fetch('/_rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fn,args,guest:new URLSearchParams(location.search).has('guest')})});return res.json();}}`;
 const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.webp':'image/webp','.jpeg':'image/jpeg','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.glb':'model/gltf-binary','.mp4':'video/mp4','.webm':'video/webm','.json':'application/json','.woff2':'font/woff2'};
 http.createServer(async(req,res)=>{
  function send(status,type,body){res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(body);}
  try{
   if(req.headers.host!=='127.0.0.1:'+port&&req.headers.host!=='localhost:'+port)return send(403,'text/plain','Loopback only');
   const uri=decodeURIComponent(new URL(req.url,base).pathname);
   if(uri==='/_rpc'&&req.method==='POST'){
    if(!['http://127.0.0.1:'+port,'http://localhost:'+port].includes(req.headers.origin)||!req.headers['content-type']?.startsWith('application/json'))return send(403,'text/plain','Origin');
    let body='';for await(const chunk of req){body+=chunk;if(body.length>1400000)return send(413,'text/plain','Size');}
    try{
     const {fn,args={},guest}=JSON.parse(body),keys=Object.hasOwn(signatures,fn)&&signatures[fn];
     if(!keys||(guest&&!publicCalls.has(fn)))throw Error('Для этого действия нужен вход');
     if(original){
      const upstream=await fetch(original+'/_rpc',{method:'POST',headers:{Origin:original,'Content-Type':'application/json'},body});
      const payload=await upstream.json();
      if(fn==='author_list'&&!payload.error){
       for(const entry of payload.data.filter(a=>a.status==='published')){
        const priceInfo=await db.query('select public._author_card_terms($1) as terms',[entry.names]);
        Object.assign(entry,priceInfo.rows[0].terms);
       }
      }
      return send(200,'application/json',JSON.stringify(payload));
     }
     const parameters=keys.map(k=>args?.[k]??null);
     const result=await db.transaction(async tx=>{
      await tx.query("select set_config('test.uid',$1,true)",[guest?'':ids[0]]);
      await tx.query("select set_config('test.mod',$1,true)",[guest?'off':'on']);   // на стенде тестовый игрок — ещё и модератор (проверка окна модерации, 09.12)
      await tx.exec(guest?'set local role anon':'set local role authenticated');
      const sql='select public.'+fn+'('+keys.map((_,i)=>'$'+(i+1)).join(',')+') as v';
      const {rows}=await tx.query(sql,parameters);return ['author_list','author_market_list'].includes(fn)?rows.map(r=>r.v):rows[0].v;
     });
     return send(200,'application/json',JSON.stringify({data:result,error:null}));
    }catch(e){return send(200,'application/json',JSON.stringify({data:null,error:{message:e.message}}));}
   }
   if(req.method!=='GET'&&req.method!=='HEAD')return send(405,'text/plain','Method');
   const file=uri==='/'?'index.html':uri.slice(1);
   if(!/^(index\.html|favicon\.ico|(?:assets|css|js|_three)\/)/.test(file))return send(404,'text/plain','File');
   const three=file.startsWith('_three/'),dir=three?path.join(dep,'three'):root;
   const abs=path.resolve(dir,three?file.slice(7):file);
   if(!abs.startsWith(dir+path.sep))return send(403,'text/plain','Path');
   const type=mime[path.extname(abs)]||'application/octet-stream';
   if(!fs.existsSync(abs)||!fs.statSync(abs).isFile())return send(404,'text/plain','File');
   let content=await fs.promises.readFile(abs);
   if(file==='index.html'){
    let html=content.toString().replace(/<script[^>]+(?:src="https:[^"]*"|src="js\/metrika.js[^"]*")[^>]*><\/script>/g,'').replaceAll('https://cdn.jsdelivr.net/npm/three@0.169.0/','/_three/');
    const map=html.match(/<script type="importmap">(.*?)<\/script>/)[1],digest=crypto.createHash('sha256').update(map).digest('base64');
    html=html.replace(/'sha256-[^']+'/,"'sha256-"+digest+"'").replace(/connect-src [^;]+;/,"connect-src 'self' data: blob:;");
    content=html;
   }else if(file==='js/app.js'){
    content=content.toString().replace("sb, user: () => st.user?.sb, auth: () => openAuth('login'), apply: sbApply,","sb: "+client+", user: () => !new URLSearchParams(location.search).has('guest'), auth: () => toast('Локальный предпросмотр'), apply: () => {},");
   }else if(file==='js/author-market.js'){
    content=content.toString().replace('<h1>Биржа кейсов</h1>','<h1>Биржа кейсов</h1><small class="am-demo">Тестовые данные</small>');
   }else if(file==='css/author-cases.css'){
    content=content.toString()+'\n.am-demo{color:#aab8bf;font-size:12px}.am-studio .au-studio-head{flex-wrap:wrap}';
   }
   send(200,type,content);
  }catch(e){send(500,'text/plain','Preview unavailable');console.error(e.message);}
 }).listen(port,'127.0.0.1',()=>console.log('Preview '+base));
 // живая биржа на стенде (09.12): раз в ~20 с кто-то открывает случайный кейс — стоимость и график двигаются, как на сайте
 setInterval(()=>db.query(`insert into author_openings(case_id,buyer,request_id,item,fee,paid,opened_at)
   select a.id,$1,gen_random_uuid(),a.names[1],round(a.price*.05,2),a.price*(1+floor(random()*4)),now()
   from author_cases a where a.status='published' and a.sold_at is null order by random() limit 1`,[ids[5]]).catch(()=>{}),20000);
}
start().catch(e=>{console.error(e.message);process.exit(1);});
