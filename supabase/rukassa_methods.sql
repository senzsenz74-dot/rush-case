-- Расширяем способы оплаты RuKassa и допускаем её счета ниже 100 ₽ для SkinPay и Clever.
-- Применить в SQL Editor до обновления Edge Function payment. Существующие платежи сохраняются.
begin;

alter table public.payments
  drop constraint payments_method_check,
  add constraint payments_method_check check (
    method in ('sbp', 'card', 'intl', 'crypto', 'skins') or
    (provider = 'rukassa' and method in ('card_kzt', 'sbp_p2p', 'sbp_qr2', 'skinpay', 'clever'))
  ),
  drop constraint payments_amount_check,
  add constraint payments_amount_check check (
    amount > 0 and amount <= 1000000 and (
      method = 'skins' or
      amount >= case
        when provider = 'rukassa' and method = 'skinpay' then 10
        when provider = 'rukassa' and method = 'clever' then 1
        else 100
      end
    )
  );

commit;
