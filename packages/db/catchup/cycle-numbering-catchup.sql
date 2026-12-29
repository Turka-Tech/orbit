begin;

drop index if exists public.cycle_org_number_unique;

with expected as (
  select
    id,
    row_number() over (
      partition by organization_id
      order by starts_at, created_at, id
    ) as number
  from public.cycle
)
update public.cycle
set number = expected.number
from expected
where public.cycle.id = expected.id
  and public.cycle.number is distinct from expected.number;

create unique index if not exists cycle_org_number_unique
  on public.cycle using btree (organization_id, number);

commit;
