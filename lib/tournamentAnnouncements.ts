import { supabase, isSupabaseConfigured } from './supabase';

export type AttendanceStatus = 'attending' | 'declined' | 'pending';

export interface TournamentAttendanceRecord {
  memberId: string;
  status: AttendanceStatus;
  respondedAt: string;
}

export interface TournamentAnnouncement {
  id: string;
  tournamentId: string;
  name: string;
  date: string;
  format: 'KDK' | 'TOURNAMENT';
  matchDiscipline?: 'DOUBLES' | 'SINGLES';
  status: 'recruiting' | 'started' | 'closed';
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  attendances: Record<string, TournamentAttendanceRecord>;
}

const STORAGE_KEY = 'sun_tennis_tour_announcements_v1';
const DISMISSED_KEY = 'sun_tennis_dismissed_announcements_v1';
export const ANNOUNCEMENTS_SYNC_EVENT = 'sun-tennis-announcements-sync';

export function readLocalAnnouncements(): TournamentAnnouncement[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalAnnouncements(list: TournamentAnnouncement[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent(ANNOUNCEMENTS_SYNC_EVENT, { detail: list }));
  } catch {}
}

export function readDismissedAnnouncementIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function dismissAnnouncementTemporarily(announcementId: string) {
  if (typeof window === 'undefined') return;
  try {
    const prev = readDismissedAnnouncementIds();
    if (!prev.includes(announcementId)) {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...prev, announcementId]));
    }
  } catch {}
}

export function upsertLocalAnnouncement(ann: TournamentAnnouncement): TournamentAnnouncement[] {
  const list = readLocalAnnouncements();
  const idx = list.findIndex(
    (a) => a.id === ann.id || (ann.tournamentId && a.tournamentId === ann.tournamentId)
  );
  const next =
    idx >= 0
      ? list.map((a, i) =>
          i === idx
            ? {
                ...a,
                ...ann,
                attendances: { ...(a.attendances || {}), ...(ann.attendances || {}) },
                updatedAt: new Date().toISOString(),
              }
            : a
        )
      : [ann, ...list];
  writeLocalAnnouncements(next);
  return next;
}

export async function respondToAnnouncement(
  announcementId: string,
  memberId: string,
  status: 'attending' | 'declined'
): Promise<TournamentAnnouncement[]> {
  const list = readLocalAnnouncements();
  const now = new Date().toISOString();
  const next = list.map((a) => {
    if (a.id !== announcementId) return a;
    return {
      ...a,
      updatedAt: now,
      attendances: {
        ...(a.attendances || {}),
        [memberId]: {
          memberId,
          status,
          respondedAt: now,
        },
      },
    };
  });
  writeLocalAnnouncements(next);

  // 선택적: tournament_attendances 테이블이 있는 경우에도 안전하게 upsert 시도
  if (isSupabaseConfigured) {
    try {
      await supabase.from('tournament_attendances').upsert(
        {
          tournament_id: next.find((a) => a.id === announcementId)?.tournamentId || announcementId,
          announcement_id: announcementId,
          member_id: memberId,
          status,
          responded_at: now,
        },
        { onConflict: 'announcement_id,member_id' }
      );
    } catch {}
  }

  return next;
}

export function markAnnouncementStarted(tournamentId: string) {
  const list = readLocalAnnouncements();
  let changed = false;
  const next = list.map((a) => {
    if (a.tournamentId === tournamentId && a.status === 'recruiting') {
      changed = true;
      return { ...a, status: 'started' as const, updatedAt: new Date().toISOString() };
    }
    return a;
  });
  if (changed) {
    writeLocalAnnouncements(next);
  }
}
