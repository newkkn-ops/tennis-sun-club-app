import { supabase, isSupabaseConfigured } from './supabase';

export interface ClubCloudSnapshot {
  version: number;
  updatedAt: string;
  updatedByDeviceId: string;
  tournaments: any[];
  pastTourStats: Record<string, any>;
  groupCourtMapping: Record<string, number[]>;
  kdkCourts: any[];
  kdkPool: any[];
  manualTourGroups: any[];
  liveCourts?: any[];
  tournamentBrackets: Record<string, any>;
  tournamentCourtAssigns: Record<string, any>;
  tournamentCourtGroups: Record<string, any>;
  tournamentAnnouncements?: any[];
}

const SYNC_ROW_ID = 'sun_club_main';
const LOCAL_VERSION_KEY = 'sun_tennis_cloud_sync_version_v1';
const LOCAL_DEVICE_KEY = 'sun_tennis_device_id_v1';

const KEY_TOURNAMENTS = 'sun_tennis_tournaments';
const KEY_PAST_TOUR_STATS = 'sun_tennis_past_tour_stats';
const KEY_GROUP_COURTS = 'sun_tennis_group_courts';
const KEY_KDK_COURTS = 'sun_tennis_kdk_courts_v3';
const KEY_KDK_POOL = 'sun_tennis_kdk_pool_v3';
const KEY_MANUAL_TOUR_GROUPS = 'sun_tennis_manual_tour_groups_v1';
const KEY_TOUR_ANNOUNCEMENTS = 'sun_tennis_tour_announcements_v1';

const PREFIX_TOUR_BRACKET = 'sun_tennis_tournament_bracket_v3_';
const PREFIX_TOUR_ASSIGN = 'sun_tennis_tournament_court_assign_v1_';
const PREFIX_TOUR_GROUPS = 'sun_tennis_tour_court_groups_v1_';

let useUsersFallback: boolean | null = null;
let cachedAdminRowId: string | null = null;
let pushDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let isApplyingRemote = false;

