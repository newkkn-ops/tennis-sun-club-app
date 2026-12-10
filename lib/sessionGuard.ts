import { supabase, isSupabaseConfigured, toAuthEmail, toLegacyAuthEmail } from './supabase';

const LOCAL_ACTIVE_SESSION_KEY = 'sun_tennis_active_session_v1';
const LOCAL_SESSION_REGISTRY_KEY = 'sun_tennis_session_registry_v1';

export interface ActiveSessionRecord {
  userId: string;
  loginId: string;
  sessionId: string;
  updatedAt: string;
  deviceHint?: string;
}

export function normalizeLoginId(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

function getDeviceHint(): string {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent || '';
  if (/Mobile|Android|iPhone|iPad/i.test(ua)) return 'mobile';
  return 'desktop';
}

function createSessionId(): string {
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function readLocalActiveSession(): ActiveSessionRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.sessionId === 'string' && typeof parsed.userId === 'string') {
      return parsed as ActiveSessionRecord;
    }
    return null;
  } catch {
    return null;
  }
}

function readLocalRegistry(): Record<string, ActiveSessionRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LOCAL_SESSION_REGISTRY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalRegistry(reg: Record<string, ActiveSessionRecord>) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_SESSION_REGISTRY_KEY, JSON.stringify(reg));
  } catch {}
}

/**
 * 로그인 성공 시 현재 기기의 고유 활성 세션 ID를 발급·저장합니다.
 * - 로컬 스토리지(동일 브라우저 다중 탭 감지)와 Supabase public.users.push_subscription(PC↔모바일 기기 간 감지)에 동시 기록.
 * - 기존 다른 기기의 세션 ID를 덮어쓰므로, 기존 기기는 다음 검증 시 즉시 자동 로그아웃됩니다.
 */
export async function registerActiveSession(
  userId: string,
  loginId: string
): Promise<ActiveSessionRecord> {
  const normalized = normalizeLoginId(loginId) || userId;
  const record: ActiveSessionRecord = {
    userId,
    loginId: normalized,
    sessionId: createSessionId(),
    updatedAt: new Date().toISOString(),
    deviceHint: getDeviceHint(),
  };

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_ACTIVE_SESSION_KEY, JSON.stringify(record));
      const reg = readLocalRegistry();
      reg[normalized] = record;
      writeLocalRegistry(reg);
    } catch {}
  }

  if (isSupabaseConfigured && userId) {
    try {
      const { data: existingRow } = await supabase
        .from('users')
        .select('push_subscription')
        .eq('id', userId)
        .maybeSingle();

      const prevMeta =
        existingRow?.push_subscription &&
        typeof existingRow.push_subscription === 'object' &&
        !Array.isArray(existingRow.push_subscription)
          ? existingRow.push_subscription
          : {};

      const nextMeta = {
        ...prevMeta,
        active_session_id: record.sessionId,
        active_session_updated_at: record.updatedAt,
        active_session_device: record.deviceHint,
      };

      await supabase
        .from('users')
        .update({ push_subscription: nextMeta })
        .eq('id', userId);
    } catch {
      // 오프라인/권한 제한 시 로컬 세션으로 계속 동작
    }
  }

  return record;
}

/**
 * 현재 기기의 세션이 여전히 해당 계정의 유일한 활성 세션인지 검증합니다.
 */
export async function checkActiveSessionValidity(
  userId: string,
  loginId: string
): Promise<{ valid: boolean; reason?: string }> {
  const local = readLocalActiveSession();
  const normalized = normalizeLoginId(loginId) || userId;

  if (!local || local.userId !== userId) {
    // 기존 로그인 상태에서 처음 활성화된 경우 현재 기기를 활성 세션으로 등록
    await registerActiveSession(userId, normalized);
    return { valid: true };
  }

  // 1. 동일 브라우저 내 다른 탭/창에서 같은 아이디로 새로 로그인했는지 확인
  const reg = readLocalRegistry();
  const regEntry = reg[normalized];
  if (regEntry && regEntry.sessionId && regEntry.sessionId !== local.sessionId) {
    return {
      valid: false,
      reason: '다른 기기 또는 브라우저에서 로그인되어 현재 기기 세션이 종료되었습니다.',
    };
  }

  // 2. Supabase 원격 DB에서 다른 기기(PC ↔ 핸드폰)가 새 세션을 발급했는지 확인
  if (isSupabaseConfigured && userId) {
    try {
      const { data: row, error } = await supabase
        .from('users')
        .select('push_subscription')
        .eq('id', userId)
        .maybeSingle();

      if (!error && row?.push_subscription && typeof row.push_subscription === 'object') {
        const remoteSessionId = (row.push_subscription as Record<string, unknown>).active_session_id;
        if (
          typeof remoteSessionId === 'string' &&
          remoteSessionId.length > 0 &&
          remoteSessionId !== local.sessionId
        ) {
          return {
            valid: false,
            reason: '다른 기기에서 로그인되어 현재 기기 세션이 종료되었습니다.',
          };
        }
      }
    } catch {
      // 네트워크 일시 오류 시 강제 로그아웃하지 않음
    }
  }

  return { valid: true };
}

