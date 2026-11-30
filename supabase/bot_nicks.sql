-- Ники ботов (лайв-лента на сайте — NICKS в js/app.js, ставки ботов в «Краше» — здесь). Владелец 30.11: креативные ники, без настоящих игроков.
-- Выполнить в Supabase → SQL Editor (можно повторно). Меняет только ники и функцию ботов краша; ставки и раунды не трогает.

create or replace function public._bot_nicks() returns text[] language sql immutable as $$
  select array[
    'бабушкин_awp','0_киллов','где_тиммейты','rush_b','economy','eco_master','бот_серверный','не_попал','defuse_pls','flashbang_me','300iq','uninstall','lagging',
    'mom_called','buy_kevlar','overdose','saint','monarch','reaper','outlaw','vendetta','phantom','renegade','havoc','untouchable','Пули от Бабули','Дед с Негевом',
    'тапок_на_дасте','silver_навсегда','кемпер_с_балкона','один_против_пяти','Мама, я на мейджоре','nade_в_ногу','ping_999','forgot_bomb','бомба_у_меня','ушёл_за_чаем',
    'AFK_на_спавне','пистолетка_проиграна','full_eco','force_buy','save_awp','я_прикрою','no_utility','молотов_в_себя','teamkill_случайно','кнопка_F','кто_взял_бомбу',
    'Шашлык на Mirage','Кот на Инферно','Тётя с AWP','Папин Deagle','Голубь мира','Валера Флешка','Гена Дымовуха','Толик Тейзер','Борщ и Калаш','Пельмень_про',
    'Сырок_глазированный','Батон в банане','Кефир Инфернович','Ваня Слепой','one_tap_wonder','spray_and_pray','wallbang_lord','jiggle_peek','ctrl_walk','shift_master',
    'ninja_defuse','clutch_or_kick','entry_frag','last_alive','lurk_king','bait_master','smoke_criminal','boost_me','ladder_god','bhop_cat','knife_only','zeus_moment',
    'deagle_dad','scout_kid','negev_enjoyer','p90_rusher','awp_or_nothing','deranker','smurf_alert','vac_free','no_scope_pls','t_side_only','ct_gang','b_site_tourist',
    'shadow','blizzard','nomad','specter','warden','ronin','eclipse','onyx','raven','viper_x','jackal','cobalt','inferno','glacier','tempest','nightfall','wraith',
    'sentinel','maverick','bandit','Мистер Хэдшот','Капитан Раш','Лорд Эко','Барон Смоук','Граф Флешка','Доктор Дефуз','Профессор Кемп','Сержант Кевлар','Генерал Ножик',
    'Шериф Спавна','везёт_новичкам','x100_или_домой','краш_на_1.01','ещё_разок','последний_кейс','мне_бы_нож','зелёная_полоса','drop_from_heaven','lucky_case',
    'jackpot_hunter','skin_collector','knife_dreamer','gloves_please','fade_or_die','dragon_lore_мечта','contract_king','upgrade_x10','кейс_за_кейсом','ставлю_всё',
    'вывел_на_x2','тихий_ассасин','громкий_тиммейт','микро_не_работает','крик_на_раунд','сосед_за_стеной','школа_завтра','после_пар','ночная_смена','утро_с_кейсами',
    'кофе_и_краш'
  ]::text[]
$$;

create or replace function public._crash_bots(r public.crash_rounds) returns void language plpgsql as $$
declare
  names text[] := (select array_agg(n order by random()) from unnest(public._bot_nicks()) n); -- ники — supabase/bot_nicks.sql
  cnt int := 3 + floor(random() * 7)::int; i int; k int; j int; tgt numeric; one numeric; it text; its jsonb; s numeric; u double precision; ax numeric;
begin
  for i in 1..cnt loop
    -- размер ставки: 85% — 50–500 ₽, 15% — 500–5000 ₽ (равномерно по порядку величины)
    tgt := case when random() < .85 then 50 * power(10, random()) else 500 * power(10, random()) end;
    k := 1 + floor(random() * 3)::int; its := '[]'::jsonb; s := 0;
    for j in 1..k loop
      one := tgt / k;
      select n into it from public.catalog where c <> 'cash' and p between one * .75 and one * 1.25 order by random() limit 1;
      if it is null then select n into it from public.catalog where c <> 'cash' and p > 0 order by abs(p - one) limit 1; end if;
      its := its || to_jsonb(it); s := s + public._price(it); it := null;
    end loop;
    if s < 50 then continue; end if;
    -- x вывода: чаще рано, иногда жадно
    u := random();
    ax := round((case when u < .5 then 1.15 + random() * .85 when u < .8 then 2 + random() * 3 when u < .95 then 5 + random() * 15 else 20 + random() * 60 end)::numeric, 2);
    insert into public.crash_bets (round_id, uid, name, items, stake, auto_x, prize, prize_p, settled, bot, created_at)
      values (r.id, null, names[i], its, s, ax, public._crash_prize(s * ax), null, true, true,
              r.created_at + make_interval(secs => .6 + random() * 13));
  end loop;
end $$;

revoke all on function public._bot_nicks(), public._crash_bots(public.crash_rounds) from public, anon, authenticated;
select array_length(public._bot_nicks(), 1) as ников;