export function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    let id = localStorage.getItem(LOCAL_DEVICE_KEY);
    if (!id) {
      id = `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(LOCAL_DEVICE_KEY, id);
    }
    return id;
  } catch {
    return `dev_${Date.now()}`;
  }
}

export function getLocalCloudVersion(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(LOCAL_VERSION_KEY);
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function setLocalCloudVersion(v: number) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_VERSION_KEY, String(v));
  } catch {}
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * 현재 브라우저/PWA localStorage에서 통합 클라우드 스냅샷 수집
 */
export function collectLocalSnapshot(overrides?: Partial<ClubCloudSnapshot>): ClubCloudSnapshot {
  const tournamentBrackets: Record<string, any> = {};
  const tournamentCourtAssigns: Record<string, any> = {};
  const tournamentCourtGroups: Record<string, any> = {};

  if (typeof window !== 'undefined') {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (key.startsWith(PREFIX_TOUR_BRACKET)) {
          const val = safeParseJson(localStorage.getItem(key), null);
          if (val !== null) tournamentBrackets[key] = val;
        } else if (key.startsWith(PREFIX_TOUR_ASSIGN)) {
          const val = safeParseJson(localStorage.getItem(key), null);
          if (val !== null) tournamentCourtAssigns[key] = val;
        } else if (key.startsWith(PREFIX_TOUR_GROUPS)) {
          const val = safeParseJson(localStorage.getItem(key), null);
          if (val !== null) tournamentCourtGroups[key] = val;
        }
      }
    } catch {}
  }

  const now = Date.now();
  const base: ClubCloudSnapshot = {
    version: Math.max(now, getLocalCloudVersion() + 1),
    updatedAt: new Date(now).toISOString(),
    updatedByDeviceId: getDeviceId(),
    tournaments: safeParseJson(typeof window !== 'undefined' ? localStorage.getItem(KEY_TOURNAMENTS) : null, []),
    pastTourStats: safeParseJson(typeof window !== 'undefined' ? localStorage.getItem(KEY_PAST_TOUR_STATS) : null, {}),
    groupCourtMapping: safeParseJson(typeof window !== 'undefined' ? localStorage.getItem(KEY_GROUP_COURTS) : null, {}),
    kdkCourts: safeParseJson(typeof window !== 'undefined' ? localStorage.getItem(KEY_KDK_COURTS) : null, []),
    kdkPool: safeParseJson(typeof window !== 'undefined' ? localStorage.getItem(KEY_KDK_POOL) : null, []),
    manualTourGroups: safeParseJson(typeof window !== 'undefined' ? localStorage.getItem(KEY_MANUAL_TOUR_GROUPS) : null, []),
    tournamentBrackets,
    tournamentCourtAssigns,
    tournamentCourtGroups,
    tournamentAnnouncements: safeParseJson(
      typeof window !== 'undefined' ? localStorage.getItem(KEY_TOUR_ANNOUNCEMENTS) : null,
      []
    ),
  };

  return {
    ...base,
    ...overrides,
    version: Math.max(now, getLocalCloudVersion() + 1, overrides?.version || 0),
    updatedAt: new Date(now).toISOString(),
    updatedByDeviceId: getDeviceId(),
  };
}

/**
 * 클라우드에서 받은 스냅샷을 로컬 캐시(localStorage)에 반영하고 앱 전역 이벤트 발행
 * - force = true(로그인 직후, 탭 전환, 수동 재조회) 시 로컬 버전과 다르거나 로컬이 비어 있으면 즉시 갱신
 */
export function applyCloudSnapshotToLocal(snapshot: ClubCloudSnapshot, force = false): boolean {
  if (typeof window === 'undefined' || !snapshot || typeof snapshot !== 'object') return false;

  const localVer = getLocalCloudVersion();
  const remoteVer = Number(snapshot.version) || 0;
  const localTours = safeParseJson<any[]>(localStorage.getItem(KEY_TOURNAMENTS), []);
  const remoteHasTours = Array.isArray(snapshot.tournaments) && snapshot.tournaments.length > 0;
  const localIsEmpty = localTours.length === 0 && remoteHasTours;

  if (!force && !localIsEmpty && remoteVer > 0 && remoteVer <= localVer) {
    return false;
  }
  if (force && !localIsEmpty && remoteVer > 0 && remoteVer === localVer) {
    return false;
  }

  isApplyingRemote = true;
  try {
    if (Array.isArray(snapshot.tournaments)) {
      localStorage.setItem(KEY_TOURNAMENTS, JSON.stringify(snapshot.tournaments));
    }
    if (snapshot.pastTourStats && typeof snapshot.pastTourStats === 'object') {
      localStorage.setItem(KEY_PAST_TOUR_STATS, JSON.stringify(snapshot.pastTourStats));
    }
    if (snapshot.groupCourtMapping && typeof snapshot.groupCourtMapping === 'object') {
      localStorage.setItem(KEY_GROUP_COURTS, JSON.stringify(snapshot.groupCourtMapping));
    }
    if (Array.isArray(snapshot.kdkCourts)) {
      localStorage.setItem(KEY_KDK_COURTS, JSON.stringify(snapshot.kdkCourts));
    }
    if (Array.isArray(snapshot.kdkPool)) {
      localStorage.setItem(KEY_KDK_POOL, JSON.stringify(snapshot.kdkPool));
    }
    if (Array.isArray(snapshot.manualTourGroups)) {
      localStorage.setItem(KEY_MANUAL_TOUR_GROUPS, JSON.stringify(snapshot.manualTourGroups));
    }

    if (snapshot.tournamentBrackets && typeof snapshot.tournamentBrackets === 'object') {
      Object.entries(snapshot.tournamentBrackets).forEach(([k, v]) => {
        if (k.startsWith(PREFIX_TOUR_BRACKET)) {
          localStorage.setItem(k, JSON.stringify(v));
        }
      });
    }
    if (snapshot.tournamentCourtAssigns && typeof snapshot.tournamentCourtAssigns === 'object') {
      Object.entries(snapshot.tournamentCourtAssigns).forEach(([k, v]) => {
        if (k.startsWith(PREFIX_TOUR_ASSIGN)) {
          localStorage.setItem(k, JSON.stringify(v));
        }
      });
    }
    if (snapshot.tournamentCourtGroups && typeof snapshot.tournamentCourtGroups === 'object') {
      Object.entries(snapshot.tournamentCourtGroups).forEach(([k, v]) => {
        if (k.startsWith(PREFIX_TOUR_GROUPS)) {
          localStorage.setItem(k, JSON.stringify(v));
        }
      });
    }

    if (Array.isArray(snapshot.tournamentAnnouncements)) {
      localStorage.setItem(KEY_TOUR_ANNOUNCEMENTS, JSON.stringify(snapshot.tournamentAnnouncements));
      window.dispatchEvent(new CustomEvent('sun-tennis-announcements-sync', { detail: snapshot.tournamentAnnouncements }));
    }

    if (remoteVer > 0) {
      setLocalCloudVersion(remoteVer);
    }

    window.dispatchEvent(new CustomEvent('sun-tennis-cloud-sync', { detail: snapshot }));
    window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
    window.dispatchEvent(new CustomEvent('sun-tennis-tournament-bracket-sync'));
    return true;
  } catch (err) {
    console.warn('applyCloudSnapshotToLocal error:', err);
    return false;
  } finally {
    isApplyingRemote = false;
  }
}

/**
 * 동시 수정 충돌 방지 병합 (최신 클라우드 기록과 로컬 변경본 병합)
 */
function mergeSnapshots(remote: ClubCloudSnapshot | null, local: ClubCloudSnapshot): ClubCloudSnapshot {
  if (!remote || typeof remote !== 'object') return local;

  return {
    ...local,
    version: Math.max(Date.now(), (remote.version || 0) + 1, local.version || 0),
    pastTourStats: {
      ...(remote.pastTourStats || {}),
      ...(local.pastTourStats || {}),
    },
    tournamentBrackets: {
      ...(remote.tournamentBrackets || {}),
      ...(local.tournamentBrackets || {}),
    },
    tournamentCourtAssigns: {
      ...(remote.tournamentCourtAssigns || {}),
      ...(local.tournamentCourtAssigns || {}),
    },
    tournamentCourtGroups: {
      ...(remote.tournamentCourtGroups || {}),
      ...(local.tournamentCourtGroups || {}),
    },
  };
}

async function findAdminRowForFallback(preferCurrentAuthUser = false): Promise<{ id: string; push_subscription: any } | null> {
  try {
    if (preferCurrentAuthUser) {
      const { data: sessionData } = await supabase.auth.getSession();
      const authUid = sessionData?.session?.user?.id;
      if (authUid) {
        const { data: selfRow } = await supabase
          .from('users')
          .select('id, role, push_subscription')
          .eq('id', authUid)
          .maybeSingle();
        if (selfRow?.id && selfRow.role === 'admin') {
          cachedAdminRowId = selfRow.id;
          return selfRow;
        }
      }
    }

    if (cachedAdminRowId) {
      const { data } = await supabase
        .from('users')
        .select('id, push_subscription')
        .eq('id', cachedAdminRowId)
        .maybeSingle();
      if (data?.id) return data;
    }

    const { data: rows } = await supabase
      .from('users')
      .select('id, push_subscription, created_at')
      .eq('role', 'admin')
      .order('created_at', { ascending: true })
      .limit(10);

    if (Array.isArray(rows) && rows.length > 0) {
      // 가장 최신 __club_sync_state를 가진 관리자 행 우선 선택
      let best = rows[0];
      let bestVer = Number(best?.push_subscription?.__club_sync_state?.version) || 0;
      for (const r of rows) {
        const v = Number(r?.push_subscription?.__club_sync_state?.version) || 0;
        if (v > bestVer) {
          best = r;
          bestVer = v;
        }
      }
      if (best?.id) {
        cachedAdminRowId = best.id;
        return best;
      }
    }
  } catch {}
  return null;
}

/**
 * Supabase 클라우드에서 최신 통합 스냅샷 조회
 * - 1차: 전용 app_sync_state 테이블
 * - 2차(자동 폴백): 모든 관리자 행 중 가장 최신 version의 __club_sync_state 선택
 */
export async function fetchCloudSnapshot(): Promise<ClubCloudSnapshot | null> {
  if (!isSupabaseConfigured) return null;

  // 1차: 전용 app_sync_state 테이블 조회
  if (useUsersFallback !== true) {
    try {
      const { data, error } = await supabase
        .from('app_sync_state')
        .select('payload')
        .eq('id', SYNC_ROW_ID)
        .maybeSingle();

      if (!error) {
        useUsersFallback = false;
        if (data?.payload && typeof data.payload === 'object' && data.payload.version) {
          return data.payload as ClubCloudSnapshot;
        }
        return null;
      }

      // 테이블 미존재 에러(42P01 / PGRST205 등) 시 users 폴백으로 전환
      useUsersFallback = true;
    } catch {
      useUsersFallback = true;
    }
  }

  // 2차(자동 폴백): 모든 관리자 행 중 가장 최신 version의 push_subscription.__club_sync_state 조회
  try {
    const { data: adminRows } = await supabase
      .from('users')
      .select('id, push_subscription')
      .eq('role', 'admin')
      .limit(10);

    if (Array.isArray(adminRows) && adminRows.length > 0) {
      let latestSnap: ClubCloudSnapshot | null = null;
      let latestVer = 0;
      for (const row of adminRows) {
        const snap = row?.push_subscription?.__club_sync_state;
        const v = Number(snap?.version) || 0;
        if (snap && typeof snap === 'object' && v > latestVer) {
          latestSnap = snap as ClubCloudSnapshot;
          latestVer = v;
        }
      }
      if (latestSnap) return latestSnap;
    }
  } catch (err) {
    console.warn('fetchCloudSnapshot fallback error:', err);
  }

  return null;
}

/**
 * 현재 상태를 Supabase 클라우드에 저장 (관리자 전용, 충돌 방지 병합 포함)
 */
export async function pushCloudSnapshotNow(
  isAdmin: boolean,
  overrides?: Partial<ClubCloudSnapshot>
): Promise<boolean> {
  if (!isSupabaseConfigured || !isAdmin || isApplyingRemote) return false;

  try {
    const localSnap = collectLocalSnapshot(overrides);
    const remoteSnap = await fetchCloudSnapshot();

    // 다른 기기가 더 최신 버전을 저장한 경우 안전 병합
    const shouldMerge =
      remoteSnap &&
      remoteSnap.updatedByDeviceId !== getDeviceId() &&
      (remoteSnap.version || 0) > getLocalCloudVersion();

    const finalSnap = shouldMerge ? mergeSnapshots(remoteSnap, localSnap) : localSnap;

    // 1차: app_sync_state 테이블 저장 시도
    if (useUsersFallback !== true) {
      const { error } = await supabase.from('app_sync_state').upsert({
        id: SYNC_ROW_ID,
        payload: finalSnap,
        updated_at: finalSnap.updatedAt,
      });

      if (!error) {
        useUsersFallback = false;
        setLocalCloudVersion(finalSnap.version);
        return true;
      }
      useUsersFallback = true;
    }

    // 2차(자동 폴백): 현재 로그인한 관리자 본인 행(RLS 확실히 통과) 우선으로 push_subscription.__club_sync_state에 병합 저장
    const adminRow = await findAdminRowForFallback(true);
    if (!adminRow?.id) return false;

    const prevMeta =
      adminRow.push_subscription &&
      typeof adminRow.push_subscription === 'object' &&
      !Array.isArray(adminRow.push_subscription)
        ? adminRow.push_subscription
        : {};

    const nextMeta = {
      ...prevMeta,
      __club_sync_state: finalSnap,
    };

    const { error: updateErr } = await supabase
      .from('users')
      .update({ push_subscription: nextMeta })
      .eq('id', adminRow.id);

    if (!updateErr) {
      setLocalCloudVersion(finalSnap.version);
      return true;
    }
    return false;
  } catch (err) {
    console.warn('pushCloudSnapshotNow error:', err);
    return false;
  }
}

/**
 * 잦은 스코어 조작(+/-) 시 네트워크 부하를 줄이기 위한 디바운스 클라우드 저장
 */
export function scheduleCloudPush(
  isAdmin: boolean,
  overrides?: Partial<ClubCloudSnapshot>,
  delayMs = 350
) {
  if (!isAdmin || isApplyingRemote || !isSupabaseConfigured) return;
  if (pushDebounceTimer) clearTimeout(pushDebounceTimer);
  pushDebounceTimer = setTimeout(() => {
    pushDebounceTimer = null;
    pushCloudSnapshotNow(isAdmin, overrides).catch(() => {});
  }, delayMs);
}

/**
 * Supabase Realtime 구독 + 포커스/가시성 복귀 시 자동 동기화 시작
 */
export function subscribeCloudSync(onSynced?: (snap: ClubCloudSnapshot) => void): () => void {
  if (!isSupabaseConfigured || typeof window === 'undefined') {
    return () => {};
  }

  let disposed = false;

  const pullAndApply = async () => {
    if (disposed) return;
    const remote = await fetchCloudSnapshot();
    if (remote && !disposed) {
      const applied = applyCloudSnapshotToLocal(remote);
      if (applied && onSynced) {
        onSynced(remote);
      }
    }
  };

  // 초기 진입 시 즉시 클라우드 동기화
  pullAndApply();

  // Supabase Realtime 채널 (users 및 app_sync_state 동시 구독)
  const channel = supabase
    .channel('sun_club_realtime_sync_v1')
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'users', filter: 'role=eq.admin' },
      (payload: any) => {
        const snap = payload?.new?.push_subscription?.__club_sync_state;
        if (snap && snap.version && snap.updatedByDeviceId !== getDeviceId()) {
          const applied = applyCloudSnapshotToLocal(snap);
          if (applied && onSynced) onSynced(snap);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'app_sync_state', filter: `id=eq.${SYNC_ROW_ID}` },
      (payload: any) => {
        const snap = payload?.new?.payload;
        if (snap && snap.version && snap.updatedByDeviceId !== getDeviceId()) {
          const applied = applyCloudSnapshotToLocal(snap);
          if (applied && onSynced) onSynced(snap);
        }
      }
    )
    .subscribe();

  // 모바일 PWA 백그라운드 복귀 / 탭 전환 시 즉시 최신 상태 풀링
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      pullAndApply();
    }
  };
  const handleFocus = () => {
    pullAndApply();
  };

  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('focus', handleFocus);

  // Realtime 연결이 일시 끊긴 모바일 네트워크 대비 5초 주기 경량 체크
  const pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      pullAndApply();
    }
  }, 5000);

  return () => {
    disposed = true;
    clearInterval(pollTimer);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('focus', handleFocus);
    supabase.removeChannel(channel);
  };
}

/**
 * 로그인 직후 / 탭 전환 / 수동 재조회 시 클라우드 최신 스냅샷을 즉시 강제 풀링
 */
export async function forcePullCloudSnapshot(
  onSynced?: (snap: ClubCloudSnapshot) => void
): Promise<ClubCloudSnapshot | null> {
  if (!isSupabaseConfigured || typeof window === 'undefined') return null;
  try {
    const remote = await fetchCloudSnapshot();
    if (remote) {
      const applied = applyCloudSnapshotToLocal(remote, true);
      if (applied && onSynced) {
        onSynced(remote);
      }
      return remote;
    }
  } catch (err) {
    console.warn('forcePullCloudSnapshot error:', err);
  }
  return null;
}
