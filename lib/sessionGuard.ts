import { supabase, isSupabaseConfigured, toAuthEmail, toLegacyAuthEmail } from './supabase';

const LOCAL_ACTIVE_SESSION_KEY = 'sun_tennis_active_session_v1';
const LOCAL_SESSION_REGISTRY_KEY = 'sun_tennis_session_registry_v1';

export interface ActiveSessionRecord {
  userId: string;
  loginId: string;
  sessionId: string;
  updatedAt: string;
  updatedAtMs: number;
  deviceHint?: string;
  deviceLabel?: string;
}

export interface PreviousSessionInfo {
  sessionId: string;
  deviceHint?: string;
  deviceLabel: string;
  updatedAt?: string;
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

export function getDetailedDeviceLabel(): string {
  if (typeof navigator === 'undefined') return '알 수 없는 기기';
  const ua = navigator.userAgent || '';
  const isIPad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
  const isIPhone = /iPhone/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua) && !isIPad;

  let browser = '브라우저';
  if (/KAKAOTALK/i.test(ua)) browser = '카카오톡';
  else if (/NAVER/i.test(ua)) browser = '네이버 앱';
  else if (/SamsungBrowser/i.test(ua)) browser = '삼성 인터넷';
  else if (/Edg/i.test(ua)) browser = 'Edge';
  else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  if (isIPhone) return `모바일 (iPhone ${browser})`;
  if (isIPad) return `태블릿 (iPad ${browser})`;
  if (isAndroid) return `모바일 (Android ${browser})`;
  if (isWindows) return `PC (Windows ${browser})`;
  if (isMac) return `PC (macOS ${browser})`;
  return getDeviceHint() === 'mobile' ? `모바일 (${browser})` : `PC (${browser})`;
}

function formatDeviceLabelFromMeta(meta: Record<string, unknown>): string {
  if (typeof meta.active_session_label === 'string' && meta.active_session_label.trim()) {
    return meta.active_session_label.trim();
  }
  if (meta.active_session_device === 'mobile') return '모바일/핸드폰';
  if (meta.active_session_device === 'desktop') return 'PC';
  return '다른 기기';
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
 * - 기존 활성 세션(previousSession) 정보를 먼저 읽어 반환하므로, 새 기기에서 이전 접속 기기 안내를 표시할 수 있습니다.
 * - 로컬 스토리지(동일 브라우저 다중 탭 감지)와 Supabase public.users.push_subscription(PC↔모바일 기기 간 감지)에 동시 기록.
 * - 새 기기가 최신 타임스탬프(active_session_ts)로 덮어쓰므로, 새 기기는 유지되고 이전 기기만 자동 로그아웃됩니다.
 */
export async function registerActiveSession(
  userId: string,
  loginId: string
): Promise<{ record: ActiveSessionRecord; previousSession: PreviousSessionInfo | null }> {
  const normalized = normalizeLoginId(loginId) || userId;
  const nowMs = Date.now();
  const record: ActiveSessionRecord = {
    userId,
    loginId: normalized,
    sessionId: createSessionId(),
    updatedAt: new Date(nowMs).toISOString(),
    updatedAtMs: nowMs,
    deviceHint: getDeviceHint(),
    deviceLabel: getDetailedDeviceLabel(),
  };

  let previousSession: PreviousSessionInfo | null = null;

  // 1) 로컬 레지스트리에 이전 세션이 있는지 먼저 확인
  if (typeof window !== 'undefined') {
    try {
      const reg = readLocalRegistry();
      const prevLocal = reg[normalized];
      if (prevLocal && prevLocal.sessionId && prevLocal.sessionId !== record.sessionId) {
        previousSession = {
          sessionId: prevLocal.sessionId,
          deviceHint: prevLocal.deviceHint,
          deviceLabel:
            prevLocal.deviceLabel ||
            (prevLocal.deviceHint === 'mobile' ? '모바일/핸드폰' : 'PC'),
          updatedAt: prevLocal.updatedAt,
        };
      }
      localStorage.setItem(LOCAL_ACTIVE_SESSION_KEY, JSON.stringify(record));
      reg[normalized] = record;
      writeLocalRegistry(reg);
    } catch {}
  }

  // 2) Supabase 원격 DB에서 이전 활성 세션을 읽고 새 기기 세션으로 갱신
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
          ? (existingRow.push_subscription as Record<string, unknown>)
          : {};

      const prevRemoteSessionId =
        typeof prevMeta.active_session_id === 'string' ? prevMeta.active_session_id : '';
      if (prevRemoteSessionId && prevRemoteSessionId !== record.sessionId) {
        previousSession = {
          sessionId: prevRemoteSessionId,
          deviceHint:
            typeof prevMeta.active_session_device === 'string'
              ? prevMeta.active_session_device
              : undefined,
          deviceLabel: formatDeviceLabelFromMeta(prevMeta),
          updatedAt:
            typeof prevMeta.active_session_updated_at === 'string'
              ? prevMeta.active_session_updated_at
              : undefined,
        };
      }

      const nextMeta = {
        ...prevMeta,
        active_session_id: record.sessionId,
        active_session_ts: record.updatedAtMs,
        active_session_updated_at: record.updatedAt,
        active_session_device: record.deviceHint,
        active_session_label: record.deviceLabel,
      };

      await supabase
        .from('users')
        .update({ push_subscription: nextMeta })
        .eq('id', userId);
    } catch {
      // 오프라인/권한 제한 시 로컬 세션으로 계속 동작
    }
  }

  return { record, previousSession };
}