/**
 * 로그아웃 시 현재 기기의 세션 정보와 계정의 활성 세션 상태를 함께 정리합니다.
 */
export async function clearActiveSession(userId?: string, loginId?: string): Promise<void> {
  const local = readLocalActiveSession();
  const normalized = normalizeLoginId(loginId || local?.loginId || '');

  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(LOCAL_ACTIVE_SESSION_KEY);
      if (normalized) {
        const reg = readLocalRegistry();
        if (!local || reg[normalized]?.sessionId === local.sessionId) {
          delete reg[normalized];
          writeLocalRegistry(reg);
        }
      }
    } catch {}
  }

  const targetUserId = userId || local?.userId;
  if (isSupabaseConfigured && targetUserId && local?.sessionId) {
    try {
      const { data: row } = await supabase
        .from('users')
        .select('push_subscription')
        .eq('id', targetUserId)
        .maybeSingle();

      const prevMeta =
        row?.push_subscription &&
        typeof row.push_subscription === 'object' &&
        !Array.isArray(row.push_subscription)
          ? (row.push_subscription as Record<string, unknown>)
          : null;

      if (prevMeta && prevMeta.active_session_id === local.sessionId) {
        const nextMeta = { ...prevMeta };
        delete nextMeta.active_session_id;
        delete nextMeta.active_session_updated_at;
        delete nextMeta.active_session_device;
        await supabase
          .from('users')
          .update({ push_subscription: nextMeta })
          .eq('id', targetUserId);
      }
    } catch {}
  }
}

/**
 * 회원가입 시 중복 아이디 여부를 로컬 회원 목록(승인/대기/관리자 전체) 및 Supabase DB에서 검증합니다.
 */
export async function checkDuplicateLoginId(
  rawLoginId: string,
  localPlayers: Array<{ username?: string; email?: string }>
): Promise<{ isDuplicate: boolean; source?: 'local' | 'cloud' }> {
  const normalized = normalizeLoginId(rawLoginId);
  if (!normalized || normalized.length < 2) {
    return { isDuplicate: false };
  }

  const targetEmail = toAuthEmail(normalized).toLowerCase();
  const legacyEmail = toLegacyAuthEmail(normalized).toLowerCase();

  // 1. 로컬 캐시/상태 회원 목록(가입 완료 + 가입 대기 전체) 검사
  const localMatch = (localPlayers || []).some((p) => {
    const uname = normalizeLoginId(p.username || '');
    const email = normalizeLoginId(p.email || '');
    if (uname && uname === normalized) return true;
    if (email && (email === normalized || email === targetEmail || (legacyEmail && email === legacyEmail))) {
      return true;
    }
    return false;
  });

  if (localMatch) {
    return { isDuplicate: true, source: 'local' };
  }

  // 2. Supabase public.users 테이블 전체 검사 (타 기기 동시 신청 / 미동기화 계정 포함)
  if (isSupabaseConfigured) {
    try {
      const { data: rows, error } = await supabase
        .from('users')
        .select('id, push_subscription');

      if (!error && Array.isArray(rows)) {
        const cloudMatch = rows.some((row) => {
          const meta =
            row?.push_subscription && typeof row.push_subscription === 'object'
              ? (row.push_subscription as Record<string, unknown>)
              : null;
          if (!meta) return false;
          const uname = normalizeLoginId(String(meta.username || ''));
          const email = normalizeLoginId(String(meta.email || ''));
          if (uname && uname === normalized) return true;
          if (email && (email === normalized || email === targetEmail || (legacyEmail && email === legacyEmail))) {
            return true;
          }
          return false;
        });

        if (cloudMatch) {
          return { isDuplicate: true, source: 'cloud' };
        }
      }
    } catch {
      // RLS 또는 네트워크 이슈 시 Supabase Auth signUp 단계에서 최종 중복 차단됨
    }
  }

  return { isDuplicate: false };
}

export const SESSION_REGISTRY_STORAGE_KEY = LOCAL_SESSION_REGISTRY_KEY;
