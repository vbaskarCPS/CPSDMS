-- Card Processing: two more ways to pay besides a card.
--   E-transfer  nothing is charged. The sale waits ('awaiting') until someone marks the e-transfer received
--               ('received', with when and by whom); then it is paid and the customer gets a receipt.
--   IOS         invoice on service date ('ios'): nothing is collected now.
-- card_sales keeps its name: it is every phone sale, however it is paid.

alter table public.card_sales add column if not exists payment_method text not null default 'card';
alter table public.card_sales add column if not exists etransfer_email text;   -- the address the customer's e-transfer comes from
alter table public.card_sales add column if not exists paid_at timestamptz;
alter table public.card_sales add column if not exists paid_by_name text;      -- who marked the e-transfer received
update public.card_sales set paid_at = created_at where status = 'approved' and paid_at is null;

alter table public.card_sales
  drop constraint card_sales_status_check,
  add constraint card_sales_status_check check (status in ('processing', 'approved', 'declined', 'error', 'awaiting', 'received', 'ios')),
  add constraint card_sales_method_check check (payment_method in ('card', 'etransfer', 'ios'));

create or replace function public.card_sales_list(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not card_can() then raise exception 'Card Processing isn’t turned on for your account'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (select s.id, s.created_at, s.processed_by_name, s.first_name, s.last_name, s.phone, s.email, s.address, s.city, s.province,
                   s.postal_code, s.items, s.locked_gate, s.sprinklers, s.total, s.subtotal, s.tax_amount, s.tax_name, s.tax_rate, s.notes, s.status,
                   s.payment_method, s.etransfer_email, s.paid_at, s.paid_by_name,
                   s.transaction_id, s.auth_code, s.card_type, s.last4, s.message, s.receipt_to, s.receipt_sent_at, s.receipt_error
              from card_sales s
             where s.created_at >= (p_from::timestamp at time zone 'America/Toronto')
               and s.created_at < ((p_to + 1)::timestamp at time zone 'America/Toronto')
             order by s.created_at desc limit 3000) x), '[]'::jsonb);
end $$;
revoke all on function public.card_sales_list(date, date) from public, anon;
grant execute on function public.card_sales_list(date, date) to authenticated;

-- the home card: money in today and this month (cards, and e-transfers on the day they landed), and what is still owed
create or replace function public.card_sales_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_day timestamptz := date_trunc('day', now() at time zone 'America/Toronto') at time zone 'America/Toronto';
        v_month timestamptz := date_trunc('month', now() at time zone 'America/Toronto') at time zone 'America/Toronto';
begin
  if not card_can() then raise exception 'Card Processing isn’t turned on for your account'; end if;
  return jsonb_build_object(
    'today_n', (select count(*) from card_sales where status in ('approved', 'received') and coalesce(paid_at, created_at) >= v_day),
    'today_total', (select coalesce(sum(total), 0) from card_sales where status in ('approved', 'received') and coalesce(paid_at, created_at) >= v_day),
    'month_n', (select count(*) from card_sales where status in ('approved', 'received') and coalesce(paid_at, created_at) >= v_month),
    'month_total', (select coalesce(sum(total), 0) from card_sales where status in ('approved', 'received') and coalesce(paid_at, created_at) >= v_month),
    'today_declined', (select count(*) from card_sales where status in ('declined', 'error') and created_at >= v_day),
    'awaiting_n', (select count(*) from card_sales where status = 'awaiting'),
    'awaiting_total', (select coalesce(sum(total), 0) from card_sales where status = 'awaiting'),
    'ios_n', (select count(*) from card_sales where status = 'ios'),
    'ios_total', (select coalesce(sum(total), 0) from card_sales where status = 'ios'));
end $$;
revoke all on function public.card_sales_stats() from public, anon;
grant execute on function public.card_sales_stats() to authenticated;
