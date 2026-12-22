-- Recipes by email (docs/recipes-by-email.md). Members email a recipe to the inbox address; a
-- scheduled Claude task reads it and adds it with private.add_emailed_recipe.

-- The address the app shows. It's kept here, not in the code, because the repository and the page
-- are public. At most one row; no row means the app doesn't offer recipes by email.
create table public.recipe_inbox (
  only_row boolean primary key default true check (only_row),
  address text not null check (address ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')
);

alter table public.recipe_inbox enable row level security;

create policy "recipe inbox: members read" on public.recipe_inbox for select to authenticated
  using ((select private.my_role()) is not null);
create policy "recipe inbox: admin insert" on public.recipe_inbox for insert to authenticated
  with check ((select private.my_role()) = 'admin');
create policy "recipe inbox: admin update" on public.recipe_inbox for update to authenticated
  using ((select private.my_role()) = 'admin') with check ((select private.my_role()) = 'admin');
create policy "recipe inbox: admin delete" on public.recipe_inbox for delete to authenticated
  using ((select private.my_role()) = 'admin');

-- Which Recipe each email became, so reading the same email twice adds nothing.
create table private.emailed_recipes (
  message_id text not null,
  name text not null,
  recipe_id text not null,
  added_at timestamptz not null default now(),
  primary key (message_id, name)
);
alter table private.emailed_recipes enable row level security;

-- Adds one Recipe from an email and returns its id. An email is untrusted, so this only ever adds:
-- it refuses senders who aren't on the invite list, copies only the fields a Recipe has, and makes
-- the id itself, so an email can't change or replace a Recipe that's already there.
create function private.add_emailed_recipe(sender text, message_id text, recipe jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  clean_sender text := lower(trim(sender));
  recipe_name text := trim(recipe ->> 'name');
  recipe_link text := coalesce(trim(recipe ->> 'link'), '');
  author uuid;
  new_id text;
  lines jsonb := '[]'::jsonb;
  line jsonb;
  n int := 0;
begin
  if not exists (select 1 from public.members m where m.email = clean_sender) then
    raise exception 'not_invited: the sender is not on the Recipe Hub invite list';
  end if;
  if coalesce(trim(message_id), '') = '' then raise exception 'bad_recipe: no message id'; end if;
  if coalesce(recipe_name, '') = '' or length(recipe_name) > 200 then
    raise exception 'bad_recipe: the name is missing or too long';
  end if;

  select e.recipe_id into new_id from private.emailed_recipes e
    where e.message_id = add_emailed_recipe.message_id and e.name = recipe_name;
  if found then return new_id; end if;

  if coalesce(trim(recipe ->> 'category'), '') = '' then raise exception 'bad_recipe: no category'; end if;
  if recipe_link <> '' and recipe_link !~* '^https?://' then
    raise exception 'bad_recipe: the link must start with http:// or https://';
  end if;
  if length(coalesce(recipe ->> 'notes', '')) > 20000 then raise exception 'bad_recipe: the method is too long'; end if;
  if recipe -> 'servings' is not null and jsonb_typeof(recipe -> 'servings') <> 'null'
     and (jsonb_typeof(recipe -> 'servings') <> 'number' or (recipe ->> 'servings')::numeric <= 0) then
    raise exception 'bad_recipe: servings must be a number above 0';
  end if;
  if coalesce(jsonb_typeof(recipe -> 'lines'), '') <> 'array' or jsonb_array_length(recipe -> 'lines') not between 1 and 100 then
    raise exception 'bad_recipe: it needs between 1 and 100 ingredients';
  end if;

  for line in select value from jsonb_array_elements(recipe -> 'lines') loop
    n := n + 1;
    if coalesce(trim(line ->> 'text'), '') = '' then raise exception 'bad_recipe: ingredient % has no text', n; end if;
    if coalesce(line ->> 'kind', '') not in ('product', 'basic', 'missing') then
      raise exception 'bad_recipe: ingredient % must be a product, basic or missing', n;
    end if;
    if line -> 'qty' is not null and jsonb_typeof(line -> 'qty') <> 'null'
       and (jsonb_typeof(line -> 'qty') <> 'number' or (line ->> 'qty')::numeric < 0) then
      raise exception 'bad_recipe: ingredient % has a bad amount', n;
    end if;
    lines := lines || jsonb_strip_nulls(jsonb_build_object(
      'id', 'l' || n,
      'text', trim(line ->> 'text'),
      'kind', line ->> 'kind',
      'productKey', case when line ->> 'kind' = 'product' then nullif(line ->> 'productKey', '') end,
      'qty', case when line ->> 'kind' = 'product' then line -> 'qty' end,
      'substitute', case when line ->> 'kind' = 'product' and line -> 'substitute' = 'true'::jsonb then true end,
      'note', nullif(trim(line ->> 'note'), '')
    ));
  end loop;

  select u.id into author from auth.users u where lower(u.email) = clean_sender;
  new_id := 'email-' || coalesce(nullif(trim(both '-' from left(regexp_replace(lower(recipe_name), '[^a-z0-9]+', '-', 'g'), 60)), '') || '-', '')
    || left(md5(message_id || recipe_name), 8);

  insert into public.recipes (id, author_id, updated_by, body) values (new_id, author, author, jsonb_build_object(
    'id', new_id,
    'name', recipe_name,
    'category', trim(recipe ->> 'category'),
    'notes', coalesce(trim(recipe ->> 'notes'), ''),
    'yield', coalesce(trim(recipe ->> 'yield'), ''),
    'servings', recipe -> 'servings',
    'link', recipe_link,
    'lines', lines
  ));
  insert into private.emailed_recipes (message_id, name, recipe_id) values (message_id, recipe_name, new_id);
  return new_id;
end
$$;

-- Only the task's own database connection runs it; nobody signed in to the app can.
revoke execute on function private.add_emailed_recipe(text, text, jsonb) from public, anon, authenticated;
