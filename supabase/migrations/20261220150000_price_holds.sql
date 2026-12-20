-- Price changes the daily Price Check (scripts/update-prices.ts) found but didn't apply, because
-- they moved more than 30% from the catalogue's price. Editors accept (apply and delete the row) or
-- dismiss (keep the row, so the same price isn't held again) them on the Prices tab. The job writes
-- with the service role key, which bypasses row-level security.
create table public.price_holds (
  product_key text not null check (product_key <> ''),
  store text not null check (store in ('woolworths', 'checkers')),
  today numeric(10, 2) not null check (today > 0),
  regular numeric(10, 2) not null check (regular >= today),
  was_today numeric(10, 2),
  was_regular numeric(10, 2),
  link text not null,
  found_on date not null default current_date,
  dismissed boolean not null default false,
  primary key (product_key, store)
);

alter table public.price_holds enable row level security;

create policy "price holds: members read" on public.price_holds for select to authenticated
  using ((select private.my_role()) is not null);
create policy "price holds: editors dismiss" on public.price_holds for update to authenticated
  using ((select private.can_edit_book())) with check ((select private.can_edit_book()));
create policy "price holds: editors delete" on public.price_holds for delete to authenticated
  using ((select private.can_edit_book()));
