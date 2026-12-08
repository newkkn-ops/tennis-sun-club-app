-- ===================================================
-- 썬 테니스 클럽 기기 간(PC ↔ 모바일/PWA) 실시간 통합 동기화 테이블
-- (선택 실행: 미실행 시에도 앱이 기존 public.users JSONB 채널로 자동 폴백 동기화됩니다)
-- ===================================================

create table if not exists public.app_sync_state (
  id text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.app_sync_state enable row level security;

-- 모든 사용자(회원/비로그인) 실시간 조회 허용
drop policy if exists "Allow read app_sync_state for all" on public.app_sync_state;
create policy "Allow read app_sync_state for all"
  on public.app_sync_state for select
  to anon, authenticated
  using (true);

-- 관리자(admin)만 대회/코트/경기 상태 저장 및 수정 허용
drop policy if exists "Allow admin write app_sync_state" on public.app_sync_state;
create policy "Allow admin write app_sync_state"
  on public.app_sync_state for all
  to authenticated
  using (
    exists (
      select 1 from public.users
      where id = auth.uid() and role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.users
      where id = auth.uid() and role = 'admin'
    )
  );

-- Realtime 발행 활성화
do $$
begin
  alter publication supabase_realtime add table public.app_sync_state;
exception when duplicate_object then
  null;
end $$;
