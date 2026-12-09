// Run with @electric-sql/pglite available on the Node module path.
const {PGlite}=require('@electric-sql/pglite');
const fs=require('node:fs');
const assert=require('node:assert/strict');
async function createDb(){
  const db=new PGlite(), server=fs.readFileSync('supabase/server.sql','utf8');
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table profiles(id uuid primary key,data jsonb,updated_at timestamptz,name text,luck numeric,ava text);
    create table catalog(n text primary key,p numeric,c text);
    create table live_drops(uid uuid,name text,n text,t text,c text,x numeric);
    create table site_events(uid uuid,sid text,kind text,amount numeric,won numeric,x numeric,c text,ts timestamptz);
    create table ref_users(uid uuid primary key,bal numeric,earned numeric,updated_at timestamptz);
    create function public.has_perm(text) returns boolean language sql stable as $$select current_setting('test.mod',true)='on'$$;
  `);
  await db.exec(server.slice(server.indexOf('create or replace function public._price'),server.indexOf('-- ---------- кейсы')));
  await db.exec(fs.readFileSync('supabase/author_cases.sql','utf8'));
  return db;
}
async function test(){
  const db=await createDb();
  const scalar=async(s,p=[])=>(await db.query(s,p)).rows.map(Object.values)[0]?.[0];
  const id=()=>crypto.randomUUID(), owner=id(),buyer=id(),a=id(),req=id();
  await db.query("insert into profiles(id,data) values($1,'{\"balance\":1500}'),($2,'{\"balance\":500}')",[owner,buyer]);
  await db.exec("insert into catalog values ('low',50,'skin'),('high',500,'knife');");
  const uid=u=>scalar("select set_config('test.uid',$1,false)",[u]);
  const bal=u=>scalar("select (data->>'balance')::float from profiles where id=$1",[u]);
  await uid(owner);
  const photo={image:'data:image/jpeg;base64,QQ==',face:'front',u:.5,v:.5};
  async function savePhoto(sticker){
    const caseId=id();
    const styling={color:'#112233',stickers:[sticker],preview:''};
    await scalar("select author_save($1,0,'Фото',66,$2,array['low'])",[caseId,styling]);
    return (await scalar("select author_list('mine',$1)",[caseId])).design.stickers[0];
  }
  assert.equal((await savePhoto(photo)).scale,undefined);
  assert.equal((await savePhoto({...photo,scale:2.5})).scale,2.5);
  await assert.rejects(savePhoto({...photo,scale:3.1}),/наклейки/);
  // наклейки сайта и надписи (09.12): ровно один вид, покрытие, поворот, не больше 8
  const spot={face:'front',u:.5,v:.5};
  assert.equal((await savePhoto({...spot,lib:'f-ru',fin:'holo',rot:-45})).lib,'f-ru');
  assert.equal((await savePhoto({...spot,text:'Ник 123',font:'unb',color:'rush',fin:'glitter'})).text,'Ник 123');
  await assert.rejects(savePhoto({...spot,lib:'f-ru',text:'x'}),/наклейки/);
  await assert.rejects(savePhoto({...spot,lib:'../evil'}),/наклейки/);
  await assert.rejects(savePhoto({...spot,lib:'f-ru',fin:'gold'}),/наклейки/);
  await assert.rejects(savePhoto({...spot,text:'<b>'}),/наклейки/);
  await assert.rejects(savePhoto({...spot,text:'x'.repeat(21)}),/наклейки/);
  await assert.rejects(savePhoto({...spot,text:'ok',font:'comic'}),/наклейки/);
  await assert.rejects(savePhoto({...spot,lib:'g-skull',rot:200}),/наклейки/);
  await assert.rejects(savePhoto({...spot,image:'data:image/png;base64,QQ=='}),/наклейки/);
  const eight=Array.from({length:8},()=>({...spot,lib:'g-star'}));
  await scalar("select author_save($1,0,'Восемь',66,$2,array['low'])",[id(),{color:'#112233',stickers:eight,preview:''}]);
  await assert.rejects(scalar("select author_save($1,0,'Девять',66,$2,array['low'])",[id(),{color:'#112233',stickers:[...eight,eight[0]],preview:''}]),/оформление/);
  const design=JSON.stringify({color:'#112233',stickers:[],preview:''});
  const save=(rev,names)=>scalar("select author_save($1,$2,'Тест',author_price($4),$3,$4)",[a,rev,design,names]);
  assert.equal(+await scalar("select author_price(array['low','high'])"),120);
  await assert.rejects(scalar("select author_save($1,0,'Тест',1,$2,array['low'])",[a,design]),/цена/);
  assert.equal(await save(0,[]),1);
  const submit=rev=>scalar('select author_submit($1,$2)',[a,rev]);
  await assert.rejects(submit(1),/название|предмет/);assert.equal(await bal(owner),1500);
  assert.equal(await save(1,['low','high']),2);await submit(2);await assert.rejects(submit(2));assert.equal(await bal(owner),1000);
  const review=(rev,yes)=>scalar("select author_review($1,$2,$3,'Правка')",[a,rev,yes]);
  await assert.rejects(review(3,true),/прав/);
  await db.exec("set test.mod='on'"); await review(3,false);await assert.rejects(review(3,false));assert.equal(await bal(owner),1500);
  await submit(4);
  { const q=(await db.query("select v from author_list('review') v")).rows.map(r=>r.v).find(c=>c.id===a); assert.ok(q&&q.author==='Игрок'&&'ava' in q&&q.submitted&&Array.isArray(q.odds)); }   // модерация: автор и время заявки (09.12)
  await review(5,true);
  { const pv='data:image/jpeg;base64,QUJD'; await db.exec("set test.mod='on'"); assert.equal(await scalar('select author_set_preview($1,$2)',[a,pv]),true);
    assert.equal((await scalar("select design->>'preview' from author_cases where id=$1",[a])),pv); await assert.rejects(scalar('select author_set_preview($1,$2)',[a,'data:image/png;base64,QQ==']),/снимок/);
    await db.exec("set test.mod='off'"); await assert.rejects(scalar('select author_set_preview($1,$2)',[a,pv]),/прав/); await db.exec("set test.mod='on'"); }   // снимок для витрины (09.12)
  await db.exec("set test.mod='off'"); await uid(buyer);
  const row=await scalar("select author_list('public')");assert.equal(row.title,'Тест');assert.equal(row.odds,undefined);
  assert.equal(row.risk,'High');
  await db.exec("insert into catalog values ('mid',200,'skin'),('pair A',100,'skin'),('pair B',100,'skin')");
  const terms=names=>scalar('select _author_card_terms($1)',[names]);
  assert.deepEqual(await terms(['low','mid']),{price:106,risk:'Medium'});
  assert.deepEqual(await terms(['low','pair A','pair B']),{price:99,risk:'Low'});
  assert.deepEqual(await terms(['выведенный предмет']),{price:null,risk:null});
  assert.equal(await scalar("select author_list('mine')"),undefined);
  const open=(token,price=120)=>scalar("select author_open($1,$2,$3)",[a,token,price]);
  const first=await open(req);assert.equal((await open(req)).item,first.item);assert.equal(await bal(buyer),380);
  assert.equal(+await scalar('select bal from ref_users where uid=$1',[owner]),6);
  await uid(owner);await open(id());assert.equal(+await scalar('select bal from ref_users where uid=$1',[owner]),6);
  const odds=await scalar("select _author_weights(array['low','high'])");
  const ev=odds.reduce((s,x)=>s+x.price*x.w,0)/odds.reduce((s,x)=>s+x.w,0);assert.ok(ev<=120*.76);assert.equal(odds.find(x=>x.name==='low').w/odds.find(x=>x.name==='high').w,10);
  await db.exec("update catalog set p=900 where n='low'");await assert.rejects(open(id()),/цена открытия/);
  assert.equal(await bal(owner),880);
  // Upgrade a legacy opening ledger, then run the same migration again.
  await db.exec('alter table author_openings drop column paid');
  const migration=fs.readFileSync('supabase/author_cases.sql','utf8');
  await db.exec(migration);await db.exec(migration);
  await db.exec("update catalog set p=52.3 where n='low'");
  assert.equal((await scalar("select author_list('public',$1)",[a])).price,125);
  const stats=()=>scalar('select author_my_stats()');
  let totals=await stats();
  assert.deepEqual([totals.opens,totals.spent,totals.earned],[2,240,6]);
  const published=totals.cases.find(c=>c.id===a);
  assert.deepEqual([published.opens,published.spent,published.earned],[2,240,6]);
  assert.ok(totals.cases.filter(c=>c.status==='draft').every(c=>!c.opens&&!c.spent&&!c.earned));
  await uid(buyer);
  assert.deepEqual(await stats(),{cases:[],opens:0,spent:0,earned:0});
  await assert.rejects(open(id()),/цена открытия/);
  await open(id(),125);await uid(owner);
  totals=await stats();
  assert.deepEqual([totals.opens,totals.spent,totals.earned],[3,365,12.25]);
  const quote=async(day)=>+await scalar("select _author_quote('2026-01-01', '2026-01-01'::timestamptz+$1*interval '1 day',0,0,0)",[day]);
  assert.deepEqual(await Promise.all([0,15,30,45].map(quote)),[500,250,0,0]);
  const chart=(key=a,period='30d')=>scalar('select author_market_chart($1,$2)',[key,period]);
  const current=async()=>+(await chart()).points.at(-1).value;
  const sell=amount=>scalar('select author_sell($1,$2)',[a,amount]);
  await db.query("update author_cases set market_since=now()-interval '32 days' where id=$1",[a]);
  assert.equal(await current(),12.25); // buyer's 120 and 125; author's opening is excluded.
  const competitor=id();
  await db.query("insert into author_cases(id,owner_id,title,price,design,names,status,market_since) values($1,$2,'Сосед',66,$3,array['low'],'published',now()-interval '40 days')",[competitor,buyer,design]);
  const trade=(who,key,age,paid)=>db.query("insert into author_openings(buyer,request_id,case_id,item,fee,paid,opened_at) values($1,$2,$3,'low',0,$4,statement_timestamp()-$5::interval)",[who,id(),key,paid,age]);
  await trade(owner,competitor,'1 day',66);assert.equal(await current(),8.17);
  await trade(buyer,competitor,'1 day',66);assert.equal(await current(),8.17);
  await trade(buyer,a,'31 days',1000);assert.equal(await current(),8.17);
  let history=await chart(a,'all');
  assert.equal(history.points[0].value,500);assert.equal(history.points.reduce((n,p)=>n+p.volume,0),3);
  assert.equal((await chart(a,'7d')).points.reduce((n,p)=>n+p.volume,0),2);
  assert.equal(+(await scalar("select v->>'value' from author_market_list() v where v->>'id'=$1",[a])),await current());
  // биржа «как акции» (09.12): цена сутки назад, открытия за сутки, мини-график, автор; верх биржи; состав в графике
  const mrow=await scalar("select v from author_market_list() v where v->>'id'=$1",[a]);
  assert.equal(mrow.spark.length,8);assert.equal(+mrow.spark.at(-1),+mrow.value);assert.ok(mrow.prev!=null);
  assert.equal(mrow.opens,2);assert.equal(mrow.author,"Игрок");assert.ok(mrow.since);
  const tops=await scalar('select author_market_tops()');
  assert.ok(['ticker','up','down','fresh'].every(k=>Array.isArray(tops[k])));assert.ok(tops.ticker.some(t=>t.id===a));
  assert.ok(tops.fresh.length<=5&&tops.up.every(t=>t.pct>0)&&tops.down.every(t=>t.pct<0));
  const full=await chart();assert.ok(Array.isArray(full.names)&&full.names.length>0);assert.equal(full.author,'Игрок');
  // витрина (09.12): автор и популярность по открытиям за 30 дней (трети, без открытий — Low)
  const shop=(await db.query("select v from author_list('public') v")).rows.map(r=>r.v);
  assert.ok(shop.length&&shop.every(c=>['High','Medium','Low'].includes(c.pop)&&c.author==='Игрок'&&'ava' in c));
  assert.equal(shop.find(c=>c.id===a).pop,'High');
  // инвентарь (09.12): мои опубликованные — стоимость сейчас и сутки назад
  { const mine=(await db.query("select v from author_list('mine') v")).rows.map(r=>r.v).find(c=>c.id===a); assert.ok(mine&&mine.value!=null&&mine.prev!=null&&'sold_at' in mine); }assert.ok(shop.filter(c=>c.opens30===0).every(c=>c.pop==='Low'));
  await assert.rejects(chart(competitor,'invalid'),/период/);
  await uid(buyer);await assert.rejects(sell(8.17),/недоступен/);
  await uid(owner);const before=await bal(owner);await assert.rejects(sell(500),/изменилась/);
  const sale=await sell(await current());assert.equal(sale.amount,8.17);assert.equal(await bal(owner),before+8.17);
  await assert.rejects(sell(8.17),/недоступен/);assert.equal(await bal(owner),before+8.17);
  const frozen=await stats();await uid(buyer);const after=await open(id(),125);assert.ok(after.item);
  await uid(owner);assert.deepEqual(await stats(),frozen);
  assert.equal(+await scalar("select bal from ref_users where uid=$1",[owner]),12.25);
  assert.equal((await chart()).sale_price,8.17);assert.ok((await scalar("select author_list('public',$1)",[a])).id);
  const legacy=id();
  await db.query("insert into author_cases(id,owner_id,title,price,design,names,status,updated_at) values($1,$2,'Старый кейс',5,$3,array['low'],'published',now()-interval '15 days')",[legacy,owner,design]);
  await db.exec(migration);
  const legacyChart=await chart(legacy,'all');
  assert.equal(legacyChart.points.at(-1).value,250);
  assert.ok(new Date(legacyChart.points.at(-1).at)-new Date(legacyChart.points[0].at)<10000);
  await db.query("insert into author_cases(id,owner_id,title,price,design,names,status,market_since) select gen_random_uuid(),$1,'Коллекция '||i,66,$2,array['low'],'published',now() from generate_series(1,28) i",[owner,design]);
  await uid('');await db.exec('set role anon');
  assert.equal((await chart()).mine,false);
  const listed=async offset=>(await db.query("select v->>'id' id from author_market_list('Коллекция',$1) v",[offset])).rows.map(r=>r.id);
  const page=await listed(0),remaining=await listed(24);
  assert.equal(page.length,25);assert.equal(remaining.length,4);assert.equal(new Set([...page,...remaining]).size,28);
  await assert.rejects(stats(),/permission/);await assert.rejects(db.exec('select * from author_cases'),/permission/);
  await assert.rejects(db.exec("select _author_weights(array['low'])"),/permission/);
  await assert.rejects(sell(1),/permission/);
  // ставки на бирже (09.12): общий банк, раунды, защита
  {
    await db.exec('reset role');
    const bc=id(),p1=id(),p2=id(),p3=id(),aut=id();
    await db.query("insert into profiles(id,data) values($1,'{\"balance\":10000,\"stats\":{\"dep\":500}}'),($2,'{\"balance\":10000,\"stats\":{\"dep\":500}}'),($3,'{\"balance\":10000,\"stats\":{\"dep\":500}}'),($4,'{\"balance\":0}')",[p1,p2,p3,aut]);
    await db.query("insert into author_cases(id,owner_id,title,price,design,names,status,market_since) values($1,$2,'Ставки',66,$3,array['low'],'published',now()-interval '3 days')",[bc,aut,design]);
    const bet=(u,span,side,amt)=>uid(u).then(()=>scalar('select author_bet($1,$2,$3,$4)',[bc,span,side,amt]));
    const cash=u=>bal(u);
    await assert.rejects(bet(p1,'1h','up',100),/открытий за неделю/);
    // 12 открытий другими игроками за неделю — кейс «живой»
    await db.query("insert into author_openings(buyer,request_id,case_id,item,fee,paid,opened_at) select $1,gen_random_uuid(),$2,'low',0,66,now()-interval '2 days' from generate_series(1,12)",[p3,bc]);
    await db.query("update profiles set data=data||'{\"stats\":{\"dep\":100}}' where id=$1",[aut]);await assert.rejects(bet(aut,'1h','up',100),/свой кейс/);
    // без реального пополнения — нельзя
    const nodep=id();await db.query("insert into profiles(id,data) values($1,'{\"balance\":5000}')",[nodep]);
    await assert.rejects(bet(nodep,'1h','up',100),/пополнения/);assert.equal((await uid(nodep).then(()=>scalar('select author_bets_view($1)',[bc]))).dep,false);
    await assert.rejects(bet(p1,'1h','up',5),/от 10/);await assert.rejects(bet(p1,'1h','sideways',100),/Неверная/);
    const v=await bet(p1,'1h','up',1000);assert.equal(v.rounds['1h'].next.up,1000);assert.equal(await cash(p1),9000);
    await assert.rejects(bet(p1,'1h','down',100),/уже поставили/);
    await bet(p2,'1h','down',3000);await bet(p3,'1h','down',1000);
    // открытие игроком со ставкой не двигает цену
    await uid(p1);await scalar("select author_open($1,$2,author_price(array['low']))",[bc,id()]);
    assert.equal(await scalar("select counts from author_openings where case_id=$1 and buyer=$2",[bc,p1]),false);
    const b1=await cash(p1);
    await uid(aut);await scalar("select author_open($1,$2,author_price(array['low']))",[bc,id()]).catch(()=>{});
    // раунд закончился: сдвигаем время ставок в прошлое и считаем; цену «вверх» даёт большой оборот в раунде
    await db.query("update author_bets set round_at=round_at-interval '3 hours' where case_id=$1",[bc]);
    const r0=(await db.query("select round_at from author_bets where case_id=$1 limit 1",[bc])).rows[0].round_at;
    await db.query("insert into author_openings(buyer,request_id,case_id,item,fee,paid,opened_at) select $1,gen_random_uuid(),$2,'low',0,5000,$3::timestamptz+interval '30 minutes' from generate_series(1,40)",[p3,bc,r0]);
    await uid(p2);const view=await scalar('select author_bets_view($1)',[bc]);
    assert.equal(view.rounds['1h'].last.result,'up');
    // банк проигравших 4000, комиссия 400 — угадавший получает 1000+3600
    assert.equal(await cash(p1),b1+4600);assert.equal(await cash(p2),7000);
    assert.equal(+(await scalar("select fee from author_bet_rounds where case_id=$1",[bc])),400);
    // ставки только с одной стороны — возврат
    await bet(p2,'24h','up',500);await db.query("update author_bets set round_at=round_at-interval '3 days' where case_id=$1 and settled_at is null",[bc]);
    await uid(p2);await scalar('select author_bets_view($1)',[bc]);assert.equal(await cash(p2),7000);
    await uid('');await db.exec('set role anon');assert.ok((await scalar('select author_bets_view($1)',[bc])).rounds['24h']);
    await assert.rejects(scalar('select author_bet($1,$2,$3,$4)',[bc,'1h','up',100]),/permission/);await db.exec('reset role');await uid(owner);
  }
  await db.close();console.log('PASS automatic price, EV, moderation and refunds, migration, rolling quotes, charts, own openings, sale, balances, permissions');
}
module.exports={createDb};
if(require.main===module)test().catch(err=>{console.error(err);process.exitCode=1;});