/**
 * 현재 기기의 세션이 여전히 해당 계정의 최신 활성 세션인지 검증합니다.
 * - 타임스탬프(updatedAtMs vs active_session_ts)를 비교하여 최근 로그인한 새 기기는 절대 로그아웃시키지 않고,
 *   더 최신 세션이 다른 기기에서 발급된 경우에만 이전 기기를 로그아웃시킵니다.
 */
export async function checkActiveSessionValidity(
  userId: string,
  loginId: string
): Promise<{ valid: boolean; reason?: string; newDeviceLabel?: string }> {
  const local = readLocalActiveSession();
  const normalized = normalizeLoginId(loginId) || userId;

  if (!local || local.userId !== userId) {
    // 기존 로그인 상태에서 처음 활성화된 경우 현재 기기를 활성 세션으로 등록
    await registerActiveSession(userId, normalized);
    return { valid: true };
  }

  const localTs =
    Number(local.updatedAtMs) || Date.parse(local.updatedAt || '') || 0;

  // 1. 동일 브라우저 내 다른 탭/창에서 같은 아이디로 더 최신 로그인이 발생했는지 확인
  const reg = readLocalRegistry();
  const regEntry = reg[normalized];
  if (regEntry && regEntry.sessionId && regEntry.sessionId !== local.sessionId) {
    const regTs =
      Number(regEntry.updatedAtMs) || Date.parse(regEntry.updatedAt || '') || 0;
    if (regTs > localTs) {
      const label =
        regEntry.deviceLabel ||
        (regEntry.deviceHint === 'mobile' ? '모바일/핸드폰' : '다른 브라우저 탭');
      return {
        valid: false,
        newDeviceLabel: label,
        reason: `다른 기기(${label})에서 새로 접속하여 현재 기기에서 자동 로그아웃되었습니다.`,
      };
    }
  }

  // 2. Supabase 원격 DB에서 다른 기기(PC ↔ 핸드폰)가 더 최신 세션을 발급했는지 확인
  if (isSupabaseConfigured && userId) {
    try {
      const { data: row, error } = await supabase
        .from('users')
        .select('push_subscription')
        .eq('id', userId)
        .maybeSingle();

      if (!error && row?.push_subscription && typeof row.push_subscription === 'object') {
        const meta = row.push_subscription as Record<string, unknown>;
        const remoteSessionId = meta.active_session_id;
        if (
          typeof remoteSessionId === 'string' &&
          remoteSessionId.length > 0 &&
          remoteSessionId !== local.sessionId
        ) {
          const remoteTs =
            Number(meta.active_session_ts) ||
            Date.parse(String(meta.active_session_updated_at || '')) ||
            0;

          // 현재 기기가 더 최근(또는 동시)에 로그인한 새 기기라면 절대 로그아웃하지 않고 원격 세션을 현재 기기로 재동기화
          if (localTs > 0 && remoteTs > 0 && localTs >= remoteTs) {
            try {
              await supabase
                .from('users')
                .update({
                  push_subscription: {
                    ...meta,
                    active_session_id: local.sessionId,
                    active_session_ts: localTs,
                    active_session_updated_at: local.updatedAt,
                    active_session_device: local.deviceHint || getDeviceHint(),
                    active_session_label: local.deviceLabel || getDetailedDeviceLabel(),
                  },
                })
                .eq('id', userId);
            } catch {}
            return { valid: true };
          }

          const newDeviceLabel = formatDeviceLabelFromMeta(meta);
          return {
            valid: false,
            newDeviceLabel,
            reason: `다른 기기(${newDeviceLabel})에서 새로 접속하여 현재 기기에서 자동 로그아웃되었습니다.`,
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
 * 세션 만료로 강제 로그아웃될 때, 새 기기의 원격 active_session_id는 절대 건드리지 않고
 * 현재(이전) 기기의 로컬 세션 키만 안전하게 제거합니다.
 */
export function clearLocalActiveSessionOnly(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LOCAL_ACTIVE_SESSION_KEY);
  } catch {}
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
        delete nextMeta.active_session_ts;
        delete nextMeta.active_session_updated_at;
        delete nextMeta.active_session_device;
        delete nextMeta.active_session_label;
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
