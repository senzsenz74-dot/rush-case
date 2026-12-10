// Run locally with Node and @electric-sql/pglite@0.3.15 (no network or production data).
// npm install --prefix tools/.cache/ga-test --ignore-scripts @electric-sql/pglite@0.3.15
const { PGlite } = require('./.cache/ga-test/node_modules/@electric-sql/pglite');
const assert = require('node:assert/strict'), fs = require('node:fs'), path=require('node:path'), vm=require('node:vm');
const crypto=require('node:crypto'), root=path.join(__dirname,'..'), read=f=>fs.readFileSync(path.join(root,f),'utf8').replace(/\r/g,'');
const app=read('js/app.js'), proof=vm.runInNewContext('('+app.slice(app.indexOf('async function gaProof'),app.indexOf('async function gaVerify')).trim()+')',{crypto:crypto.webcrypto,TextEncoder});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const block=(f,a,b)=>{const s=read(f);assert(s.includes(a)&&s.includes(b));return s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)))};
(async()=>{
const db=await PGlite.create(); const sql=s=>db.exec(s), rows=async(s,p=[]) => (await db.query(s,p)).rows, one=async(s,p)=> (await rows(s,p))[0], val=async(s,p)=>Object.values(await one(s,p))[0];
try{
await sql(`create role anon;create role authenticated;create role service_role;create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create table profiles(id uuid primary key,pid bigint unique,name text,ava text,ref_by uuid,data jsonb default '{}',updated_at timestamptz);
create table payments(uid uuid,amount numeric,status text,method text,paid_at timestamptz);
create table catalog(n text primary key,p numeric,c text);
create table ref_partners(uid uuid,active boolean,created_at timestamptz);
create function is_admin() returns boolean language sql as $$ select true $$;
create function has_any_perm(text[]) returns boolean language sql as $$ select true $$;
insert into catalog values ('Hour (FN)',100,'skin'),('Day (FN)',600,'skin'),('Week (FN)',4000,'knife');`);
await sql(block('supabase/server.sql','create or replace function public._price','create or replace function public._stat'));
await sql(block('supabase/bot_nicks.sql','create or replace function public._bot_nicks','create or replace function public._crash_bots'));
await sql(read('supabase/giveaways.sql').split('create extension if not exists pg_cron;')[0]);
await sql(read('supabase/ga_subs.sql'));await sql('select ga_tick()');
const legacy=await rows('select id,k,hash,item from giveaways order by k');assert.equal(legacy.length,3);
await sql(read('supabase/ga_bots.sql'));await sql(read('supabase/ga_bots.sql'));
assert.deepEqual(await rows('select id,k,hash,item from giveaways where bots=0 order by k'),legacy);
const list=()=>val('select ga_list()'), legacyList=await list();assert(legacyList.live.every(x=>x.bots===0&&x.n===0));
await sql("update giveaways set ends_at=now()-interval '1 second';select ga_tick()");
const active=async k=>one("select * from giveaways where k=$1 and status='live'",[k]), verify=id=>val('select ga_verify($1)',[id]);
const expire=async id=>{await rows("update giveaways set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 second' where id=$1",[id]);await sql('select ga_tick()')};
const hour=await active('hour'),day=await active('day'),week=await active('week');assert((await list()).live.every(x=>x.n===x.bots&&x.bots>=4&&x.bots<=30));
assert.equal((await verify(hour.id)).seed,null);assert.equal(new Set(hour.bot_names).size,hour.bots);
const range=await one("select min(n), max(n),count(distinct n)::int as distinct from (select 4+_ga_index(i::text||':bots',27) n from generate_series(1,1500)i)s");assert.deepEqual(range,{min:4,max:30,distinct:27});
await expire(hour.id);const v=await verify(hour.id), past=(await list()).live.find(x=>x.k==='hour').past[0];assert(v.win_bot&&!v.win);assert.equal(past.bot_name,v.bot_names[v.win_bot-1]);assert((await proof(v)).ok1&&(await proof(v)).ok2);
assert.equal((await proof({...v,bot_names:[...v.bot_names].reverse()})).ok1,false);
assert.equal((await val('select admin_ga()')).tot.n,0);assert.equal(await val('select count(*)::int from profiles'),0);
let next=await active('hour');assert.equal(next.carried_from,hour.id);assert.equal(next.item,hour.item);assert.equal(next.price,hour.price);assert.equal((await active('day')).id,day.id);assert.equal((await active('week')).id,week.id);
await sql("update ga_cfg set active=false where k='hour'");await expire(next.id);assert.equal(await active('hour'),undefined);await sql("update ga_cfg set active=true where k='hour';select ga_tick()");let third=await active('hour');assert.equal(third.carried_from,next.id);assert.equal(third.item,hour.item);
await rows('select admin_ga_cancel($1)',[third.id]);let final=await active('hour');assert.equal(final.item,hour.item);assert.equal(final.carried_from,next.id);
await sql("update catalog set p=99999 where n='Hour (FN)'; insert into catalog values('New hour (MW)',120,'skin')");
const bots=final.bot_names.map((n,i)=>'B'+(i+1)+'='+n);let count=1;
for(;count<=200;count++){const all=Array.from({length:count},(_,i)=>100001+i).concat(bots);const idx=await val('select _ga_index($1,$2)',[final.seed+':'+all.join(','),all.length]);if(idx<count)break}assert(count<=200);
await rows("insert into profiles(id,pid,name) select gen_random_uuid(),100000+i,'Tester '||i from generate_series(1,$1::int)i",[count]);
await sql("insert into payments select id,200,'paid','card',now()-interval '5 minutes' from profiles;insert into payments select id,200,'paid','card',now()-interval '4 minutes' from profiles");
await rows("update giveaways set starts_at=now()-interval '1 hour' where id=$1",[final.id]);assert.equal((await list()).live.find(x=>x.k==='hour').n,count+final.bots);
await expire(final.id);const won=await verify(final.id);assert(!won.win_bot&&won.win.pid);assert((await proof(won)).ok2);assert(!(await proof({...won,idx:won.idx+1})).ok2);assert.equal(won.n,count+final.bots);
assert.equal(await val("select count(*)::int from profiles p cross join lateral jsonb_array_elements(p.data->'inv') e where e->>'n'='Hour (FN)'"),1);
await rows('select _ga_draw($1)',[final.id]);await sql('select ga_tick()');assert.equal((await active('hour')).item,'New hour (MW)');assert.equal((await active('hour')).carried_from,null);assert.equal((await val('select admin_ga()')).tot.n,1);
for(const g of [day,week]){await expire(g.id);const n=await active(g.k);assert.equal(n.carried_from,g.id);assert.equal(n.item,g.item)}
await sql("insert into giveaways(k,item,price,min_dep,starts_at,ends_at,seed,hash,subs) values('str','Day (FN)',600,100,now(),now()+interval '1 hour','s',_ga_hash('s'),true)");
const streamer=await active('str');assert.equal(streamer.bots,0);assert.equal((await list()).live.find(x=>x.k==='str').subs,true);
const historical={seed:'old',hash:hash('old'),pids:[11],bots:0,n:1,idx:0,win:{pid:11}};assert((await proof(historical)).ok2);
assert.equal(await val("select has_function_privilege('anon','public._ga_index(text,int)','execute')"),false);
console.log('PASS: unchanged old rounds/streamers, range 4..30, fixed unique roster, one ticket per person, bot/human proofs, combined count, winner name, repeated rollover per type, pause, cancellation, single payout and new prize.');
} finally {await db.close()}
})().catch(e=>{console.error(e.message,e.detail||'',e.where||'',e.stack);process.exitCode=1});
