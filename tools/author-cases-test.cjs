// Run with @electric-sql/pglite available on the Node module path.
const {PGlite}=require('@electric-sql/pglite');
const fs=require('node:fs');
const assert=require('node:assert/strict');
async function test(){
  const db=new PGlite(), server=fs.readFileSync('supabase/server.sql','utf8');
  await db.exec(`
    create role anon; create role authenticated; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table profiles(id uuid primary key,data jsonb,updated_at timestamptz,name text,luck numeric);
    create table catalog(n text primary key,p numeric,c text);
    create table live_drops(uid uuid,name text,n text,t text,c text,x numeric);
    create table site_events(uid uuid,sid text,kind text,amount numeric,won numeric,x numeric,c text,ts timestamptz);
    create table ref_users(uid uuid primary key,bal numeric,earned numeric,updated_at timestamptz);
    create function public.has_perm(text) returns boolean language sql stable as $$select current_setting('test.mod',true)='on'$$;
  `);
  await db.exec(server.slice(server.indexOf('create or replace function public._price'),server.indexOf('-- ---------- кейсы')));
  await db.exec(fs.readFileSync('supabase/author_cases.sql','utf8'));
  const scalar=async(s,p=[])=>(await db.query(s,p)).rows.map(Object.values)[0]?.[0];
  const id=()=>crypto.randomUUID(), owner=id(),buyer=id(),a=id(),req=id();
  await db.query("insert into profiles(id,data) values($1,'{\"balance\":1500}'),($2,'{\"balance\":500}')",[owner,buyer]);
  await db.exec("insert into catalog values ('low',10,'skin'),('high',1000,'knife');");
  const uid=u=>scalar("select set_config('test.uid',$1,false)",[u]);
  const bal=u=>scalar("select (data->>'balance')::float from profiles where id=$1",[u]);
  await uid(owner);
  const photo={image:'data:image/jpeg;base64,QQ==',face:'front',u:.5,v:.5};
  async function savePhoto(sticker){
    const caseId=id();
    const styling={color:'#112233',stickers:[sticker],preview:''};
    await scalar("select author_save($1,0,'Фото',100,$2,array['low'])",[caseId,styling]);
    return (await scalar("select author_list('mine',$1)",[caseId])).design.stickers[0];
  }
  assert.equal((await savePhoto(photo)).scale,undefined);
  assert.equal((await savePhoto({...photo,scale:2.5})).scale,2.5);
  await assert.rejects(savePhoto({...photo,scale:3.1}),/фотографии/);
  const design=JSON.stringify({color:'#112233',stickers:[],preview:''});
  const save=(rev,names)=>scalar("select author_save($1,$2,'Тест',100,$3,$4)",[a,rev,design,names]);
  assert.equal(await save(0,['high']),1);
  const submit=rev=>scalar('select author_submit($1,$2)',[a,rev]);
  await assert.rejects(submit(1),/дешёвый/);assert.equal(await bal(owner),1500);
  assert.equal(await save(1,['low','high']),2);await submit(2);await assert.rejects(submit(2));assert.equal(await bal(owner),1000);
  const review=(rev,yes)=>scalar("select author_review($1,$2,$3,'Правка')",[a,rev,yes]);
  await assert.rejects(review(3,true),/прав/);
  await db.exec("set test.mod='on'"); await review(3,false);await assert.rejects(review(3,false));assert.equal(await bal(owner),1500);
  await submit(4);await review(5,true);
  await db.exec("set test.mod='off'"); await uid(buyer);
  const row=await scalar("select author_list('public')");assert.equal(row.title,'Тест');assert.equal(row.odds,undefined);
  assert.equal(await scalar("select author_list('mine')"),undefined);
  const open=(token)=>scalar("select author_open($1,$2)",[a,token]);
  const first=await open(req);assert.equal((await open(req)).item,first.item);assert.equal(await bal(buyer),400);
  assert.equal(+await scalar('select bal from ref_users where uid=$1',[owner]),5);
  await uid(owner);await open(id());assert.equal(+await scalar('select bal from ref_users where uid=$1',[owner]),5);
  const odds=await scalar("select _author_odds(array['low','high'],100)");
  const ev=odds.reduce((s,x)=>s+x.price*x.w,0)/odds.reduce((s,x)=>s+x.w,0);assert.ok(ev<=76&&ev>75.99);
  await db.exec("update catalog set p=900 where n='low'");await assert.rejects(open(id()),/недоступно/);
  assert.equal(await bal(owner),900);
  // Upgrade a legacy opening ledger, then run the same migration again.
  await db.exec('alter table author_openings drop column paid');
  const migration=fs.readFileSync('supabase/author_cases.sql','utf8');
  await db.exec(migration);await db.exec(migration);
  await db.query('update author_cases set price=125 where id=$1',[a]);
  const stats=()=>scalar('select author_my_stats()');
  let totals=await stats();
  assert.deepEqual([totals.opens,totals.spent,totals.earned],[2,200,5]);
  const published=totals.cases.find(c=>c.id===a);
  assert.deepEqual([published.opens,published.spent,published.earned],[2,200,5]);
  assert.ok(totals.cases.filter(c=>c.status==='draft').every(c=>!c.opens&&!c.spent&&!c.earned));
  await uid(buyer);
  assert.deepEqual(await stats(),{cases:[],opens:0,spent:0,earned:0});
  await db.exec("update catalog set p=10 where n='low'");
  await open(id());await uid(owner);
  totals=await stats();
  assert.deepEqual([totals.opens,totals.spent,totals.earned],[3,325,11.25]);
  await db.exec('set role anon');await assert.rejects(stats(),/permission/);await assert.rejects(db.exec('select * from author_cases'),/permission/);
  await assert.rejects(db.exec("select _author_odds(array['low'],100)"),/permission/);
  await db.close();console.log('PASS drafts, fee, refunds, moderation permissions, publication, retries, wallet, own opens, EV, repricing, private odds');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
