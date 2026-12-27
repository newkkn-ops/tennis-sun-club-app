'use client';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  supabase,
  toAuthEmail,
  mapSupabaseUserRow,
  ensureDefaultAdminAccount,
  saveUserToPublicUsers,
  updateUserInPublicUsers,
  PUBLIC_USERS_COLUMNS,
  signInWithLoginId,
  hasActiveSession,
  MIN_AUTH_PASSWORD_LENGTH,
  hashPasswordForStorage,
  recordMatchResultToSupabase,
} from './lib/supabase';
import {
  subscribeCloudSync,
  scheduleCloudPush,
  pushCloudSnapshotNow,
  forcePullCloudSnapshot,
  ClubCloudSnapshot,
} from './lib/cloudSync';
import {
  TournamentAnnouncement,
  readLocalAnnouncements,
  readDismissedAnnouncementIds,
  dismissAnnouncementTemporarily,
  respondToAnnouncement,
  ANNOUNCEMENTS_SYNC_EVENT,
} from './lib/tournamentAnnouncements';
import {
  clampTennisScoreAdjust,
  isValidTennisCompletedScore,
  isTiebreakDeuce,
  getTennisScoreValidationMessage,
} from './lib/tennisScore';
import {
  registerActiveSession,
  checkActiveSessionValidity,
  clearActiveSession,
  clearLocalActiveSessionOnly,
  checkDuplicateLoginId,
  SESSION_REGISTRY_STORAGE_KEY,
} from './lib/sessionGuard';
import SafeBoundary from './components/SafeBoundary';
import AdminTournamentManager, {
  TournamentConfig,
  ParticipantPlayer,
  AssignedMatch,
} from './components/AdminTournamentManager';
import AdminUserManagement, { ManagedMember } from './components/AdminUserManagement';
import KdkCourtOperations from './components/KdkCourtOperations';
import KdkOverallScheduleBoard from './components/KdkOverallScheduleBoard';
import TournamentBracketManager from './components/TournamentBracketManager';
import TournamentCourtBoard from './components/TournamentCourtBoard';
import AppBackExitOverlay from './components/AppBackExitOverlay';
import BirthDateSelector from './components/BirthDateSelector';
import WinRateMascot, { getWinRateTierInfo, WinRateTierEmblem } from './components/WinRateMascot';
import { useAppBackHandler } from './hooks/useAppBackHandler';
import {
  generateKDKSchedule,
  GRADE_WEIGHTS,
  getCompositeSkillScore,
  resolvePlayerAge,
} from './lib/kdk';
import {
  calculateKoreanManAge,
  formatBirthDateDisplay,
  formatManAgeLabel,
} from './lib/age';
import {
  GradeBadge,
  PlayerAvatar,
  compressAvatarImageFile,
  formatPlayerCleanName,
  formatPlayerNameWithAge,
} from './lib/playerFormat';

export interface TournamentRecord {
  id: string;
  name: string;
  date: string; // 진행날짜 자동 생성 (YYYY-MM-DD)
  format: 'kdk' | 'tournament'; // 대회 진행 방식: KDK 순환 or 토너먼트
  matchDiscipline?: 'DOUBLES' | 'SINGLES'; // 토너먼트 경기 종목: 복식(기본) vs 단식
  useGroupQualifying?: boolean; // 본선 전 그룹별 예선전 사용 여부
  qualifyingAdvanceCount?: number | 'ALL'; // 그룹별 본선 진출 팀 수 (1~N팀/전체)
  qualifyingAssignMode?: 'SNAKE_AUTO' | 'MANUAL_GROUP'; // 예선 조 편성 방식 (스네이크 자동 / 수동 조 선택)
  qualifyingGroupCount?: number; // 예선 그룹(조) 수
  qualifyingTeamsPerGroup?: number; // 그룹당 팀/선수 수
  participants?: { id: string; name: string; grade?: string; age?: number }[]; // 대회 실제 참여선수 목록
  courtCount: number;
  minGamesPerPlayer?: number;
  status: 'in_progress' | 'completed';
}

export interface CourtMatch {
  id: number;
  courtNumber: number;
  status: 'playing' | 'completed' | 'waiting';
  teamA: string[];
  teamB: string[];
  teamAWeight?: number;
  teamBWeight?: number;
  skillDiff?: number;
  scoreA: number;
  scoreB: number;
  activeGroupName?: string; // 타 그룹 대기 반영 시 원본 그룹명 보존 (예: B그룹, C그룹)
  sourceCourtNumber?: number; // 타 그룹 대기 원본 코트 번호
  activeGameNumber?: number; // 타 그룹 대기 원본 경기 번호
}

export interface RegisteredPlayer {
  id: string;
  username?: string; // 로그인 아이디 (이메일 형식 불필요)
  password?: string; // 로그인 비밀번호 (관리자 확인/수정 지원)
  status?: string; // 승인 상태 원본 값 (pending / approved)
  name: string;
  email?: string;
  grade: string;
  gender: 'M' | 'F';
  role: 'member' | 'admin';
  phone?: string;
  birthDate?: string; // 출생년월일 (YYYY-MM-DD) -> 만 나이 자동 계산 및 실력 균등 배정용
  age?: number; // 만 나이 (생년월일 기준 자동 계산)
  experienceYears?: number; // 구력(년)
  isGuest?: boolean; // 미가입 회원 또는 임의 등록 선수 여부
  approvalStatus?: 'pending' | 'approved'; // 운영자 회원가입 승인 상태
  requestedAt?: string;
}

const GRADE_OPTIONS = ['금배', '은배', '동배', '국화', '개나리', '테린이', '시니어'];

const DEFAULT_SAMPLE_BIRTHDATES: Record<string, string> = {
  p1: '1972-05-14',
  p2: '1981-01-18',
  p3: '1975-03-22',
  p4: '1983-06-25',
  p5: '1974-08-10',
  p6: '1984-11-05',
  p7: '1978-04-12',
  p8: '1987-09-19',
  p9: '1982-07-28',
  p10: '1979-07-10',
  p11: '1981-03-29',
  p12: '1973-03-20',
  p13: '1982-10-30',
  p14: '1983-09-25',
};

// ----------------------------------------------------
// 과거 대회 선수별 경기 성적 아카이브 & 누적 승률 집계 모델
// ----------------------------------------------------
export interface PastTournamentPlayerStat {
  matches: number;
  wins: number;
  losses: number;
  ptsFor: number;
  ptsAgainst: number;
  ptsDiff: number;
  rankOrNote: string;
}

export type PastTournamentStatsMap = Record<string, Record<string, PastTournamentPlayerStat>>;

export const DEFAULT_PAST_TOURNAMENT_STATS: PastTournamentStatsMap = {
  'tour-2': {
    '강동원': { matches: 4, wins: 4, losses: 0, ptsFor: 24, ptsAgainst: 14, ptsDiff: 10, rankOrNote: '우승 🥇' },
    '김철수': { matches: 4, wins: 3, losses: 1, ptsFor: 23, ptsAgainst: 17, ptsDiff: 6, rankOrNote: '준우승 🥈' },
    '박민수': { matches: 3, wins: 2, losses: 1, ptsFor: 18, ptsAgainst: 15, ptsDiff: 3, rankOrNote: '3위 🥉' },
    '송중기': { matches: 3, wins: 2, losses: 1, ptsFor: 17, ptsAgainst: 15, ptsDiff: 2, rankOrNote: '4강' },
    '이영희': { matches: 3, wins: 1, losses: 2, ptsFor: 14, ptsAgainst: 15, ptsDiff: -1, rankOrNote: '8강' },
    '한지민': { matches: 3, wins: 1, losses: 2, ptsFor: 13, ptsAgainst: 15, ptsDiff: -2, rankOrNote: '8강' },
    '최수진': { matches: 3, wins: 1, losses: 2, ptsFor: 14, ptsAgainst: 15, ptsDiff: -1, rankOrNote: '8강' },
    '김태희': { matches: 3, wins: 1, losses: 2, ptsFor: 13, ptsAgainst: 15, ptsDiff: -2, rankOrNote: '8강' },
    '공유':   { matches: 2, wins: 0, losses: 2, ptsFor: 7, ptsAgainst: 14, ptsDiff: -7, rankOrNote: '예선' },
    '정지훈': { matches: 2, wins: 0, losses: 2, ptsFor: 6, ptsAgainst: 14, ptsDiff: -8, rankOrNote: '예선' },
    '조인성': { matches: 2, wins: 0, losses: 2, ptsFor: 6, ptsAgainst: 14, ptsDiff: -8, rankOrNote: '예선' },
    '정우성': { matches: 2, wins: 0, losses: 2, ptsFor: 8, ptsAgainst: 14, ptsDiff: -6, rankOrNote: '예선' },
  },
  'tour-3': {
    '이영희': { matches: 4, wins: 4, losses: 0, ptsFor: 24, ptsAgainst: 15, ptsDiff: 9, rankOrNote: '우승 🥇' },
    '김철수': { matches: 4, wins: 3, losses: 1, ptsFor: 22, ptsAgainst: 15, ptsDiff: 7, rankOrNote: '준우승 🥈' },
    '강동원': { matches: 4, wins: 3, losses: 1, ptsFor: 21, ptsAgainst: 16, ptsDiff: 5, rankOrNote: '3위 🥉' },
    '공유':   { matches: 4, wins: 3, losses: 1, ptsFor: 20, ptsAgainst: 16, ptsDiff: 4, rankOrNote: '4위' },
    '송중기': { matches: 4, wins: 2, losses: 2, ptsFor: 19, ptsAgainst: 18, ptsDiff: 1, rankOrNote: '5위' },
    '박민수': { matches: 4, wins: 2, losses: 2, ptsFor: 18, ptsAgainst: 18, ptsDiff: 0, rankOrNote: '6위' },
    '한지민': { matches: 4, wins: 2, losses: 2, ptsFor: 17, ptsAgainst: 18, ptsDiff: -1, rankOrNote: '7위' },
    '최수진': { matches: 4, wins: 1, losses: 3, ptsFor: 14, ptsAgainst: 18, ptsDiff: -4, rankOrNote: '8위' },
    '정지훈': { matches: 4, wins: 1, losses: 3, ptsFor: 14, ptsAgainst: 18, ptsDiff: -4, rankOrNote: '8위' },
    '조인성': { matches: 4, wins: 1, losses: 3, ptsFor: 13, ptsAgainst: 18, ptsDiff: -5, rankOrNote: '9위' },
  },
};

export interface TournamentPlayerPerformance {
  tourId: string;
  tourName: string;
  date: string;
  format: 'kdk' | 'tournament';
  status: 'in_progress' | 'completed';
  matches: number;
  wins: number;
  losses: number;
  ptsDiff: number;
  winRate: number;
  winRateStr: string;
  rankOrNote: string;
  hasPlayed: boolean;
}

export interface CumulativePlayerStats {
  playerName: string;
  totalTournaments: number;
  totalMatches: number;
  totalWins: number;
  totalLosses: number;
  totalPtsDiff: number;
  winRate: number;
  winRateStr: string;
  historyBreakdown: TournamentPlayerPerformance[];
}

export function calculatePlayerCumulativeStats(
  targetName: string,
  history: TournamentRecord[],
  curTour: TournamentRecord,
  curCourts: CourtMatch[],
  curKdkStandings: Array<{ name: string; matches: number; wins: number; losses: number; ptsDiff: string | number; rank: number; totalPts?: number }>,
  pastArchive: PastTournamentStatsMap
): CumulativePlayerStats {
  let totalMatches = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalPtsDiff = 0;
  let playedTournamentsCount = 0;

  const historyBreakdown: TournamentPlayerPerformance[] = history.map((t) => {
    let m = 0;
    let w = 0;
    let l = 0;
    let diff = 0;
    let note = '';

    if (t.id === curTour.id) {
      const inKdk = curKdkStandings.find((s) => s.name === targetName);
      if (inKdk && inKdk.matches > 0) {
        m = inKdk.matches;
        w = inKdk.wins;
        l = inKdk.losses;
        diff = typeof inKdk.ptsDiff === 'string' ? parseInt(inKdk.ptsDiff, 10) || 0 : inKdk.ptsDiff || 0;
        note = `현재 ${inKdk.rank}위 (${t.status === 'completed' ? '종료' : '진행중'})`;
      } else {
        const myCourts = curCourts.filter(
          (c) =>
            (c.teamA || []).some((p) => p.includes(targetName)) ||
            (c.teamB || []).some((p) => p.includes(targetName))
        );
        const myCompletedCourts = myCourts.filter((c) => c.status === 'completed');
        if (myCompletedCourts.length > 0) {
          m = myCompletedCourts.length;
          myCompletedCourts.forEach((mc) => {
            const inA = (mc.teamA || []).some((p) => p.includes(targetName));
            const myScore = inA ? mc.scoreA : mc.scoreB;
            const oppScore = inA ? mc.scoreB : mc.scoreA;
            if (myScore > oppScore) w++;
            else if (myScore < oppScore) l++;
            diff += myScore - oppScore;
          });
          note = `${w}승 ${l}패 (${t.status === 'completed' ? '종료' : '진행중'})`;
        }
      }
    } else {
      const pastStat = pastArchive[t.id]?.[targetName];
      if (pastStat) {
        m = pastStat.matches;
        w = pastStat.wins;
        l = pastStat.losses;
        diff = pastStat.ptsDiff;
        note = pastStat.rankOrNote;
      }
    }

    const hasPlayed = m > 0;
    if (hasPlayed) {
      playedTournamentsCount++;
      totalMatches += m;
      totalWins += w;
      totalLosses += l;
      totalPtsDiff += diff;
    }

    const tourWinRate = m > 0 ? (w / m) * 100 : 0;
    return {
      tourId: t.id,
      tourName: t.name,
      date: t.date,
      format: t.format,
      status: t.status,
      matches: m,
      wins: w,
      losses: l,
      ptsDiff: diff,
      winRate: Math.round(tourWinRate * 10) / 10,
      winRateStr: tourWinRate.toFixed(1),
      rankOrNote: note || (hasPlayed ? `${w}승 ${l}패` : '미출전'),
      hasPlayed,
    };
  });

  const cumulativeWinRate = totalMatches > 0 ? (totalWins / totalMatches) * 100 : 0;

  return {
    playerName: targetName,
    totalTournaments: playedTournamentsCount,
    totalMatches,
    totalWins,
    totalLosses,
    totalPtsDiff,
    winRate: Math.round(cumulativeWinRate * 10) / 10,
    winRateStr: cumulativeWinRate.toFixed(1),
    historyBreakdown,
  };
}

export default function TennisApp() {
  // ----------------------------------------------------
  // 0. 로그인 / 회원가입 인증 상태
  // ----------------------------------------------------
  const [currentUser, setCurrentUser] = useState<RegisteredPlayer | null>(null);
  const [authHydrated, setAuthHydrated] = useState<boolean>(false);
  const [isSignUp, setIsSignUp] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authMessage, setAuthMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [loginId, setLoginId] = useState<string>('');
  const [loginIdDupStatus, setLoginIdDupStatus] = useState<'idle' | 'checking' | 'available' | 'duplicate'>('idle');
  const [password, setPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [signUpName, setSignUpName] = useState<string>('');
  const [signUpGender, setSignUpGender] = useState<'M' | 'F'>('M');
  const [signUpGrade, setSignUpGrade] = useState<string>('테린이');
  const [signUpBirthDate, setSignUpBirthDate] = useState<string>('');
  const [signUpPhone, setSignUpPhone] = useState<string>('');

  // 메인 네비게이션 탭: 'courts' | 'kdk' | 'tournament' | 'mypage' | 'admin'
  const [activeTab, setActiveTab] = useState<'courts' | 'kdk' | 'tournament' | 'mypage' | 'admin'>('courts');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const isAdmin = role === 'admin';
  const [announcements, setAnnouncements] = useState<TournamentAnnouncement[]>(() =>
    readLocalAnnouncements()
  );
  const [dismissedAnnouncementIds, setDismissedAnnouncementIds] = useState<string[]>(() =>
    readDismissedAnnouncementIds()
  );

  useEffect(() => {
    const syncAnn = () => setAnnouncements(readLocalAnnouncements());
    window.addEventListener(ANNOUNCEMENTS_SYNC_EVENT, syncAnn);
    window.addEventListener('storage', syncAnn);
    window.addEventListener('focus', syncAnn);
    return () => {
      window.removeEventListener(ANNOUNCEMENTS_SYNC_EVENT, syncAnn);
      window.removeEventListener('storage', syncAnn);
      window.removeEventListener('focus', syncAnn);
    };
  }, []);

  const pendingPopupAnnouncement = useMemo(() => {
    if (!currentUser?.id) return null;
    return (
      announcements.find(
        (a) =>
          a.status === 'recruiting' &&
          !a.attendances?.[currentUser.id] &&
          !dismissedAnnouncementIds.includes(a.id)
      ) || null
    );
  }, [announcements, currentUser?.id, dismissedAnnouncementIds]);

  // ----------------------------------------------------
  // 1. 등록된 공식 선수(가입회원 + 승인대기 + 미가입회원/임의선수) 명부 풀 (Supabase public.users 실시간 연동)
  // ----------------------------------------------------
  const [registeredPlayers, setRegisteredPlayers] = useState<RegisteredPlayer[]>([]);

  const safeRegisteredPlayers = useMemo<RegisteredPlayer[]>(
    () =>
      (Array.isArray(registeredPlayers) ? registeredPlayers : []).filter(
        (p): p is RegisteredPlayer => Boolean(p && p.id)
      ),
    [registeredPlayers]
  );
  const pendingApprovalCount = useMemo(
    () => safeRegisteredPlayers.filter((p) => p?.approvalStatus === 'pending').length,
    [safeRegisteredPlayers]
  );
  const approvedPlayers = useMemo(
    () => safeRegisteredPlayers.filter((p) => p?.approvalStatus !== 'pending'),
    [safeRegisteredPlayers]
  );

  // ----------------------------------------------------
  // 2. 대회명 생성 및 진행날짜 자동 생성 / 기록 관리 상태
  // ----------------------------------------------------
  const [tournamentHistory, setTournamentHistory] = useState<TournamentRecord[]>([
    {
      id: 'tour-2',
      name: '2026 썬 테니스 추계 조별 풀리그 & 본선 토너먼트',
      date: '2026-10-25',
      format: 'tournament',
      courtCount: 4,
      status: 'completed',
    },
    {
      id: 'tour-3',
      name: '2026 제2회 썬 클럽 오픈 복식 KDK',
      date: '2026-09-18',
      format: 'kdk',
      courtCount: 3,
      status: 'completed',
    },
  ]);

  // 현재 진행 중인 대회 빈 상태 기준 객체
  const EMPTY_TOURNAMENT: TournamentRecord = {
    id: 'tour-empty',
    name: '개설된 대회가 없습니다',
    date: new Date().toISOString().split('T')[0],
    format: 'kdk',
    courtCount: 0,
    status: 'completed',
  };
  const [currentTournament, setCurrentTournament] = useState<TournamentRecord>(EMPTY_TOURNAMENT);
  const [adminTourFilter, setAdminTourFilter] = useState<'all' | 'in_progress' | 'completed'>('all');

  // 1. 활성 진행 대회 판별 기준 명확화:
  // 현재 선택되어 진행 중인 대회(currentTournament)를 최우선 반영하고, 없으면 전체 목록에서 in_progress 대회 탐색
  const activeTournament = useMemo(() => {
    if (
      currentTournament &&
      currentTournament.id !== 'tour-empty' &&
      currentTournament.status === 'in_progress'
    ) {
      return currentTournament;
    }
    const inProg = (tournamentHistory || []).find((t) => t && t.status === 'in_progress');
    return inProg || null;
  }, [currentTournament, tournamentHistory]);

  // 개설된 대회가 없거나 현재 대회가 빈 상태인지 판별
  const hasNoTournament = Boolean(
    !currentTournament ||
    currentTournament.id === 'tour-empty' ||
    !tournamentHistory ||
    tournamentHistory.length === 0
  );

  // 2. 진행 중 화면은 '새로운 대회가 개설되고 실제 진행(시작) 상태일 때만' 활성화
  const isTournamentInProgress = Boolean(
    activeTournament &&
    currentTournament &&
    currentTournament.id !== 'tour-empty' &&
    currentTournament.status === 'in_progress'
  );

  // 3. 종료된 대회(completed) 잠금 기준: 과거 종료된 대회만 남아 있다고 해서 자동으로 잠금 배너나 코트 카드를 띄우지 않고, 명시적으로 선택했을 때만 잠금 적용
  const isTournamentLocked = Boolean(
    !hasNoTournament &&
    currentTournament &&
    currentTournament.id !== 'tour-empty' &&
    (currentTournament.status === 'completed' || (currentTournament as any)?.status === 'ended' || (currentTournament as any)?.is_ended === true)
  );
  // 선택한 대회 방식(KDK vs 토너먼트)에 연계된 화면만 노출되도록 탭 자동 동기화
  useEffect(() => {
    if (activeTab === 'tournament' && currentTournament?.format === 'kdk') {
      setActiveTab('kdk');
    } else if (activeTab === 'kdk' && currentTournament?.format === 'tournament') {
      setActiveTab('tournament');
    }
  }, [currentTournament?.format, activeTab]);
  const [openAdminTourSection, setOpenAdminTourSection] = useState<boolean>(false);
  const [expandedAdminTourIds, setExpandedAdminTourIds] = useState<Record<string, boolean>>({});

  const toggleExpandAdminTour = (tourId: string) => {
    setExpandedAdminTourIds((prev) => ({ ...prev, [tourId]: !prev[tourId] }));
  };

  const handleUpdateTournamentField = (
    tourId: string,
    field: 'name' | 'date' | 'format' | 'courtCount',
    value: any
  ) => {
    const target = tournamentHistory.find((t) => t.id === tourId);
    if (target && (target.status === 'completed' || (target as any).status === 'ended' || (target as any).is_ended === true)) {
      alert('🔒 종료된 대회의 정보는 데이터 무결성을 위해 수정할 수 없습니다.');
      return;
    }
    setTournamentHistory((prev) => {
      const next = prev.map((t) => (t.id === tourId ? { ...t, [field]: value } : t));
      persistTournamentHistory(next);
      return next;
    });
    if (currentTournament.id === tourId) {
      setCurrentTournament((prev) => ({ ...prev, [field]: value }));
    }
  };

  // 대회 삭제·종료 시 코트·매치·대기·선택 상태 완전 초기화 헬퍼 함수
  const resetAllCourtsAndMatchesState = () => {
    setCourts([]);
    setKdkRounds([]);
    setKdkStandings([]);
    setSelectedCourt(null);
    setGroupCourtMapping({});
    try {
      localStorage.removeItem('sun_tennis_kdk_courts_v3');
      localStorage.removeItem('sun_tennis_kdk_pool_v3');
      localStorage.removeItem('sun_tennis_group_courts');
      window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
    } catch {}
  };

  // 로컬 스토리지에서 저장된 대회 기록 불러오기 (활성 진행 대회 status==='in_progress' 우선 선택, 없으면 빈 상태)
  useEffect(() => {
    try {
      const raw = localStorage.getItem('sun_tennis_tournaments');
      if (raw) {
        const parsed: TournamentRecord[] = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setTournamentHistory(parsed);
          const inProgress = parsed.find((t) => t.status === 'in_progress');
          if (inProgress) {
            setCurrentTournament(inProgress);
          } else {
            setCurrentTournament(EMPTY_TOURNAMENT);
            resetAllCourtsAndMatchesState();
          }
        }
      } else {
        resetAllCourtsAndMatchesState();
      }
    } catch {}
  }, []);

  const persistTournamentHistory = (nextList: TournamentRecord[]) => {
    try {
      localStorage.setItem('sun_tennis_tournaments', JSON.stringify(nextList));
    } catch {}
    if (isAdmin) {
      scheduleCloudPush(true, { tournaments: nextList }, 250);
    }
  };

  // 관리자 전용: 생성된 대회 또는 종료된 대회 개별 삭제
  const handleDeleteTournament = (tourId: string) => {
    if (!isAdmin) return;
    const target = tournamentHistory.find((t) => t.id === tourId);
    if (!target) return;
    const statusLabel = target.status === 'completed' ? '종료된 대회' : '진행 중인 대회';
    if (
      !window.confirm(
        `⚠️ [${target.name}] (${target.date} · ${statusLabel}) 기록을 삭제하시겠습니까?\n\n삭제된 대회는 목록에서 즉시 제거됩니다.`
      )
    ) {
      return;
    }

    const nextList = tournamentHistory.filter((t) => t.id !== tourId);
    setTournamentHistory(nextList);
    persistTournamentHistory(nextList);

    // 활성 진행 중인 대회 탐색
    const remainingActive = nextList.find((t) => t.status === 'in_progress');
    if (currentTournament?.id === tourId || !remainingActive) {
      setCurrentTournament(remainingActive || EMPTY_TOURNAMENT);
      if (!remainingActive) {
        resetAllCourtsAndMatchesState();
      }
    }

    // Supabase DB에서도 해당 대회(tournament_id)의 경기 데이터 정리
    try {
      supabase.from('matches').delete().eq('tournament_id', tourId).then(() => {}).catch(() => {});
    } catch {}

    alert(`🗑️ [${target.name}] 대회가 삭제되었습니다.`);
  };
  // 과거 대회 선수별 성적 아카이브 (총 누적 승률 집계용)
  // ----------------------------------------------------
  const [pastTourStats, setPastTourStats] = useState<PastTournamentStatsMap>(() => {
    try {
      const raw = localStorage.getItem('sun_tennis_past_tour_stats');
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_PAST_TOURNAMENT_STATS, ...parsed };
      }
    } catch {}
    return DEFAULT_PAST_TOURNAMENT_STATS;
  });

  const persistPastTourStats = (stats: PastTournamentStatsMap) => {
    try {
      localStorage.setItem('sun_tennis_past_tour_stats', JSON.stringify(stats));
    } catch {}
    if (isAdmin) {
      scheduleCloudPush(true, { pastTourStats: stats }, 250);
    }
  };

  // 관리자 전용: 대회 상태 전환 (진행중 <-> 종료됨)
  // 관리자 전용: 대회 상태 전환 (진행중 <-> 종료됨)
  const handleToggleTournamentStatus = (tourId: string) => {
    if (!isAdmin) return;
    const target = tournamentHistory.find((t) => t.id === tourId);
    if (!target) return;
    const newStatus = target.status === 'completed' ? 'in_progress' : 'completed';
    const nextList: TournamentRecord[] = tournamentHistory.map((t) =>
      t.id === tourId ? { ...t, status: newStatus } : t
    );
    setTournamentHistory(nextList);
    persistTournamentHistory(nextList);

    // 대회가 종료 상태로 변경될 때, 해당 대회의 현재 선수별 경기 기록을 아카이브로 보존
    if (newStatus === 'completed') {
      setPastTourStats((prev) => {
        const updated = { ...prev };
        if (!updated[tourId]) updated[tourId] = {};
        registeredPlayers.forEach((p) => {
          const inKdk = kdkStandings.find((s) => s.name === p.name);
          if (inKdk && inKdk.matches > 0) {
            updated[tourId][p.name] = {
              matches: inKdk.matches,
              wins: inKdk.wins,
              losses: inKdk.losses,
              ptsFor: inKdk.totalPts || 0,
              ptsAgainst: (inKdk.totalPts || 0) - (typeof inKdk.ptsDiff === 'string' ? parseInt(inKdk.ptsDiff, 10) || 0 : inKdk.ptsDiff || 0),
              ptsDiff: typeof inKdk.ptsDiff === 'string' ? parseInt(inKdk.ptsDiff, 10) || 0 : inKdk.ptsDiff || 0,
              rankOrNote: `${inKdk.rank}위 🏆`,
            };
          }
        });
        persistPastTourStats(updated);
        return updated;
      });
    }

    const remainingActive = nextList.find((t) => t.status === 'in_progress');
    if (newStatus === 'completed') {
      if (!remainingActive) {
        setCurrentTournament(EMPTY_TOURNAMENT);
        resetAllCourtsAndMatchesState();
      } else if (currentTournament?.id === tourId) {
        setCurrentTournament(remainingActive);
      }
    } else {
      if (currentTournament?.id === tourId || currentTournament?.id === 'tour-empty') {
        const updated = nextList.find((t) => t.id === tourId);
        if (updated) setCurrentTournament(updated);
      }
    }
  };

  // 관리자 전용: 종료된 대회 전체 일괄 삭제
  const handleDeleteCompletedTournaments = () => {
    if (!isAdmin) return;
    const completedList = tournamentHistory.filter((t) => t.status === 'completed');
    if (completedList.length === 0) {
      alert('삭제할 종료된 대회가 없습니다.');
      return;
    }
    if (
      !window.confirm(
        `⚠️ 종료된 대회 총 ${completedList.length}건을 모두 일괄 삭제하시겠습니까?\n\n(${completedList.map((t) => t.name).join(', ')})`
      )
    ) {
      return;
    }
    const nextList = tournamentHistory.filter((t) => t.status !== 'completed');
    setTournamentHistory(nextList);
    persistTournamentHistory(nextList);

    const remainingActive = nextList.find((t) => t.status === 'in_progress');
    if (currentTournament?.status === 'completed' || currentTournament?.id === 'tour-empty' || !remainingActive) {
      setCurrentTournament(remainingActive || EMPTY_TOURNAMENT);
      if (!remainingActive) {
        resetAllCourtsAndMatchesState();
      }
    }

    // Supabase DB에서도 삭제된 대회들의 경기 데이터 정리
    try {
      completedList.forEach((cTour) => {
        supabase.from('matches').delete().eq('tournament_id', cTour.id).then(() => {}).catch(() => {});
      });
    } catch {}

    alert(`🗑️ 종료된 대회 ${completedList.length}건이 일괄 삭제되었습니다.`);
  };
  // 타 그룹 대기 경기 자동 연계 토글 (관리자 전용, 기본값: false = 자기 그룹 대기만 사용)
  const [allowCrossGroupNext, setAllowCrossGroupNext] = useState<boolean>(false);
  // 코트별 관리자가 수동으로 가져온 타 그룹 NEXT 대기 경기 오버라이드
  const [manualCrossGroupNext, setManualCrossGroupNext] = useState<
    Record<
      number,
      {
        gameId?: string;
        gameNumber: number;
        courtNumber: number;
        sourceGroup: string;
        isCrossGroup: true;
        teamA: string[];
        teamB: string[];
        teamAWeight?: number;
        teamBWeight?: number;
        skillDiff?: number;
      } | null
    >
  >({});

  const resolveGroupNameForCourt = (cNum: number, map: Record<string, number[]>): string => {
    const matched = Object.entries(map).find(
      ([_, courtList]) => Array.isArray(courtList) && courtList.includes(cNum)
    );
    if (matched) return matched[0];
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    return `${letters[Math.max(0, cNum - 1)] || String.fromCharCode(64 + cNum)}그룹`;
  };

  // 그룹별 사용 코트 매핑 상태 (A그룹 -> [1, 2], B그룹 -> [3] 등)
  // ----------------------------------------------------
  const [groupCourtMapping, setGroupCourtMapping] = useState<Record<string, number[]>>(() => {
    try {
      const raw = localStorage.getItem('sun_tennis_group_courts');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const cleaned: Record<string, number[]> = {};
          Object.entries(parsed).forEach(([k, v]) => {
            if (Array.isArray(v) && v.length > 0) {
              cleaned[k] = v as number[];
            }
          });
          if (Object.keys(cleaned).length > 0) return cleaned;
        }
      }
    } catch {}
    return {};
  });

  const isRemoteSyncingRef = useRef(false);
  const courtsRef = useRef<CourtMatch[]>([]);
  const isAdminRef = useRef(isAdmin);
  isAdminRef.current = isAdmin;

  const saveGroupCourtMapping = (mapping: Record<string, number[]>) => {
    setGroupCourtMapping(mapping);
    try {
      localStorage.setItem('sun_tennis_group_courts', JSON.stringify(mapping));
      window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
    } catch {}
    if (isAdminRef.current && !isRemoteSyncingRef.current) {
      scheduleCloudPush(true, { groupCourtMapping: mapping, liveCourts: courtsRef.current }, 250);
    }
  };

  const applyRemoteSnapshotToAppState = useCallback((snap: ClubCloudSnapshot) => {
    isRemoteSyncingRef.current = true;
    try {
      if (Array.isArray(snap.tournaments)) {
        setTournamentHistory(snap.tournaments);
        const activeInCloud = snap.tournaments.find((t: any) => t.status === 'in_progress');
        setCurrentTournament(activeInCloud || EMPTY_TOURNAMENT);
      }
      if (snap.pastTourStats && typeof snap.pastTourStats === 'object') {
        setPastTourStats({ ...DEFAULT_PAST_TOURNAMENT_STATS, ...snap.pastTourStats });
      }
      if (snap.groupCourtMapping && typeof snap.groupCourtMapping === 'object') {
        setGroupCourtMapping(snap.groupCourtMapping);
      }
      if (Array.isArray(snap.liveCourts) && snap.liveCourts.length > 0) {
        setCourts(snap.liveCourts);
      }
    } finally {
      setTimeout(() => {
        isRemoteSyncingRef.current = false;
      }, 120);
    }
  }, []);

  // PC ↔ 모바일(PWA/브라우저) 실시간 양방향 클라우드 동기화 구독
  useEffect(() => {
    const unsubscribe = subscribeCloudSync(applyRemoteSnapshotToAppState);

    // 하위 컴포넌트(KDK 대진표, 토너먼트 브래킷/코트 배정 등) 로컬 수정 시 관리자 자동 클라우드 푸시
    const handleLocalModuleSync = () => {
      if (isAdminRef.current && !isRemoteSyncingRef.current) {
        scheduleCloudPush(true, { liveCourts: courtsRef.current }, 350);
      }
    };
    window.addEventListener('sun-tennis-kdk-sync', handleLocalModuleSync);
    window.addEventListener('sun-tennis-tournament-bracket-sync', handleLocalModuleSync);

    return () => {
      unsubscribe();
      window.removeEventListener('sun-tennis-kdk-sync', handleLocalModuleSync);
      window.removeEventListener('sun-tennis-tournament-bracket-sync', handleLocalModuleSync);
    };
  }, [applyRemoteSnapshotToAppState]);

  // 로그인 직후 및 탭 전환 시 공유 DB에서 최신 대회·코트·KDK 스냅샷 즉시 재조회 (기기 간 캐시 역전 방지)
  useEffect(() => {
    if (!currentUser?.id) return;
    void forcePullCloudSnapshot(applyRemoteSnapshotToAppState);
  }, [currentUser?.id, activeTab, applyRemoteSnapshotToAppState]);

  // 새 대회 개설 모달 상태 (가입회원/미가입회원 선택 + 임의선수 등록 + 실력균형 자동/수동 배정)
  const [showNewTourModal, setShowNewTourModal] = useState<boolean>(false);
  // 진행중 대회 수정 모달 상태 (선수 추가, 그룹/코트 재조정)
  const [showEditTourModal, setShowEditTourModal] = useState<boolean>(false);
  const [editingTournamentRecord, setEditingTournamentRecord] = useState<TournamentRecord | null>(null);
  // 대회 수정 저장 시 반영 방식 선택 모달 상태 (기존 진행 상태 고정 vs 수정 반영대로 처음부터 재시작)
  const [pendingEditApplyChoice, setPendingEditApplyChoice] = useState<{
    config: TournamentConfig;
    editingRecord: TournamentRecord;
    playingCount: number;
    completedCount: number;
  } | null>(null);
  // 전체 게임현황 및 KDK 기록표 전용 공용 모달 상태 (회원/관리자 공용)
  const [showKdkOverallBoard, setShowKdkOverallBoard] = useState<boolean>(false);
  // 코트 경기종료 실수 방지 확인 모달 상태
  const [pendingFinishCourt, setPendingFinishCourt] = useState<{
    court: CourtMatch;
    groupLabel: string;
    gameNum: number;
  } | null>(null);
  // 경기중 선수 기권 선택(확인) 모달 상태 (기존 득점 유지 + 상대편 자동 6점 승리)
  const [pendingWithdrawConfirm, setPendingWithdrawConfirm] = useState<{
    courtNum: number;
    kdkCourtNum: number;
    playerId: string;
    playerName: string;
    playerGrade?: string;
    court: CourtMatch;
    withdrawnSide: 'A' | 'B';
    nextScoreA: number;
    nextScoreB: number;
  } | null>(null);

  // 기권 선수가 포함된 경기의 처리 선택 모달 (몰수패 6:0 vs 대타 투입 · 진행중/NEXT 대기 공용)
  const [withdrawnMatchModal, setWithdrawnMatchModal] = useState<{
    court: CourtMatch;
    withdrawnSide: 'A' | 'B';
    slotIdx: number;
    withdrawnPlayerName: string;
    selectedSubPlayerId: string;
    targetType?: 'active' | 'next';
    targetKdkCourtNumber?: number;
    targetKdkGameId?: string;
    targetGameNumber?: number;
  } | null>(null);

  const handleForfeitWithdrawnCourtMatch = (court: CourtMatch, withdrawnSide: 'A' | 'B') => {
    if (!isAdmin || isTournamentLocked) return;
    const updatedCourt: CourtMatch = {
      ...court,
      scoreA: withdrawnSide === 'A' ? 0 : 6,
      scoreB: withdrawnSide === 'B' ? 0 : 6,
    };
    setCourts((prev) => prev.map((c) => (c.id === court.id ? updatedCourt : c)));
    handleFinishCourtMatch(updatedCourt, true);
  };

  // NEXT 대기 경기에 포함된 기권 선수의 경기를 즉시 몰수패(상대 6:0)로 종료·집계하고 다음 대기로 넘김
  const handleForfeitWaitingKdkGame = (
    kdkCourtNumber: number,
    gameId: string | undefined,
    withdrawnPlayerName: string,
    withdrawnSide: 'A' | 'B'
  ) => {
    if (!isAdmin || isTournamentLocked) return;
    try {
      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (!rawKdk) return;
      const parsed = JSON.parse(rawKdk);
      if (!Array.isArray(parsed)) return;

      const cleanWithdrawn = withdrawnPlayerName.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
      let forfeitedGame: any = null;

      const updatedKdk = parsed.map((kc: any) => {
        if (kc.courtNumber !== kdkCourtNumber) return kc;
        let matched = false;
        const nextGames = (kc.games || []).map((g: any) => {
          if (matched || g.completed) return g;
          const isIdMatch = Boolean(gameId && g.id === gameId);
          const isPlayerMatch =
            !gameId &&
            [...(g.teamA || []), ...(g.teamB || [])].some(
              (mp: any) =>
                mp?.name &&
                (mp.name.includes(withdrawnPlayerName) ||
                  (cleanWithdrawn && mp.name.includes(cleanWithdrawn)))
            );
          if (isIdMatch || isPlayerMatch) {
            matched = true;
            forfeitedGame = {
              ...g,
              scoreA: withdrawnSide === 'A' ? 0 : 6,
              scoreB: withdrawnSide === 'B' ? 0 : 6,
              completed: true,
              isForfeit: true,
            };
            return forfeitedGame;
          }
          return g;
        });
        const allDone = nextGames.length >= 2 && nextGames.every((g: any) => g.completed);
        return { ...kc, games: nextGames, isFinished: allDone };
      });

      if (forfeitedGame) {
        localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(updatedKdk));
        window.dispatchEvent(new Event('sun-tennis-kdk-sync'));
      }
    } catch {}
  };

  const handleApplySubstituteToCourt = () => {
    if (!isAdmin || isTournamentLocked || !withdrawnMatchModal || !withdrawnMatchModal.selectedSubPlayerId) return;
    const {
      court,
      withdrawnSide,
      slotIdx,
      withdrawnPlayerName,
      selectedSubPlayerId,
      targetType,
      targetKdkCourtNumber,
      targetKdkGameId,
    } = withdrawnMatchModal;
    const subPlayer = approvedPlayers.find((p) => p.id === selectedSubPlayerId);
    if (!subPlayer) return;

    const subAge = resolvePlayerAge(subPlayer, 40);
    const subGrade = subPlayer.grade === '고령자부' ? '시니어' : subPlayer.grade || '은배';
    const subFormattedLabel = `${subPlayer.name} (${subGrade})`;

    // 1) 진행중 코트 경기인 경우 라이브 코트 카드(courts)의 해당 슬롯을 대타 선수로 교체
    if (targetType !== 'next') {
      setCourts((prev) =>
        prev.map((c) => {
          if (c.id !== court.id) return c;
          const nextA = [...c.teamA];
          const nextB = [...c.teamB];
          if (withdrawnSide === 'A') nextA[slotIdx] = subFormattedLabel;
          else nextB[slotIdx] = subFormattedLabel;
          return { ...c, teamA: nextA, teamB: nextB };
        })
      );
    }

    // 2) KDK 스토리지(sun_tennis_kdk_courts_v3)의 대상 미완료 경기 슬롯에도 대타 선수 동기화
    try {
      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (rawKdk) {
        const parsed = JSON.parse(rawKdk);
        if (Array.isArray(parsed)) {
          const cleanWithdrawn = withdrawnPlayerName.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
          const subObj = {
            id: subPlayer.id,
            name: subPlayer.name,
            grade: subGrade,
            age: subAge,
            birthDate: subPlayer.birthDate,
            experienceYears: subPlayer.experienceYears,
            isSubstitute: true,
          };
          const lookupCourtNum = targetKdkCourtNumber ?? court.courtNumber;
          const updatedKdk = parsed.map((kc: any) => {
            if (kc.courtNumber !== lookupCourtNum) return kc;
            const targetGame = (kc.games || []).find((g: any) => {
              if (g.completed) return false;
              if (targetKdkGameId) return g.id === targetKdkGameId;
              return [...(g.teamA || []), ...(g.teamB || [])].some(
                (mp: any) =>
                  mp?.name &&
                  (mp.name.includes(withdrawnPlayerName) ||
                    (cleanWithdrawn && mp.name.includes(cleanWithdrawn)))
              );
            });
            if (!targetGame) return kc;
            const nextGames = (kc.games || []).map((g: any) => {
              if (g.id !== targetGame.id) return g;
              const swapArr = (arr: any[]) =>
                arr.map((mp: any) =>
                  mp?.name &&
                  (mp.name.includes(withdrawnPlayerName) ||
                    (cleanWithdrawn && mp.name.includes(cleanWithdrawn)))
                    ? subObj
                    : mp
                );
              return { ...g, teamA: swapArr(g.teamA || []), teamB: swapArr(g.teamB || []) };
            });
            return { ...kc, games: nextGames };
          });
          localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(updatedKdk));
          window.dispatchEvent(new Event('sun-tennis-kdk-sync'));
        }
      }
    } catch {}

    setWithdrawnMatchModal(null);
  };

  useEffect(() => {
    if (!pendingFinishCourt && !pendingWithdrawConfirm && !withdrawnMatchModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingFinishCourt(null);
        setPendingWithdrawConfirm(null);
        setWithdrawnMatchModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingFinishCourt, pendingWithdrawConfirm, withdrawnMatchModal]);
  const [newTourName, setNewTourName] = useState<string>('');
  const [newTourDate, setNewTourDate] = useState<string>(() => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  });
  const [newTourFormat, setNewTourFormat] = useState<'kdk' | 'tournament'>('kdk');
  const [newTourCourts, setNewTourCourts] = useState<number>(3);
  const [newTourAssignMode, setNewTourAssignMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [newTourSelectedPlayerIds, setNewTourSelectedPlayerIds] = useState<string[]>([
    'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11', 'p12',
  ]);
  const [newTourCustomName, setNewTourCustomName] = useState<string>('');
  const [newTourCustomGrade, setNewTourCustomGrade] = useState<string>('은배');

  // 새 대회 개설 모달 내 참여선수 선택 토글
  const toggleNewTourPlayer = (id: string) => {
    setNewTourSelectedPlayerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // 새 대회 개설 모달 내 미가입/임의 선수 이름 등록
  const handleAddNewTourCustomPlayer = () => {
    const raw = newTourCustomName.trim();
    if (!raw) {
      alert('등록할 미가입 회원 또는 임의 선수의 이름을 입력해 주세요.');
      return;
    }
    const names = raw
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n.length > 0);

    const addedPlayers: RegisteredPlayer[] = names.map((name, idx) => ({
      id: `guest_modal_${Date.now()}_${idx}`,
      name,
      grade: newTourCustomGrade,
      gender: 'M',
      role: 'member',
      isGuest: true,
    }));

    setRegisteredPlayers((prev) => [...prev, ...addedPlayers]);
    setNewTourSelectedPlayerIds((prev) => [...prev, ...addedPlayers.map((p) => p.id)]);
    setNewTourCustomName('');
  };

  // 새 대회 개설 처리 (참여선수 선택/임의선수 포함 + KDK 경기실력차 최소화 자동/수동 배정 연동)
  const handleCreateTournament = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newTourName.trim()) {
      alert('대회명을 입력해 주세요.');
      return;
    }

    const selectedPool = registeredPlayers.filter((p) =>
      newTourSelectedPlayerIds.includes(p.id)
    );
    if (selectedPool.length < 4) {
      alert('경기를 진행하려면 최소 4명 이상의 참여선수(가입회원/미가입회원/임의선수)를 선택해 주세요.');
      return;
    }

    const autoDate = newTourDate.trim() || new Date().toISOString().split('T')[0];

    const newTour: TournamentRecord = {
      id: `tour-${Date.now()}`,
      name: newTourName.trim(),
      date: autoDate,
      format: newTourFormat,
      courtCount: newTourCourts,
      status: 'in_progress',
    };

    setTournamentHistory((prev) => {
      const next = [newTour, ...prev];
      persistTournamentHistory(next);
      return next;
    });
    setCurrentTournament(newTour);
    setParticipantsInput(selectedPool.map((p) => p.name).join(', '));

    if (newTourAssignMode === 'AUTO') {
      // KDK 경기 실력 차이 최소화(Skill Gap Zero) 밸런싱 엔진으로 자동 배정
      const schedule = generateKDKSchedule(selectedPool, newTourCourts, 3);
      const r1Matches = schedule[0]?.matches || [];

      const generatedCourts: CourtMatch[] = [];
      for (let i = 1; i <= newTourCourts; i++) {
        const m = r1Matches[(i - 1) % Math.max(1, r1Matches.length)];
        if (m) {
          generatedCourts.push({
            id: i,
            courtNumber: i,
            status: 'playing',
            teamA: [
              `${m.teamA[0].name} (${m.teamA[0].grade}${(m.teamA[0] as any).isGuest ? '·미가입' : ''})`,
              `${m.teamA[1].name} (${m.teamA[1].grade}${(m.teamA[1] as any).isGuest ? '·미가입' : ''})`,
            ],
            teamB: [
              `${m.teamB[0].name} (${m.teamB[0].grade}${(m.teamB[0] as any).isGuest ? '·미가입' : ''})`,
              `${m.teamB[1].name} (${m.teamB[1].grade}${(m.teamB[1] as any).isGuest ? '·미가입' : ''})`,
            ],
            teamAWeight: m.teamAWeight,
            teamBWeight: m.teamBWeight,
            skillDiff: m.skillDiff,
            scoreA: 0,
            scoreB: 0,
          });
        }
      }
      if (generatedCourts.length > 0) {
        setCourts(generatedCourts);
      }

      // KDK 라운드 및 개인 순위표 자동 업데이트
      const newKdkRounds = schedule.map((r) => ({
        round: r.round,
        name: `제 ${r.round} 라운드 (실력균형 자동배정)`,
        matches: r.matches.map((m, mIdx) => ({
          id: `kdk_${Date.now()}_r${r.round}_${mIdx}`,
          court: m.courtNumber,
          teamA: [`${m.teamA[0].name} (${m.teamA[0].grade})`, `${m.teamA[1].name} (${m.teamA[1].grade})`],
          teamB: [`${m.teamB[0].name} (${m.teamB[0].grade})`, `${m.teamB[1].name} (${m.teamB[1].grade})`],
          teamAWeight: m.teamAWeight,
          teamBWeight: m.teamBWeight,
          skillDiff: m.skillDiff,
          scoreA: 0,
          scoreB: 0,
          completed: false,
        })),
      }));
      setKdkRounds(newKdkRounds);
      setKdkStandings(
        selectedPool.map((p, idx) => ({
          rank: idx + 1,
          name: p.name,
          grade: p.grade,
          matches: 0,
          wins: 0,
          losses: 0,
          ptsDiff: '0',
          totalPts: 0,
        }))
      );

      setShowNewTourModal(false);
      setNewTourName('');
      setActiveTab(newTourFormat === 'kdk' ? 'kdk' : 'courts');

      alert(
        `🎉 [${newTour.name}] 대회가 성공적으로 개설되었습니다!\n` +
        `👥 참여 선수: 총 ${selectedPool.length}명 (가입회원 + 미가입/임의선수)\n` +
        `⚖️ 배정 방식: 경기 실력 차이 최소화(Skill Gap 0) 자동 배정\n` +
        `🏟️ 총 ${newTourCourts}개 코트 및 대진표에 즉시 자동 연동되었습니다!`
      );
    } else {
      // 수동 배정 선택 시
      const generated: CourtMatch[] = [];
      for (let i = 1; i <= newTourCourts; i++) {
        generated.push({
          id: i,
          courtNumber: i,
          status: 'waiting',
          teamA: ['선수 수동 배정 필요', '선수 수동 배정 필요'],
          teamB: ['선수 수동 배정 필요', '선수 수동 배정 필요'],
          scoreA: 0,
          scoreB: 0,
        });
      }
      setCourts(generated);
      setShowNewTourModal(false);
      setNewTourName('');
      setActiveTab('courts');
      if (generated[0]) {
        openCourtPlayerEditModal(generated[0]);
      }
      alert(
        `🖐️ [${newTour.name}] 대회가 수동 배정 모드로 개설되었습니다!\n코트별 출전 선수를 직접 선택하여 배치해 주세요.`
      );
    }
  };

  // ----------------------------------------------------
  // 3. 관리자 코트 동적 생성 및 넘버 관리 상태 (진행 중인 대회가 없으면 기본 빈 상태 [])
  // ----------------------------------------------------
  const [courts, setCourts] = useState<CourtMatch[]>([]);
  courtsRef.current = courts;

  // 관리자 코트 현황(스코어, 진행/대기, 타 그룹 대기 반영, 경기 종료) 변경 시 자동 클라우드 동기화
  const hasMountedCourtsSyncRef = useRef(false);
  useEffect(() => {
    if (!hasMountedCourtsSyncRef.current) {
      hasMountedCourtsSyncRef.current = true;
      return;
    }
    if (isAdmin && !isRemoteSyncingRef.current) {
      scheduleCloudPush(true, { liveCourts: courts }, 350);
    }
  }, [courts, isAdmin]);
  // KDK 스토리지 변경 시 NEXT 미리보기 및 코트 상태 실시간 재계산을 위한 동기화 트리거 상태
  const [kdkStorageVersion, setKdkStorageVersion] = useState<number>(0);

  // [이관] 코트 현황 탭 내 그룹별 선수 상태 관리 패널 상태 (기본 접힘)
  const [showCourtsPlayerStatusPanel, setShowCourtsPlayerStatusPanel] = useState<boolean>(false);
  const [selectedStatusCourtNum, setSelectedStatusCourtNum] = useState<number>(1);

  // [이관] 그룹/코트 내 선수 휴식/복귀 토글 (sun_tennis_kdk_courts_v3 실시간 동기화)
  const handleToggleCourtPlayerResting = (courtNum: number, playerId: string) => {
    try {
      const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const updated = parsed.map((kc: any) => {
        if (kc.courtNumber !== courtNum) return kc;
        return {
          ...kc,
          players: (kc.players || []).map((p: any) =>
            p.id === playerId ? { ...p, isResting: !p.isResting } : p
          ),
        };
      });
      localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
      setKdkStorageVersion((v) => v + 1);
    } catch {}
  };

  // [이관] 그룹/코트 내 선수 기권/복귀 토글 (sun_tennis_kdk_courts_v3 실시간 동기화)
  const handleToggleCourtPlayerWithdrawn = (courtNum: number, playerId: string) => {
    try {
      const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const updated = parsed.map((kc: any) => {
        if (kc.courtNumber !== courtNum) return kc;
        return {
          ...kc,
          players: (kc.players || []).map((p: any) =>
            p.id === playerId
              ? { ...p, isWithdrawn: !p.isWithdrawn, isResting: false }
              : p
          ),
        };
      });
      localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
      setKdkStorageVersion((v) => v + 1);
    } catch {}
  };

  useEffect(() => {
    const handleKdkSync = () => {
      setKdkStorageVersion((v) => v + 1);
      // KDK 스코어 보드(KdkCourtOperations)에서 점수 수정·종료 시 코트현황(courts)에도 실시간 반영
      try {
        const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        setCourts((prevCourts) => {
          let changed = false;
          const nextCourts = prevCourts.map((c) => {
            if (c.status !== 'playing') return c;
            const sourceNum = c.sourceCourtNumber || c.courtNumber;
            const kc = parsed.find((k: any) => k.courtNumber === sourceNum);
            if (!kc || !Array.isArray(kc.games)) return c;
            const targetGame =
              c.activeGameNumber != null
                ? kc.games.find((g: any) => g.gameNumber === c.activeGameNumber)
                : kc.games.find((g: any) => !g.completed && g.playingOnCourtNumber === c.courtNumber) ||
                  kc.games.find((g: any) => !g.completed);
            if (!targetGame) return c;
            if (targetGame.completed) {
              changed = true;
              return {
                ...c,
                status: 'waiting' as const,
                teamA: ['선수 배정 필요', '선수 배정 필요'],
                teamB: ['선수 배정 필요', '선수 배정 필요'],
                scoreA: 0,
                scoreB: 0,
                activeGroupName: undefined,
                sourceCourtNumber: undefined,
                activeGameNumber: undefined,
              };
            }
            const nextA = Number(targetGame.scoreA) || 0;
            const nextB = Number(targetGame.scoreB) || 0;
            if (c.scoreA !== nextA || c.scoreB !== nextB) {
              changed = true;
              return {
                ...c,
                scoreA: nextA,
                scoreB: nextB,
              };
            }
            return c;
          });
          return changed ? nextCourts : prevCourts;
        });
      } catch {}
    };
    window.addEventListener('sun-tennis-kdk-sync', handleKdkSync);
    window.addEventListener('storage', handleKdkSync);

    // 초기 마운트 시 실제 진행 중인 대회(status === 'in_progress')가 있을 때만 코트 데이터 동기화
    try {
      const tourRaw = localStorage.getItem('sun_tennis_tournaments');
      let hasActiveTour = false;
      if (tourRaw) {
        const parsedTours = JSON.parse(tourRaw);
        if (Array.isArray(parsedTours)) {
          hasActiveTour = parsedTours.some((t: any) => t && t.status === 'in_progress');
        }
      }

      if (!hasActiveTour) {
        setCourts([]);
        localStorage.removeItem('sun_tennis_kdk_courts_v3');
        localStorage.removeItem('sun_tennis_kdk_pool_v3');
        return;
      }

      const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const syncedCourts: CourtMatch[] = parsed.map((kc: any, idx: number) => {
            // 미완료 대기/진행 경기가 없으면 빈 코트(대기) + 0:0으로 초기화 (이전 완료 경기 점수 잔류 방지)
            const firstActive = (kc.games || []).find((g: any) => !g.completed);
            if (firstActive && firstActive.teamA?.[0] && firstActive.teamB?.[0]) {
              return {
                id: idx + 1,
                courtNumber: kc.courtNumber || idx + 1,
                status: (firstActive.completed ? 'completed' : 'playing') as any,
                teamA: [
                  `${firstActive.teamA[0]?.name} (${firstActive.teamA[0]?.grade || '은배'})`,
                  `${firstActive.teamA[1]?.name} (${firstActive.teamA[1]?.grade || '은배'})`,
                ],
                teamB: [
                  `${firstActive.teamB[0]?.name} (${firstActive.teamB[0]?.grade || '은배'})`,
                  `${firstActive.teamB[1]?.name} (${firstActive.teamB[1]?.grade || '은배'})`,
                ],
                teamAWeight: firstActive.teamAWeight,
                teamBWeight: firstActive.teamBWeight,
                skillDiff: firstActive.skillDiff,
                scoreA: firstActive.scoreA || 0,
                scoreB: firstActive.scoreB || 0,
              };
            }
            // 아직 경기가 없는 코트(예: 3번 코트 등 추가 코트)도 누락 없이 대기 코트 카드로 유지
            return {
              id: idx + 1,
              courtNumber: kc.courtNumber || idx + 1,
              status: 'waiting' as const,
              teamA: ['선수 배정 필요', '선수 배정 필요'],
              teamB: ['선수 배정 필요', '선수 배정 필요'],
              scoreA: 0,
              scoreB: 0,
            };
          });

          // 설정된 대회 courtCount보다 적으면 대기 코트로 보완하여 3코트 이상 누락 방지
          const targetCourtCount = Math.max(syncedCourts.length, currentTournament?.courtCount || 0);
          while (syncedCourts.length < targetCourtCount) {
            const nextNum =
              syncedCourts.length > 0
                ? Math.max(...syncedCourts.map((c) => c.courtNumber)) + 1
                : 1;
            syncedCourts.push({
              id: Date.now() + nextNum,
              courtNumber: nextNum,
              status: 'waiting',
              teamA: ['선수 배정 필요', '선수 배정 필요'],
              teamB: ['선수 배정 필요', '선수 배정 필요'],
              scoreA: 0,
              scoreB: 0,
            });
          }

          if (syncedCourts.length > 0) {
            setCourts(syncedCourts);
          }
        }
      }
    } catch {}

    return () => {
      window.removeEventListener('sun-tennis-kdk-sync', handleKdkSync);
      window.removeEventListener('storage', handleKdkSync);
    };
  }, []);

  // KDK_V2025 순서표 기준 다음 게임 탐색 헬퍼:
  // 1) status !== 'completed' (미완료 게임)
  // 2) 현재 어떤 코트에서도 LIVE 진행 중(status === 'playing')으로 사용 중인 선수들이 아닌 경기
  // 3) 관리자가 지정한 그룹별 사용 코트 매핑(groupCourtMapping) 확인:
  //    - 해당 코트(courtNum)가 속한 그룹의 미완료 경기를 우선 매칭
  //    - 비어 있는 코트(waiting 또는 방금 종료된 코트) 위주로 우선 투입 (낮은 코트 번호 우선 1 -> 2 -> 3)
  const getNextWaitingMatchForCourt = (courtNum: number) => {
    try {
      // 0순위: 관리자가 수동으로 가져온 타 그룹 대기 경기가 있으면 최우선 표시
      const manualOverride = manualCrossGroupNext[courtNum];
      if (manualOverride) {
        return manualOverride;
      }

      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (!rawKdk) return null;
      const parsedKdk = JSON.parse(rawKdk);
      if (!Array.isArray(parsedKdk)) return null;

      // 그룹 매핑 조회
      let activeGroupCourtMap: Record<string, number[]> = groupCourtMapping;
      try {
        const rawGroupMap = localStorage.getItem('sun_tennis_group_courts');
        if (rawGroupMap) activeGroupCourtMap = JSON.parse(rawGroupMap);
      } catch {}

      // 현재 모든 코트에서 LIVE(playing) 상태인 경기에서 뛰고 있는 선수 이름 및 진행 중인 게임 키 수집
      const busyPlayerNames = new Set<string>();
      const activeSourceGameKeys = new Set<string>();
      courts.forEach((c) => {
        if (c.status === 'playing') {
          const srcC = c.sourceCourtNumber || c.courtNumber;
          if (c.activeGameNumber) {
            activeSourceGameKeys.add(`${srcC}:${c.activeGameNumber}`);
          }
          (c.teamA || []).forEach((pStr) => {
            const clean = pStr.split('(')[0].trim();
            if (clean && clean !== '선수 배정 필요') busyPlayerNames.add(clean);
          });
          (c.teamB || []).forEach((pStr) => {
            const clean = pStr.split('(')[0].trim();
            if (clean && clean !== '선수 배정 필요') busyPlayerNames.add(clean);
          });
        }
      });

      // 0.5순위: 빈 코트에 타 그룹 경기가 투입되어 진행 중이고 '타 그룹 대기 자동 연계'가 켜져 있으면,
      // 해당 타 그룹(sourceCourtNumber)의 남은 대기 경기를 NEXT 대기에 우선 연속 연결
      const liveCurCourt = courts.find((c) => c.courtNumber === courtNum);
      if (
        allowCrossGroupNext &&
        liveCurCourt?.sourceCourtNumber &&
        liveCurCourt.sourceCourtNumber !== courtNum
      ) {
        const sourceKdk = parsedKdk.find((c: any) => c.courtNumber === liveCurCourt.sourceCourtNumber);
        if (sourceKdk && Array.isArray(sourceKdk.games)) {
          const curCourtPlayerNames = new Set(
            [...(liveCurCourt.teamA || []), ...(liveCurCourt.teamB || [])].map((s) => s.split('(')[0].trim())
          );
          const otherBusyNames = new Set<string>();
          courts.forEach((c) => {
            if (c.courtNumber !== courtNum && c.status === 'playing') {
              [...(c.teamA || []), ...(c.teamB || [])].forEach((pStr) => {
                const clean = pStr.split('(')[0].trim();
                if (clean && clean !== '선수 배정 필요') otherBusyNames.add(clean);
              });
            }
          });
          const remainingSourceGames = sourceKdk.games
            .filter(
              (g: any) =>
                !g.completed &&
                g.gameNumber !== liveCurCourt.activeGameNumber &&
                Array.isArray(g.teamA) &&
                Array.isArray(g.teamB)
            )
            .sort((a: any, b: any) => (a.gameNumber || 0) - (b.gameNumber || 0));

          for (const g of remainingSourceGames) {
            const names = [g.teamA[0]?.name, g.teamA[1]?.name, g.teamB[0]?.name, g.teamB[1]?.name].filter(Boolean);
            if (new Set(names).size === 4 && !names.some((n) => otherBusyNames.has(n))) {
              // 현재 이 코트에서 뛰고 있는 경기와 완전히 동일한 조합이면 건너뜀
              const isSameAsCurrent = names.every((n) => curCourtPlayerNames.has(n));
              if (isSameAsCurrent) continue;
              return {
                gameNumber: g.gameNumber,
                courtNumber: sourceKdk.courtNumber,
                sourceGroup:
                  liveCurCourt.activeGroupName ||
                  sourceKdk.groupName ||
                  resolveGroupNameForCourt(sourceKdk.courtNumber, activeGroupCourtMap),
                isCrossGroup: true,
                teamA: [
                  `${g.teamA[0]?.name || ''} (${g.teamA[0]?.grade === '고령자부' ? '시니어' : g.teamA[0]?.grade || '은배'})`,
                  `${g.teamA[1]?.name || ''} (${g.teamA[1]?.grade === '고령자부' ? '시니어' : g.teamA[1]?.grade || '은배'})`,
                ],
                teamB: [
                  `${g.teamB[0]?.name || ''} (${g.teamB[0]?.grade === '고령자부' ? '시니어' : g.teamB[0]?.grade || '은배'})`,
                  `${g.teamB[1]?.name || ''} (${g.teamB[1]?.grade === '고령자부' ? '시니어' : g.teamB[1]?.grade || '은배'})`,
                ],
                teamAWeight: g.teamAWeight,
                teamBWeight: g.teamBWeight,
                skillDiff: g.skillDiff,
              };
            }
          }
        }
      }

      // 1순위: 해당 코트의 KDK_V2025 순서표 확인
      const thisCourtKdk = parsedKdk.find((c: any) => c.courtNumber === courtNum);
      if (thisCourtKdk && Array.isArray(thisCourtKdk.games)) {
        // 미완료 게임들을 수집하고, 휴식중인 선수가 포함된 게임은 뒤로 정렬
        const restingPlayerIdSet = new Set<string>();
        if (Array.isArray(thisCourtKdk.players)) {
          thisCourtKdk.players.forEach((p: any) => {
            if (p.isResting) restingPlayerIdSet.add(p.id);
          });
        }

        const uncompleted = thisCourtKdk.games
          .filter(
            (g: any) =>
              !g.completed &&
              Array.isArray(g.teamA) &&
              Array.isArray(g.teamB) &&
              !activeSourceGameKeys.has(`${courtNum}:${g.gameNumber}`)
          )
          .sort((a: any, b: any) => {
            const aHasResting = [...a.teamA, ...a.teamB].some((p: any) => restingPlayerIdSet.has(p.id) || p.isResting);
            const bHasResting = [...b.teamA, ...b.teamB].some((p: any) => restingPlayerIdSet.has(p.id) || p.isResting);
            const aIsDef = Boolean(a.isDeferred);
            const bIsDef = Boolean(b.isDeferred);
            if (aIsDef && !bIsDef) return 1;
            if (!aIsDef && bIsDef) return -1;
            if (aHasResting && !bHasResting) return 1;
            if (!aHasResting && bHasResting) return -1;
            return (a.gameNumber || 0) - (b.gameNumber || 0);
          });

        const curCourt = courts.find((c) => c.courtNumber === courtNum);
        let candidateGames = uncompleted;
        if (curCourt && curCourt.status === 'playing' && uncompleted.length > 0) {
          const first = uncompleted[0];
          const firstA0 = first.teamA[0]?.name || '';
          const isSameLiveMatch = (curCourt.teamA || []).some((n) => n.includes(firstA0));
          if (isSameLiveMatch) {
            candidateGames = uncompleted.slice(1);
          }
        }

        // 후보 게임 중 동일 코트 내 양 팀 동일 선수 중복 배정 방지 확인
        // 1차: 타 코트 진행 중 선수와 겹치지 않는 대기 경기 우선 반환
        // 2차: 8인 그룹이 2개 코트에서 병렬 진행 중이라 모든 잔여 경기가 타 코트 선수와 겹치더라도,
        //      미완료 대기 경기가 남아 있으면 '남은 대기 경기가 없습니다'로 오표시하지 않고 다음 대기 경기를 반환
        let fallbackNextGame: any = null;
        for (const g of candidateGames) {
          const a0 = g.teamA[0]?.name || '';
          const a1 = g.teamA[1]?.name || '';
          const b0 = g.teamB[0]?.name || '';
          const b1 = g.teamB[1]?.name || '';
          const names = [a0, a1, b0, b1].filter(Boolean);
          const uniqueNames = new Set(names);
          if (uniqueNames.size === 4) {
            if (!fallbackNextGame) fallbackNextGame = g;
            const isPlayingOnOtherCourt = names.some((n) => {
              const curCourtNames = new Set(
                [...(curCourt?.teamA || []), ...(curCourt?.teamB || [])].map((s) => s.split('(')[0].trim())
              );
              return busyPlayerNames.has(n) && !curCourtNames.has(n);
            });
            if (isPlayingOnOtherCourt) continue;

            return {
              gameNumber: g.gameNumber,
              courtNumber: courtNum,
              teamA: [
                `${g.teamA[0]?.name || ''} (${g.teamA[0]?.grade === '고령자부' ? '시니어' : g.teamA[0]?.grade || '은배'})`,
                `${g.teamA[1]?.name || ''} (${g.teamA[1]?.grade === '고령자부' ? '시니어' : g.teamA[1]?.grade || '은배'})`,
              ],
              teamB: [
                `${g.teamB[0]?.name || ''} (${g.teamB[0]?.grade === '고령자부' ? '시니어' : g.teamB[0]?.grade || '은배'})`,
                `${g.teamB[1]?.name || ''} (${g.teamB[1]?.grade === '고령자부' ? '시니어' : g.teamB[1]?.grade || '은배'})`,
              ],
              teamAWeight: g.teamAWeight,
              teamBWeight: g.teamBWeight,
              skillDiff: g.skillDiff,
            };
          }
        }

        if (fallbackNextGame) {
          const g = fallbackNextGame;
          return {
            gameNumber: g.gameNumber,
            courtNumber: courtNum,
            teamA: [
              `${g.teamA[0]?.name || ''} (${g.teamA[0]?.grade === '고령자부' ? '시니어' : g.teamA[0]?.grade || '은배'})`,
              `${g.teamA[1]?.name || ''} (${g.teamA[1]?.grade === '고령자부' ? '시니어' : g.teamA[1]?.grade || '은배'})`,
            ],
            teamB: [
              `${g.teamB[0]?.name || ''} (${g.teamB[0]?.grade === '고령자부' ? '시니어' : g.teamB[0]?.grade || '은배'})`,
              `${g.teamB[1]?.name || ''} (${g.teamB[1]?.grade === '고령자부' ? '시니어' : g.teamB[1]?.grade || '은배'})`,
            ],
            teamAWeight: g.teamAWeight,
            teamBWeight: g.teamBWeight,
            skillDiff: g.skillDiff,
          };
        }
      }

      // 2순위: 타 그룹 대기 자동 연계가 켜져 있을 때만 다른 그룹/코트의 대기 경기 탐색
      if (!allowCrossGroupNext) {
        return null;
      }

      const matchingGroups = Object.entries(activeGroupCourtMap)
        .filter(([_, courtList]) => Array.isArray(courtList) && courtList.includes(courtNum))
        .map(([gName]) => gName);

      // 전체 코트 통합 큐 수집
      const allUncompleted: any[] = [];
      parsedKdk.forEach((kc: any) => {
        if (Array.isArray(kc.games)) {
          const restingPlayerIdSet = new Set<string>();
          if (Array.isArray(kc.players)) {
            kc.players.forEach((p: any) => {
              if (p.isResting) restingPlayerIdSet.add(p.id);
            });
          }

          kc.games.forEach((g: any) => {
            if (!g.completed && Array.isArray(g.teamA) && Array.isArray(g.teamB)) {
              allUncompleted.push({
                ...g,
                parentCourtNumber: kc.courtNumber,
                hasResting: [...g.teamA, ...g.teamB].some((p: any) => restingPlayerIdSet.has(p.id) || p.isResting),
              });
            }
          });
        }
      });

      // 그룹 매칭 및 휴식 상태를 고려하여 정렬 (휴식중인 선수가 포함된 경기는 뒤로 이동)
      allUncompleted.sort((a, b) => {
        const aIsDef = Boolean(a.isDeferred);
        const bIsDef = Boolean(b.isDeferred);
        if (aIsDef && !bIsDef) return 1;
        if (!aIsDef && bIsDef) return -1;

        if (a.hasResting && !b.hasResting) return 1;
        if (!a.hasResting && b.hasResting) return -1;

        const aRoundName = a.roundName || a.id || '';
        const bRoundName = b.roundName || b.id || '';
        const aMatchesGroup = matchingGroups.some((g) => aRoundName.includes(g));
        const bMatchesGroup = matchingGroups.some((g) => bRoundName.includes(g));
        if (aMatchesGroup && !bMatchesGroup) return -1;
        if (!aMatchesGroup && bMatchesGroup) return 1;
        return (a.gameNumber || 0) - (b.gameNumber || 0);
      });

      const curCourt = courts.find((c) => c.courtNumber === courtNum);
      const curCourtNames = new Set(
        [...(curCourt?.teamA || []), ...(curCourt?.teamB || [])].map((s) => s.split('(')[0].trim())
      );

      for (const g of allUncompleted) {
        const a0 = g.teamA[0]?.name || '';
        const a1 = g.teamA[1]?.name || '';
        const b0 = g.teamB[0]?.name || '';
        const b1 = g.teamB[1]?.name || '';
        const names = [a0, a1, b0, b1].filter(Boolean);
        const uniqueNames = new Set(names);
        if (uniqueNames.size === 4) {
          // 현재 코트에서 진행 중인 매치 자체면 건너뜀
          if (curCourt && curCourt.status === 'playing' && names.every((n) => curCourtNames.has(n))) {
            continue;
          }
          // 다른 진행 중 코트와 충돌 여부 확인
          const isPlayingOnOtherCourt = names.some((n) => busyPlayerNames.has(n) && !curCourtNames.has(n));
          if (isPlayingOnOtherCourt) continue;

          const srcCourtNum = g.parentCourtNumber || courtNum;
          const srcGroup = resolveGroupNameForCourt(srcCourtNum, activeGroupCourtMap);
          return {
            gameNumber: g.gameNumber,
            courtNumber: srcCourtNum,
            sourceGroup: srcGroup,
            isCrossGroup: srcCourtNum !== courtNum,
            teamA: [
              `${g.teamA[0]?.name || ''} (${g.teamA[0]?.grade || '은배'})`,
              `${g.teamA[1]?.name || ''} (${g.teamA[1]?.grade || '은배'})`,
            ],
            teamB: [
              `${g.teamB[0]?.name || ''} (${g.teamB[0]?.grade || '은배'})`,
              `${g.teamB[1]?.name || ''} (${g.teamB[1]?.grade || '은배'})`,
            ],
            teamAWeight: g.teamAWeight,
            teamBWeight: g.teamBWeight,
            skillDiff: g.skillDiff,
          };
        }
      }
    } catch {}
    return null;
  };

  // 관리자가 코트 넘버를 코트 수에 맞게 계속 생성하는 함수 (+)
  // 관리자가 수동으로 다른 그룹의 다음 대기 경기를 현재 코트 NEXT 대기 슬롯에 불러오는 함수
  const handlePullCrossGroupMatch = (targetCourtNum: number) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 대기 경기를 변경할 수 없습니다.');
      return;
    }
    try {
      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (!rawKdk) {
        alert('현재 불러올 수 있는 다른 그룹의 대기 경기가 없습니다.');
        return;
      }
      const parsedKdk = JSON.parse(rawKdk);
      if (!Array.isArray(parsedKdk)) return;

      let activeGroupCourtMap: Record<string, number[]> = groupCourtMapping;
      try {
        const rawGM = localStorage.getItem('sun_tennis_group_courts');
        if (rawGM) activeGroupCourtMap = JSON.parse(rawGM);
      } catch {}

      const busyPlayerNames = new Set<string>();
      courts.forEach((c) => {
        if (c.status === 'playing') {
          [...(c.teamA || []), ...(c.teamB || [])].forEach((pStr) => {
            const clean = pStr.split('(')[0].trim();
            if (clean && clean !== '선수 배정 필요') busyPlayerNames.add(clean);
          });
        }
      });

      const candidates: any[] = [];
      parsedKdk.forEach((kc: any) => {
        if (kc.courtNumber === targetCourtNum || !Array.isArray(kc.games)) return;
        const restingIds = new Set<string>(
          (kc.players || []).filter((p: any) => p.isResting).map((p: any) => p.id)
        );
        kc.games.forEach((g: any) => {
          if (!g.completed && Array.isArray(g.teamA) && Array.isArray(g.teamB)) {
            const names = [
              g.teamA[0]?.name,
              g.teamA[1]?.name,
              g.teamB[0]?.name,
              g.teamB[1]?.name,
            ].filter(Boolean);
            const hasBusy = names.some((n) => busyPlayerNames.has(n));
            if (new Set(names).size === 4 && !hasBusy) {
              candidates.push({
                game: g,
                sourceCourtNumber: kc.courtNumber,
                sourceGroup: resolveGroupNameForCourt(kc.courtNumber, activeGroupCourtMap),
                hasResting: [...g.teamA, ...g.teamB].some(
                  (p: any) => restingIds.has(p.id) || p.isResting
                ),
              });
            }
          }
        });
      });

      candidates.sort((a, b) => {
        if (a.hasResting && !b.hasResting) return 1;
        if (!a.hasResting && b.hasResting) return -1;
        return (a.game.gameNumber || 0) - (b.game.gameNumber || 0);
      });

      if (candidates.length === 0) {
        alert('현재 다른 그룹에 대기 중인 경기가 없습니다.');
        return;
      }

      const picked = candidates[0];
      const g = picked.game;
      setManualCrossGroupNext((prev) => ({
        ...prev,
        [targetCourtNum]: {
          gameId: g.id,
          gameNumber: g.gameNumber,
          courtNumber: picked.sourceCourtNumber,
          sourceGroup: picked.sourceGroup,
          isCrossGroup: true,
          teamA: [
            `${g.teamA[0]?.name || ''} (${g.teamA[0]?.grade || '은배'})`,
            `${g.teamA[1]?.name || ''} (${g.teamA[1]?.grade || '은배'})`,
          ],
          teamB: [
            `${g.teamB[0]?.name || ''} (${g.teamB[0]?.grade || '은배'})`,
            `${g.teamB[1]?.name || ''} (${g.teamB[1]?.grade || '은배'})`,
          ],
          teamAWeight: g.teamAWeight,
          teamBWeight: g.teamBWeight,
          skillDiff: g.skillDiff,
        },
      }));
    } catch {}
  };

  // '+ 타 그룹 대기 가져오기' 인라인 선택 패널 상태 (코트별 열림 여부, 선택한 타 그룹 코트번호, 커스텀 4인 슬롯)
  const [crossGroupPickerCourtNum, setCrossGroupPickerCourtNum] = useState<number | null>(null);
  const [crossGroupPickerSourceCourt, setCrossGroupPickerSourceCourt] = useState<number | null>(null);
  const [crossGroupCustomSlots, setCrossGroupCustomSlots] = useState<[string, string, string, string]>(['', '', '', '']);

  // 관리자가 '+ 타 그룹 대기 가져오기'로 불러온 경기를 '반영하기' 버튼으로 현재 코트에 즉시 적용
  const handleApplyCrossGroupMatch = (targetCourtNum: number) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 경기를 반영할 수 없습니다.');
      return;
    }
    const pulled = manualCrossGroupNext[targetCourtNum];
    if (!pulled) {
      alert('반영할 타 그룹 대기 경기가 없습니다. 먼저 [+ 타 그룹 대기 가져오기]를 눌러 주세요.');
      return;
    }

    // 중복 선수 충돌 방지: 다른 활성(playing) 코트에서 뛰고 있는 선수 확인
    const otherBusyNames = new Set<string>();
    courts.forEach((c) => {
      if (c.courtNumber !== targetCourtNum && c.status === 'playing') {
        [...(c.teamA || []), ...(c.teamB || [])].forEach((pStr) => {
          const clean = pStr.split('(')[0].trim();
          if (clean && clean !== '선수 배정 필요') otherBusyNames.add(clean);
        });
      }
    });

    const pulledNames = [...(pulled.teamA || []), ...(pulled.teamB || [])]
      .map((s) => s.split('(')[0].trim())
      .filter(Boolean);
    const conflictPlayer = pulledNames.find((n) => otherBusyNames.has(n));
    if (conflictPlayer) {
      alert(`⚠️ [${conflictPlayer}] 선수가 현재 다른 코트에서 경기 중입니다. 해당 경기 종료 후 반영해 주세요.`);
      return;
    }

    // 현재 코트에 타 그룹 원본 그룹명·선수·경기 번호를 즉시 반영
    setCourts((prev) =>
      prev.map((c) => {
        if (c.courtNumber !== targetCourtNum) return c;
        return {
          ...c,
          status: 'playing',
          scoreA: 0,
          scoreB: 0,
          teamA: pulled.teamA,
          teamB: pulled.teamB,
          teamAWeight: pulled.teamAWeight,
          teamBWeight: pulled.teamBWeight,
          skillDiff: pulled.skillDiff,
          activeGroupName: pulled.sourceGroup,
          sourceCourtNumber: pulled.courtNumber,
          activeGameNumber: pulled.gameNumber,
        };
      })
    );

    setManualCrossGroupNext((prev) => {
      const next = { ...prev };
      delete next[targetCourtNum];
      return next;
    });
  };

  // 코트 수 변경 시 대회 기록(courtCount) 및 KDK 스토리지·그룹 코트 매핑 동기화 헬퍼
  const syncCourtCountMetadata = (nextCourts: CourtMatch[], removedCourtNum?: number) => {
    const nextCount = nextCourts.length;
    setCurrentTournament((prev) => (prev ? { ...prev, courtCount: nextCount } : prev));
    setTournamentHistory((prev) => {
      const updated = prev.map((t) =>
        t.id === currentTournament?.id ? { ...t, courtCount: nextCount } : t
      );
      persistTournamentHistory(updated);
      return updated;
    });

    if (typeof removedCourtNum === 'number') {
      // 줄어든 코트 번호를 그룹별 사용 코트 지정에서 즉시 제거
      const cleanedMapping: Record<string, number[]> = {};
      Object.entries(groupCourtMapping || {}).forEach(([gName, list]) => {
        cleanedMapping[gName] = (list || []).filter((cn) => cn !== removedCourtNum);
      });
      saveGroupCourtMapping(cleanedMapping);

      // 해당 코트의 수동 타 그룹 대기 상태도 정리
      setManualCrossGroupNext((prev) => {
        if (!prev[removedCourtNum]) return prev;
        const copy = { ...prev };
        delete copy[removedCourtNum];
        return copy;
      });
    }

    // KDK 스토리지에도 코트 증감 동기화 (새로고침/동기화 시 3코트 이상 누락 방지)
    try {
      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (rawKdk) {
        const parsed: any[] = JSON.parse(rawKdk);
        if (Array.isArray(parsed)) {
          let nextKdk = [...parsed];
          if (typeof removedCourtNum === 'number') {
            nextKdk = nextKdk.filter((kc) => kc.courtNumber !== removedCourtNum);
          } else {
            nextCourts.forEach((c) => {
              if (!nextKdk.some((kc) => kc.courtNumber === c.courtNumber)) {
                nextKdk.push({
                  courtNumber: c.courtNumber,
                  targetPlayerCount: 0,
                  minGamesPerPlayer: currentTournament?.minGamesPerPlayer || 3,
                  gameCount: 0,
                  assignMode: 'AUTO',
                  seedPlayerIds: [],
                  players: [],
                  games: [],
                  isFinished: false,
                });
              }
            });
          }
          localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(nextKdk));
          setKdkStorageVersion((v) => v + 1);
        }
      }
    } catch {}
  };

  const handleAddCourt = () => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 경기 및 코트 설정을 수정할 수 없습니다.');
      return;
    }
    const nextNumber = courts.length > 0 ? Math.max(...courts.map((c) => c.courtNumber)) + 1 : 1;
    const newCourt: CourtMatch = {
      id: Date.now(),
      courtNumber: nextNumber,
      status: 'waiting',
      teamA: ['선수 배정 필요', '선수 배정 필요'],
      teamB: ['선수 배정 필요', '선수 배정 필요'],
      scoreA: 0,
      scoreB: 0,
    };
    const nextCourts = [...courts, newCourt];
    setCourts(nextCourts);
    syncCourtCountMetadata(nextCourts);

    // 새로 열린 코트 번호(예: 3코트)에 대응하는 순번의 그룹(예: C그룹)이 미지정 상태라면 기본 코트로 자동 연결
    const matchingGroupName = `${String.fromCharCode(65 + nextNumber - 1)}그룹`;
    if (
      groupCourtMapping &&
      Object.prototype.hasOwnProperty.call(groupCourtMapping, matchingGroupName) &&
      (!groupCourtMapping[matchingGroupName] || groupCourtMapping[matchingGroupName].length === 0)
    ) {
      saveGroupCourtMapping({
        ...groupCourtMapping,
        [matchingGroupName]: [nextNumber],
      });
    }
  };

  // 관리자가 코트 수를 1개 줄이는 함수 (-)
  const handleRemoveCourt = () => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 경기 및 코트 설정을 수정할 수 없습니다.');
      return;
    }
    if (courts.length <= 1) {
      alert('최소 1개 이상의 코트가 유지되어야 합니다.');
      return;
    }
    const removed = courts[courts.length - 1];
    const nextCourts = courts.slice(0, courts.length - 1);
    setCourts(nextCourts);
    syncCourtCountMetadata(nextCourts, removed?.courtNumber);
  };

  // 특정 코트 개별 삭제 함수
  const handleDeleteCourt = (courtId: number) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 경기 및 코트 설정을 수정할 수 없습니다.');
      return;
    }
    if (courts.length <= 1) {
      alert('최소 1개 이상의 코트가 유지되어야 합니다.');
      return;
    }
    if (confirm('이 코트를 삭제하시겠습니까?')) {
      const target = courts.find((c) => c.id === courtId);
      const nextCourts = courts.filter((c) => c.id !== courtId);
      setCourts(nextCourts);
      syncCourtCountMetadata(nextCourts, target?.courtNumber);
    }
  };

  // ----------------------------------------------------
  // 4. 등록된 선수 자동 / 수동 배정 및 수정 로직
  // ----------------------------------------------------
  // 4-1. 등록 선수(가입회원 + 미가입회원/임의선수) 자동 배정 (경기 실력 차이 최소화 스마트 밸런싱)
  const handleAutoAssignPlayers = () => {
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 선수 배정을 수정할 수 없습니다.');
      return;
    }
    const selectedPool = registeredPlayers.filter((p) =>
      newTourSelectedPlayerIds.includes(p.id)
    );
    const pool = selectedPool.length >= 4 ? selectedPool : registeredPlayers;
    const schedule = generateKDKSchedule(pool, courts.length, 3);
    const r1Matches = schedule[0]?.matches || [];

    setCourts((prev) =>
      prev.map((court, idx) => {
        const m = r1Matches[idx % Math.max(1, r1Matches.length)];
        if (!m) return court;
        return {
          ...court,
          status: 'playing',
          teamA: [
            `${m.teamA[0].name} (${m.teamA[0].grade}${(m.teamA[0] as any).isGuest ? '·미가입' : ''})`,
            `${m.teamA[1].name} (${m.teamA[1].grade}${(m.teamA[1] as any).isGuest ? '·미가입' : ''})`,
          ],
          teamB: [
            `${m.teamB[0].name} (${m.teamB[0].grade}${(m.teamB[0] as any).isGuest ? '·미가입' : ''})`,
            `${m.teamB[1].name} (${m.teamB[1].grade}${(m.teamB[1] as any).isGuest ? '·미가입' : ''})`,
          ],
          teamAWeight: m.teamAWeight,
          teamBWeight: m.teamBWeight,
          skillDiff: m.skillDiff,
        };
      })
    );

    const newKdkRounds = schedule.map((r) => ({
      round: r.round,
      name: `제 ${r.round} 라운드 (실력균형 자동배정)`,
      matches: r.matches.map((m, mIdx) => ({
        id: `kdk_auto_${Date.now()}_r${r.round}_${mIdx}`,
        court: m.courtNumber,
        teamA: [`${m.teamA[0].name} (${m.teamA[0].grade})`, `${m.teamA[1].name} (${m.teamA[1].grade})`],
        teamB: [`${m.teamB[0].name} (${m.teamB[0].grade})`, `${m.teamB[1].name} (${m.teamB[1].grade})`],
        scoreA: 0,
        scoreB: 0,
        completed: false,
      })),
    }));
    setKdkRounds(newKdkRounds);

    alert(
      `⚖️ 참여 선수 ${pool.length}명 중에서 총 ${courts.length}개 코트에 두 팀 간 경기 실력 차이가 없도록 균형 배정되었습니다!`
    );
  };

  // 4-2. 수동 선수 배정 및 수정 모달 상태
  const [courtEditTarget, setCourtEditTarget] = useState<CourtMatch | null>(null);
  const [manualPlayerA1, setManualPlayerA1] = useState<string>('');
  const [manualPlayerA2, setManualPlayerA2] = useState<string>('');
  const [manualPlayerB1, setManualPlayerB1] = useState<string>('');
  const [manualPlayerB2, setManualPlayerB2] = useState<string>('');

  // 해당 코트/그룹의 경기 또는 전체 게임이 종료되었는지 판별 (타 그룹 대기 투입으로 playing 상태가 되면 자동 해제)
  const isCourtOrGroupFinished = (court: CourtMatch): boolean => {
    if (!court) return true;
    if (court.status === 'completed' || (court.status as any) === 'finished') return true;
    if (court.status === 'playing') return false;
    try {
      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (rawKdk) {
        const parsed = JSON.parse(rawKdk);
        if (Array.isArray(parsed)) {
          const targetKdk = parsed.find((c: any) => c.courtNumber === court.courtNumber);
          if (targetKdk && Array.isArray(targetKdk.games) && targetKdk.games.length > 0) {
            const allDone = targetKdk.games.every((g: any) => g.completed);
            if (allDone || targetKdk.isFinished) return true;
          }
        }
      }
    } catch {}
    return false;
  };

  const openCourtPlayerEditModal = (court: CourtMatch) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked || isCourtOrGroupFinished(court)) {
      alert('🔒 종료된 경기 또는 모든 게임이 완료된 그룹의 선수 명단은 수정할 수 없습니다.');
      return;
    }
    setCourtEditTarget(court);
    setManualPlayerA1(court.teamA[0] || '');
    setManualPlayerA2(court.teamA[1] || '');
    setManualPlayerB1(court.teamB[0] || '');
    setManualPlayerB2(court.teamB[1] || '');
  };

  const saveCourtPlayerAssignment = () => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회의 경기 선수 명단은 수정할 수 없습니다.');
      return;
    }
    if (!courtEditTarget) return;

    const pA1 = manualPlayerA1.trim() || '선수 미지정';
    const pA2 = manualPlayerA2.trim() || '선수 미지정';
    const pB1 = manualPlayerB1.trim() || '선수 미지정';
    const pB2 = manualPlayerB2.trim() || '선수 미지정';

    // 1. 동일 선수 중복 배정 원천 차단 검증
    const slots = [
      { name: pA1, slot: 'TEAM A 선수 1' },
      { name: pA2, slot: 'TEAM A 선수 2' },
      { name: pB1, slot: 'TEAM B 선수 1' },
      { name: pB2, slot: 'TEAM B 선수 2' },
    ];

    // 유효한 선수명(선수 미지정 제외) 중복 검사
    const cleanName = (val: string) => val.split('(')[0].trim();
    const seenNames: Record<string, string> = {};
    for (const s of slots) {
      if (s.name && s.name !== '선수 미지정') {
        const key = cleanName(s.name);
        if (seenNames[key]) {
          alert(
            `⚠️ [동일 선수 중복 배정 차단]\n\n'${key}' 선수가 [${seenNames[key]}]과 [${s.slot}]에 중복으로 선택되어 있습니다.\n한 경기에 동일 선수가 2번 이상 출전할 수 없습니다. 다른 선수를 선택해 주세요.`
          );
          return;
        }
        seenNames[key] = s.slot;
      }
    }

    setCourts((prev) =>
      prev.map((c) =>
        c.id === courtEditTarget.id
          ? {
              ...c,
              teamA: [pA1, pA2],
              teamB: [pB1, pB2],
            }
          : c
      )
    );

    setCourtEditTarget(null);
    alert(`✅ ${courtEditTarget.courtNumber}번 코트의 선수 배정 및 수정이 완료되었습니다!`);
  };

  // ----------------------------------------------------
  // 5. 토너먼트 서브탭 및 KDK 상태
  // ----------------------------------------------------
  const [tourPhase, setTourPhase] = useState<'qualifying' | 'main'>('qualifying');
  const [participantsInput, setParticipantsInput] = useState<string>(
    '김철수, 강동원, 박민수, 정지훈, 이영희, 한지민, 최수진, 송중기'
  );

  // KDK 라운드 데이터
  const [kdkRounds, setKdkRounds] = useState<any[]>([]);

  // KDK 실시간 개인 순위표
  const [kdkStandings, setKdkStandings] = useState<any[]>([]);

  // 토너먼트 예선 조별리그
  const [groupAStandings, setGroupAStandings] = useState<any[]>([]);

  const [groupBStandings, setGroupBStandings] = useState<any[]>([]);

  // 본선 4강 및 결승전
  const [semiFinal1, setSemiFinal1] = useState({
    name: '4강 1경기',
    teamA: '김철수 / 강동원 (A1)',
    teamB: '최수진 / 김태희 (B2)',
    scoreA: 6,
    scoreB: 3,
    winner: '김철수 / 강동원',
  });

  const [semiFinal2, setSemiFinal2] = useState({
    name: '4강 2경기',
    teamA: '박민수 / 송중기 (B1)',
    teamB: '이영희 / 한지민 (A2)',
    scoreA: 4,
    scoreB: 6,
    winner: '이영희 / 한지민',
  });

  const [finalMatch, setFinalMatch] = useState({
    teamA: '김철수 / 강동원',
    teamB: '이영희 / 한지민',
    scoreA: 6,
    scoreB: 5,
    winner: '',
  });

  const [champion, setChampion] = useState<string>('');

  // 스코어 수정 모달
  const [selectedCourt, setSelectedCourt] = useState<CourtMatch | null>(null);
  const [inputScoreA, setInputScoreA] = useState<number>(0);
  const [inputScoreB, setInputScoreB] = useState<number>(0);
  const [inputStatus, setInputStatus] = useState<string>('playing');

  const openScoreModal = (court: CourtMatch) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회의 경기 점수는 데이터 무결성을 위해 수정할 수 없습니다.');
      return;
    }
    setSelectedCourt(court);
    setInputScoreA(court.scoreA);
    setInputScoreB(court.scoreB);
    setInputStatus(court.status);
  };

  const saveCourtScore = () => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회의 경기 점수는 데이터 무결성을 위해 수정할 수 없습니다.');
      return;
    }
    if (!selectedCourt) return;
    setCourts((prev) =>
      prev.map((c) =>
        c.id === selectedCourt.id
          ? {
              ...c,
              scoreA: Number(inputScoreA),
              scoreB: Number(inputScoreB),
              status: inputStatus as any,
            }
          : c
      )
    );
    setSelectedCourt(null);
  };

  /**
   * 코트 카드 [경기종료] 버튼 핸들러
   * 1. 현재 경기 점수/결과를 Supabase matches 및 로컬/누적 전적에 저장
   * 2. KDK 파트너 순환 큐 또는 대진표에서 다음 대기 매치를 찾아 해당 코트에 자동 배정
   * 3. 다음 대진이 있으면 'playing'(점수 0:0 초기화), 남은 대진이 없으면 'waiting'(대기중)으로 자동 전환
   */
  const handleFinishCourtMatch = async (court: CourtMatch, skipWindowConfirm = false) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    if (isTournamentLocked) {
      alert('🔒 종료된 대회입니다. 경기 종료 및 다음 선수 배정을 진행할 수 없습니다.');
      return;
    }

    const courtNum = court.courtNumber;
    const finalScoreA = Number(court.scoreA) || 0;
    const finalScoreB = Number(court.scoreB) || 0;

    const scoreValidationMsg = getTennisScoreValidationMessage(finalScoreA, finalScoreB);
    if (scoreValidationMsg) {
      alert(scoreValidationMsg);
      return;
    }

    if (!skipWindowConfirm) {
      const confirmFinish = window.confirm(
        `🏁 [${courtNum}번 코트 경기 종료 확인]\n\n` +
          `TEAM A (${court.teamA.join(', ')}) : ${finalScoreA}점\n` +
          `TEAM B (${court.teamB.join(', ')}) : ${finalScoreB}점\n\n` +
          `이 경기를 종료하고 결과를 저장한 뒤 다음 대기 선수를 코트에 자동 배정하시겠습니까?`
      );
      if (!confirmFinish) return;
    }

    // 선수명에서 선수 객체 매칭하여 UUID 추출 (Supabase matches 외래키 연동용)
    const findUserIds = (nameList: string[]): string[] => {
      const ids: string[] = [];
      nameList.forEach((raw) => {
        const cleanName = raw.split('(')[0].trim();
        const found = registeredPlayers.find((p) => p.name === cleanName);
        if (found && found.id) {
          ids.push(found.id);
        }
      });
      return ids;
    };

    const teamAUuids = findUserIds(court.teamA);
    const teamBUuids = findUserIds(court.teamB);

    // 1. Supabase matches 테이블 및 player_stats 테이블에 경기 결과 저장
    recordMatchResultToSupabase({
      tournamentId: currentTournament.id,
      roundName: `${currentTournament.name} - ${courtNum}번 코트`,
      courtNumber: courtNum,
      teamAPlayerIds: teamAUuids,
      teamBPlayerIds: teamBUuids,
      scoreA: finalScoreA,
      scoreB: finalScoreB,
    }).catch(() => {});

    // 2. KDK_V2025 대진 순서표에서 현재 게임을 완료 처리하고, 다음 가장 빠른 순번의 미진행 게임 탐색 및 자동 배정
    let nextMatchData: {
      teamA: string[];
      teamB: string[];
      teamAWeight?: number;
      teamBWeight?: number;
      skillDiff?: number;
    } | null = null;
    let nextGameNumber: number | null = null;

    try {
      const kdkStorageKey = 'sun_tennis_kdk_courts_v3';
      const rawKdk = localStorage.getItem(kdkStorageKey);
      if (rawKdk) {
        const parsedKdk = JSON.parse(rawKdk);
        if (Array.isArray(parsedKdk)) {
          let updatedKdk = false;

          // 2-1. 현재 코트(타 그룹 대기 가져오기 포함)의 정확한 게임에 점수를 기록하고 completed 처리
          const sourceKdkCourtNum = court.sourceCourtNumber || courtNum;
          const sourceCourtKdk = parsedKdk.find((kc: any) => kc.courtNumber === sourceKdkCourtNum);
          const targetCourtKdk = parsedKdk.find((kc: any) => kc.courtNumber === courtNum);
          if (sourceCourtKdk && Array.isArray(sourceCourtKdk.games)) {
            let matchIdx =
              court.activeGameNumber != null
                ? sourceCourtKdk.games.findIndex((g: any) => g.gameNumber === court.activeGameNumber)
                : -1;
            if (matchIdx === -1) {
              matchIdx = sourceCourtKdk.games.findIndex(
                (g: any) => !g.completed && g.playingOnCourtNumber === courtNum
              );
            }
            if (matchIdx === -1) {
              matchIdx = sourceCourtKdk.games.findIndex((g: any) => !g.completed);
            }
            if (matchIdx !== -1) {
              sourceCourtKdk.games[matchIdx] = {
                ...sourceCourtKdk.games[matchIdx],
                scoreA: finalScoreA,
                scoreB: finalScoreB,
                completed: true,
                playingOnCourtNumber: undefined,
              };
              updatedKdk = true;
            }
            const allDone =
              sourceCourtKdk.games.length >= 2 &&
              sourceCourtKdk.games.every((g: any) => g.completed);
            sourceCourtKdk.isFinished = allDone;
          }

          // 2-2. KDK_V2025 순서표 기준 다음 게임 탐색 규칙:
          // - status !== 'completed'
          // - 다른 코트에서 진행 중(status === 'playing')으로 점유된 선수와 겹치지 않는 게임
          // - 한 코트 내에서 동일 선수가 양 팀에 중복 배정되지 않은 정상 4명 게임
          // - 1순위: 해당 코트의 미진행 게임 중 가장 빠른 순번(gameNumber)
          // - 2순위: 전체 코트의 미진행 게임 중 가장 빠른 순번(gameNumber)
          const otherBusyNames = new Set<string>();
          courts.forEach((c) => {
            if (c.courtNumber !== courtNum && c.status === 'playing') {
              (c.teamA || []).forEach((n) => {
                const clean = n.split('(')[0].trim();
                if (clean && clean !== '선수 배정 필요') otherBusyNames.add(clean);
              });
              (c.teamB || []).forEach((n) => {
                const clean = n.split('(')[0].trim();
                if (clean && clean !== '선수 배정 필요') otherBusyNames.add(clean);
              });
            }
          });

          let chosenGame: any = null;
          let chosenCourtKdk: any = null;

          // 1순위 탐색: 해당 코트 전용 순서표
          if (targetCourtKdk && Array.isArray(targetCourtKdk.games)) {
            const restingPlayerIdSet = new Set<string>();
            if (Array.isArray(targetCourtKdk.players)) {
              targetCourtKdk.players.forEach((p: any) => {
                if (p.isResting) restingPlayerIdSet.add(p.id);
              });
            }

            const thisCourtWaiting = targetCourtKdk.games
              .filter((g: any) => !g.completed && Array.isArray(g.teamA) && Array.isArray(g.teamB))
              .sort((a: any, b: any) => {
                const aHasResting = [...a.teamA, ...a.teamB].some((p: any) => restingPlayerIdSet.has(p.id) || p.isResting);
                const bHasResting = [...b.teamA, ...b.teamB].some((p: any) => restingPlayerIdSet.has(p.id) || p.isResting);
                const aIsDef = Boolean(a.isDeferred);
                const bIsDef = Boolean(b.isDeferred);
                if (aIsDef && !bIsDef) return 1;
                if (!aIsDef && bIsDef) return -1;
                if (aHasResting && !bHasResting) return 1;
                if (!aHasResting && bHasResting) return -1;
                return (a.gameNumber || 0) - (b.gameNumber || 0);
              });

            for (const g of thisCourtWaiting) {
              const a0 = g.teamA[0]?.name || '';
              const a1 = g.teamA[1]?.name || '';
              const b0 = g.teamB[0]?.name || '';
              const b1 = g.teamB[1]?.name || '';
              const names = [a0, a1, b0, b1].filter(Boolean);
              // 동일 코트 내 동일 선수 중복 차단 및 다른 활성 코트 선수와 충돌 차단
              if (new Set(names).size === 4 && !names.some((n) => otherBusyNames.has(n))) {
                chosenGame = g;
                chosenCourtKdk = targetCourtKdk;
                break;
              }
            }
          }

          // (타 그룹 수동 대기 경기는 '경기종료' 자동 연동이 아닌 별도의 [반영하기] 버튼으로만 투입)

          // 2순위 탐색: 타 그룹 자동 연계가 켜져 있을 때만 다른 그룹 대기 경기 탐색
          let activeGroupCourtMap: Record<string, number[]> = groupCourtMapping;
          try {
            const rawGM = localStorage.getItem('sun_tennis_group_courts');
            if (rawGM) activeGroupCourtMap = JSON.parse(rawGM);
          } catch {}

          const matchingGroups = Object.entries(activeGroupCourtMap)
            .filter(([_, courtList]) => Array.isArray(courtList) && courtList.includes(courtNum))
            .map(([gName]) => gName);

          if (!chosenGame && !nextMatchData && allowCrossGroupNext) {
            const allRemaining: any[] = [];
            parsedKdk.forEach((kc: any) => {
              if (Array.isArray(kc.games)) {
                const restingPlayerIdSet = new Set<string>();
                if (Array.isArray(kc.players)) {
                  kc.players.forEach((p: any) => {
                    if (p.isResting) restingPlayerIdSet.add(p.id);
                  });
                }

                kc.games.forEach((g: any) => {
                  if (!g.completed && Array.isArray(g.teamA) && Array.isArray(g.teamB)) {
                    allRemaining.push({
                      game: g,
                      courtKdk: kc,
                      hasResting: [...g.teamA, ...g.teamB].some((p: any) => restingPlayerIdSet.has(p.id) || p.isResting),
                    });
                  }
                });
              }
            });

            // 그룹 매칭 및 휴식 상태를 고려하여 정렬 (휴식중인 선수가 포함된 경기는 뒤로 이동)
            allRemaining.sort((a, b) => {
              const aIsDef = Boolean(a.game.isDeferred);
              const bIsDef = Boolean(b.game.isDeferred);
              if (aIsDef && !bIsDef) return 1;
              if (!aIsDef && bIsDef) return -1;

              if (a.hasResting && !b.hasResting) return 1;
              if (!a.hasResting && b.hasResting) return -1;

              const aName = a.game.roundName || a.game.id || '';
              const bName = b.game.roundName || b.game.id || '';
              const aMatchesGroup = matchingGroups.some((g) => aName.includes(g));
              const bMatchesGroup = matchingGroups.some((g) => bName.includes(g));
              if (aMatchesGroup && !bMatchesGroup) return -1;
              if (!aMatchesGroup && bMatchesGroup) return 1;
              return (a.game.gameNumber || 0) - (b.game.gameNumber || 0);
            });

            for (const item of allRemaining) {
              const g = item.game;
              const a0 = g.teamA[0]?.name || '';
              const a1 = g.teamA[1]?.name || '';
              const b0 = g.teamB[0]?.name || '';
              const b1 = g.teamB[1]?.name || '';
              const names = [a0, a1, b0, b1].filter(Boolean);
              if (new Set(names).size === 4 && !names.some((n) => otherBusyNames.has(n))) {
                chosenGame = g;
                chosenCourtKdk = item.courtKdk;
                break;
              }
            }
          }

          if (chosenGame) {
            nextGameNumber = chosenGame.gameNumber;
            nextMatchData = {
              teamA: [
                `${chosenGame.teamA[0].name} (${chosenGame.teamA[0].grade || '은배'})`,
                `${chosenGame.teamA[1].name} (${chosenGame.teamA[1].grade || '은배'})`,
              ],
              teamB: [
                `${chosenGame.teamB[0].name} (${chosenGame.teamB[0].grade || '은배'})`,
                `${chosenGame.teamB[1].name} (${chosenGame.teamB[1].grade || '은배'})`,
              ],
              teamAWeight: chosenGame.teamAWeight,
              teamBWeight: chosenGame.teamBWeight,
              skillDiff: chosenGame.skillDiff,
            };
            // 배정된 게임의 courtNumber를 현재 코트로 업데이트
            chosenGame.courtNumber = courtNum;
            updatedKdk = true;

            // 다음 투입 경기에 이미 기권 상태인 선수가 포함되어 있으면 관리자 선택 모달(몰수패 vs 대타 투입) 자동 표시
            const withdrawnNameSet = new Set<string>();
            parsedKdk.forEach((kc: any) => {
              (kc.players || []).forEach((pl: any) => {
                if (pl?.isWithdrawn && pl?.name) {
                  withdrawnNameSet.add(pl.name);
                  const cl = pl.name.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
                  if (cl) withdrawnNameSet.add(cl);
                }
              });
            });
            if (withdrawnNameSet.size > 0) {
              const allW = Array.from(withdrawnNameSet);
              let wSide: 'A' | 'B' | null = null;
              let wIdx = -1;
              let wName = '';
              nextMatchData.teamA.forEach((m, idx) => {
                if (!wSide && allW.some((wn) => wn && m.includes(wn))) {
                  wSide = 'A';
                  wIdx = idx;
                  wName = m;
                }
              });
              if (!wSide) {
                nextMatchData.teamB.forEach((m, idx) => {
                  if (!wSide && allW.some((wn) => wn && m.includes(wn))) {
                    wSide = 'B';
                    wIdx = idx;
                    wName = m;
                  }
                });
              }
              if (wSide) {
                const promotedCourtSnapshot: CourtMatch = {
                  ...court,
                  status: 'playing',
                  teamA: nextMatchData.teamA,
                  teamB: nextMatchData.teamB,
                  scoreA: 0,
                  scoreB: 0,
                };
                setTimeout(() => {
                  setWithdrawnMatchModal({
                    court: promotedCourtSnapshot,
                    withdrawnSide: wSide!,
                    slotIdx: wIdx,
                    withdrawnPlayerName: wName,
                    selectedSubPlayerId: '',
                    targetType: 'active',
                    targetKdkCourtNumber: chosenCourtKdk?.courtNumber ?? courtNum,
                    targetKdkGameId: chosenGame?.id,
                    targetGameNumber: chosenGame?.gameNumber,
                  });
                }, 50);
              }
            }
          }

          if (updatedKdk) {
            localStorage.setItem(kdkStorageKey, JSON.stringify(parsedKdk));
            window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
          }
        }
      }
    } catch (e) {
      console.warn('KDK rotation notice:', e);
    }

    // 3. 코트 상태 업데이트 (다음 선수가 있으면 playing / 점수 0:0, 없으면 waiting / 점수 0:0 초기화)
    setCourts((prev) =>
      prev.map((c) => {
        if (c.id === court.id) {
          if (nextMatchData) {
            return {
              ...c,
              status: 'playing',
              teamA: nextMatchData.teamA,
              teamB: nextMatchData.teamB,
              teamAWeight: nextMatchData.teamAWeight,
              teamBWeight: nextMatchData.teamBWeight,
              skillDiff: nextMatchData.skillDiff,
              scoreA: 0,
              scoreB: 0,
            };
          } else {
            return {
              ...c,
              status: 'waiting',
              teamA: [],
              teamB: [],
              teamAWeight: undefined,
              teamBWeight: undefined,
              skillDiff: undefined,
              scoreA: 0,
              scoreB: 0,
            };
          }
        }
        return c;
      })
    );

    if (nextMatchData) {
      alert(
        `✅ [${courtNum}번 코트] 경기 결과가 저장되었습니다!\n\n` +
          `🔄 다음 ${nextGameNumber ? `제 ${nextGameNumber} 게임 ` : ''}대기 선수가 코트에 자동 투입되어 [🔴 LIVE 경기 진행중] 상태로 전환되었습니다.\n` +
          `• TEAM A: ${nextMatchData.teamA.join(', ')}\n` +
          `• TEAM B: ${nextMatchData.teamB.join(', ')}`
      );
    } else {
      alert(
        `✅ [${courtNum}번 코트] 경기 결과가 저장되었습니다!\n\n` +
          `⚪ 예정된 다음 대기 매치가 모두 완료되어 코트가 [대기중] 상태로 전환되었습니다.\n` +
          `필요 시 하단 [선수 수동 배정 및 수정] 버튼으로 다음 선수를 직접 배정할 수 있습니다.`
      );
    }
  };

  /** 코트 카드에서 즉시 점수를 1점씩 가감하는 인라인 핸들러 */
  const handleQuickAdjustCourtScore = (courtId: number, team: 'A' | 'B', delta: number) => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return;
    }
    const targetCourt = courts.find((c) => c.id === courtId);
    if (isTournamentLocked || !targetCourt || isCourtOrGroupFinished(targetCourt)) {
      return;
    }
    const { scoreA: nextScoreA, scoreB: nextScoreB } = clampTennisScoreAdjust(
      targetCourt.scoreA || 0,
      targetCourt.scoreB || 0,
      team,
      delta
    );
    setCourts((prev) =>
      prev.map((c) => {
        if (c.id === courtId) {
          if (isCourtOrGroupFinished(c)) return c;
          return {
            ...c,
            scoreA: nextScoreA,
            scoreB: nextScoreB,
            status: c.status === 'waiting' ? 'playing' : c.status,
          };
        }
        return c;
      })
    );

    // KDK 진행 스코어 보드(sun_tennis_kdk_courts_v3)에도 실시간 점수 동기화 (타 그룹 가져온 경기 포함)
    try {
      const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
      if (rawKdk) {
        const parsedKdk = JSON.parse(rawKdk);
        if (Array.isArray(parsedKdk)) {
          const sourceNum = targetCourt.sourceCourtNumber || targetCourt.courtNumber;
          const kc = parsedKdk.find((k: any) => k.courtNumber === sourceNum);
          if (kc && Array.isArray(kc.games)) {
            let matchIdx =
              targetCourt.activeGameNumber != null
                ? kc.games.findIndex((g: any) => g.gameNumber === targetCourt.activeGameNumber)
                : -1;
            if (matchIdx === -1) {
              matchIdx = kc.games.findIndex(
                (g: any) => !g.completed && g.playingOnCourtNumber === targetCourt.courtNumber
              );
            }
            if (matchIdx === -1) {
              matchIdx = kc.games.findIndex((g: any) => !g.completed);
            }
            if (matchIdx !== -1 && !kc.games[matchIdx].completed) {
              kc.games[matchIdx] = {
                ...kc.games[matchIdx],
                scoreA: nextScoreA,
                scoreB: nextScoreB,
                playingOnCourtNumber: targetCourt.courtNumber,
              };
              localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(parsedKdk));
              window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
            }
          }
        }
      }
    } catch {}
  };

  // ----------------------------------------------------
  // 회원 전체 누적 승률 순위표 및 현재 로그인 회원의 누적 성적 계산
  // ----------------------------------------------------
  const clubCumulativeLeaderboard = useMemo(() => {
    const list = registeredPlayers.map((p) => {
      const stats = calculatePlayerCumulativeStats(
        p.name,
        tournamentHistory,
        currentTournament,
        courts,
        kdkStandings,
        pastTourStats
      );
      return {
        id: p.id,
        name: p.name,
        grade: p.grade,
        role: p.role,
        ...stats,
      };
    });

    list.sort((a, b) => {
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.totalWins !== a.totalWins) return b.totalWins - a.totalWins;
      if (b.totalPtsDiff !== a.totalPtsDiff) return b.totalPtsDiff - a.totalPtsDiff;
      return b.totalMatches - a.totalMatches;
    });

    return list.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));
  }, [registeredPlayers, tournamentHistory, currentTournament, courts, kdkStandings, pastTourStats]);

  const currentUserCumulative = useMemo(() => {
    if (!currentUser) return null;
    return calculatePlayerCumulativeStats(
      currentUser.name,
      tournamentHistory,
      currentTournament,
      courts,
      kdkStandings,
      pastTourStats
    );
  }, [currentUser, tournamentHistory, currentTournament, courts, kdkStandings, pastTourStats]);

  const currentUserRank = useMemo(() => {
    if (!currentUser) return 1;
    const found = clubCumulativeLeaderboard.find((p) => p.name === currentUser.name);
    return found ? found.rank : 1;
  }, [currentUser, clubCumulativeLeaderboard]);

  // Supabase public.users 테이블에서 전체 회원(승인 대기 pending + 정회원 approved) 실시간 조회
  const fetchUsersFromSupabase = useCallback(async () => {
    // 비로그인(세션 없음) 상태에서는 public.users 조회를 건너뛰어 401 에러 방지
    const sessionActive = await hasActiveSession();
    if (!sessionActive) return;

    const { data, error } = await supabase
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      const mapped: RegisteredPlayer[] = data
        .filter((row: any) => {
          const st = String(row?.status ?? '').trim().toLowerCase();
          if (st === 'withdrawn' || st === 'deleted') return false;
          const meta =
            row?.push_subscription && typeof row.push_subscription === 'object'
              ? (row.push_subscription as Record<string, unknown>)
              : null;
          if (meta?.is_withdrawn === true) return false;
          return true;
        })
        .map((row) => {
          const norm = mapSupabaseUserRow(row);
          if (!norm) return null;
          const resolvedBirthDate = norm.birthDate || DEFAULT_SAMPLE_BIRTHDATES[norm.id];
          const resolvedAge =
            calculateKoreanManAge(resolvedBirthDate) ?? norm.age;
          return {
            ...norm,
            birthDate: resolvedBirthDate,
            age: resolvedAge,
          } as RegisteredPlayer;
        })
        .filter((u): u is RegisteredPlayer => Boolean(u))
        .sort((a, b) => {
          if (a.approvalStatus === 'pending' && b.approvalStatus !== 'pending') return -1;
          if (a.approvalStatus !== 'pending' && b.approvalStatus === 'pending') return 1;
          return 0;
        });

      setRegisteredPlayers(mapped);
    }
  }, []);

  // 초기 Supabase Auth 세션 및 public.users 회원 목록 실시간 연동 (로컬 스토리지 회원 관리 제거)
  useEffect(() => {
    let isMounted = true;

    // 최대 2.5초 타임아웃 안전장치: 네트워크 지연·만료 토큰 락 등으로 로딩 화면에 멈추는 현상 원천 차단
    const hydrationFailsafeTimer = window.setTimeout(() => {
      if (isMounted) setAuthHydrated(true);
    }, 2500);

    const withBootstrapTimeout = <T,>(promise: Promise<T>, ms = 2200): Promise<T | null> =>
      Promise.race([
        promise,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), ms)),
      ]);

    const hydrateAuthAndUsers = async () => {
      // 1) 새로고침 시 로그인 튕김 방지: localStorage에 저장된 로그인·관리자 세션을 동기적으로 먼저 복원
      let restoredLocalUser: RegisteredPlayer | null = null;
      let restoredLocalRole: 'member' | 'admin' = 'member';
      try {
        const savedRaw = localStorage.getItem('sun_tennis_session_state');
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw);
          if (parsed?.user && typeof parsed.user === 'object' && parsed.user.id) {
            restoredLocalUser = parsed.user as RegisteredPlayer;
            restoredLocalRole =
              parsed.role === 'admin' || parsed.isAdmin === true || parsed.user.role === 'admin'
                ? 'admin'
                : 'member';
            if (isMounted) {
              setCurrentUser({ ...restoredLocalUser, role: restoredLocalRole });
              setRole(restoredLocalRole);
              const validTabs = ['courts', 'kdk', 'tournament', 'mypage', 'admin'];
              if (parsed.activeTab && validTabs.includes(parsed.activeTab)) {
                const safeTab =
                  parsed.activeTab === 'admin' && restoredLocalRole !== 'admin'
                    ? 'courts'
                    : parsed.activeTab;
                setActiveTab(safeTab);
              } else {
                setActiveTab(restoredLocalRole === 'admin' ? 'admin' : 'courts');
              }
              if (parsed.tourPhase === 'qualifying' || parsed.tourPhase === 'main') {
                setTourPhase(parsed.tourPhase);
              }
            }
          }
        }
      } catch {}

      try {
        const sessionRes = await withBootstrapTimeout(supabase.auth.getSession(), 2500);
        const session = sessionRes?.data?.session ?? null;

        // 로그인 세션이 확인된 경우에만 public.users 데이터 조회 (비로그인 401 방지)
        if (session?.user && isMounted) {
          // 전체 회원 목록 조회는 백그라운드로 비동기 실행 (초기 진입 로딩 차단 방지)
          void fetchUsersFromSupabase().catch(() => {});

          const userRowRes = await withBootstrapTimeout(
            supabase
              .from('users')
              .select('*')
              .eq('id', session.user.id)
              .maybeSingle(),
            2500
          );
          const userRow = userRowRes?.data ?? null;
          const userRowErr = userRowRes?.error ?? null;

          const norm = mapSupabaseUserRow(userRow);
          // public.users.status 컬럼 기준 승인 판별:
          // 네트워크 지연/타임아웃/일시 오류 시에는 절대 강제 로그아웃하지 않고 기존 로컬 복원 세션 유지
          if (
            userRowRes &&
            !userRowErr &&
            userRow &&
            String(userRow.status ?? '') !== 'approved' &&
            userRow.role !== 'admin'
          ) {
            await withBootstrapTimeout(supabase.auth.signOut({ scope: 'local' }), 1200);
            try {
              localStorage.removeItem('sun_tennis_session_state');
            } catch {}
            if (isMounted) {
              setCurrentUser(null);
              setRole('member');
            }
          } else if (norm && isMounted) {
            const resolvedRole: 'member' | 'admin' =
              norm.role === 'admin' ? 'admin' : 'member';
            const resolvedBirthDate =
              norm.birthDate || DEFAULT_SAMPLE_BIRTHDATES[norm.id];
            const resolvedAge =
              calculateKoreanManAge(resolvedBirthDate) ?? norm.age;
            setCurrentUser({
              ...(norm as RegisteredPlayer),
              role: resolvedRole,
              birthDate: resolvedBirthDate,
              age: resolvedAge,
            });
            setRole(resolvedRole);

            try {
              const savedSessionRaw = localStorage.getItem('sun_tennis_session_state');
              if (savedSessionRaw) {
                const parsedSession = JSON.parse(savedSessionRaw);
                const validTabs = ['courts', 'kdk', 'tournament', 'mypage', 'admin'];
                if (parsedSession?.activeTab && validTabs.includes(parsedSession.activeTab)) {
                  const safeTab =
                    parsedSession.activeTab === 'admin' && resolvedRole !== 'admin'
                      ? 'courts'
                      : parsedSession.activeTab;
                  setActiveTab(safeTab);
                } else {
                  setActiveTab(resolvedRole === 'admin' ? 'admin' : 'courts');
                }
                if (
                  parsedSession?.tourPhase === 'qualifying' ||
                  parsedSession?.tourPhase === 'main'
                ) {
                  setTourPhase(parsedSession.tourPhase);
                }
              } else {
                setActiveTab(resolvedRole === 'admin' ? 'admin' : 'courts');
              }
            } catch {
              setActiveTab(resolvedRole === 'admin' ? 'admin' : 'courts');
            }
          }
        } else if (restoredLocalUser && isMounted) {
          // 로컬 저장 세션(관리자/회원) 복원 유지 시에도 백그라운드로 회원 목록 동기화 시도
          void fetchUsersFromSupabase().catch(() => {});
        }
      } catch {
      } finally {
        window.clearTimeout(hydrationFailsafeTimer);
        if (isMounted) setAuthHydrated(true);
      }
    };

    hydrateAuthAndUsers();
    // 기본 관리자 계정 자동 생성은 관리자 로그인 시도 시에만 수행 (비로그인 상태 불필요한 요청/에러 방지)

    // Supabase Auth 세션 변경 실시간 구독
    const {
      data: { subscription: authSub },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      try {
        // 명시적 로그아웃(SIGNED_OUT)일 때만 세션 초기화 (새로고침 INITIAL_SESSION의 일시적 null로 튕김 방지)
        if (event === 'SIGNED_OUT') {
          if (isMounted) {
            setCurrentUser(null);
            setRole('member');
            setAuthHydrated(true);
          }
          return;
        }
        if (!session?.user) {
          return;
        }
        if (event === 'SIGNED_IN') {
          fetchUsersFromSupabase().catch(() => {});
        }
        const { data: userRow } = await supabase
          .from('users')
          .select('*')
          .eq('id', session.user.id)
          .maybeSingle();

        const norm = mapSupabaseUserRow(userRow);
        if (norm && userRow && (String(userRow.status ?? '') === 'approved' || userRow.role === 'admin') && isMounted) {
          const resolvedRole: 'member' | 'admin' = norm.role === 'admin' ? 'admin' : 'member';
          const resolvedBreakBirth =
            norm.birthDate || DEFAULT_SAMPLE_BIRTHDATES[norm.id];
          setCurrentUser({
            ...(norm as RegisteredPlayer),
            role: resolvedRole,
            birthDate: resolvedBreakBirth,
            age: calculateKoreanManAge(resolvedBreakBirth) ?? norm.age,
          });
          setRole(resolvedRole);
        }
      } catch {
      } finally {
        if (isMounted) setAuthHydrated(true);
      }
    });

    // Supabase public.users 테이블 실시간(Realtime) 변경 구독 (다른 기기에서 가입/승인/수정 시 즉시 반영)
    const usersChannel = supabase
      .channel('public:users:tennis-app')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        async () => {
          await fetchUsersFromSupabase();
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      window.clearTimeout(hydrationFailsafeTimer);
      authSub?.unsubscribe();
      supabase.removeChannel(usersChannel);
    };
  }, [fetchUsersFromSupabase]);

  // 다른 기기/관리자에 의해 현재 로그인 계정의 관리자 권한(role)이 실시간 변경될 때 즉시 반영
  useEffect(() => {
    if (!currentUser) return;
    const latest = registeredPlayers.find((p) => p.id === currentUser.id);
    if (!latest) return;
    const nextRole: 'member' | 'admin' = latest.role === 'admin' ? 'admin' : 'member';
    if (nextRole !== role || currentUser.role !== nextRole) {
      setRole(nextRole);
      setCurrentUser((prev) => (prev ? { ...prev, role: nextRole } : prev));
      if (nextRole !== 'admin' && activeTab === 'admin') {
        setActiveTab('courts');
      }
    }
  }, [registeredPlayers, currentUser?.id, currentUser?.role, role, activeTab]);

  // 로그인 상태에서 사용자 정보·권한(관리자 여부)·현재 탭/토너먼트 단계 자동 저장 (새로고침 시 동일 로그인·화면 유지)
  useEffect(() => {
    if (!authHydrated || !currentUser) return;
    try {
      localStorage.setItem(
        'sun_tennis_session_state',
        JSON.stringify({
          user: currentUser,
          role,
          isAdmin: role === 'admin',
          activeTab,
          tourPhase,
          updatedAt: Date.now(),
        })
      );
    } catch {}
  }, [authHydrated, currentUser, role, activeTab, tourPhase]);

  // 로그인 & 회원가입 제출 핸들러 (Supabase Auth + public.users 실시간 연동 · 회원가입은 pending 승인 대기 후 접속)
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMessage(null);

    const trimmedId = loginId.trim();

    if (isSignUp) {
      if (!trimmedId || trimmedId.length < 2) {
        setAuthMessage({ type: 'error', text: '사용할 아이디를 2자 이상 입력해 주세요. (이메일 형식 불필요)' });
        return;
      }
      if (!signUpName.trim()) {
        setAuthMessage({ type: 'error', text: '이름(실명)을 입력해 주세요.' });
        return;
      }
      if (password.length < MIN_AUTH_PASSWORD_LENGTH) {
        setAuthMessage({
          type: 'error',
          text: `비밀번호는 최소 ${MIN_AUTH_PASSWORD_LENGTH}자 이상 입력해 주세요. (현재 ${password.length}자)`,
        });
        return;
      }
      if (password !== confirmPassword) {
        setAuthMessage({ type: 'error', text: '비밀번호와 비밀번호 확인이 일치하지 않습니다.' });
        return;
      }

      const signUpManAge = calculateKoreanManAge(signUpBirthDate);
      if (!signUpBirthDate || signUpManAge === null) {
        setAuthMessage({
          type: 'error',
          text: '생년월일(출생년도, 월, 일)을 모두 선택해 주세요. 만 나이가 자동 계산되어 실력 균등 배정에 반영됩니다.',
        });
        return;
      }

      const authEmail = toAuthEmail(trimmedId);

      setAuthLoading(true);
      try {
        // 0. 프론트엔드 + DB(가입회원·승인대기 전체) 중복 아이디 사전 검증
        const dupCheck = await checkDuplicateLoginId(trimmedId, registeredPlayers);
        if (dupCheck.isDuplicate) {
          setLoginIdDupStatus('duplicate');
          setAuthMessage({
            type: 'error',
            text: '이미 사용 중이거나 신청된 아이디입니다. 다른 아이디를 입력해 주세요.',
          });
          return;
        }

        // 1. Supabase Auth 회원가입 요청 (탈퇴 회원의 동일 아이디 재가입 시 Auth 이메일 충돌 자동 우회)
        let finalAuthEmail = authEmail;
        let { data: signUpData, error: signUpError } = await supabase.auth.signUp({
          email: finalAuthEmail,
          password,
          options: {
            data: {
              name: signUpName.trim(),
              gender: signUpGender,
              grade: signUpGrade,
              role: 'member',
              status: 'pending',
              username: trimmedId,
            },
          },
        });

        const isAlreadyRegisteredInAuth =
          Boolean(
            signUpError &&
              ((signUpError.message || '').toLowerCase().includes('already registered') ||
                (signUpError.message || '').toLowerCase().includes('already exists'))
          ) ||
          (Array.isArray(signUpData?.user?.identities) && signUpData.user.identities.length === 0);

        // dupCheck에서 활성/대기 중복이 없음이 확인되었는데 Auth에만 기존 탈퇴 이메일이 남아 있는 경우:
        // 새 재가입 전용 Auth 이메일로 계정을 신규 생성하여 동일 아이디 재가입을 허용
        if (isAlreadyRegisteredInAuth) {
          finalAuthEmail = toAuthEmail(`${trimmedId}__re_${Date.now().toString(36)}`);
          const retrySignUp = await supabase.auth.signUp({
            email: finalAuthEmail,
            password,
            options: {
              data: {
                name: signUpName.trim(),
                gender: signUpGender,
                grade: signUpGrade,
                role: 'member',
                status: 'pending',
                username: trimmedId,
              },
            },
          });
          signUpData = retrySignUp.data;
          signUpError = retrySignUp.error;
        }

        if (signUpError) {
          const rawMsg = signUpError.message || '';
          const lowerMsg = rawMsg.toLowerCase();
          if (lowerMsg.includes('already registered') || lowerMsg.includes('already exists')) {
            setLoginIdDupStatus('duplicate');
          }
          setAuthMessage({
            type: 'error',
            text: lowerMsg.includes('already registered') || lowerMsg.includes('already exists')
              ? '이미 사용 중이거나 신청된 아이디입니다. 다른 아이디를 입력해 주세요.'
              : lowerMsg.includes('password')
              ? `비밀번호 조건을 확인해 주세요. (최소 ${MIN_AUTH_PASSWORD_LENGTH}자 이상) · ${rawMsg}`
              : lowerMsg.includes('email')
              ? `사용할 수 없는 아이디 형식입니다. 영문/숫자/한글 아이디로 다시 시도해 주세요. · ${rawMsg}`
              : `회원가입 실패: ${rawMsg}`,
          });
          return;
        }

        // Supabase가 기존 계정에 대해 빈 identities 배열을 반환하는 경우 중복 아이디로 차단
        if (Array.isArray(signUpData?.user?.identities) && signUpData.user.identities.length === 0) {
          setLoginIdDupStatus('duplicate');
          setAuthMessage({
            type: 'error',
            text: '이미 사용 중이거나 신청된 아이디입니다. 다른 아이디를 입력해 주세요.',
          });
          return;
        }

        // 재가입 별칭 이메일을 사용한 경우 로컬 매핑 캐시에도 기록
        if (finalAuthEmail !== authEmail) {
          try {
            const rawMap = localStorage.getItem('sun_tennis_rereg_email_map_v1');
            const map = rawMap ? JSON.parse(rawMap) : {};
            map[trimmedId.toLowerCase()] = finalAuthEmail;
            localStorage.setItem('sun_tennis_rereg_email_map_v1', JSON.stringify(map));
          } catch {}
        }

        const createdUserId = signUpData?.user?.id;

        // 2. public.users 테이블에 승인 대기(status: 'pending', role: 'member') 상태로 실시간 저장
        if (createdUserId) {
          const userInsertPayload = {
            id: createdUserId,
            name: signUpName.trim(),
            gender: signUpGender,
            grade: signUpGrade,
            role: 'member',
            status: 'pending',
            username: trimmedId,
            email: finalAuthEmail,
            birth_date: signUpBirthDate || null,
            age: signUpManAge,
            phone: (signUpPhone || '').trim(),
            requested_at: new Date().toISOString(),
          };
          const { error: upsertError } = await saveUserToPublicUsers(userInsertPayload);
          if (upsertError) {
            console.warn('public.users upsert warning:', upsertError.message);
          }
        }

        // 승인 대기(pending) 상태이므로 자동 로그인 세션을 즉시 해제
        if (signUpData?.session) {
          await supabase.auth.signOut();
        }

        await fetchUsersFromSupabase();

        // 승인 대기 안내 표시 후 로그인 화면으로 전환
        const appliedName = signUpName.trim();
        const appliedGrade = signUpGrade;
        setIsSignUp(false);
        setPassword('');
        setConfirmPassword('');
        setSignUpName('');
        setSignUpBirthDate('');
        setSignUpPhone('');
        setAuthMessage({
          type: 'success',
          text: `⏳ [${appliedName}] 님의 회원가입 신청(ID: ${trimmedId})이 Supabase DB에 접수되었습니다! 운영자(관리자)가 확인 후 승인하면 로그인할 수 있습니다.`,
        });
        alert(
          `✅ 회원가입 신청이 완료되었습니다!\n\n신청 아이디: ${trimmedId}\n이름/등급: ${appliedName} (${appliedGrade})\n\n⏳ 운영자(관리자)의 확인 및 승인 후 로그인하여 접속하실 수 있습니다.`
        );
      } finally {
        setAuthLoading(false);
      }
    } else {
      if (!trimmedId || !password) {
        setAuthMessage({ type: 'error', text: '아이디와 비밀번호를 입력해 주세요.' });
        return;
      }

      setAuthLoading(true);
      const withAuthTimeout = <T,>(promise: Promise<T>, ms = 5000): Promise<T> =>
        Promise.race([
          promise,
          new Promise<never>((_, reject) =>
            window.setTimeout(() => reject(new Error('AUTH_TIMEOUT')), ms)
          ),
        ]);

      try {
        const authEmail = toAuthEmail(trimmedId);

        // 1. Supabase Auth 로그인 검증 (@suntennis.com → 기존 @suntennis.local 계정 자동 호환)
        let { data: signInData, error: signInError } = await withAuthTimeout(
          signInWithLoginId(trimmedId, password.trim()),
          5000
        );

        if (
          (signInError || !signInData?.user) &&
          (trimmedId.toLowerCase() === 'admin' || authEmail.startsWith('admin@'))
        ) {
          await withAuthTimeout(ensureDefaultAdminAccount(), 4000).catch(() => {});
          const retryResult = await withAuthTimeout(
            signInWithLoginId(trimmedId, password.trim()),
            5000
          );
          signInData = retryResult.data;
          signInError = retryResult.error;
        }

        let userRow: any = null;
        let userRowError: any = null;

        if (signInError || !signInData?.user) {
          // 1-2. 관리자가 [회원정보 수정하기]로 비밀번호를 변경한 경우: 최신 public.users DB에서 해시 대조
          const normalizedInputId = trimmedId.toLowerCase();
          const candidateHash = await hashPasswordForStorage(password.trim());
          const { data: latestUsers } = await withAuthTimeout(
            supabase.from('users').select('*'),
            5000
          ).catch(() => ({ data: null }));
          const matchedOverrideRow = Array.isArray(latestUsers)
            ? latestUsers.find((row: any) => {
                const meta =
                  row?.push_subscription && typeof row.push_subscription === 'object'
                    ? row.push_subscription
                    : {};
                const uname = String(meta.username || '').trim().toLowerCase();
                const uemail = String(meta.email || '').trim().toLowerCase();
                const idMatches =
                  (uname && uname === normalizedInputId) ||
                  (uemail && (uemail === normalizedInputId || uemail === authEmail.toLowerCase()));
                return (
                  idMatches &&
                  typeof meta.admin_override_pw_hash === 'string' &&
                  meta.admin_override_pw_hash.length > 0 &&
                  meta.admin_override_pw_hash === candidateHash
                );
              })
            : null;

          if (!matchedOverrideRow) {
            setAuthMessage({
              type: 'error',
              text: '아이디 또는 비밀번호가 일치하지 않거나 등록되지 않은 계정입니다.',
            });
            return;
          }
          userRow = matchedOverrideRow;
        } else {
          // 2. public.users 테이블에서 회원 행을 조회하여 status 컬럼으로만 승인 여부 판별
          const res = await withAuthTimeout(
            supabase
              .from('users')
              .select('*')
              .eq('id', signInData.user.id)
              .single(),
            5000
          );
          userRow = res.data;
          userRowError = res.error;
        }

        if (userRowError || !userRow) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          setAuthMessage({
            type: 'error',
            text: `회원 정보를 불러오지 못했습니다. 운영자에게 문의해 주세요. (${
              userRowError?.message || '회원 행 없음'
            })`,
          });
          return;
        }

        const resolvedUserId = signInData?.user?.id || userRow.id;

        const rowStatus = String(userRow.status ?? '').trim();

        // 3. status === 'withdrawn' 탈퇴 계정 차단
        if (rowStatus === 'withdrawn' || rowStatus === 'deleted') {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          setAuthMessage({
            type: 'error',
            text: `🚫 [${userRow.name || trimmedId}] 계정은 탈퇴 처리되어 로그인할 수 없습니다.`,
          });
          return;
        }

        // 3-1. status === 'pending'일 때만 승인 대기 안내 후 로그아웃
        if (rowStatus === 'pending') {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          setAuthMessage({
            type: 'error',
            text: `⏳ [${userRow.name || trimmedId}] 님의 계정은 현재 운영자 승인 대기 중입니다. 승인 완료 후 로그인하여 접속할 수 있습니다.`,
          });
          return;
        }

        // status가 'approved'가 아닌 기타 값이면 접속 차단 (관리자 계정은 예외 허용)
        if (rowStatus !== 'approved' && userRow.role !== 'admin') {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          setAuthMessage({
            type: 'error',
            text: `접속이 허용되지 않은 계정 상태입니다. (status: ${rowStatus || '없음'}) 운영자에게 문의해 주세요.`,
          });
          return;
        }

        const profile = mapSupabaseUserRow(userRow);

        // 4. 승인 완료 회원: role('admin' 또는 'member')에 맞는 화면으로 정상 연결
        const resolvedRole: 'member' | 'admin' =
          profile?.role === 'admin' ? 'admin' : 'member';
        const loggedUser: RegisteredPlayer = {
          ...(profile as RegisteredPlayer),
          id: resolvedUserId,
          name: profile?.name || trimmedId,
          gender: profile?.gender === 'F' ? 'F' : 'M',
          grade: profile?.grade || '테린이',
          role: resolvedRole,
          status: 'approved',
          approvalStatus: 'approved',
          username: trimmedId,
          email: authEmail,
          isGuest: false,
        };

        const sessionResult = await withAuthTimeout(
          registerActiveSession(loggedUser.id, trimmedId),
          4000
        ).catch(() => ({ record: null, previousSession: null }));
        const previousSession = sessionResult?.previousSession ?? null;
        if (previousSession) {
          let timeSuffix = '';
          if (previousSession.updatedAt) {
            const d = new Date(previousSession.updatedAt);
            if (!Number.isNaN(d.getTime())) {
              const hh = String(d.getHours()).padStart(2, '0');
              const mm = String(d.getMinutes()).padStart(2, '0');
              timeSuffix = ` (${hh}:${mm} 접속)`;
            }
          }
          setSessionTakeoverNotice(
            `기존에 [${previousSession.deviceLabel}]에서 접속 중이던 세션${timeSuffix}이 종료되었습니다. 현재 기기에서 로그인이 유지됩니다.`
          );
        } else {
          setSessionTakeoverNotice(null);
        }
        setAuthHydrated(true);
        setCurrentUser(loggedUser);
        setRole(resolvedRole);
        setActiveTab(resolvedRole === 'admin' ? 'admin' : 'courts');
      } catch (err: any) {
        setAuthMessage({
          type: 'error',
          text:
            err?.message === 'AUTH_TIMEOUT'
              ? '서버 응답이 지연되고 있습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.'
              : '로그인 처리 중 일시적인 오류가 발생했습니다. 다시 시도해 주세요.',
        });
      } finally {
        setAuthLoading(false);
      }
    }
  };

  // 관리자 전용 로그인 모달 상태 (관리자 아이디·비번 미입력/불일치 시 입장 불가)
  const [showAdminLoginModal, setShowAdminLoginModal] = useState<boolean>(false);
  // 새 기기 로그인 시 이전 접속 기기 종료 안내 배너 메시지
  const [sessionTakeoverNotice, setSessionTakeoverNotice] = useState<string | null>(null);
  const [adminLoginId, setAdminLoginId] = useState<string>('');
  const [adminLoginPw, setAdminLoginPw] = useState<string>('');
  const [adminLoginError, setAdminLoginError] = useState<string>('');

  // 마이페이지 내 정보 수정 상태 (관리자/일반회원 공통 · 기본 비활성화, 수정 버튼 클릭 시 활성화)
  const [isEditingMyProfile, setIsEditingMyProfile] = useState<boolean>(false);
  // 마이페이지 '대회별 참가 성적 & 승률 반영 히스토리' 아코디언 상태 (기본값: 닫힘)
  const [showMyHistoryAccordion, setShowMyHistoryAccordion] = useState<boolean>(false);
  const [editMyUsername, setEditMyUsername] = useState<string>('');
  const [editMyName, setEditMyName] = useState<string>('');
  const [editMyGender, setEditMyGender] = useState<'M' | 'F'>('M');
  const [editMyGrade, setEditMyGrade] = useState<string>('은배');
  const [editMyBirthDate, setEditMyBirthDate] = useState<string>('');
  const [editMyPhone, setEditMyPhone] = useState<string>('');
  const [editMyAvatarUrl, setEditMyAvatarUrl] = useState<string>('');
  const [isUploadingMyAvatar, setIsUploadingMyAvatar] = useState<boolean>(false);
  const [editMyPassword, setEditMyPassword] = useState<string>('');
  const [editMyConfirmPassword, setEditMyConfirmPassword] = useState<string>('');
  const [showMyPassword, setShowMyPassword] = useState<boolean>(false);
  const [myInfoSavedMsg, setMyInfoSavedMsg] = useState<string>('');

  const resetMyProfileFormFromUser = (user: RegisteredPlayer) => {
    setEditMyUsername(user.username || user.email || '');
    setEditMyName(user.name || '');
    setEditMyGender(user.gender === 'F' ? 'F' : 'M');
    setEditMyGrade(user.grade || '은배');
    setEditMyBirthDate(user.birthDate || '');
    setEditMyPhone(user.phone || '');
    setEditMyAvatarUrl((user as any).avatarUrl || '');
    setEditMyPassword('');
    setEditMyConfirmPassword('');
    setShowMyPassword(false);
  };

  const handleSelectMyAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('이미지 파일만 업로드할 수 있습니다.');
      return;
    }
    setIsUploadingMyAvatar(true);
    try {
      const compressedDataUrl = await compressAvatarImageFile(file, 160);
      setEditMyAvatarUrl(compressedDataUrl);
    } catch (err: any) {
      alert(err?.message || '사진 처리 중 오류가 발생했습니다.');
    } finally {
      setIsUploadingMyAvatar(false);
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (currentUser) {
      resetMyProfileFormFromUser(currentUser);
      setIsEditingMyProfile(false);
      setShowMyHistoryAccordion(false);
      setMyInfoSavedMsg('');
    }
  }, [currentUser?.id]);

  // 본인 정보(아이디 · 비밀번호 · 이름 · 성별 · 등급 · 연락처) 수정 저장 핸들러 (Supabase Auth + public.users 실시간 반영)
  const handleSaveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;

    const trimmedId = editMyUsername.trim();
    const trimmedName = editMyName.trim();
    const trimmedPw = editMyPassword.trim();
    const trimmedConfirmPw = editMyConfirmPassword.trim();

    if (trimmedId.length < 2) {
      alert('아이디(ID)는 최소 2자 이상 입력해 주세요. (이메일 형식 불필요)');
      return;
    }

    const isDuplicateId = registeredPlayers.some(
      (p) =>
        p.id !== currentUser.id &&
        ((p.username && p.username.toLowerCase() === trimmedId.toLowerCase()) ||
          (p.email && p.email.toLowerCase() === trimmedId.toLowerCase()))
    );
    if (isDuplicateId) {
      alert(`이미 다른 회원이 사용 중인 아이디(${trimmedId})입니다. 다른 아이디를 입력해 주세요.`);
      return;
    }

    if (!trimmedName) {
      alert('이름을 입력해 주세요.');
      return;
    }

    if (trimmedPw.length > 0) {
      if (trimmedPw.length < 6) {
        alert('새 비밀번호는 최소 6자 이상 입력해 주세요.');
        return;
      }
      if (trimmedPw !== trimmedConfirmPw) {
        alert('새 비밀번호와 비밀번호 확인이 일치하지 않습니다.');
        return;
      }
    }

    const computedManAge = calculateKoreanManAge(editMyBirthDate);
    const resolvedEmail = toAuthEmail(trimmedId);

    // 1. Supabase public.users 테이블 프로필 업데이트
    // (public.users 실제 컬럼만 사용, 부가 정보는 push_subscription JSONB 메타데이터에 저장)
    const { data: updatedRows, error: updateError } = await updateUserInPublicUsers(
      currentUser.id,
      {
        username: trimmedId,
        email: resolvedEmail,
        name: trimmedName,
        gender: editMyGender,
        grade: editMyGrade,
        role: currentUser.role === 'admin' ? 'admin' : 'member',
        status: 'approved',
        birth_date: editMyBirthDate || null,
        age: computedManAge !== null ? computedManAge : currentUser.age ?? null,
        phone: editMyPhone.trim() || '',
        avatar_url: editMyAvatarUrl || null,
        ...(trimmedPw.length > 0 ? { admin_override_pw_hash: null } : {}),
      }
    );
    const updatedRow = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows;

    if (updateError) {
      alert(`내 정보 저장 중 오류가 발생했습니다: ${updateError.message}`);
      return;
    }

    // 2. 비밀번호 변경 요청 시 Supabase Auth 비밀번호 업데이트
    if (trimmedPw.length > 0) {
      const { error: pwErr } = await supabase.auth.updateUser({
        password: trimmedPw,
      });
      if (pwErr) {
        alert(`비밀번호 변경 중 오류가 발생했습니다: ${pwErr.message}`);
        return;
      }
    }

    const normalized = mapSupabaseUserRow(updatedRow);
    const updatedUser: RegisteredPlayer = {
      ...currentUser,
      ...(normalized as RegisteredPlayer),
      username: trimmedId,
      email: resolvedEmail,
      name: trimmedName,
      gender: editMyGender,
      grade: editMyGrade,
      birthDate: editMyBirthDate || undefined,
      age: computedManAge !== null ? computedManAge : currentUser.age,
      phone: editMyPhone.trim(),
      avatarUrl: editMyAvatarUrl || undefined,
    } as RegisteredPlayer;

    setCurrentUser(updatedUser);
    await fetchUsersFromSupabase();
    setEditMyPassword('');
    setEditMyConfirmPassword('');
    setShowMyPassword(false);
    setIsEditingMyProfile(false);
    const savedAgeLabel = formatManAgeLabel(updatedUser.birthDate, updatedUser.age);
    setMyInfoSavedMsg(
      `✅ 내 정보가 Supabase DB에 실시간 저장되었습니다! (아이디: ${updatedUser.username}${
        savedAgeLabel ? ` · ${savedAgeLabel} 실력균등 반영` : ''
      }${trimmedPw ? ' · 비밀번호 변경 완료' : ''})`
    );
  };

  // 관리자 아이디·비밀번호 엄격 인증 후 관리자 모드 입장 (경량 1건 검증 + 비차단 세션 동기화)
  const handleAdminLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminLoginError('');
    const trimmedAdminId = adminLoginId.trim().toLowerCase();
    const trimmedAdminPw = adminLoginPw.trim();

    if (!trimmedAdminId || !trimmedAdminPw) {
      setAdminLoginError('관리자 아이디와 비밀번호를 모두 입력해야 관리자 모드로 입장할 수 있습니다.');
      return;
    }

    const withAdminTimeout = <T,>(promise: Promise<T>, ms = 10000): Promise<T> =>
      Promise.race([
        promise,
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error('ADMIN_AUTH_TIMEOUT')), ms)
        ),
      ]);

    setAuthLoading(true);
    try {
      const resolvedAdminEmail = toAuthEmail(trimmedAdminId);

      // 1) Supabase Auth 로그인 검증 (최대 10초)
      let { data: signInData, error: signInError } = await withAdminTimeout(
        signInWithLoginId(trimmedAdminId, trimmedAdminPw),
        10000
      );

      // 기본 admin 계정이 아직 Supabase에 등록되지 않은 경우 즉시 생성 후 1회 재시도
      if (
        (signInError || !signInData?.user) &&
        (trimmedAdminId === 'admin' || resolvedAdminEmail.startsWith('admin@'))
      ) {
        await withAdminTimeout(ensureDefaultAdminAccount(), 6000).catch((err) => {
          console.warn('[AdminAuth] ensureDefaultAdminAccount notice:', err);
        });
        const retryResult = await withAdminTimeout(
          signInWithLoginId(trimmedAdminId, trimmedAdminPw),
          10000
        );
        signInData = retryResult.data;
        signInError = retryResult.error;
      }

      if (signInError || !signInData?.user) {
        if (signInError) {
          console.error('[AdminAuth] signInWithLoginId failed:', signInError);
        }
        setAdminLoginError(
          '❌ 관리자 아이디 또는 비밀번호가 일치하지 않습니다. 관리자 인증 없이는 입장할 수 없습니다.'
        );
        return;
      }

      // 2) 해당 관리자 계정 1건만 경량 컬럼(push_subscription 대용량 JSONB 제외)으로 조회
      let adminRow: any = null;
      try {
        const adminRowRes = await withAdminTimeout(
          supabase
            .from('users')
            .select('id, name, gender, grade, role, status, created_at')
            .eq('id', signInData.user.id)
            .maybeSingle(),
          6000
        );
        if (adminRowRes?.error) {
          console.error('[AdminAuth] public.users lookup error:', adminRowRes.error);
        }
        adminRow = adminRowRes?.data ?? null;
      } catch (rowErr) {
        console.error('[AdminAuth] public.users lookup timeout/error (falling back to auth metadata):', rowErr);
      }

      const authMetaRole = signInData.user.user_metadata?.role;
      const isDefaultAdminAccount =
        trimmedAdminId === 'admin' || resolvedAdminEmail.startsWith('admin@');

      const adminProfile = mapSupabaseUserRow(
        adminRow || {
          id: signInData.user.id,
          name: signInData.user.user_metadata?.name || '관리자',
          role: authMetaRole === 'admin' || isDefaultAdminAccount ? 'admin' : 'member',
          status: 'approved',
          ...signInData.user.user_metadata,
        }
      );

      // Auth에는 admin이 있으나 public.users 레코드가 없는 경우 백그라운드로 자동 보완
      if (!adminRow && adminProfile?.role === 'admin') {
        saveUserToPublicUsers({
          id: signInData.user.id,
          name: adminProfile.name || '관리자',
          gender: adminProfile.gender || 'M',
          grade: adminProfile.grade || '금배',
          role: 'admin',
          status: 'approved',
          username: trimmedAdminId,
          email: resolvedAdminEmail,
        }).catch(() => {});
      }

      if (!adminProfile || adminProfile.role !== 'admin') {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        setAdminLoginError('❌ 관리자(admin) 권한이 부여되지 않은 계정입니다.');
        return;
      }

      const adminUser: RegisteredPlayer = {
        ...(adminProfile as RegisteredPlayer),
        id: signInData.user.id,
        username: trimmedAdminId,
        email: resolvedAdminEmail,
        role: 'admin',
        status: 'approved',
        approvalStatus: 'approved',
      };

      // 3) 인증 완료 즉시 관리자 권한 확정 및 화면 전환 (세션 동기화 지연을 기다리지 않음)
      try {
        localStorage.setItem(
          'sun_tennis_session_state',
          JSON.stringify({
            user: adminUser,
            role: 'admin',
            isAdmin: true,
            activeTab: 'admin',
            tourPhase,
            updatedAt: Date.now(),
          })
        );
      } catch {}

      setSessionTakeoverNotice(null);
      setAuthHydrated(true);
      setCurrentUser(adminUser);
      setRole('admin');
      setActiveTab('admin');
      setShowAdminLoginModal(false);
      setAdminLoginId('');
      setAdminLoginPw('');
      setAdminLoginError('');

      // 4) 단일 세션 등록(activeSessionId / clientDeviceId) 및 회원 목록 조회는 비차단 백그라운드 실행
      void registerActiveSession(adminUser.id, trimmedAdminId)
        .then((sessionResult) => {
          const previousSession = sessionResult?.previousSession ?? null;
          if (previousSession) {
            let timeSuffix = '';
            if (previousSession.updatedAt) {
              const d = new Date(previousSession.updatedAt);
              if (!Number.isNaN(d.getTime())) {
                const hh = String(d.getHours()).padStart(2, '0');
                const mm = String(d.getMinutes()).padStart(2, '0');
                timeSuffix = ` (${hh}:${mm} 접속)`;
              }
            }
            setSessionTakeoverNotice(
              `기존에 [${previousSession.deviceLabel}]에서 접속 중이던 세션${timeSuffix}이 종료되었습니다. 현재 기기에서 로그인이 유지됩니다.`
            );
          }
        })
        .catch((sessErr) => {
          console.error('[AdminAuth] background registerActiveSession error:', sessErr);
        });

      void fetchUsersFromSupabase().catch(() => {});
    } catch (err: any) {
      console.error('[AdminAuth] handleAdminLoginSubmit error:', err);
      setAdminLoginError(
        err?.message === 'ADMIN_AUTH_TIMEOUT'
          ? '⏱️ 관리자 인증 응답이 지연되었습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.'
          : '❌ 관리자 로그인 처리 중 오류가 발생했습니다. 다시 시도해 주세요.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  // 로그아웃 핸들러 (Supabase Auth 세션 종료 + 단일 활성 세션 정리)
  const handleLogout = async () => {
    try {
      await clearActiveSession(
        currentUser?.id,
        currentUser?.username || currentUser?.email
      );
      await supabase.auth.signOut({ scope: 'local' });
      localStorage.removeItem('sun_tennis_session_state');
    } catch {}
    setSessionTakeoverNotice(null);
    setCurrentUser(null);
    setRole('member');
    setActiveTab('courts');
    setPassword('');
    setConfirmPassword('');
    setAuthMessage(null);
  };

  // 동일 아이디 동시 로그인 방지: 다른 기기/브라우저에서 더 최신 로그인이 발생하면 이전 기기 세션만 즉시 종료
  useEffect(() => {
    if (!currentUser?.id) return;
    let cancelled = false;
    const uid = currentUser.id;
    const lid = currentUser.username || currentUser.email || uid;

    const verifySession = async () => {
      if (cancelled) return;
      const result = await checkActiveSessionValidity(uid, lid);
      if (cancelled || result.valid) return;

      const reason =
        result.reason || '다른 기기에서 새로 접속하여 현재 기기에서 자동 로그아웃되었습니다.';
      try {
        // 새 기기의 원격 active_session_id는 건드리지 않고 현재(이전) 기기만 로컬 로그아웃
        clearLocalActiveSessionOnly();
        await supabase.auth.signOut({ scope: 'local' });
        localStorage.removeItem('sun_tennis_session_state');
      } catch {}
      setSessionTakeoverNotice(null);
      setCurrentUser(null);
      setRole('member');
      setActiveTab('courts');
      setPassword('');
      setConfirmPassword('');
      setAuthMessage({ type: 'error', text: reason });
      alert(`⚠️ ${reason}`);
    };

    const intervalId = window.setInterval(verifySession, 10000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void verifySession();
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === SESSION_REGISTRY_STORAGE_KEY) {
        void verifySession();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorage);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorage);
    };
  }, [currentUser?.id, currentUser?.username, currentUser?.email]);

  // ============================================================================
  // [백버튼 단계별 뒤로가기 히스토리 스택 & 2회 연속 입력 시 앱 종료 확인 알람]
  // ============================================================================
  const navHistoryRef = useRef<
    Array<{ tab: 'courts' | 'kdk' | 'tournament' | 'mypage' | 'admin'; phase: 'qualifying' | 'main' }>
  >([]);
  const prevRouteRef = useRef<{
    tab: 'courts' | 'kdk' | 'tournament' | 'mypage' | 'admin';
    phase: 'qualifying' | 'main';
  }>({ tab: activeTab, phase: tourPhase });
  const isGoingBackRef = useRef<boolean>(false);
  const [navHistoryCount, setNavHistoryCount] = useState<number>(0);

  // 로그인 상태가 바뀔 때(로그인/로그아웃) 이전 화면 히스토리 초기화
  useEffect(() => {
    navHistoryRef.current = [];
    setNavHistoryCount(0);
    prevRouteRef.current = { tab: activeTab, phase: tourPhase };
  }, [currentUser?.id]);

  // 탭 또는 토너먼트 단계가 변경될 때마다 이전 단계 자동 기록
  useEffect(() => {
    if (!currentUser) return;
    if (isGoingBackRef.current) {
      isGoingBackRef.current = false;
      prevRouteRef.current = { tab: activeTab, phase: tourPhase };
      return;
    }
    const prev = prevRouteRef.current;
    if (prev.tab !== activeTab || prev.phase !== tourPhase) {
      navHistoryRef.current = [...navHistoryRef.current.slice(-29), prev];
      setNavHistoryCount(navHistoryRef.current.length);
      prevRouteRef.current = { tab: activeTab, phase: tourPhase };
    }
  }, [activeTab, tourPhase, currentUser]);

  const handleGoPreviousStep = useCallback((): boolean => {
    // 1) 열려 있는 모달/팝업이 있으면 최상단 모달부터 닫기
    if (showAdminLoginModal) {
      setShowAdminLoginModal(false);
      return true;
    }
    if (selectedCourt) {
      setSelectedCourt(null);
      return true;
    }
    if (courtEditTarget) {
      setCourtEditTarget(null);
      return true;
    }
    if (showNewTourModal) {
      setShowNewTourModal(false);
      return true;
    }
    if (showKdkOverallBoard) {
      setShowKdkOverallBoard(false);
      return true;
    }

    // 2) 로그인 전 화면: 회원가입 탭이면 로그인 탭으로 전단계 이동
    if (!currentUser) {
      if (isSignUp) {
        setIsSignUp(false);
        setAuthMessage(null);
        return true;
      }
      return false; // 로그인 첫 화면(루트) -> 2회 백버튼 앱 종료 확인 흐름으로
    }

    // 3) 로그인 후 화면: 저장된 직전 단계 히스토리로 순차 이동
    if (navHistoryRef.current.length > 0) {
      const nextStack = [...navHistoryRef.current];
      const prevStep = nextStack.pop()!;
      navHistoryRef.current = nextStack;
      setNavHistoryCount(nextStack.length);
      isGoingBackRef.current = true;
      const safeTab = prevStep.tab === 'admin' && !isAdmin ? 'courts' : prevStep.tab;
      setActiveTab(safeTab);
      setTourPhase(prevStep.phase);
      return true;
    }

    // 4) 히스토리가 비어 있어도 하위 단계(토너먼트 본선)나 기본 홈 탭 외 화면이면 기본 탭으로 복귀
    if (activeTab === 'tournament' && tourPhase === 'main') {
      isGoingBackRef.current = true;
      setTourPhase('qualifying');
      return true;
    }

    const homeTab = isAdmin ? 'admin' : 'courts';
    if (activeTab !== homeTab) {
      isGoingBackRef.current = true;
      setActiveTab(homeTab);
      return true;
    }

    // 5) 더 이상 돌아갈 전단계가 없는 최상위 화면 -> false 반환 (2회 입력 시 종료 확인 알람)
    return false;
  }, [
    showAdminLoginModal,
    selectedCourt,
    courtEditTarget,
    showNewTourModal,
    showKdkOverallBoard,
    currentUser,
    isSignUp,
    isAdmin,
    activeTab,
    tourPhase,
  ]);

  const {
    showExitConfirmModal,
    backToastMessage,
    isAppExited,
    triggerBackAction,
    cancelExitApp,
    confirmExitApp,
    restartApp,
  } = useAppBackHandler({
    onGoPreviousStep: handleGoPreviousStep,
    doublePressWindowMs: 2500,
  });

  // 앱 종료 확인 후 브라우저 환경 종료 완료 화면
  if (isAppExited) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-xs bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center text-2xl shadow-lg">
            ☀️
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-black text-white">앱이 종료되었습니다</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              썬 테니스 클럽 앱을 이용해 주셔서 감사합니다.
              <br />
              브라우저 탭을 닫거나 아래 버튼으로 다시 실행할 수 있습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={restartApp}
            className="w-full py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black rounded-xl text-xs transition shadow-md cursor-pointer"
          >
            🔄 앱 다시 실행하기
          </button>
        </div>
      </div>
    );
  }

  // 새로고침 직후 로컬 로그인 세션 복원 중일 때 깜빡임/초기화 방지
  if (!authHydrated) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center text-2xl shadow-lg animate-pulse">
            ☀️
          </div>
          <p className="text-xs font-bold text-slate-400">썬 테니스 클럽 화면을 불러오는 중...</p>
        </div>
      </div>
    );
  }

  // ============================================================================
  // [로그인 & 회원가입 화면]: 로그인하지 않은 경우 첫 화면으로 표시
  // ============================================================================
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-amber-400 selection:text-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-4xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6 items-center">
          
          {/* 좌측 클럽 브랜딩 배너 */}
          <div className="relative rounded-3xl overflow-hidden shadow-2xl border border-amber-500/20 bg-slate-900">
            <img
              src="/sun-tennis-hero.jpg"
              alt="썬 테니스 클럽"
              className="w-full h-48 lg:h-[540px] object-cover object-center"
              onError={(e: any) => {
                e.target.src = '/sun-banner.png';
              }}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/70 to-transparent flex flex-col justify-end p-6">
              <div className="flex items-center gap-2 mb-2">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 uppercase tracking-wider">
                  Official Club
                </span>
                <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-400 bg-emerald-950/80 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                  실시간 코트 연동
                </span>
              </div>
              <h1 className="text-2xl lg:text-3xl font-black text-white flex items-center gap-2">
                <span className="text-amber-400 text-3xl">☀️</span>
                <span className="bg-gradient-to-r from-amber-200 via-amber-400 to-orange-400 bg-clip-text text-transparent">
                  썬 테니스 클럽
                </span>
              </h1>
              <p className="text-xs lg:text-sm text-slate-300 font-medium mt-2 leading-relaxed">
                실시간 코트 스코어 중계 · KDK 복식 대진표 자동 생성 · 예선/본선 토너먼트 및 개인 랭킹 통합 관리 시스템
              </p>
              <div className="hidden lg:grid grid-cols-3 gap-2 mt-5 pt-4 border-t border-slate-800/80 text-center text-xs">
                <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-amber-400 font-black block text-sm">실시간 코트</span>
                  <span className="text-[11px] text-slate-400">자동·수동 배정</span>
                </div>
                <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-emerald-400 font-black block text-sm">KDK / 토너먼트</span>
                  <span className="text-[11px] text-slate-400">대회 기록 관리</span>
                </div>
                <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-orange-400 font-black block text-sm">공식 전적</span>
                  <span className="text-[11px] text-slate-400">승률/득실 랭킹</span>
                </div>
              </div>
            </div>
          </div>

          {/* 우측 로그인 / 회원가입 카드 폼 */}
          <div className="bg-slate-900/95 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-5 backdrop-blur-xl">
            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[11px] font-extrabold mb-1">
                <span>🎾</span>
                <span>SUN TENNIS CLUB MEMBERSHIP</span>
              </div>
              <h2 className="text-xl font-black text-white">
                {isSignUp ? '신규 클럽 회원가입' : '클럽 회원 로그인'}
              </h2>
              <p className="text-xs text-slate-400">
                {isSignUp
                  ? '이메일 없이 사용할 아이디와 비밀번호만 입력해 간편하게 가입하세요.'
                  : '아이디와 비밀번호를 입력해 로그인하거나 회원가입 버튼을 눌러주세요.'}
              </p>
            </div>

            {authMessage && (
              <div
                className={`p-3 rounded-xl text-xs font-bold border ${
                  authMessage.type === 'error'
                    ? 'bg-red-950/60 border-red-500/40 text-red-300'
                    : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {authMessage.text}
              </div>
            )}

            {/* 로그인 & 회원가입 통합 폼 (아이디 + 비밀번호 기반, 이메일 형식 불필요) */}
            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {/* 아이디 입력 (이메일 주소 불필요) */}
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  아이디 (ID) <span className="text-amber-400">*</span>
                  <span className="text-[10px] text-slate-400 font-normal ml-1.5">
                    (이메일 형식 불필요 · 영문/숫자/한글 가능)
                  </span>
                </label>
                <input
                  type="text"
                  placeholder={isSignUp ? '사용할 아이디 입력 (예: sun01, chulsoo)' : '아이디 입력 (예: chulsoo, admin)'}
                  value={loginId}
                  onChange={(e) => {
                    setLoginId(e.target.value);
                    if (loginIdDupStatus !== 'idle') setLoginIdDupStatus('idle');
                  }}
                  onBlur={async () => {
                    if (!isSignUp) return;
                    const trimmed = loginId.trim();
                    if (trimmed.length < 2) {
                      setLoginIdDupStatus('idle');
                      return;
                    }
                    setLoginIdDupStatus('checking');
                    const res = await checkDuplicateLoginId(trimmed, registeredPlayers);
                    setLoginIdDupStatus(res.isDuplicate ? 'duplicate' : 'available');
                  }}
                  className={`w-full px-4 py-2.5 bg-slate-950 border rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 ${
                    isSignUp && loginIdDupStatus === 'duplicate'
                      ? 'border-rose-500 focus:ring-rose-400'
                      : isSignUp && loginIdDupStatus === 'available'
                      ? 'border-emerald-500/70 focus:ring-emerald-400'
                      : 'border-slate-800 focus:ring-amber-400'
                  }`}
                  required
                />
                {isSignUp && loginIdDupStatus === 'checking' && (
                  <p className="mt-1 text-[11px] text-slate-400">아이디 중복 여부를 확인 중입니다...</p>
                )}
                {isSignUp && loginIdDupStatus === 'duplicate' && (
                  <p className="mt-1 text-[11px] font-bold text-rose-400">
                    ⚠️ 이미 사용 중이거나 신청된 아이디입니다. 다른 아이디를 입력해 주세요.
                  </p>
                )}
                {isSignUp && loginIdDupStatus === 'available' && (
                  <p className="mt-1 text-[11px] font-semibold text-emerald-400">
                    ✓ 사용 가능한 아이디입니다.
                  </p>
                )}
              </div>

              {/* 비밀번호 입력 */}
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  비밀번호 <span className="text-amber-400">*</span>
                </label>
                <input
                  type="password"
                  placeholder="비밀번호 입력 (4자 이상)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={4}
                  className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  required
                />
              </div>

              {isSignUp && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      비밀번호 확인 <span className="text-amber-400">*</span>
                    </label>
                    <input
                      type="password"
                      placeholder="비밀번호 다시 입력"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      minLength={4}
                      className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      이름 (실명) <span className="text-amber-400">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="예: 홍길동"
                      value={signUpName}
                      onChange={(e) => setSignUpName(e.target.value)}
                      className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      required
                    />
                  </div>

                  <BirthDateSelector
                    value={signUpBirthDate}
                    onChange={setSignUpBirthDate}
                    required
                    accent="emerald"
                    label="생년월일 (출생년도 · 월 · 일)"
                    helperText="출생년월일을 입력하면 만 나이가 자동 계산되어 KDK·대회 실력 균등 배정에 반영됩니다."
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">
                        성별 <span className="text-amber-400">*</span>
                      </label>
                      <select
                        value={signUpGender}
                        onChange={(e) => setSignUpGender(e.target.value as 'M' | 'F')}
                        className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      >
                        <option value="M">남성 (남)</option>
                        <option value="F">여성 (여)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1">
                        테니스 등급(부수) <span className="text-amber-400">*</span>
                      </label>
                      <select
                        value={signUpGrade}
                        onChange={(e) => setSignUpGrade(e.target.value)}
                        className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-amber-300 font-bold focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      >
                        {GRADE_OPTIONS.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">
                      휴대폰 번호 <span className="text-slate-500 font-normal">(선택)</span>
                    </label>
                    <input
                      type="tel"
                      placeholder="010-1234-5678"
                      value={signUpPhone}
                      onChange={(e) => setSignUpPhone(e.target.value)}
                      className="w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    />
                  </div>
                </>
              )}

              {/* 중복 없는 단일 로그인 · 회원가입 버튼 영역 */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                {!isSignUp ? (
                  <>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="py-3 font-black rounded-xl text-sm shadow-lg transition flex items-center justify-center gap-1.5 cursor-pointer bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 text-slate-950 shadow-amber-500/20"
                    >
                      <span>🔑</span>
                      <span>{authLoading ? '처리 중...' : '로그인'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsSignUp(true);
                        setAuthMessage(null);
                      }}
                      className="py-3 font-black rounded-xl text-sm transition flex items-center justify-center gap-1.5 cursor-pointer bg-emerald-950/50 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-500/40"
                    >
                      <span>✨</span>
                      <span>회원가입</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setIsSignUp(false);
                        setAuthMessage(null);
                      }}
                      className="py-3 font-black rounded-xl text-sm transition flex items-center justify-center gap-1.5 cursor-pointer bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                    >
                      <span>🔑</span>
                      <span>로그인</span>
                    </button>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="py-3 font-black rounded-xl text-sm shadow-lg transition flex items-center justify-center gap-1.5 cursor-pointer bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 shadow-emerald-500/20"
                    >
                      <span>✨</span>
                      <span>{authLoading ? '처리 중...' : '회원가입 신청'}</span>
                    </button>
                  </>
                )}
              </div>
              {isSignUp && (
                <p className="text-[11px] text-center text-amber-300/90 bg-amber-950/40 border border-amber-500/30 rounded-xl py-2 px-3">
                  ⏳ 회원가입 신청 후 운영자(관리자)의 확인 및 승인이 완료되면 로그인하여 접속할 수 있습니다.
                </p>
              )}
            </form>

            {/* 하단 관리자 전용 입장 버튼 (관리자 아이디·비번 인증 필수) */}
            <div className="pt-3 border-t border-slate-800 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  setAdminLoginId('');
                  setAdminLoginPw('');
                  setAdminLoginError('');
                  setShowAdminLoginModal(true);
                }}
                className="w-full py-2.5 bg-gradient-to-r from-red-500/20 via-amber-500/20 to-orange-500/20 hover:from-amber-500/30 hover:to-orange-500/30 text-amber-300 border border-amber-500/40 font-black rounded-xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
              >
                <span>👑</span>
                <span>관리자 입장 (관리자 아이디·비밀번호 인증)</span>
              </button>

              <p className="text-[10px] text-center text-slate-500 pt-0.5">
                💡 일반 로그인 시 회원전용으로 접속되며, 관리자 모드는 관리자 계정 인증 후 입장 가능합니다.
              </p>
            </div>
          </div>
        </div>

        {/* [관리자 전용 아이디·비밀번호 인증 모달] */}
        {showAdminLoginModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-amber-500/40 w-full max-w-sm rounded-3xl p-6 shadow-2xl space-y-4">
              <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-black text-amber-400 flex items-center gap-1.5">
                    <span>👑</span> 관리자 전용 인증 로그인
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdminLoginModal(false)}
                  className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 flex items-center justify-center font-bold text-xs cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {adminLoginError && (
                <div className="p-2.5 rounded-xl bg-red-950/70 border border-red-500/40 text-red-300 text-xs font-bold">
                  {adminLoginError}
                </div>
              )}

              <form onSubmit={handleAdminLoginSubmit} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    관리자 아이디 <span className="text-amber-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={adminLoginId}
                    onChange={(e) => setAdminLoginId(e.target.value)}
                    placeholder="관리자 아이디 입력"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    관리자 비밀번호 <span className="text-amber-400">*</span>
                  </label>
                  <input
                    type="password"
                    value={adminLoginPw}
                    onChange={(e) => setAdminLoginPw(e.target.value)}
                    placeholder="관리자 비밀번호 입력"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                    required
                  />
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAdminLoginModal(false)}
                    className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs cursor-pointer"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl text-xs shadow-lg cursor-pointer"
                  >
                    👑 관리자 인증 입장
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <AppBackExitOverlay
          backToastMessage={backToastMessage}
          showExitConfirmModal={showExitConfirmModal}
          onCancelExit={cancelExitApp}
          onConfirmExit={confirmExitApp}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-amber-400 selection:text-slate-900">
      <div className="w-full max-w-7xl mx-auto flex flex-col lg:flex-row justify-center items-start lg:gap-8 lg:p-6 min-h-screen">
        
        {/* ======================================================== */}
        {/* [PC 전용 사이드바: 브랜드 & 대회 기록 & 퀵 컨트롤러] */}
        {/* ======================================================== */}
        <aside className="hidden lg:flex flex-col w-[380px] shrink-0 sticky top-6 space-y-4">
          <div className="relative rounded-3xl overflow-hidden shadow-2xl border border-amber-500/20 group">
            <img
              src="/sun-tennis-hero.jpg"
              alt="썬 테니스 클럽"
              className="w-full h-56 object-cover object-center group-hover:scale-105 transition-transform duration-700"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/60 to-transparent flex flex-col justify-end p-5">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 uppercase tracking-wider shadow-sm">
                  Official Club
                </span>
                {isTournamentInProgress ? (
                  <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    실시간 가동 중
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] font-bold text-slate-400 bg-slate-900/80 px-2 py-0.5 rounded-full border border-slate-700">
                    <span className="w-2 h-2 rounded-full bg-slate-500" />
                    대기 중 (진행 대회 없음)
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-black tracking-tight text-white flex items-center gap-2 drop-shadow-md">
                <span className="text-amber-400">☀️</span> 썬 테니스 클럽
              </h1>
              <p className="text-xs text-slate-300 mt-1 line-clamp-2">
                태양처럼 뜨거운 열정! 관리자 코트 생성, 자동/수동 선수 배정 및 대회 기록 관리 시스템
              </p>
            </div>
          </div>

          {/* 현재 진행 대회 안내 카드 (운영관리 탭에서만 노출) */}
          {activeTab === 'admin' && (
          <div className="bg-gradient-to-br from-amber-950/40 via-slate-900 to-slate-900 border border-amber-500/30 rounded-3xl p-4 shadow-xl space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-full border border-amber-400/20">
                ACTIVE TOURNAMENT
              </span>
            </div>

            <div>
              <h3 className="text-sm font-black text-white leading-snug">{currentTournament.name}</h3>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-1">
                <span>📅 진행일: <strong className="text-amber-300">{currentTournament.date}</strong></span>
                <span>•</span>
                <span>방식: <strong className="text-emerald-300">{currentTournament.format === 'kdk' ? 'KDK 순환' : '예선/본선'}</strong></span>
              </div>
            </div>

            {/* 대회 히스토리 셀렉터 */}
            <div className="pt-2 border-t border-slate-800 space-y-2 w-full max-w-full overflow-hidden">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold text-slate-400">
                  📜 대회 기록 관리 ({tournamentHistory.length}개)
                </label>
                {isAdmin && tournamentHistory.length > 0 && currentTournament.id !== 'tour-empty' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteTournament(currentTournament.id)}
                    className="text-[10px] px-2 py-0.5 rounded-lg bg-red-950/70 hover:bg-red-900 text-red-300 border border-red-500/40 font-bold cursor-pointer transition shrink-0"
                  >
                    🗑️ 선택 대회 삭제
                  </button>
                )}
              </div>
              <select
                value={currentTournament.id}
                onChange={(e) => {
                  const selected = tournamentHistory.find((t) => t.id === e.target.value);
                  if (selected) setCurrentTournament(selected);
                }}
                className="w-full max-w-full bg-slate-950 border border-slate-800 rounded-xl p-2 text-xs text-white focus:outline-none truncate"
              >
                {tournamentHistory.length === 0 ? (
                  <option value="tour-empty">개설된 대회가 없습니다</option>
                ) : (
                  tournamentHistory.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.status === 'completed' ? '종료' : '진행중'}] {t.name} ({t.date})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
          )}

          {/* PC 메뉴 바로가기 */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-4 shadow-xl space-y-2">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-2">시스템 메뉴 바로가기</p>
            <div className="grid grid-cols-1 gap-1.5">
              <button
                onClick={() => setActiveTab('courts')}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition text-left ${
                  activeTab === 'courts'
                    ? 'bg-amber-400/10 text-amber-300 border border-amber-400/30 shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <span className="text-base">🎾</span>
                <div className="flex-1">
                  <p className="leading-tight">코트 현황 & 선수 배정</p>
                  <p className="text-[10px] text-slate-500 font-normal">
                    {isTournamentInProgress ? `총 ${courts?.length || 0}개 코트 가동 중` : '가동 중인 코트 없음'}
                  </p>
                </div>
              </button>

              {currentTournament.format === 'kdk' && (
                <button
                  onClick={() => setActiveTab('kdk')}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition text-left ${
                    activeTab === 'kdk'
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 shadow-xs'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="text-base">🔄</span>
                  <div className="flex-1">
                    <p className="leading-tight">KDK 파트너 순환 진행</p>
                    <p className="text-[10px] text-slate-500 font-normal">개인 승점제 월례회 대진표</p>
                  </div>
                </button>
              )}

              {currentTournament.format === 'tournament' && (
                <button
                  onClick={() => setActiveTab('tournament')}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition text-left ${
                    activeTab === 'tournament'
                      ? 'bg-amber-500/15 text-amber-300 border border-amber-400/30 shadow-xs'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="text-base">🏆</span>
                  <div className="flex-1">
                    <p className="leading-tight">예선 & 본선 토너먼트</p>
                    <p className="text-[10px] text-slate-500 font-normal">조별 풀리그 & 4강/결승</p>
                  </div>
                </button>
              )}

              <button
                onClick={() => setActiveTab('mypage')}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition text-left ${
                  activeTab === 'mypage'
                    ? 'bg-amber-400/10 text-amber-300 border border-amber-400/30 shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <span className="text-base">👤</span>
                <div className="flex-1">
                  <p className="leading-tight">VIP 마이페이지</p>
                  <p className="text-[10px] text-slate-500 font-normal">개인 전적 & 승률 랭킹</p>
                </div>
              </button>

              {isAdmin && (
                <button
                  onClick={() => setActiveTab('admin')}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-xs font-bold transition text-left cursor-pointer ${
                    activeTab === 'admin'
                      ? 'bg-red-400/10 text-red-300 border border-red-400/30 shadow-xs'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="text-base">⚙️</span>
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <p className="leading-tight">운영자 관리 센터</p>
                      {pendingApprovalCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black animate-pulse">
                          승인대기 {pendingApprovalCount}
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-500 font-normal">가입승인 · 회원수정·취소 & 대회관리</p>
                  </div>
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* ======================================================== */}
        {/* [모바일 프레임 / 메인 모바일 네이티브 레이아웃] */}
        {/* ======================================================== */}
        <main className="w-full max-w-md bg-slate-950 min-h-screen lg:min-h-[900px] lg:rounded-[42px] lg:border-[8px] lg:border-slate-800/80 shadow-2xl overflow-hidden flex flex-col relative pb-24">
          
          {/* 상단 썬 클럽 모바일 헤더 */}
          <header className="sticky top-0 z-40 bg-slate-950/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex justify-between items-center shadow-lg">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={triggerBackAction}
                title={navHistoryCount > 0 ? '이전 단계로 이동' : '뒤로가기 (2회 누르면 앱 종료 확인)'}
                className="w-8 h-8 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-amber-300 flex items-center justify-center text-sm font-black transition cursor-pointer shrink-0"
              >
                ←
              </button>
              <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-lg shadow-amber-500/20 text-lg shrink-0">
                ☀️
              </div>
              <div>
                <h2 className="text-sm font-black text-white tracking-tight flex items-center gap-1.5">
                  {currentUser.name} 회원님
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold">
                    {currentUser.grade}
                  </span>
                </h2>
                <p className="text-[10px] text-slate-400 font-medium">
                  {isAdmin ? '👑 관리자 전용 운영 모드' : '🎾 썬 테니스 클럽 회원 전용 뷰'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span
                className={`px-2 py-1 rounded-xl text-[10px] font-extrabold border ${
                  isAdmin
                    ? 'bg-red-500/20 text-red-300 border-red-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                }`}
              >
                {isAdmin ? '👑 관리자 모드' : '👤 회원전용'}
              </span>
              <button
                onClick={handleLogout}
                className="px-2 py-1 rounded-xl text-[10px] font-bold bg-slate-800 hover:bg-red-950/80 text-slate-300 hover:text-red-300 border border-slate-700 hover:border-red-500/40 transition cursor-pointer"
              >
                로그아웃
              </button>
            </div>
          </header>

          {/* 메인 탭 컨텐츠 영역 */}
          <div className="p-4 space-y-4 flex-1">
            {/* 새 기기 로그인 시 이전 접속 기기 종료 안내 배너 */}
            {sessionTakeoverNotice && (
              <div className="bg-sky-950/85 border border-sky-500/40 rounded-2xl p-3 shadow-lg flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0">
                  <span className="text-base shrink-0 mt-0.5">🔐</span>
                  <p className="text-xs font-bold text-sky-200 leading-relaxed break-keep">
                    {sessionTakeoverNotice}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSessionTakeoverNotice(null)}
                  className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-sky-900/80 hover:bg-sky-800 text-sky-200 border border-sky-500/30 shrink-0 cursor-pointer"
                >
                  확인
                </button>
              </div>
            )}

            {/* 1) 개설된 대회가 없을 때의 간결한 상단 안내 배너 */}
            {hasNoTournament && activeTab !== 'mypage' && (
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 shadow-md flex items-center gap-2.5">
                <span className="text-xl shrink-0">ℹ️</span>
                <span className="text-xs font-bold text-slate-300">개설된 대회가 없습니다</span>
              </div>
            )}

            {/* 🔒 종료된 대회 잠금(Read-Only) 안내 배너 (개설된 대회가 있는 실제 종료 대회 열람 시에만 표시, VIP 마이페이지 제외) */}
            {!hasNoTournament && isTournamentLocked && activeTab !== 'mypage' && (
              <div className="bg-gradient-to-r from-rose-950/90 via-slate-900 to-amber-950/80 border border-rose-500/50 rounded-2xl p-3.5 shadow-xl flex items-center gap-3">
                <span className="text-2xl shrink-0">🔒</span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white">
                      종료된 대회 (읽기 전용)
                    </span>
                    <span className="text-xs font-black text-rose-300">
                      {currentTournament?.name || '종료된 대회'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                    🔒 종료된 대회입니다. 데이터 무결성을 위해 관리자도 경기 결과, 점수 및 선수 배정을 수정할 수 없습니다.
                  </p>
                </div>
              </div>
            )}
            
            {/* 대회 정보 상단 배너 & 관리자 새 대회 개설 버튼 (운영관리 탭에서만 노출) */}
            {activeTab === 'admin' && (
            <div className="bg-gradient-to-r from-amber-950/70 via-slate-900 to-slate-900 p-3.5 rounded-2xl border border-amber-500/30 shadow-lg space-y-2">
              <div className="flex justify-between items-center flex-wrap gap-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-md border border-amber-400/20">
                  🏆 현재 진행 대회
                </span>
                <div className="flex items-center gap-1.5">
                  {isAdmin && currentTournament.status !== 'completed' && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingTournamentRecord(currentTournament);
                        setShowEditTourModal(true);
                      }}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-[11px] font-black transition flex items-center gap-1 shadow-xs cursor-pointer border border-emerald-400/30"
                      title="진행 중인 대회의 참여선수 추가 및 그룹/코트 배정을 수정합니다"
                    >
                      <span>⚙️</span>
                      <span>진행중 대회 수정</span>
                    </button>
                  )}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setShowNewTourModal(true)}
                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-[11px] font-black transition flex items-center gap-1 shadow-xs cursor-pointer"
                    >
                      <span>+</span>
                      <span>새 대회 개설</span>
                    </button>
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-black text-white truncate">{currentTournament.name}</h3>
                <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                  <span>📅 진행일: <strong className="text-amber-300">{currentTournament.date}</strong></span>
                  <span>•</span>
                  <span>방식: <strong className="text-emerald-300">{currentTournament.format === 'kdk' ? 'KDK 순환' : '예선/본선'}</strong></span>
                  <span>•</span>
                  <span className={currentTournament.status === 'completed' ? 'text-slate-400 font-bold' : 'text-emerald-400 font-bold'}>
                    {currentTournament.status === 'completed' ? '🏁 종료됨' : '🔴 진행중'}
                  </span>
                </div>
              </div>

              {tournamentHistory.length > 1 && (
                <div className="pt-1.5 border-t border-slate-800/80 flex items-center gap-2 w-full max-w-full overflow-hidden">
                  <span className="text-[10px] font-bold text-slate-400 shrink-0">📜 대회 기록 보기:</span>
                  <select
                    value={currentTournament.id}
                    onChange={(e) => {
                      const selected = tournamentHistory.find((t) => t.id === e.target.value);
                      if (selected) setCurrentTournament(selected);
                    }}
                    className="w-full min-w-0 max-w-full flex-1 bg-slate-950/90 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-amber-200 font-bold focus:outline-none truncate"
                  >
                    {tournamentHistory.map((t) => (
                      <option key={t.id} value={t.id}>
                        [{t.status === 'completed' ? '과거/종료' : '현재진행'}] {t.name} ({t.date})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            )}

            {/* ---------------------------------------------------- */}
            {/* [탭 1]: 실시간 코트 현황 & 관리자 코트/선수 배정 패널 */}
            {/* ---------------------------------------------------- */}
            {activeTab === 'courts' && (
              <SafeBoundary title="코트 현황 & 선수 배정">
                {/* [최상단 컴팩트 진행 대회 표시 바] */}
                {activeTournament ? (
                  <div className="mb-3 bg-gradient-to-r from-amber-950/80 via-slate-900 to-slate-900 border border-amber-500/35 rounded-xl py-2.5 px-3.5 shadow-md flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-400 text-slate-950 whitespace-nowrap shrink-0 flex items-center gap-1 shadow-xs">
                        <span>🏆</span>
                        <span>진행 중 대회</span>
                      </span>
                      <span
                        className="text-xs font-black text-white truncate min-w-0"
                        title={activeTournament?.name || (activeTournament as any)?.title || ''}
                      >
                        {activeTournament?.name || (activeTournament as any)?.title || '진행 중 대회'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-300 whitespace-nowrap shrink-0">
                      <span className="font-mono text-amber-300 font-bold">{activeTournament.date}</span>
                      <span className="text-slate-600 font-bold">·</span>
                      <span className="text-emerald-300 font-bold">
                        {activeTournament.format === 'kdk' ? 'KDK 순환' : '예선/본선'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mb-3 bg-slate-900/90 border border-slate-800 rounded-xl py-2.5 px-3.5 shadow-sm flex items-center gap-2 text-xs text-slate-400">
                    <span className="text-sm shrink-0">ℹ️</span>
                    <span className="font-bold whitespace-nowrap shrink-0">현재 진행 중인 대회가 없습니다</span>
                  </div>
                )}

                {isTournamentInProgress && currentTournament?.format === 'tournament' ? (
                  <TournamentCourtBoard
                    key={currentTournament.id}
                    tournamentId={currentTournament.id}
                    tournamentName={`${currentTournament.name} (${currentTournament.date})`}
                    initialCourtCount={currentTournament.courtCount || courts.length || 2}
                    qualifyingAdvanceCount={currentTournament.qualifyingAdvanceCount || 2}
                    participants={
                      currentTournament.participants && currentTournament.participants.length > 0
                        ? currentTournament.participants
                        : approvedPlayers.map((p) => ({
                            id: p.id,
                            name: p.name,
                            grade: p.grade,
                            age: p.age,
                          }))
                    }
                    isAdmin={isAdmin}
                    isLocked={isTournamentLocked}
                    onNavigateToTournamentTab={() => setActiveTab('tournament')}
                  />
                ) : isTournamentInProgress ? (
                  <div className="space-y-3">
                    {/* 한 줄 얇은 코트 운영 요약 배지 바 (코트 수 + 진행/대기 + 진행 중 그룹 요약) */}
                    {(() => {
                      const playingCourts = courts.filter((c) => c.status === 'playing');
                      const playingCnt = playingCourts.length;
                      const waitingCnt = courts.filter((c) => c.status !== 'playing' && c.status !== 'completed').length;
                      const completedCnt = courts.filter((c) => c.status === 'completed').length;

                      let kdkCourtsRaw: any[] = [];
                      try {
                        const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
                        if (raw) {
                          const parsed = JSON.parse(raw);
                          if (Array.isArray(parsed)) kdkCourtsRaw = parsed;
                        }
                      } catch {}

                      const activeGroupLabels: string[] = [];
                      playingCourts.forEach((c) => {
                        let label = (c.activeGroupName || '').trim();
                        if (!label) {
                          const mapped = Object.entries(groupCourtMapping || {})
                            .filter(([, nums]) => Array.isArray(nums) && nums.includes(c.courtNumber))
                            .map(([gKey]) => gKey.replace(/그룹$/g, '').trim())
                            .filter(Boolean);
                          if (mapped.length > 0) {
                            label = mapped.map((m) => `${m}그룹`).join(' · ');
                          }
                        }
                        if (!label) {
                          const foundIdx = kdkCourtsRaw.findIndex((kc: any) => kc.courtNumber === c.courtNumber);
                          if (foundIdx >= 0) {
                            label = kdkCourtsRaw[foundIdx].groupName || `${String.fromCharCode(65 + foundIdx)}그룹`;
                          }
                        }
                        if (!label) {
                          label = `${String.fromCharCode(64 + Math.max(1, c.courtNumber))}그룹`;
                        }
                        // '그룹그룹' 중복 방어 정규화
                        label = label.replace(/(그룹)+/g, '그룹').trim();
                        if (label && !activeGroupLabels.includes(label)) {
                          activeGroupLabels.push(label);
                        }
                      });

                      let activeSummaryText = '대기중';
                      if (activeGroupLabels.length > 0) {
                        activeSummaryText = `${activeGroupLabels.join(' · ')} 진행중`;
                      } else if (completedCnt > 0 && completedCnt === courts.length) {
                        activeSummaryText = '전체 종료';
                      }

                      return (
                        <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                            <span className="font-black text-amber-300">🏟️ {courts.length}코트</span>
                            <span className="text-slate-600">·</span>
                            <span className="font-bold text-emerald-400">진행 {playingCnt}</span>
                            <span className="text-slate-600">/</span>
                            <span className="font-bold text-slate-300">대기 {waitingCnt}</span>
                          </div>
                          <span
                            className={`text-[11px] font-bold truncate min-w-0 text-right ${
                              playingCnt > 0 ? 'text-emerald-300' : 'text-slate-400'
                            }`}
                            title={activeSummaryText}
                          >
                            {activeSummaryText}
                          </span>
                        </div>
                      );
                    })()}

                    {!isAdmin && (
                      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 shadow-md flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-amber-400/10 text-amber-400 border border-amber-400/20 flex items-center justify-center text-sm font-bold">
                            🏟️
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-black text-white">실시간 코트 운영 현황</span>
                              <span className="text-[10px] text-amber-400 bg-amber-400/10 px-1.5 py-0.2 rounded font-bold">
                                총 {courts.length}개 코트 가동 중
                              </span>
                            </div>
                          </div>
                        </div>
                        <span className="text-[10px] font-extrabold text-emerald-400 bg-emerald-950/70 border border-emerald-500/30 px-2 py-1 rounded-lg shrink-0">
                          🔴 LIVE 실시간
                        </span>
                      </div>
                    )}

                    {/* [이관] 그룹별 선수 상태 관리 패널 (참여/대기/휴식/기권 제어 · KDK 순환 대기자 실시간 연동) */}
                    {(() => {
                      const _ver = kdkStorageVersion;
                      let kdkCourtsData: any[] = [];
                      try {
                        const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
                        if (raw) {
                          const parsed = JSON.parse(raw);
                          if (Array.isArray(parsed)) kdkCourtsData = parsed;
                        }
                      } catch {}
                      if (kdkCourtsData.length === 0) return null;

                      const activeStatusCourt =
                        kdkCourtsData.find((c: any) => c.courtNumber === selectedStatusCourtNum) ||
                        kdkCourtsData[0];
                      const activeCNum = activeStatusCourt?.courtNumber || 1;
                      const displayPlayers: any[] = activeStatusCourt?.players || [];
                      const restingCnt = displayPlayers.filter((p) => p.isResting && !p.isWithdrawn).length;
                      const withdrawnCnt = displayPlayers.filter((p) => p.isWithdrawn).length;

                      const getGroupTitleForCourt = (cNum: number, idx: number) => {
                        const matched = Object.entries(groupCourtMapping).find(
                          ([_, cNums]) => Array.isArray(cNums) && cNums.includes(cNum)
                        );
                        if (matched) return matched[0];
                        return `${String.fromCharCode(65 + idx)}그룹`;
                      };

                      return (
                        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 shadow-lg space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-xs font-black text-amber-300 flex items-center gap-1 whitespace-nowrap shrink-0">
                                <span>👥</span> 그룹별 선수 상태 관리
                              </span>
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-bold border border-slate-700 whitespace-nowrap shrink-0">
                                총 {displayPlayers.length}명
                              </span>
                              {restingCnt > 0 && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-950/80 text-amber-400 font-bold border border-amber-500/40 whitespace-nowrap shrink-0">
                                  휴식 {restingCnt}명
                                </span>
                              )}
                              {withdrawnCnt > 0 && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-950/80 text-rose-400 font-bold border border-rose-500/40 whitespace-nowrap shrink-0">
                                  기권 {withdrawnCnt}명
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowCourtsPlayerStatusPanel((prev) => !prev)}
                              className="px-2.5 py-1 text-[11px] font-black rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 transition cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {showCourtsPlayerStatusPanel ? '접기 ▲' : '열기 ▼'}
                            </button>
                          </div>

                          {showCourtsPlayerStatusPanel && (
                            <div className="space-y-2.5 pt-2 border-t border-slate-800">
                              {/* 그룹 선택 탭 */}
                              <div className="flex flex-wrap gap-1.5">
                                {kdkCourtsData.map((kc: any, idx: number) => {
                                  const gLabel = getGroupTitleForCourt(kc.courtNumber, idx);
                                  const isSel = kc.courtNumber === activeCNum;
                                  return (
                                    <button
                                      key={kc.courtNumber}
                                      type="button"
                                      onClick={() => setSelectedStatusCourtNum(kc.courtNumber)}
                                      className={`px-2.5 py-1 rounded-xl text-[11px] font-black border transition cursor-pointer whitespace-nowrap shrink-0 ${
                                        isSel
                                          ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                                      }`}
                                    >
                                      {gLabel} ({(kc.players || []).length}명)
                                    </button>
                                  );
                                })}
                              </div>


                              {/* 선수 목록 */}
                              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                                {displayPlayers.map((p: any) => {
                                  const isResting = Boolean(p.isResting);
                                  const isWithdrawn = Boolean(p.isWithdrawn);
                                  const isPlayingNow = courts.some(
                                    (c) =>
                                      c.status === 'playing' &&
                                      ([...c.teamA, ...c.teamB].some((m) => m.includes(p.name)))
                                  );
                                  return (
                                    <div
                                      key={p.id}
                                      className={`flex items-center justify-between gap-2 p-2 rounded-xl border text-xs ${
                                        isWithdrawn
                                          ? 'bg-rose-950/25 border-rose-900/50 opacity-75'
                                          : isResting
                                          ? 'bg-amber-950/25 border-amber-500/40'
                                          : isPlayingNow
                                          ? 'bg-emerald-950/25 border-emerald-500/40'
                                          : 'bg-slate-950/80 border-slate-800'
                                      }`}
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                        <GradeBadge grade={p.grade} size="sm" />
                                        <span className="font-bold text-white truncate">{p.name}</span>
                                        {isWithdrawn ? (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-600 text-white font-black whitespace-nowrap shrink-0">
                                            기권
                                          </span>
                                        ) : isResting ? (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-black whitespace-nowrap shrink-0">
                                            휴식중
                                          </span>
                                        ) : isPlayingNow ? (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 font-black whitespace-nowrap shrink-0">
                                            경기중
                                          </span>
                                        ) : (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold whitespace-nowrap shrink-0">
                                            대기중
                                          </span>
                                        )}
                                      </div>
                                      {isAdmin && (
                                        <div className="flex items-center gap-1 shrink-0">
                                          {!isWithdrawn && (
                                            <button
                                              type="button"
                                              onClick={() => handleToggleCourtPlayerResting(activeCNum, p.id)}
                                              className={`px-2 py-1 rounded-lg text-[10px] font-black border transition cursor-pointer whitespace-nowrap shrink-0 ${
                                                isResting
                                                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                  : 'bg-slate-900 hover:bg-slate-800 text-amber-300 border-amber-500/40'
                                              }`}
                                            >
                                              {isResting ? '▶ 복귀' : '⏸️ 휴식'}
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (!isWithdrawn && isPlayingNow) {
                                                const cleanPName = (p.name || '')
                                                  .replace(/^테스트_/, '')
                                                  .replace(/\d+$/, '')
                                                  .trim();
                                                const matchMember = (m: string) =>
                                                  m.includes(p.name) || (cleanPName.length > 0 && m.includes(cleanPName));
                                                const playingCourt = courts.find(
                                                  (c) =>
                                                    c.status === 'playing' &&
                                                    [...c.teamA, ...c.teamB].some(matchMember)
                                                );
                                                if (playingCourt) {
                                                  const withdrawnSide: 'A' | 'B' = playingCourt.teamA.some(matchMember)
                                                    ? 'A'
                                                    : 'B';
                                                  const curA = Math.max(0, Number(playingCourt.scoreA) || 0);
                                                  const curB = Math.max(0, Number(playingCourt.scoreB) || 0);
                                                  const nextScoreA =
                                                    withdrawnSide === 'A' ? curA : Math.max(6, curA);
                                                  const nextScoreB =
                                                    withdrawnSide === 'B' ? curB : Math.max(6, curB);
                                                  setPendingWithdrawConfirm({
                                                    courtNum: playingCourt.courtNumber,
                                                    kdkCourtNum: activeCNum,
                                                    playerId: p.id,
                                                    playerName: p.name,
                                                    playerGrade: p.grade,
                                                    court: playingCourt,
                                                    withdrawnSide,
                                                    nextScoreA,
                                                    nextScoreB,
                                                  });
                                                  return;
                                                }
                                              }
                                              handleToggleCourtPlayerWithdrawn(activeCNum, p.id);
                                            }}
                                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer whitespace-nowrap shrink-0 ${
                                              isWithdrawn
                                                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                : 'bg-slate-900 hover:bg-slate-800 text-rose-300 border-rose-500/40'
                                            }`}
                                          >
                                            {isWithdrawn ? '↺ 기권해제' : '기권'}
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* 코트 카드 리스트 (새 대회가 개설되고 실제 진행 중일 때만 노출) */}
                    <div className="space-y-3">
                      {courts.map((court) => {
                        const isMyAssignedCourt =
                          Boolean(currentUser?.name) &&
                          (court.teamA.some((m) => m.includes(currentUser.name)) ||
                            court.teamB.some((m) => m.includes(currentUser.name)));

                        // 해당 코트가 속한 실제 그룹명 확인 (groupCourtMapping -> KDK 코트 메타/순번 -> 코트 번호 기준 A/B/C...그룹)
                        const assignedGroups = Object.entries(groupCourtMapping)
                          .filter(([_, cNums]) => Array.isArray(cNums) && cNums.includes(court.courtNumber))
                          .map(([gName]) => gName.replace('그룹', ''));

                        // 해당 코트의 KDK 진행 순서 번호 및 저장된 그룹명 확인
                        let currentGameNum = 1;
                        let kdkResolvedGroupName = '';
                        try {
                          const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
                          if (rawKdk) {
                            const parsed = JSON.parse(rawKdk);
                            if (Array.isArray(parsed)) {
                              const targetIdx = parsed.findIndex((c: any) => c.courtNumber === court.courtNumber);
                              const targetCourt = targetIdx >= 0 ? parsed[targetIdx] : null;
                              if (targetCourt) {
                                if (targetCourt.groupName) {
                                  kdkResolvedGroupName = targetCourt.groupName;
                                } else {
                                  kdkResolvedGroupName = `${String.fromCharCode(65 + targetIdx)}그룹`;
                                }
                                if (Array.isArray(targetCourt.games)) {
                                  const completedCount = targetCourt.games.filter((g: any) => g.completed).length;
                                  currentGameNum = completedCount + 1;
                                }
                              }
                            }
                          }
                        } catch {}

                        const hasExplicitGroupMapping = Object.keys(groupCourtMapping || {}).length > 0;
                        const defaultOrdinalGroupName = hasExplicitGroupMapping
                          ? '그룹 미지정'
                          : `${String.fromCharCode(64 + Math.max(1, court.courtNumber))}그룹`;
                        const courtGroupName =
                          assignedGroups.length > 0
                            ? `${assignedGroups.join('·')}그룹`
                            : kdkResolvedGroupName || defaultOrdinalGroupName;

                        const nextMatch = getNextWaitingMatchForCourt(court.courtNumber);
                        const nextGameNum = nextMatch?.gameNumber || (currentGameNum + 1);
                        const isCourtLocked = isTournamentLocked || isCourtOrGroupFinished(court);

                        return (
                          <div
                            key={court.id}
                            className={`bg-slate-900/90 border rounded-2xl p-3 sm:p-4 shadow-xl space-y-3 relative overflow-hidden transition-all ${
                              isMyAssignedCourt
                                ? 'border-emerald-500/50 ring-1 ring-emerald-500/20'
                                : 'border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            {/* 코트 카드 헤더: 1번 코트 + 상태 + 액션 버튼 가로 일렬 배치 (겹침 없이 균일 높이 h-7) */}
                            <div className="flex items-center justify-between gap-1.5 w-full min-w-0 border-b border-slate-800 pb-2">
                              {/* 좌측 배지 영역 */}
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="h-7 px-2 rounded-lg text-xs font-semibold leading-none bg-amber-400 text-slate-950 whitespace-nowrap shrink-0 inline-flex items-center justify-center">
                                  {court.courtNumber}번 코트
                                </span>

                                {/* 현재 코트 배정/진행 그룹 배지 (타 그룹 반영 시 원본 그룹명 표시) */}
                                {(() => {
                                  const groupTitle =
                                    court.activeGroupName ||
                                    (assignedGroups.length > 0 ? `${assignedGroups.join('·')}그룹` : courtGroupName);
                                  const badgeText = court.status === 'playing' ? `${groupTitle} 경기중` : groupTitle;

                                  return (
                                    <span
                                      className={`h-7 px-2 rounded-lg text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center transition-colors ${
                                        court.status === 'playing'
                                          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                                          : 'bg-indigo-500/15 text-indigo-300 border border-indigo-400/30'
                                      }`}
                                    >
                                      {badgeText}
                                    </span>
                                  );
                                })()}

                                {court.status !== 'playing' && (
                                  <span
                                    className={`h-7 px-2 rounded-lg text-xs font-semibold leading-none whitespace-nowrap shrink-0 inline-flex items-center justify-center ${
                                      court.status === 'completed'
                                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                        : 'bg-slate-800 text-slate-400'
                                    }`}
                                  >
                                    {court.status === 'completed' ? '완료' : '대기'}
                                  </span>
                                )}
                                {isMyAssignedCourt && (
                                  <span className="h-7 px-2 rounded-lg text-xs font-semibold leading-none bg-emerald-500 text-slate-950 whitespace-nowrap shrink-0 inline-flex items-center justify-center">
                                    내 코트
                                  </span>
                                )}
                              </div>

                              {/* 우측 액션 버튼 영역 (관리자 전용: 경기종료 + 닫기 ✕ 균형 배치) */}
                              {isAdmin && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isCourtLocked}
                                    onClick={() => {
                                      if (isCourtLocked) return;
                                      const scoreMsg = getTennisScoreValidationMessage(court.scoreA, court.scoreB);
                                      if (scoreMsg) {
                                        alert(scoreMsg);
                                        return;
                                      }
                                      const resolvedLabel =
                                        court.activeGroupName ||
                                        (assignedGroups.length > 0 ? `${assignedGroups.join('·')}그룹` : courtGroupName);
                                      setPendingFinishCourt({
                                        court,
                                        groupLabel: resolvedLabel,
                                        gameNum: currentGameNum,
                                      });
                                    }}
                                    className={`h-7 px-2.5 rounded-lg text-xs font-semibold leading-none shadow-sm transition inline-flex items-center justify-center whitespace-nowrap shrink-0 ${
                                      isCourtLocked
                                        ? 'bg-slate-700 text-slate-400 opacity-40 cursor-not-allowed pointer-events-none'
                                        : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 cursor-pointer active:scale-95'
                                    }`}
                                    title={
                                      isCourtLocked
                                        ? '모든 경기가 종료되어 확정되었습니다'
                                        : '현재 경기 점수를 확정·종료하고 다음 선수를 자동 배정합니다'
                                    }
                                  >
                                    경기종료
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* 기권 선수가 포함된 경기 감지 시: 몰수패(6:0) vs 대타 투입 즉시 선택 배너 */}
                            {(() => {
                              if (court.status !== 'playing') return null;
                              let withdrawnNames: string[] = [];
                              try {
                                const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
                                if (rawKdk) {
                                  const parsed = JSON.parse(rawKdk);
                                  if (Array.isArray(parsed)) {
                                    parsed.forEach((kc: any) => {
                                      (kc.players || []).forEach((pl: any) => {
                                        if (pl?.isWithdrawn && pl?.name) {
                                          withdrawnNames.push(pl.name);
                                          const cl = pl.name.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
                                          if (cl) withdrawnNames.push(cl);
                                        }
                                      });
                                    });
                                  }
                                }
                              } catch {}
                              if (withdrawnNames.length === 0) return null;

                              let foundSide: 'A' | 'B' | null = null;
                              let foundIdx = -1;
                              let foundName = '';
                              (court.teamA || []).forEach((m, idx) => {
                                if (!foundSide && withdrawnNames.some((wn) => wn && m.includes(wn))) {
                                  foundSide = 'A';
                                  foundIdx = idx;
                                  foundName = m;
                                }
                              });
                              if (!foundSide) {
                                (court.teamB || []).forEach((m, idx) => {
                                  if (!foundSide && withdrawnNames.some((wn) => wn && m.includes(wn))) {
                                    foundSide = 'B';
                                    foundIdx = idx;
                                    foundName = m;
                                  }
                                });
                              }
                              if (!foundSide) return null;

                              return (
                                <div className="bg-rose-950/70 border border-rose-500/50 rounded-xl px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <span className="font-bold text-rose-200 min-w-0">
                                    ⚠️ 기권 선수(<strong className="text-white">{formatPlayerNameWithAge(foundName) || foundName}</strong>)가 포함된 경기입니다.
                                  </span>
                                  {isAdmin && !isCourtLocked && (
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => handleForfeitWithdrawnCourtMatch(court, foundSide!)}
                                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-black text-[10px] whitespace-nowrap cursor-pointer transition"
                                      >
                                        🏳️ 몰수패 (상대 6:0)
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setWithdrawnMatchModal({
                                            court,
                                            withdrawnSide: foundSide!,
                                            slotIdx: foundIdx,
                                            withdrawnPlayerName: foundName,
                                            selectedSubPlayerId: '',
                                          })
                                        }
                                        className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[10px] whitespace-nowrap cursor-pointer transition"
                                      >
                                        🔄 대타 투입
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* 스코어 보드 & 현재 경기 출전 선수 영역 (컴팩트 가로 배치) */}
                            <div className="bg-slate-950/85 border border-slate-800/90 rounded-xl p-2.5 space-y-2 overflow-hidden">
                              {/* 상단 경기 정보 및 선수 수정 버튼 */}
                              <div className="flex items-center justify-between gap-2 min-w-0">
                                <span className="text-[11px] font-black text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-md border border-amber-400/20 truncate">
                                  {court.activeGroupName || courtGroupName} · {court.courtNumber}코트 · 경기 {court.activeGameNumber || currentGameNum}
                                </span>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    disabled={isCourtLocked}
                                    onClick={() => {
                                      if (isCourtLocked) return;
                                      openCourtPlayerEditModal(court);
                                    }}
                                    className={`text-[11px] font-bold whitespace-nowrap shrink-0 transition ${
                                      isCourtLocked
                                        ? 'text-slate-500 opacity-40 cursor-not-allowed pointer-events-none'
                                        : 'text-slate-300 hover:text-amber-300 cursor-pointer'
                                    }`}
                                    title={isCourtLocked ? '종료된 경기의 선수는 수정할 수 없습니다' : '선수 수동 배정 및 수정'}
                                  >
                                    선수 수정
                                  </button>
                                )}
                              </div>

                              {/* 중앙 가로형 스코어 조절 바 ([-] 점수 [+] : [-] 점수 [+], 좌우 대칭 w-8 h-8) */}
                              <div className="flex items-center justify-center gap-2 bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-700/80 shadow-inner">
                                <div className="flex items-center gap-1.5">
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={isCourtLocked}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isCourtLocked) return;
                                        handleQuickAdjustCourtScore(court.id, 'A', -1);
                                      }}
                                      className={`w-8 h-8 rounded-lg font-black text-base flex items-center justify-center border shrink-0 transition shadow-xs ${
                                        isCourtLocked
                                          ? 'bg-slate-800 text-slate-500 border-slate-700 opacity-40 cursor-not-allowed pointer-events-none'
                                          : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-600 cursor-pointer active:scale-95'
                                      }`}
                                      title={isCourtLocked ? '종료된 경기 점수는 수정할 수 없습니다' : '좌측 팀 점수 1 감소'}
                                    >
                                      -
                                    </button>
                                  )}
                                  <span className="text-xl font-black text-amber-300 font-mono w-7 text-center select-none shrink-0">
                                    {court.scoreA}
                                  </span>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={isCourtLocked}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isCourtLocked) return;
                                        handleQuickAdjustCourtScore(court.id, 'A', 1);
                                      }}
                                      className={`w-8 h-8 rounded-lg font-black text-base flex items-center justify-center border shrink-0 transition shadow-xs ${
                                        isCourtLocked
                                          ? 'bg-slate-800 text-slate-500 border-slate-700 opacity-40 cursor-not-allowed pointer-events-none'
                                          : 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300 cursor-pointer active:scale-95'
                                      }`}
                                      title={isCourtLocked ? '종료된 경기 점수는 수정할 수 없습니다' : '좌측 팀 점수 1 증가'}
                                    >
                                      +
                                    </button>
                                  )}
                                </div>

                                <span className="text-sm font-black text-slate-400 px-1 shrink-0">:</span>

                                <div className="flex items-center gap-1.5">
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={isCourtLocked}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isCourtLocked) return;
                                        handleQuickAdjustCourtScore(court.id, 'B', -1);
                                      }}
                                      className={`w-8 h-8 rounded-lg font-black text-base flex items-center justify-center border shrink-0 transition shadow-xs ${
                                        isCourtLocked
                                          ? 'bg-slate-800 text-slate-500 border-slate-700 opacity-40 cursor-not-allowed pointer-events-none'
                                          : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-600 cursor-pointer active:scale-95'
                                      }`}
                                      title={isCourtLocked ? '종료된 경기 점수는 수정할 수 없습니다' : '우측 팀 점수 1 감소'}
                                    >
                                      -
                                    </button>
                                  )}
                                  <span className="text-xl font-black text-emerald-300 font-mono w-7 text-center select-none shrink-0">
                                    {court.scoreB}
                                  </span>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={isCourtLocked}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isCourtLocked) return;
                                        handleQuickAdjustCourtScore(court.id, 'B', 1);
                                      }}
                                      className={`w-8 h-8 rounded-lg font-black text-base flex items-center justify-center border shrink-0 transition shadow-xs ${
                                        isCourtLocked
                                          ? 'bg-slate-800 text-slate-500 border-slate-700 opacity-40 cursor-not-allowed pointer-events-none'
                                          : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-300 cursor-pointer active:scale-95'
                                      }`}
                                      title={isCourtLocked ? '종료된 경기 점수는 수정할 수 없습니다' : '우측 팀 점수 1 증가'}
                                    >
                                      +
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* 스코어 아래: 좌우 팀 선수 가로 한 줄 배치 (미배정/대기 시 빈 슬롯 표시) */}
                              {(() => {
                                const validTeamA = (court.teamA || []).filter(
                                  (m) => m && m !== '선수 배정 필요' && m !== '선수 수동 배정 필요' && m !== '선수 배정 대기'
                                );
                                const validTeamB = (court.teamB || []).filter(
                                  (m) => m && m !== '선수 배정 필요' && m !== '선수 수동 배정 필요' && m !== '선수 배정 대기'
                                );
                                const hasAssignedPlayers =
                                  court.status === 'playing' && (validTeamA.length > 0 || validTeamB.length > 0);

                                return (
                                  <div className="grid grid-cols-2 gap-1.5 w-full min-w-0">
                                    {/* 좌측 팀 A (가로 1줄 압축) */}
                                    <div
                                      onClick={() => {
                                        if (isAdmin && !isCourtLocked) openCourtPlayerEditModal(court);
                                      }}
                                      className={`w-full min-w-0 flex-1 min-h-[30px] bg-slate-900/85 px-1.5 py-1 rounded-lg border border-amber-500/30 flex flex-nowrap items-center justify-center gap-1 overflow-hidden transition ${
                                        isAdmin && !isCourtLocked ? 'cursor-pointer hover:border-amber-400/70' : ''
                                      }`}
                                    >
                                      {hasAssignedPlayers && validTeamA.length > 0 ? (
                                        validTeamA.map((m, idx) => {
                                          const clean = formatPlayerNameWithAge(m) || m;
                                          const gradeMatch = m.match(/\((금배|은배|동배|국화|개나리|시니어|테린이|신인)/);
                                          const grade = gradeMatch ? gradeMatch[1] : undefined;
                                          const rawName = m.split('(')[0].trim();
                                          const matchedMember = safeRegisteredPlayers.find(
                                            (rp) =>
                                              rp.name === rawName ||
                                              rp.name === clean ||
                                              formatPlayerNameWithAge(rp.name) === clean
                                          );
                                          const avatarUrl =
                                            (matchedMember as any)?.avatarUrl ||
                                            (matchedMember as any)?.photoUrl;
                                          return (
                                            <React.Fragment key={idx}>
                                              <div className="inline-flex items-center gap-0.5 min-w-0 text-[11px] sm:text-xs font-bold text-slate-100 leading-none">
                                                <PlayerAvatar avatarUrl={avatarUrl} name={clean} size="xs" />
                                                <span className="truncate">{clean}</span>
                                                <GradeBadge grade={grade} size="xs" />
                                              </div>
                                              {idx < validTeamA.length - 1 && (
                                                <span className="text-slate-600 text-[10px] shrink-0">/</span>
                                              )}
                                            </React.Fragment>
                                          );
                                        })
                                      ) : (
                                        <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap">
                                          미배정 (대기)
                                        </span>
                                      )}
                                    </div>

                                    {/* 우측 팀 B (가로 1줄 압축) */}
                                    <div
                                      onClick={() => {
                                        if (isAdmin && !isCourtLocked) openCourtPlayerEditModal(court);
                                      }}
                                      className={`w-full min-w-0 flex-1 min-h-[30px] bg-slate-900/85 px-1.5 py-1 rounded-lg border border-emerald-500/30 flex flex-nowrap items-center justify-center gap-1 overflow-hidden transition ${
                                        isAdmin && !isCourtLocked ? 'cursor-pointer hover:border-emerald-400/70' : ''
                                      }`}
                                    >
                                      {hasAssignedPlayers && validTeamB.length > 0 ? (
                                        validTeamB.map((m, idx) => {
                                          const clean = formatPlayerNameWithAge(m) || m;
                                          const gradeMatch = m.match(/\((금배|은배|동배|국화|개나리|시니어|테린이|신인)/);
                                          const grade = gradeMatch ? gradeMatch[1] : undefined;
                                          const rawName = m.split('(')[0].trim();
                                          const matchedMember = safeRegisteredPlayers.find(
                                            (rp) =>
                                              rp.name === rawName ||
                                              rp.name === clean ||
                                              formatPlayerNameWithAge(rp.name) === clean
                                          );
                                          const avatarUrl =
                                            (matchedMember as any)?.avatarUrl ||
                                            (matchedMember as any)?.photoUrl;
                                          return (
                                            <React.Fragment key={idx}>
                                              <div className="inline-flex items-center gap-0.5 min-w-0 text-[11px] sm:text-xs font-bold text-slate-100 leading-none">
                                                <PlayerAvatar avatarUrl={avatarUrl} name={clean} size="xs" />
                                                <span className="truncate">{clean}</span>
                                                <GradeBadge grade={grade} size="xs" />
                                              </div>
                                              {idx < validTeamB.length - 1 && (
                                                <span className="text-slate-600 text-[10px] shrink-0">/</span>
                                              )}
                                            </React.Fragment>
                                          );
                                        })
                                      ) : (
                                        <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap">
                                          미배정 (대기)
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>

                            {/* 2. 경기종료 전 '다음 대기 선수(NEXT)' 미리보기 박스 (KDK 대진 순서표 실시간 연동 + 타 그룹 연계 제어) */}
                            {(() => {
                              // kdkStorageVersion을 키로 참조하여 실시간 동적 재렌더링
                              const _ver = kdkStorageVersion;
                              const isCrossGroupMatch = Boolean((nextMatch as any)?.isCrossGroup);
                              const sourceGroupLabel = (nextMatch as any)?.sourceGroup || courtGroupName;
                              const hasManualPull = Boolean(manualCrossGroupNext[court.courtNumber]);
                              return (
                                <div className="bg-slate-950/80 border border-slate-750/90 rounded-xl p-2 text-[11px] space-y-1.5 shadow-inner">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-black text-amber-400 text-[11px] flex items-center gap-1 min-w-0">
                                      <span className="shrink-0">⏳</span>
                                      <span className="truncate">
                                        NEXT 대기 {nextMatch ? `· ${sourceGroupLabel} · ${court.courtNumber}코트 · 경기 ${nextGameNum}` : ''}
                                      </span>
                                      {isCrossGroupMatch && (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 font-bold whitespace-nowrap shrink-0">
                                          {sourceGroupLabel} 대기
                                        </span>
                                      )}
                                    </span>
                                    <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap shrink-0">
                                      {hasManualPull
                                        ? '반영하기 클릭'
                                        : nextMatch
                                        ? '종료 시 자동 투입'
                                        : '대기 없음'}
                                    </span>
                                  </div>
                                  {nextMatch ? (
                                    <div className="bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1.5 space-y-1">
                                      <div className="text-slate-200 font-bold text-[11px] sm:text-xs flex flex-nowrap items-center justify-between gap-1 overflow-hidden">
                                        <div className="text-emerald-300 flex flex-nowrap items-center gap-0.5 min-w-0 overflow-hidden">
                                          {nextMatch.teamA.map((pStr: string, pIdx: number) => {
                                            const clean = formatPlayerNameWithAge(pStr);
                                            const gMatch = pStr.match(/\((금배|은배|동배|국화|개나리|시니어|테린이|신인)/);
                                            const rawName = pStr.split('(')[0].trim();
                                            const matchedMember = safeRegisteredPlayers.find(
                                              (rp) =>
                                                rp.name === rawName ||
                                                rp.name === clean ||
                                                formatPlayerNameWithAge(rp.name) === clean
                                            );
                                            const avatarUrl =
                                              (matchedMember as any)?.avatarUrl ||
                                              (matchedMember as any)?.photoUrl;
                                            return (
                                              <React.Fragment key={pIdx}>
                                                <span className="inline-flex items-center gap-0.5 min-w-0">
                                                  <PlayerAvatar avatarUrl={avatarUrl} name={clean} size="xs" />
                                                  <span className="truncate">{clean}</span>
                                                  <GradeBadge grade={gMatch ? gMatch[1] : undefined} size="xs" />
                                                </span>
                                                {pIdx < nextMatch.teamA.length - 1 && <span className="text-slate-600 text-[10px] shrink-0">/</span>}
                                              </React.Fragment>
                                            );
                                          })}
                                        </div>
                                        <span className="text-slate-600 font-black text-[10px] shrink-0 px-0.5">VS</span>
                                        <div className="text-amber-300 flex flex-nowrap items-center justify-end gap-0.5 min-w-0 overflow-hidden">
                                          {nextMatch.teamB.map((pStr: string, pIdx: number) => {
                                            const clean = formatPlayerNameWithAge(pStr);
                                            const gMatch = pStr.match(/\((금배|은배|동배|국화|개나리|시니어|테린이|신인)/);
                                            const rawName = pStr.split('(')[0].trim();
                                            const matchedMember = safeRegisteredPlayers.find(
                                              (rp) =>
                                                rp.name === rawName ||
                                                rp.name === clean ||
                                                formatPlayerNameWithAge(rp.name) === clean
                                            );
                                            const avatarUrl =
                                              (matchedMember as any)?.avatarUrl ||
                                              (matchedMember as any)?.photoUrl;
                                            return (
                                              <React.Fragment key={pIdx}>
                                                <span className="inline-flex items-center gap-0.5 min-w-0">
                                                  <PlayerAvatar avatarUrl={avatarUrl} name={clean} size="xs" />
                                                  <span className="truncate">{clean}</span>
                                                  <GradeBadge grade={gMatch ? gMatch[1] : undefined} size="xs" />
                                                </span>
                                                {pIdx < nextMatch.teamB.length - 1 && <span className="text-slate-600 text-[10px] shrink-0">/</span>}
                                              </React.Fragment>
                                            );
                                          })}
                                        </div>
                                      </div>
                                      {(nextMatch.teamAWeight !== undefined || nextMatch.skillDiff !== undefined) && (
                                        <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5 border-t border-slate-800/60 font-mono">
                                          <span>밸런스 점수: {nextMatch.teamAWeight ?? 0} vs {nextMatch.teamBWeight ?? 0}</span>
                                          <span className="text-emerald-400 font-bold">실력차 {nextMatch.skillDiff ?? 0}점</span>
                                        </div>
                                      )}
                                      {/* NEXT 대기 경기에 기권 선수가 포함된 경우 사전 조치 배너 (몰수패 6:0 vs 대타 투입) */}
                                      {(() => {
                                        const nextWithdrawnNames: string[] = [];
                                        try {
                                          const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
                                          if (rawKdk) {
                                            const parsed = JSON.parse(rawKdk);
                                            if (Array.isArray(parsed)) {
                                              parsed.forEach((kc: any) => {
                                                (kc.players || []).forEach((pl: any) => {
                                                  if (pl?.isWithdrawn && pl?.name) {
                                                    nextWithdrawnNames.push(pl.name);
                                                    const cl = pl.name.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
                                                    if (cl) nextWithdrawnNames.push(cl);
                                                  }
                                                });
                                              });
                                            }
                                          }
                                        } catch {}
                                        if (nextWithdrawnNames.length === 0) return null;

                                        let nextWSide: 'A' | 'B' | null = null;
                                        let nextWIdx = -1;
                                        let nextWName = '';
                                        (nextMatch.teamA || []).forEach((m: string, idx: number) => {
                                          if (!nextWSide && nextWithdrawnNames.some((wn) => wn && m.includes(wn))) {
                                            nextWSide = 'A';
                                            nextWIdx = idx;
                                            nextWName = m;
                                          }
                                        });
                                        if (!nextWSide) {
                                          (nextMatch.teamB || []).forEach((m: string, idx: number) => {
                                            if (!nextWSide && nextWithdrawnNames.some((wn) => wn && m.includes(wn))) {
                                              nextWSide = 'B';
                                              nextWIdx = idx;
                                              nextWName = m;
                                            }
                                          });
                                        }
                                        if (!nextWSide) return null;

                                        const nextKdkCourtNum = (nextMatch as any)?.sourceCourtNumber ?? court.courtNumber;
                                        const nextKdkGameId = (nextMatch as any)?.gameId || (nextMatch as any)?.id;

                                        return (
                                          <div className="mt-1.5 bg-rose-950/75 border border-rose-500/50 rounded-lg px-2 py-1.5 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                                            <span className="font-bold text-rose-200 min-w-0">
                                              ⚠️ 대기 경기에 기권 선수(<strong className="text-white">{formatPlayerNameWithAge(nextWName) || nextWName}</strong>) 포함
                                            </span>
                                            {isAdmin && !isCourtLocked && (
                                              <div className="flex items-center gap-1 shrink-0">
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    handleForfeitWaitingKdkGame(
                                                      nextKdkCourtNum,
                                                      nextKdkGameId,
                                                      nextWName,
                                                      nextWSide!
                                                    )
                                                  }
                                                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-black text-[10px] whitespace-nowrap cursor-pointer transition"
                                                >
                                                  🏳️ 몰수패 (6:0)
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setWithdrawnMatchModal({
                                                      court,
                                                      withdrawnSide: nextWSide!,
                                                      slotIdx: nextWIdx,
                                                      withdrawnPlayerName: nextWName,
                                                      selectedSubPlayerId: '',
                                                      targetType: 'next',
                                                      targetKdkCourtNumber: nextKdkCourtNum,
                                                      targetKdkGameId: nextKdkGameId,
                                                      targetGameNumber: nextGameNum ?? undefined,
                                                    })
                                                  }
                                                  className="px-2 py-0.5 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[10px] whitespace-nowrap cursor-pointer transition"
                                                >
                                                  🔄 대타 투입
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  ) : (
                                    <div className="text-[11px] text-slate-400 py-1 font-bold flex items-center gap-1.5 text-emerald-400">
                                      <span>✅</span>
                                      <span>남은 대기 경기가 없습니다.</span>
                                    </div>
                                  )}

                                  {/* 관리자 전용: 타 그룹 대기 경기 연계 토글 & 즉시 가져오기 */}
                                  {isAdmin && (
                                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-800/80">
                                      <button
                                        type="button"
                                        onClick={() => setAllowCrossGroupNext((prev) => !prev)}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer whitespace-nowrap ${
                                          allowCrossGroupNext
                                            ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/50'
                                            : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
                                        }`}
                                      >
                                        타 그룹 대기 자동 연계: {allowCrossGroupNext ? '켜짐' : '꺼짐'}
                                      </button>
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        {hasManualPull && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() => handleApplyCrossGroupMatch(court.courtNumber)}
                                              className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-emerald-500 hover:bg-emerald-400 text-slate-950 border border-emerald-300 shadow-xs transition cursor-pointer whitespace-nowrap active:scale-95"
                                            >
                                              ✓ 반영하기
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setManualCrossGroupNext((prev) => {
                                                  const next = { ...prev };
                                                  delete next[court.courtNumber];
                                                  return next;
                                                })
                                              }
                                              className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition cursor-pointer whitespace-nowrap"
                                            >
                                              가져오기 취소
                                            </button>
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (crossGroupPickerCourtNum === court.courtNumber) {
                                              setCrossGroupPickerCourtNum(null);
                                            } else {
                                              setCrossGroupPickerCourtNum(court.courtNumber);
                                              setCrossGroupPickerSourceCourt(null);
                                              setCrossGroupCustomSlots(['', '', '', '']);
                                            }
                                          }}
                                          className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition cursor-pointer whitespace-nowrap ${
                                            crossGroupPickerCourtNum === court.courtNumber
                                              ? 'bg-amber-400 text-slate-950 border-amber-300'
                                              : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-400/40'
                                          }`}
                                        >
                                          {crossGroupPickerCourtNum === court.courtNumber
                                            ? '✕ 선택 창 닫기'
                                            : '+ 타 그룹 대기 가져오기'}
                                        </button>
                                      </div>
                                    </div>
                                  )}

                                  {/* 관리자 전용: 타 그룹 대기 팀/선수 직접 선택 패널 */}
                                  {isAdmin && crossGroupPickerCourtNum === court.courtNumber && (() => {
                                    let allKdkCourts: any[] = [];
                                    try {
                                      const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
                                      if (raw) {
                                        const parsed = JSON.parse(raw);
                                        if (Array.isArray(parsed)) allKdkCourts = parsed;
                                      }
                                    } catch {}

                                    const otherGroups = allKdkCourts
                                      .map((kc: any, idx: number) => {
                                        const mappedEntry = Object.entries(groupCourtMapping).find(
                                          ([_, cNums]) => Array.isArray(cNums) && cNums.includes(kc.courtNumber)
                                        );
                                        const gLabel =
                                          kc.groupName ||
                                          (mappedEntry ? mappedEntry[0] : `${String.fromCharCode(65 + idx)}그룹`);
                                        return { ...kc, resolvedGroupName: gLabel };
                                      })
                                      .filter((kc: any) => kc.courtNumber !== court.courtNumber);

                                    if (otherGroups.length === 0) {
                                      return (
                                        <div className="mt-2 p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-400 text-center">
                                          가져올 수 있는 타 그룹이 없습니다.
                                        </div>
                                      );
                                    }

                                    const activeOther =
                                      crossGroupPickerSourceCourt !== null
                                        ? otherGroups.find((g: any) => g.courtNumber === crossGroupPickerSourceCourt) || null
                                        : null;

                                    // 현재 코트가 비어 있는지('미배정 (대기)' 상태인지) 판별
                                    const isTargetCourtEmpty =
                                      court.status !== 'playing' ||
                                      (court.teamA || []).every(
                                        (m) => !m || m.includes('배정 필요') || m.includes('배정 대기')
                                      );

                                    // 현재 다른 코트에서 실제로 경기 중인 선수 이름 집합 (중복 투입 방지 · 대상 코트 제외)
                                    const liveBusyNames = new Set<string>();
                                    const livePlayingCourtGameKeys = new Set<string>();
                                    courts.forEach((c) => {
                                      if (c.status === 'playing' && c.courtNumber !== court.courtNumber) {
                                        const srcC = c.sourceCourtNumber || c.courtNumber;
                                        if (c.activeGameNumber) {
                                          livePlayingCourtGameKeys.add(`${srcC}:${c.activeGameNumber}`);
                                        }
                                        [...(c.teamA || []), ...(c.teamB || [])].forEach((s) => {
                                          const clean = s.split('(')[0].trim();
                                          if (clean && !clean.includes('배정')) {
                                            liveBusyNames.add(clean);
                                            const stripped = clean.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
                                            if (stripped) liveBusyNames.add(stripped);
                                          }
                                        });
                                      }
                                    });

                                    // 전체 보기(null) 또는 선택한 타 그룹의 미완료 대기 매치 전체 수집 (타 코트 진행 중 경기 제외)
                                    const targetGroupsForList = activeOther ? [activeOther] : otherGroups;
                                    const waitingGamesWithGroup: any[] = [];
                                    targetGroupsForList.forEach((og: any) => {
                                      (og.games || [])
                                        .filter(
                                          (g: any) =>
                                            !g.completed &&
                                            Array.isArray(g.teamA) &&
                                            Array.isArray(g.teamB) &&
                                            !livePlayingCourtGameKeys.has(`${og.courtNumber}:${g.gameNumber}`)
                                        )
                                        .forEach((g: any) => {
                                          const names = [
                                            g.teamA[0]?.name,
                                            g.teamA[1]?.name,
                                            g.teamB[0]?.name,
                                            g.teamB[1]?.name,
                                          ].filter(Boolean);
                                          const hasBusy = names.some((n: string) => {
                                            const stripped = n.replace(/^테스트_/, '').replace(/\d+$/, '').trim();
                                            return liveBusyNames.has(n) || (stripped && liveBusyNames.has(stripped));
                                          });
                                          waitingGamesWithGroup.push({
                                            ...g,
                                            sourceCourtNumber: og.courtNumber,
                                            sourceGroupName: og.resolvedGroupName,
                                            hasBusy,
                                          });
                                        });
                                    });

                                    // 출전 가능한 매치를 상단에, 경기중 포함 매치를 하단에 정렬
                                    waitingGamesWithGroup.sort((a, b) => {
                                      if (a.hasBusy !== b.hasBusy) return a.hasBusy ? 1 : -1;
                                      if (a.sourceCourtNumber !== b.sourceCourtNumber) {
                                        return a.sourceCourtNumber - b.sourceCourtNumber;
                                      }
                                      return (a.gameNumber || 0) - (b.gameNumber || 0);
                                    });

                                    const customTargetGroup = activeOther || otherGroups[0];
                                    const groupPlayers: any[] = (customTargetGroup?.players || []).filter(
                                      (p: any) => !p.isWithdrawn
                                    );

                                    // 빈 코트면 메인 경기 슬롯 즉시 투입, 진행 중 코트면 NEXT 대기에 예약
                                    const applyOrQueueCrossGroupMatch = (payload: {
                                      gameId: string;
                                      gameNumber: number;
                                      courtNumber: number;
                                      sourceGroup: string;
                                      teamA: string[];
                                      teamB: string[];
                                      teamAWeight?: number;
                                      teamBWeight?: number;
                                      skillDiff?: number;
                                    }) => {
                                      if (isTargetCourtEmpty) {
                                        // 원본 KDK 게임에 현재 투입된 코트 번호(playingOnCourtNumber) 기록 및 0:0 동기화
                                        try {
                                          const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
                                          if (rawKdk) {
                                            const parsedKdk = JSON.parse(rawKdk);
                                            if (Array.isArray(parsedKdk)) {
                                              const srcKc = parsedKdk.find((k: any) => k.courtNumber === payload.courtNumber);
                                              if (srcKc && Array.isArray(srcKc.games)) {
                                                const gIdx = srcKc.games.findIndex(
                                                  (g: any) => g.id === payload.gameId || g.gameNumber === payload.gameNumber
                                                );
                                                if (gIdx !== -1) {
                                                  srcKc.games[gIdx] = {
                                                    ...srcKc.games[gIdx],
                                                    scoreA: 0,
                                                    scoreB: 0,
                                                    playingOnCourtNumber: court.courtNumber,
                                                  };
                                                  localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(parsedKdk));
                                                  window.dispatchEvent(new CustomEvent('sun-tennis-kdk-sync'));
                                                }
                                              }
                                            }
                                          }
                                        } catch {}
                                        setCourts((prev) =>
                                          prev.map((c) => {
                                            if (c.courtNumber !== court.courtNumber) return c;
                                            return {
                                              ...c,
                                              status: 'playing',
                                              scoreA: 0,
                                              scoreB: 0,
                                              teamA: payload.teamA,
                                              teamB: payload.teamB,
                                              teamAWeight: payload.teamAWeight,
                                              teamBWeight: payload.teamBWeight,
                                              skillDiff: payload.skillDiff,
                                              activeGroupName: payload.sourceGroup,
                                              sourceCourtNumber: payload.courtNumber,
                                              activeGameNumber: payload.gameNumber,
                                            };
                                          })
                                        );
                                        setManualCrossGroupNext((prev) => {
                                          if (!prev[court.courtNumber]) return prev;
                                          const next = { ...prev };
                                          delete next[court.courtNumber];
                                          return next;
                                        });
                                      } else {
                                        setManualCrossGroupNext((prev) => ({
                                          ...prev,
                                          [court.courtNumber]: {
                                            ...payload,
                                            isCrossGroup: true,
                                          },
                                        }));
                                      }
                                      setCrossGroupPickerCourtNum(null);
                                    };

                                    return (
                                      <div className="mt-2 p-2.5 rounded-xl bg-slate-900/95 border border-amber-500/40 space-y-2.5 shadow-lg">
                                        {/* 타 그룹 선택 탭 (전체 보기 + 각 그룹 탭) */}
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                          <span className="text-[11px] font-black text-amber-300">
                                            🔄 타 그룹 대기 팀·선수 선택
                                          </span>
                                          <div className="flex flex-wrap gap-1">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setCrossGroupPickerSourceCourt(null);
                                                setCrossGroupCustomSlots(['', '', '', '']);
                                              }}
                                              className={`px-2 py-0.5 rounded-lg text-[10px] font-black border cursor-pointer transition ${
                                                activeOther === null
                                                  ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                                                  : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-emerald-400/50'
                                              }`}
                                            >
                                              전체 보기 ({otherGroups.reduce((sum: number, og: any) => sum + (og.games || []).filter((g: any) => !g.completed).length, 0)})
                                            </button>
                                            {otherGroups.map((og: any) => (
                                              <button
                                                key={og.courtNumber}
                                                type="button"
                                                onClick={() => {
                                                  setCrossGroupPickerSourceCourt(og.courtNumber);
                                                  setCrossGroupCustomSlots(['', '', '', '']);
                                                }}
                                                className={`px-2 py-0.5 rounded-lg text-[10px] font-black border cursor-pointer transition ${
                                                  activeOther?.courtNumber === og.courtNumber
                                                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                                                    : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-amber-400/50'
                                                }`}
                                              >
                                                {og.resolvedGroupName} ({(og.games || []).filter((g: any) => !g.completed).length}대기)
                                              </button>
                                            ))}
                                          </div>
                                        </div>

                                        {/* 1) 대기 중인 모든 경기 가능 매치업 자유 선택 */}
                                        <div className="space-y-1.5">
                                          <p className="text-[10px] font-bold text-slate-400">
                                            ① {activeOther ? activeOther.resolvedGroupName : '전체 타 그룹'} 대기 매치업 자유 선택{' '}
                                            <span className={isTargetCourtEmpty ? 'text-emerald-300' : 'text-amber-300'}>
                                              ({isTargetCourtEmpty ? '빈 코트에 즉시 투입' : 'NEXT 대기에 예약'})
                                            </span>
                                          </p>
                                          {waitingGamesWithGroup.length === 0 ? (
                                            <p className="text-[10px] text-slate-500 py-1">
                                              대기 중인 예정 경기가 없습니다. 아래에서 대기 선수를 직접 조합할 수 있습니다.
                                            </p>
                                          ) : (
                                            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                                              {waitingGamesWithGroup.map((g: any) => {
                                                const hasBusy = Boolean(g.hasBusy);
                                                const a0 = formatPlayerCleanName(g.teamA[0]?.name) || g.teamA[0]?.name || '';
                                                const a1 = formatPlayerCleanName(g.teamA[1]?.name) || g.teamA[1]?.name || '';
                                                const b0 = formatPlayerCleanName(g.teamB[0]?.name) || g.teamB[0]?.name || '';
                                                const b1 = formatPlayerCleanName(g.teamB[1]?.name) || g.teamB[1]?.name || '';
                                                return (
                                                  <button
                                                    key={`${g.sourceCourtNumber}_${g.id}`}
                                                    type="button"
                                                    disabled={hasBusy}
                                                    onClick={() =>
                                                      applyOrQueueCrossGroupMatch({
                                                        gameId: g.id,
                                                        gameNumber: g.gameNumber,
                                                        courtNumber: g.sourceCourtNumber,
                                                        sourceGroup: g.sourceGroupName,
                                                        teamA: [
                                                          `${g.teamA[0]?.name || ''} (${g.teamA[0]?.grade === '고령자부' ? '시니어' : g.teamA[0]?.grade || '은배'})`,
                                                          `${g.teamA[1]?.name || ''} (${g.teamA[1]?.grade === '고령자부' ? '시니어' : g.teamA[1]?.grade || '은배'})`,
                                                        ],
                                                        teamB: [
                                                          `${g.teamB[0]?.name || ''} (${g.teamB[0]?.grade === '고령자부' ? '시니어' : g.teamB[0]?.grade || '은배'})`,
                                                          `${g.teamB[1]?.name || ''} (${g.teamB[1]?.grade === '고령자부' ? '시니어' : g.teamB[1]?.grade || '은배'})`,
                                                        ],
                                                        teamAWeight: g.teamAWeight,
                                                        teamBWeight: g.teamBWeight,
                                                        skillDiff: g.skillDiff,
                                                      })
                                                    }
                                                    className={`w-full text-left px-2.5 py-2 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition ${
                                                      hasBusy
                                                        ? 'bg-slate-950/50 border-slate-800 text-slate-500 opacity-50 cursor-not-allowed'
                                                        : 'bg-slate-950 hover:bg-slate-800 border-slate-700 hover:border-amber-400/60 text-slate-200 cursor-pointer'
                                                    }`}
                                                  >
                                                    <div className="min-w-0 flex-1 space-y-0.5">
                                                      <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 text-[9px] font-black whitespace-nowrap">
                                                          {g.sourceGroupName}
                                                        </span>
                                                        <span className="text-amber-300 text-[10px] font-black whitespace-nowrap">
                                                          [게임 {g.gameNumber}]
                                                        </span>
                                                      </div>
                                                      <div className="text-[11px] font-bold leading-snug break-keep flex flex-wrap items-center gap-x-1">
                                                        <span className="text-emerald-300">{a0}·{a1}</span>
                                                        <span className="text-slate-500 text-[10px]">vs</span>
                                                        <span className="text-amber-200">{b0}·{b1}</span>
                                                      </div>
                                                    </div>
                                                    <span
                                                      className={`text-[10px] font-black px-2 py-1 rounded-md whitespace-nowrap shrink-0 ${
                                                        hasBusy
                                                          ? 'bg-slate-900 text-slate-500'
                                                          : isTargetCourtEmpty
                                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                                                          : 'bg-amber-500/15 text-amber-300 border border-amber-400/40'
                                                      }`}
                                                    >
                                                      {hasBusy ? '경기중 포함' : isTargetCourtEmpty ? '즉시 투입 ➔' : '선택 ➔'}
                                                    </span>
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          )}
                                        </div>

                                        {/* 2) 대기 중인 선수 4명 직접 조합 (좌측 팀 2명 vs 우측 팀 2명) */}
                                        {groupPlayers.length >= 4 && customTargetGroup && (
                                          <div className="space-y-1.5 pt-1.5 border-t border-slate-800">
                                            <p className="text-[10px] font-bold text-slate-400">
                                              ② {customTargetGroup.resolvedGroupName} 대기 선수 직접 조합 (좌측 팀 2명 vs 우측 팀 2명)
                                            </p>
                                            <div className="grid grid-cols-2 gap-1.5">
                                              {[0, 1, 2, 3].map((slotIdx) => (
                                                <select
                                                  key={slotIdx}
                                                  value={crossGroupCustomSlots[slotIdx]}
                                                  onChange={(e) => {
                                                    const val = e.target.value;
                                                    setCrossGroupCustomSlots((prev) => {
                                                      const next = [...prev] as [string, string, string, string];
                                                      next[slotIdx] = val;
                                                      return next;
                                                    });
                                                  }}
                                                  className="w-full px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-[11px] text-white font-bold focus:outline-none focus:border-amber-400"
                                                >
                                                  <option value="">
                                                    {slotIdx < 2 ? `좌측 팀 선수 ${slotIdx + 1}` : `우측 팀 선수 ${slotIdx - 1}`}
                                                  </option>
                                                  {groupPlayers.map((p: any) => {
                                                    const isBusy = liveBusyNames.has(p.name);
                                                    const isPickedElsewhere = crossGroupCustomSlots.some(
                                                      (id, idx) => idx !== slotIdx && id === p.id
                                                    );
                                                    const gradeText = p.grade === '고령자부' ? '시니어' : p.grade;
                                                    return (
                                                      <option key={p.id} value={p.id} disabled={isBusy || isPickedElsewhere}>
                                                        {p.name} ({gradeText}){isBusy ? ' [경기중]' : p.isResting ? ' [휴식]' : ''}
                                                      </option>
                                                    );
                                                  })}
                                                </select>
                                              ))}
                                            </div>
                                            <button
                                              type="button"
                                              disabled={crossGroupCustomSlots.some((id) => !id)}
                                              onClick={() => {
                                                const picked = crossGroupCustomSlots.map((id) =>
                                                  groupPlayers.find((p: any) => p.id === id)
                                                );
                                                if (picked.some((p) => !p)) return;
                                                const wA = getCompositeSkillScore(picked[0]) + getCompositeSkillScore(picked[1]);
                                                const wB = getCompositeSkillScore(picked[2]) + getCompositeSkillScore(picked[3]);
                                                applyOrQueueCrossGroupMatch({
                                                  gameId: `custom_cross_${Date.now()}`,
                                                  gameNumber: (customTargetGroup.games?.length || 0) + 1,
                                                  courtNumber: customTargetGroup.courtNumber,
                                                  sourceGroup: customTargetGroup.resolvedGroupName,
                                                  teamA: [
                                                    `${picked[0].name} (${picked[0].grade === '고령자부' ? '시니어' : picked[0].grade || '은배'})`,
                                                    `${picked[1].name} (${picked[1].grade === '고령자부' ? '시니어' : picked[1].grade || '은배'})`,
                                                  ],
                                                  teamB: [
                                                    `${picked[2].name} (${picked[2].grade === '고령자부' ? '시니어' : picked[2].grade || '은배'})`,
                                                    `${picked[3].name} (${picked[3].grade === '고령자부' ? '시니어' : picked[3].grade || '은배'})`,
                                                  ],
                                                  teamAWeight: wA,
                                                  teamBWeight: wB,
                                                  skillDiff: Math.abs(wA - wB),
                                                });
                                              }}
                                              className={`w-full py-1.5 rounded-lg text-[11px] font-black transition ${
                                                crossGroupCustomSlots.every((id) => Boolean(id))
                                                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 cursor-pointer'
                                                  : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                                              }`}
                                            >
                                              {isTargetCourtEmpty
                                                ? '✓ 선택한 4명으로 빈 코트 즉시 투입'
                                                : '✓ 선택한 4명으로 NEXT 대기 미리보기 적용'}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-3xl p-10 text-center space-y-4 my-2 shadow-xl">
                    <div className="w-16 h-16 rounded-2xl bg-amber-400/10 text-amber-400 border border-amber-400/20 flex items-center justify-center text-3xl mx-auto shadow-inner">
                      🎾
                    </div>
                    <div className="space-y-1.5 max-w-md mx-auto">
                      <h4 className="text-base font-black text-white">현재 진행 중인 대회가 없습니다</h4>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        새 대회를 개설하고 경기를 시작해 주세요. 대회가 시작되면 코트별 실시간 경기와 대진표가 표시됩니다.
                      </p>
                    </div>
                    {isAdmin ? (
                      <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin')}
                          className="w-full sm:w-auto px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs border border-slate-700 transition flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <span>⚙️</span>
                          <span>운영자 관리 센터 이동</span>
                        </button>
                      </div>
                    ) : (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin')}
                          className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs border border-slate-700 transition cursor-pointer"
                        >
                          운영자 관리 센터 이동 ➔
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </SafeBoundary>
            )}

            {/* ---------------------------------------------------- */}
            {/* ---------------------------------------------------- */}
            {/* [탭 2]: KDK 파트너 순환 진행 (KDK 방식 대회 선택 시에만 노출) */}
            {/* ---------------------------------------------------- */}
            {activeTab === 'kdk' && (
              <SafeBoundary title="KDK 순환 진행">
                {/* [최상단 컴팩트 진행 대회 표시 바] */}
                {activeTournament ? (
                  <div className="mb-3 bg-gradient-to-r from-emerald-950/80 via-slate-900 to-slate-900 border border-emerald-500/35 rounded-xl py-2.5 px-3.5 shadow-md flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-emerald-400 text-slate-950 whitespace-nowrap shrink-0 flex items-center gap-1 shadow-xs">
                        <span>🏆</span>
                        <span>진행 중 대회</span>
                      </span>
                      <span
                        className="text-xs font-black text-white truncate min-w-0"
                        title={activeTournament?.name || (activeTournament as any)?.title || ''}
                      >
                        {activeTournament?.name || (activeTournament as any)?.title || '진행 중 대회'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-300 whitespace-nowrap shrink-0">
                      <span className="font-mono text-emerald-300 font-bold">{activeTournament.date}</span>
                      <span className="text-slate-600 font-bold">·</span>
                      <span className="text-amber-300 font-bold">
                        {activeTournament.format === 'kdk' ? 'KDK 순환' : '예선/본선'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mb-3 bg-slate-900/90 border border-slate-800 rounded-xl py-2.5 px-3.5 shadow-sm flex items-center gap-2 text-xs text-slate-400">
                    <span className="text-sm shrink-0">ℹ️</span>
                    <span className="font-bold whitespace-nowrap shrink-0">현재 진행 중인 대회가 없습니다</span>
                  </div>
                )}

                {isTournamentInProgress && currentTournament?.format === 'kdk' ? (
                  <div className="space-y-4">
                    {/* 상단 공용 [전체 게임현황 · KDK 기록표] 팝업 열기 배너 */}
                    <div className="bg-gradient-to-r from-emerald-950/80 via-slate-900 to-amber-950/60 p-3 rounded-2xl border border-emerald-500/40 shadow-md flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="text-xl">📊</span>
                        <div>
                          <h4 className="text-xs font-black text-emerald-300">
                            전체 게임현황 & KDK 5단계 순위 종합 기록표
                          </h4>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowKdkOverallBoard(true)}
                        className="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black rounded-xl text-xs shadow-md transition flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <span>🔍</span>
                        <span>전체 현황표 열기</span>
                      </button>
                    </div>

                    <KdkCourtOperations
                      tournamentName={`${currentTournament.name} (${currentTournament.date})`}
                      availablePlayers={approvedPlayers}
                      isAdmin={isAdmin}
                      isLocked={isTournamentLocked}
                      viewMode="PLAY"
                      onNavigateToTab={setActiveTab}
                      onSyncCourtsToApp={(syncedCourts) => {
                        setCourts(syncedCourts);
                      }}
                      onAddNewPlayerToClub={(newPlayer) => {
                        setRegisteredPlayers((prev) => {
                          if (prev.some((p) => p.id === newPlayer.id)) return prev;
                          return [
                            ...prev,
                            {
                              id: newPlayer.id,
                              name: newPlayer.name,
                              grade: newPlayer.grade,
                              gender: newPlayer.gender === 'F' || newPlayer.gender === '여' ? 'F' : 'M',
                              birthDate: newPlayer.birthDate,
                              age: resolvePlayerAge(newPlayer, 45),
                              experienceYears: newPlayer.experienceYears,
                              role: 'member',
                              isGuest: true,
                            },
                          ];
                        });
                      }}
                    />
                  </div>
                ) : (
                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-3xl p-10 text-center space-y-4 my-2 shadow-xl">
                    <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center justify-center text-3xl mx-auto shadow-inner">
                      🔄
                    </div>
                    <div className="space-y-1.5 max-w-md mx-auto">
                      <h4 className="text-base font-black text-white">현재 진행 중인 대회가 없습니다</h4>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        새 대회를 개설하고 경기를 시작해 주세요. 대회가 시작되면 KDK 파트너 순환 대진표와 실시간 개인 순위표가 활성화됩니다.
                      </p>
                    </div>
                    {isAdmin ? (
                      <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin')}
                          className="w-full sm:w-auto px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs border border-slate-700 transition flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <span>⚙️</span>
                          <span>운영자 관리 센터 이동</span>
                        </button>
                      </div>
                    ) : (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => setActiveTab('admin')}
                          className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs border border-slate-700 transition cursor-pointer"
                        >
                          운영자 관리 센터 이동 ➔
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </SafeBoundary>
            )}

            {/* ---------------------------------------------------- */}
            {/* [탭 3]: 토너먼트 전용 대진표 & 라운드 진행 화면 (토너먼트 방식 대회 선택 시에만 노출) */}
            {/* ---------------------------------------------------- */}
            {activeTab === 'tournament' && currentTournament?.format === 'tournament' && (
              <div className="space-y-4">
                <TournamentBracketManager
                  key={currentTournament.id}
                  tournamentId={currentTournament.id}
                  tournamentName={`${currentTournament.name} (${currentTournament.date})`}
                  matchDiscipline={currentTournament.matchDiscipline || 'DOUBLES'}
                  useGroupQualifying={currentTournament.useGroupQualifying !== false}
                  qualifyingAdvanceCount={currentTournament.qualifyingAdvanceCount || 2}
                  qualifyingAssignMode={currentTournament.qualifyingAssignMode || 'SNAKE_AUTO'}
                  qualifyingGroupCount={currentTournament.qualifyingGroupCount}
                  qualifyingTeamsPerGroup={currentTournament.qualifyingTeamsPerGroup}
                  participants={
                    currentTournament.participants && currentTournament.participants.length > 0
                      ? currentTournament.participants
                      : approvedPlayers.map((p) => ({
                          id: p.id,
                          name: p.name,
                          grade: p.grade,
                          age: p.age,
                        }))
                  }
                  clubMembers={approvedPlayers.map((p) => ({
                    id: p.id,
                    name: p.name,
                    grade: p.grade,
                    age: p.age,
                  }))}
                  onSubstituteParticipant={(newMember) => {
                    setTournamentHistory((prev) => {
                      const next = prev.map((t) => {
                        if (t.id !== currentTournament.id) return t;
                        const existing = Array.isArray(t.participants) ? t.participants : [];
                        if (existing.some((p) => p.id === newMember.id)) return t;
                        return {
                          ...t,
                          participants: [
                            ...existing,
                            {
                              id: newMember.id,
                              name: newMember.name,
                              grade: newMember.grade || '은배',
                              age: newMember.age,
                            },
                          ],
                        };
                      });
                      persistTournamentHistory(next);
                      return next;
                    });
                    setCurrentTournament((prev) => {
                      if (!prev || prev.id !== currentTournament.id) return prev;
                      const existing = Array.isArray(prev.participants) ? prev.participants : [];
                      if (existing.some((p) => p.id === newMember.id)) return prev;
                      return {
                        ...prev,
                        participants: [
                          ...existing,
                          {
                            id: newMember.id,
                            name: newMember.name,
                            grade: newMember.grade || '은배',
                            age: newMember.age,
                          },
                        ],
                      };
                    });
                  }}
                  isAdmin={isAdmin}
                  isLocked={isTournamentLocked}
                />
              </div>
            )}

            {/* ---------------------------------------------------- */}
            {/* [탭 4]: VIP 마이페이지 (상단 이름 옆 수정 버튼 클릭 시에만 개인정보 확인/수정 창 노출) */}
            {/* ---------------------------------------------------- */}
            {activeTab === 'mypage' && (
              <div className="space-y-4">
                <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-amber-700 p-3 sm:p-4 text-slate-950 shadow-xl">
                  <div className="flex items-start justify-between gap-2">
                    {/* 좌측: 이름 + 내 정보 수정 + 메타 배지 (min-w-0 flex-1로 겹침·잘림 방지) */}
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <PlayerAvatar
                          avatarUrl={(currentUser as any).avatarUrl}
                          name={currentUser.name}
                          size="md"
                          className="border-2 border-slate-950/80 shadow-sm"
                        />
                        <h2 className="text-base sm:text-xl font-black tracking-tight text-slate-950 flex items-center gap-1 truncate leading-tight">
                          <span>{isAdmin ? '👑' : '☀️'}</span> {currentUser.name} {isAdmin ? '관리자님' : '회원님'}
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            if (!isEditingMyProfile) {
                              resetMyProfileFormFromUser(currentUser);
                              setMyInfoSavedMsg('');
                              setIsEditingMyProfile(true);
                            } else {
                              resetMyProfileFormFromUser(currentUser);
                              setIsEditingMyProfile(false);
                            }
                          }}
                          className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-slate-950/90 hover:bg-slate-900 text-amber-300 border border-slate-800 shadow-xs cursor-pointer transition whitespace-nowrap shrink-0"
                        >
                          {isEditingMyProfile ? '✕ 닫기' : '✏️ 내 정보 수정'}
                        </button>
                      </div>

                      {/* 배지 1~2줄 콤팩트 묶음: 부수, 권한/성별 */}
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-slate-950 text-amber-300 shadow-xs whitespace-nowrap shrink-0">
                          {currentUser.grade}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-white/40 text-slate-950 whitespace-nowrap shrink-0">
                          {isAdmin ? '관리자' : '정회원'} ({currentUser.gender === 'F' ? '여' : '남'})
                        </span>
                      </div>
                    </div>

                    {/* 우측: 순위 + 승률 + 팝아트 성적 엠블럼 (shrink-0 text-right로 좌측 침범 차단) */}
                    <div className="shrink-0 text-right flex flex-col items-end gap-1">
                      <span className="text-lg sm:text-2xl font-black tracking-tight text-slate-950 whitespace-nowrap leading-none">
                        TOP {currentUserRank}위 🏆
                      </span>
                      <div className="flex items-center justify-end gap-1">
                        <span className="text-sm sm:text-lg font-black tracking-tight text-slate-950 whitespace-nowrap leading-none">
                          승률 {currentUserCumulative?.winRateStr || '0.0'}%
                        </span>
                        <span className="text-[10px] sm:text-xs font-black text-slate-950/90 bg-slate-950/15 px-1.5 py-0.5 rounded whitespace-nowrap">
                          {currentUserCumulative?.totalWins || 0}승 {currentUserCumulative?.totalLosses || 0}패
                        </span>
                      </div>
                      {(() => {
                        const tierInfo = getWinRateTierInfo(
                          parseFloat(currentUserCumulative?.winRateStr || '0') || 0,
                          (currentUserCumulative?.totalWins || 0) + (currentUserCumulative?.totalLosses || 0)
                        );
                        return (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-black border whitespace-nowrap shrink-0 ${tierInfo.titleBadgeClass}`}
                          >
                            <WinRateTierEmblem tier={tierInfo.tier} className="w-4 h-4 sm:w-5 sm:h-5" />
                            <span>{tierInfo.titleBadge}</span>
                          </span>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 승률 구간별 테니스 마스코트 SVG & 칭호·멘트 (콤팩트 여백) */}
                  <div className="mt-2 pt-2 border-t border-slate-950/15 flex items-center justify-between gap-2">
                    <WinRateMascot
                      winRate={parseFloat(currentUserCumulative?.winRateStr || '0') || 0}
                      totalMatches={(currentUserCumulative?.totalWins || 0) + (currentUserCumulative?.totalLosses || 0)}
                      gender={currentUser?.gender}
                    />
                  </div>
                </div>

                {myInfoSavedMsg && (
                  <div className="p-3 rounded-2xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 text-xs font-bold shadow-md">
                    {myInfoSavedMsg}
                  </div>
                )}

                {/* 상단 회원 이름 옆 [✏️ 내 정보 수정] 버튼을 눌렀을 때만 개인정보 확인 및 수정 창 노출 */}
                {isEditingMyProfile && (
                  <SafeBoundary title="내 정보 수정">
                  <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 shadow-xl space-y-3">
                    <div className="flex justify-between items-center border-b border-slate-800 pb-2.5">
                      <div>
                        <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                          <span>👤</span> 내 개인정보 확인 및 수정 ({isAdmin ? '관리자' : '일반회원'})
                        </span>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          현재 아이디: <strong className="text-amber-300">{currentUser.username || currentUser.email || currentUser.id}</strong> · 정보를 확인하거나 수정한 뒤 저장하세요.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          resetMyProfileFormFromUser(currentUser);
                          setIsEditingMyProfile(false);
                        }}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold rounded-xl text-[11px] cursor-pointer shrink-0 transition"
                      >
                        ✕ 닫기
                      </button>
                    </div>

                    <form onSubmit={handleSaveMyProfile} className="space-y-3 text-xs">
                      {/* 프로필 사진 업로드 / 변경 / 기본 이미지 복원 */}
                      <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <PlayerAvatar
                            avatarUrl={editMyAvatarUrl}
                            name={editMyName || currentUser.name}
                            size="lg"
                            className="border-2 border-amber-400/60"
                          />
                          <div className="space-y-1 min-w-0">
                            <span className="block text-xs font-black text-amber-300">프로필 사진</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <label className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[11px] cursor-pointer transition whitespace-nowrap">
                                {isUploadingMyAvatar ? '처리중...' : editMyAvatarUrl ? '📷 사진 변경' : '📷 사진 업로드'}
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={handleSelectMyAvatarFile}
                                  disabled={isUploadingMyAvatar}
                                  className="hidden"
                                />
                              </label>
                              {editMyAvatarUrl && (
                                <button
                                  type="button"
                                  onClick={() => setEditMyAvatarUrl('')}
                                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold text-[11px] cursor-pointer transition whitespace-nowrap"
                                >
                                  기본 이미지로 복원
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="bg-slate-950/90 border border-amber-500/35 rounded-xl p-3 space-y-2.5">
                        <span className="text-[11px] font-black text-amber-300 flex items-center gap-1">
                          <span>🔐</span> 아이디 · 비밀번호 확인 및 변경
                        </span>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 mb-1">
                            아이디 (ID) <span className="text-amber-400">*</span>{' '}
                            <span className="font-normal text-slate-500">(이메일 형식 불필요)</span>
                          </label>
                          <input
                            type="text"
                            value={editMyUsername}
                            onChange={(e) => setEditMyUsername(e.target.value)}
                            placeholder="사용할 아이디 입력 (2자 이상)"
                            minLength={2}
                            className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                            required
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-400 mb-1">
                              새 비밀번호 <span className="font-normal text-slate-500">(변경 시)</span>
                            </label>
                            <div className="flex gap-1">
                              <input
                                type={showMyPassword ? 'text' : 'password'}
                                value={editMyPassword}
                                onChange={(e) => setEditMyPassword(e.target.value)}
                                placeholder="4자 이상 (미입력 시 유지)"
                                className="flex-1 px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-emerald-300 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-400"
                              />
                              <button
                                type="button"
                                onClick={() => setShowMyPassword((prev) => !prev)}
                                className="px-2 py-2 bg-slate-800 text-slate-300 border border-slate-700 rounded-xl text-[10px] font-bold cursor-pointer shrink-0"
                              >
                                {showMyPassword ? '🙈' : '👁️'}
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-400 mb-1">
                              새 비밀번호 확인
                            </label>
                            <input
                              type={showMyPassword ? 'text' : 'password'}
                              value={editMyConfirmPassword}
                              onChange={(e) => setEditMyConfirmPassword(e.target.value)}
                              placeholder="새 비밀번호 다시 입력"
                              className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-emerald-300 font-mono focus:outline-none focus:ring-2 focus:ring-emerald-400"
                            />
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 mb-1">이름</label>
                          <input
                            type="text"
                            value={editMyName}
                            onChange={(e) => setEditMyName(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 mb-1">성별</label>
                          <select
                            value={editMyGender}
                            onChange={(e) => setEditMyGender(e.target.value as 'M' | 'F')}
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white"
                          >
                            <option value="M">남성 (남)</option>
                            <option value="F">여성 (여)</option>
                          </select>
                        </div>
                      </div>

                      <BirthDateSelector
                        key={`${currentUser.id}_${isEditingMyProfile}`}
                        value={editMyBirthDate}
                        onChange={setEditMyBirthDate}
                        compact
                        label="생년월일 (출생년도 · 월 · 일)"
                        helperText="만 나이가 자동 계산되어 KDK·대회 실력 균등 배정 및 동점자 순위에 반영됩니다."
                      />

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 mb-1">테니스 등급(부수)</label>
                          <select
                            value={editMyGrade}
                            onChange={(e) => setEditMyGrade(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-amber-300 font-bold"
                          >
                            {GRADE_OPTIONS.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 mb-1">휴대폰 번호</label>
                          <input
                            type="tel"
                            value={editMyPhone}
                            onChange={(e) => setEditMyPhone(e.target.value)}
                            placeholder="010-0000-0000"
                            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white"
                          />
                        </div>
                      </div>

                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            resetMyProfileFormFromUser(currentUser);
                            setIsEditingMyProfile(false);
                          }}
                          className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs cursor-pointer"
                        >
                          취소
                        </button>
                        <button
                          type="submit"
                          className="flex-1 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl text-xs shadow-md cursor-pointer"
                        >
                          💾 내 정보 수정 저장
                        </button>
                      </div>
                    </form>
                  </div>
                  </SafeBoundary>
                )}

                {/* 2. 내 코트 배정 & 실시간 게임 진행사항 / 스코어 (운영자 배정 연동) */}
                {(() => {
                  const myName = currentUser.name;
                  const myCourts = courts.filter(
                    (c) =>
                      c.teamA.some((m) => m.includes(myName)) ||
                      c.teamB.some((m) => m.includes(myName))
                  );
                  const myKdkMatches = kdkRounds.flatMap((r) =>
                    r.matches
                      .filter((m) => m.teamA.includes(myName) || m.teamB.includes(myName))
                      .map((m) => ({ ...m, roundName: r.name }))
                  );
                  const myStanding = kdkStandings.find((s) => s.name === myName);

                  return (
                    <>
                      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-4 shadow-xl space-y-3">
                        <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                          <span className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                            <span>🏟️</span> 내 코트 배정 & 실시간 게임 진행사항
                          </span>
                          <span className="text-[10px] font-bold text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                            {myCourts.length > 0 ? `${myCourts.length}개 코트 배정됨` : '전체 코트 보기 가능'}
                          </span>
                        </div>

                        {myCourts.length === 0 ? (
                          <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-xs text-slate-400 flex items-center justify-between">
                            <span>현재 코트에 직접 배정된 경기가 없습니다.</span>
                            <button
                              type="button"
                              onClick={() => setActiveTab('courts')}
                              className="text-[11px] font-bold text-amber-300 underline cursor-pointer"
                            >
                              코트현황 보기 ➔
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {myCourts.map((mc) => {
                              const inTeamA = mc.teamA.some((m) => m.includes(myName));
                              return (
                                <div
                                  key={mc.id}
                                  className="bg-slate-950 p-3 rounded-xl border border-emerald-500/40 space-y-1.5 text-xs"
                                >
                                  <div className="flex justify-between items-center">
                                    <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-black text-[11px]">
                                      {mc.courtNumber}번 코트 ({inTeamA ? 'TEAM A' : 'TEAM B'})
                                    </span>
                                    <span className="text-[10px] font-extrabold text-emerald-300">
                                      {mc.status === 'playing'
                                        ? '🔴 LIVE 경기 진행중'
                                        : mc.status === 'completed'
                                        ? '🏁 경기 완료'
                                        : '⚪ 경기 대기중'}
                                    </span>
                                  </div>
                                  <div className="flex justify-between items-center gap-2 pt-1">
                                    <div
                                      className={`min-w-0 flex-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs font-bold leading-snug ${
                                        inTeamA ? 'text-amber-300' : 'text-slate-200'
                                      }`}
                                    >
                                      {mc.teamA.map((m, pIdx) => {
                                        const cleanName = formatPlayerCleanName(m) || m;
                                        return (
                                          <React.Fragment key={pIdx}>
                                            {pIdx > 0 && <span className="text-slate-500 font-normal">·</span>}
                                            <span className="whitespace-nowrap">{cleanName}</span>
                                          </React.Fragment>
                                        );
                                      })}
                                    </div>
                                    <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-700 font-black text-sm text-white shrink-0 whitespace-nowrap font-mono">
                                      {mc.scoreA} : {mc.scoreB}
                                    </span>
                                    <div
                                      className={`min-w-0 flex-1 flex flex-wrap items-center justify-end gap-x-1 gap-y-0.5 text-xs font-bold leading-snug text-right ${
                                        !inTeamA ? 'text-amber-300' : 'text-slate-200'
                                      }`}
                                    >
                                      {mc.teamB.map((m, pIdx) => {
                                        const cleanName = formatPlayerCleanName(m) || m;
                                        return (
                                          <React.Fragment key={pIdx}>
                                            {pIdx > 0 && <span className="text-slate-500 font-normal">·</span>}
                                            <span className="whitespace-nowrap">{cleanName}</span>
                                          </React.Fragment>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {myKdkMatches.length > 0 && (
                          <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                            <span className="text-[11px] font-bold text-slate-400 block">
                              🔄 내 라운드별 대진 & 스코어 기록 ({myKdkMatches.length}경기)
                            </span>
                            {myKdkMatches.map((m, idx) => (
                              <div
                                key={idx}
                                className="bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800 flex justify-between items-center text-[11px]"
                              >
                                <span className="text-amber-400 font-bold shrink-0">
                                  {m.court}코트
                                </span>
                                <span className="text-slate-200 font-bold truncate mx-2">
                                  {m.teamA} vs {m.teamB}
                                </span>
                                <span className="font-black text-emerald-300 shrink-0">
                                  {m.scoreA} : {m.scoreB} ({m.completed ? '완료' : '진행'})
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 3. 전 대회 종합 개인 누적 성적 & 승률 집계 */}
                      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-4 shadow-xl space-y-3">
                        <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                          <div>
                            <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                              <span>📊</span> 전 대회 종합 개인 누적 성적 & 승률 집계
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-[10px] text-slate-400 block">누적 승률</span>
                            <span className="text-sm font-black text-amber-400">
                              {currentUserCumulative?.winRateStr || '0.0'}%
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] font-extrabold">
                            <span className="text-slate-400">누적 승률 달성도</span>
                            <span className="text-emerald-300">
                              {currentUserCumulative?.winRateStr || '0.0'}% ({currentUserCumulative?.totalWins || 0}승 {currentUserCumulative?.totalLosses || 0}패)
                            </span>
                          </div>
                          <div className="w-full bg-slate-950 rounded-full h-3 overflow-hidden border border-slate-800">
                            <div
                              className="bg-gradient-to-r from-amber-400 via-orange-500 to-emerald-400 h-3 rounded-full transition-all duration-500"
                              style={{ width: `${Math.min(100, Math.max(0, currentUserCumulative?.winRate || 0))}%` }}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-2 pt-1 text-center text-xs">
                          <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                            <p className="text-[10px] text-slate-400">총 출전 경기</p>
                            <p className="text-base font-black text-white">
                              {currentUserCumulative?.totalMatches || 0}전
                            </p>
                          </div>
                          <div className="bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-500/20">
                            <p className="text-[10px] text-emerald-400 font-bold">누적 승리</p>
                            <p className="text-base font-black text-emerald-300">
                              {currentUserCumulative?.totalWins || 0}승
                            </p>
                          </div>
                          <div className="bg-red-950/40 p-2.5 rounded-xl border border-red-500/20">
                            <p className="text-[10px] text-red-400 font-bold">누적 패배</p>
                            <p className="text-base font-black text-red-300">
                              {currentUserCumulative?.totalLosses || 0}패
                            </p>
                          </div>
                          <div className="bg-amber-950/40 p-2.5 rounded-xl border border-amber-500/20">
                            <p className="text-[10px] text-amber-400 font-bold">누적 득실차</p>
                            <p className="text-base font-black text-amber-300">
                              {(currentUserCumulative?.totalPtsDiff || 0) >= 0
                                ? `+${currentUserCumulative?.totalPtsDiff || 0}`
                                : currentUserCumulative?.totalPtsDiff || 0}점
                            </p>
                          </div>
                        </div>

                        {/* 상세 히스토리 아코디언 토글 버튼 */}
                        <button
                          type="button"
                          aria-expanded={showMyHistoryAccordion}
                          onClick={() => setShowMyHistoryAccordion((prev) => !prev)}
                          className="w-full mt-1 py-2.5 px-3.5 rounded-xl bg-slate-950/90 hover:bg-slate-800/90 border border-slate-700/80 hover:border-amber-400/40 text-amber-300 font-bold text-xs transition-all duration-200 flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                        >
                          <span>
                            {showMyHistoryAccordion
                              ? '📜 상세 히스토리 접기 ▲'
                              : '📜 상세 히스토리 보기 ▼'}
                          </span>
                        </button>
                      </div>

                      {/* 4. 대회별 참가 성적 & 승률 반영 히스토리 (아코디언 · 기본 숨김) */}
                      <div
                        aria-hidden={!showMyHistoryAccordion}
                        className={`grid transition-all duration-300 ease-in-out ${
                          showMyHistoryAccordion
                            ? 'grid-rows-[1fr] opacity-100'
                            : 'grid-rows-[0fr] opacity-0 !mt-0 pointer-events-none'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="bg-slate-900 border border-slate-750 rounded-2xl p-4 shadow-xl space-y-3">
                            <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                              <div>
                                <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                                  <span>📜</span> 대회별 참가 성적 & 승률 반영 히스토리
                                </span>
                              </div>
                              <span className="text-[10px] text-slate-400 bg-slate-950 px-2 py-0.5 rounded-md border border-slate-800 shrink-0">
                                총 {tournamentHistory.length}개 대회 (참가 {currentUserCumulative?.totalTournaments || 0}개)
                              </span>
                            </div>

                            <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                              {currentUserCumulative?.historyBreakdown.map((item) => {
                                const isCur = currentTournament.id === item.tourId;
                                return (
                                  <div
                                    key={item.tourId}
                                    className={`p-3 rounded-xl border text-xs space-y-2 transition ${
                                      isCur
                                        ? 'bg-amber-950/30 border-amber-500/40 shadow-sm'
                                        : 'bg-slate-950 border-slate-800'
                                    }`}
                                  >
                                    <div className="flex justify-between items-center gap-2">
                                      <div className="flex items-center gap-1.5 truncate">
                                        <span
                                          className={`text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 ${
                                            item.status === 'completed'
                                              ? 'bg-slate-800 text-slate-300'
                                              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                          }`}
                                        >
                                          {item.status === 'completed' ? '🏁 종료' : '🔴 진행중'}
                                        </span>
                                        <span className="font-black text-white truncate">{item.tourName}</span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const targetTour = tournamentHistory.find((t) => t.id === item.tourId);
                                          if (targetTour) {
                                            setCurrentTournament(targetTour);
                                            setActiveTab(targetTour.format === 'kdk' ? 'kdk' : 'tournament');
                                          }
                                        }}
                                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-[10px] shrink-0 cursor-pointer"
                                      >
                                        대진·기록 ➔
                                      </button>
                                    </div>
                                    <div className="flex justify-between items-center text-[10px] text-slate-400 flex-wrap gap-1">
                                      <span>
                                        📅 {item.date} · {item.format === 'kdk' ? 'KDK 순환' : '예선/본선 토너먼트'}
                                      </span>
                                      {item.hasPlayed ? (
                                        <span className="text-emerald-300 font-bold bg-emerald-950/50 px-2 py-0.5 rounded border border-emerald-500/30">
                                          대회 성적: {item.matches}전 {item.wins}승 {item.losses}패 ({item.ptsDiff >= 0 ? `+${item.ptsDiff}` : item.ptsDiff} · {item.rankOrNote} · 승률 {item.winRateStr}%)
                                        </span>
                                      ) : (
                                        <span className="text-slate-500 bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                                          대회 미출전
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                            <div className="p-2.5 rounded-xl bg-slate-950 border border-amber-500/20 text-[11px] text-slate-300">
                              ✓ 위 {currentUserCumulative?.totalTournaments || 0}개 참가 대회의 모든 경기({currentUserCumulative?.totalMatches || 0}전 {currentUserCumulative?.totalWins || 0}승 {currentUserCumulative?.totalLosses || 0}패)가 합산되어 누적 승률({currentUserCumulative?.winRateStr || '0.0'}%)에 즉시 반영됩니다.
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* 5. 썬 클럽 회원 전체 누적 승률 랭킹 TOP 5 */}
                      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-4 shadow-xl space-y-3">
                        <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                          <div>
                            <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                              <span>🏆</span> 썬 클럽 회원 전체 누적 승률 랭킹 (TOP 5)
                            </span>
                          </div>
                          <span className="text-[10px] text-amber-400 font-bold bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                            내 순위: {currentUserRank}위
                          </span>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left">
                            <thead>
                              <tr className="border-b border-slate-800 text-slate-400 text-[10px]">
                                <th className="py-2 px-1 text-center">순위</th>
                                <th className="py-2 px-1.5">선수명 (부수)</th>
                                <th className="py-2 px-1 text-center">참가</th>
                                <th className="py-2 px-1 text-center">전적</th>
                                <th className="py-2 px-1 text-center">누적 승률</th>
                                <th className="py-2 px-1 text-right">득실</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/60">
                              {clubCumulativeLeaderboard.slice(0, 5).map((player) => {
                                const isMe = player.name === currentUser.name;
                                const medal =
                                  player.rank === 1 ? '🥇' : player.rank === 2 ? '🥈' : player.rank === 3 ? '🥉' : `${player.rank}위`;
                                return (
                                  <tr
                                    key={player.name}
                                    className={`transition ${
                                      isMe
                                        ? 'bg-amber-950/40 text-amber-200 font-bold border-l-2 border-amber-400'
                                        : 'hover:bg-slate-800/40'
                                    }`}
                                  >
                                    <td className="py-2.5 px-1 text-center font-black">{medal}</td>
                                    <td className="py-2.5 px-1.5">
                                      <div className="flex items-center gap-1">
                                        <span className={isMe ? 'text-amber-300 font-black' : 'text-white'}>
                                          {player.name}
                                        </span>
                                        <span className="text-[10px] text-slate-400">({player.grade})</span>
                                        {isMe && (
                                          <span className="text-[9px] px-1 py-0.2 rounded bg-amber-400 text-slate-950 font-black">
                                            MY
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-1 text-center text-slate-400 text-[11px]">
                                      {player.totalTournaments}개
                                    </td>
                                    <td className="py-2.5 px-1 text-center text-slate-300 font-mono text-[11px]">
                                      {player.totalWins}승 {player.totalLosses}패
                                    </td>
                                    <td className="py-2.5 px-1 text-center">
                                      <span className="font-black text-emerald-300">{player.winRateStr}%</span>
                                    </td>
                                    <td className="py-2.5 px-1 text-right font-mono font-bold text-amber-300">
                                      {player.totalPtsDiff >= 0 ? `+${player.totalPtsDiff}` : player.totalPtsDiff}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <p className="text-[10px] text-slate-500 pt-0.5">
                          ※ 모든 공식 대회(조별 풀리그, 본선 토너먼트, KDK) 결과가 실시간 누적 합산 반영됩니다.
                        </p>
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {/* ---------------------------------------------------- */}
            {/* [탭 5]: 운영자 관리 센터 (관리자 로그인 시에만 표시 · 항목 클릭 시 펼쳐서 수정) */}
            {/* ---------------------------------------------------- */}
            {isAdmin && activeTab === 'admin' && (
              <div className="space-y-3">
                {/* 0. 생성된 대회 & 종료된 대회 목록 관리 (접기/펼치기 + 항목 클릭 시 펼쳐서 수정/종료/삭제) */}
                <div className="bg-slate-900 border border-amber-500/35 rounded-2xl p-3.5 shadow-xl space-y-3">
                  <div className="flex justify-between items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOpenAdminTourSection((prev) => !prev)}
                      className="flex-1 text-left cursor-pointer"
                    >
                      <h3 className="text-sm font-black text-amber-300 flex items-center gap-1.5 flex-wrap">
                        <span>🏆</span> 생성된 대회 & 종료된 대회 관리
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-950 text-amber-300 border border-amber-500/30 font-black">
                          {tournamentHistory.length}개
                        </span>
                      </h3>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenAdminTourSection((prev) => !prev)}
                      className="text-[10px] font-black px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-amber-300 shrink-0 cursor-pointer"
                    >
                      {openAdminTourSection ? '접기 ▲' : '펼치기 ▼'}
                    </button>
                  </div>

                  {openAdminTourSection && (
                    <div className="space-y-3 pt-2.5 border-t border-slate-800">
                      <div className="flex flex-wrap justify-between items-center gap-1.5">
                        {/* 상태 필터 탭 */}
                        <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-[10px] font-bold flex-1">
                          <button
                            type="button"
                            onClick={() => setAdminTourFilter('all')}
                            className={`py-1.5 px-2 rounded-lg cursor-pointer transition ${
                              adminTourFilter === 'all'
                                ? 'bg-amber-400 text-slate-950 font-black'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            전체 ({tournamentHistory.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setAdminTourFilter('in_progress')}
                            className={`py-1.5 px-2 rounded-lg cursor-pointer transition ${
                              adminTourFilter === 'in_progress'
                                ? 'bg-emerald-500 text-slate-950 font-black'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            🔴 진행중 ({tournamentHistory.filter((t) => t.status !== 'completed').length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setAdminTourFilter('completed')}
                            className={`py-1.5 px-2 rounded-lg cursor-pointer transition ${
                              adminTourFilter === 'completed'
                                ? 'bg-slate-600 text-white font-black'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            🏁 종료됨 ({tournamentHistory.filter((t) => t.status === 'completed').length})
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {tournamentHistory.some((t) => t.status === 'completed') && (
                            <button
                              type="button"
                              onClick={handleDeleteCompletedTournaments}
                              className="px-2 py-1.5 bg-red-950/70 hover:bg-red-900 text-red-300 border border-red-500/40 font-bold rounded-xl text-[10px] cursor-pointer"
                            >
                              🗑️ 종료 일괄삭제
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 대회 목록 (각 대회 항목도 기본 접힘 ➔ 클릭 시 펼쳐서 수정/종료/삭제) */}
                      <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                        {tournamentHistory.filter((t) =>
                          adminTourFilter === 'all'
                            ? true
                            : adminTourFilter === 'completed'
                            ? t.status === 'completed'
                            : t.status !== 'completed'
                        ).length === 0 ? (
                          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-center text-xs text-slate-400">
                            해당 조건의 대회가 없습니다.
                          </div>
                        ) : (
                          tournamentHistory
                            .filter((t) =>
                              adminTourFilter === 'all'
                                ? true
                                : adminTourFilter === 'completed'
                                ? t.status === 'completed'
                                : t.status !== 'completed'
                            )
                            .map((t) => {
                              const isCurrent = currentTournament.id === t.id;
                              const isCompleted = t.status === 'completed';
                              const isExpanded = Boolean(expandedAdminTourIds[t.id]);
                              return (
                                <div
                                  key={t.id}
                                  className={`p-2.5 rounded-xl border space-y-2 text-xs transition ${
                                    isCurrent
                                      ? 'bg-amber-950/30 border-amber-500/50'
                                      : 'bg-slate-950 border-slate-800'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandAdminTour(t.id)}
                                    className="w-full flex justify-between items-center gap-2 text-left cursor-pointer"
                                  >
                                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                      <span
                                        className={`text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 ${
                                          isCompleted
                                            ? 'bg-slate-800 text-slate-300 border border-slate-700'
                                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                        }`}
                                      >
                                        {isCompleted ? '🏁 종료됨' : '🔴 진행중'}
                                      </span>
                                      {isCurrent && (
                                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-black shrink-0">
                                          현재 선택
                                        </span>
                                      )}
                                      <span className="font-black text-white truncate">{t.name}</span>
                                    </div>
                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-700 text-amber-300 shrink-0">
                                      {isExpanded ? '접기 ▲' : '수정 ▼'}
                                    </span>
                                  </button>

                                  {isExpanded && (
                                    <div className="space-y-2 pt-2 border-t border-slate-800/90">
                                      {isCompleted ? (
                                        <div className="bg-slate-950 p-2.5 rounded-lg border border-slate-800 text-[11px] text-slate-400">
                                          🔒 <strong>종료된 대회 (수정 불가)</strong>: {t.name} ({t.date} · {t.format === 'kdk' ? 'KDK 순환' : '토너먼트'})
                                        </div>
                                      ) : (
                                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                                          <input
                                            type="text"
                                            value={t.name}
                                            onChange={(e) =>
                                              handleUpdateTournamentField(t.id, 'name', e.target.value)
                                            }
                                            placeholder="대회명 수정"
                                            className="sm:col-span-6 px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white font-bold"
                                          />
                                          <input
                                            type="date"
                                            value={t.date}
                                            onChange={(e) =>
                                              handleUpdateTournamentField(t.id, 'date', e.target.value)
                                            }
                                            className="sm:col-span-3 px-2 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-amber-300 font-mono"
                                          />
                                          <select
                                            value={t.format}
                                            onChange={(e) =>
                                              handleUpdateTournamentField(
                                                t.id,
                                                'format',
                                                e.target.value as 'kdk' | 'tournament'
                                              )
                                            }
                                            className="sm:col-span-3 px-2 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-[11px] text-emerald-300 font-bold"
                                          >
                                            <option value="kdk">KDK 순환</option>
                                            <option value="tournament">토너먼트</option>
                                          </select>
                                        </div>
                                      )}

                                      <div className="flex gap-1.5 flex-wrap">
                                        {!isCompleted && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingTournamentRecord(t);
                                              setShowEditTourModal(true);
                                            }}
                                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] cursor-pointer flex items-center gap-1 shadow-xs border border-emerald-400/30"
                                          >
                                            <span>⚙️</span>
                                            <span>진행중 대회 수정</span>
                                          </button>
                                        )}
                                        {!isCurrent && (
                                          <button
                                            type="button"
                                            onClick={() => setCurrentTournament(t)}
                                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-[11px] cursor-pointer"
                                          >
                                            보기 선택
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => handleToggleTournamentStatus(t.id)}
                                          className="flex-1 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 font-bold text-[11px] cursor-pointer"
                                        >
                                          {isCompleted ? '🔄 진행중으로 복원' : '🏁 대회 종료 처리'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteTournament(t.id)}
                                          className="px-3 py-1.5 rounded-lg bg-red-950/70 hover:bg-red-900 text-red-300 border border-red-500/40 font-black text-[11px] cursor-pointer"
                                        >
                                          🗑️ 삭제
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* 1. 회원가입 승인 · 정보 수정 & 회원가입 취소(탈퇴) 관리 컴포넌트 */}
                <SafeBoundary title="회원 관리">
                <AdminUserManagement
                  externalUsers={registeredPlayers}
                  currentUserId={currentUser?.id}
                  activeTab={activeTab}
                  onRefreshUsers={fetchUsersFromSupabase}
                  onApproveMember={(approved: ManagedMember) => {
                    setRegisteredPlayers((prev) =>
                      prev.map((p) =>
                        p.id === approved.id
                          ? { ...p, status: 'approved', approvalStatus: 'approved' }
                          : p
                      )
                    );
                    if (!participantsInput.includes(approved.name)) {
                      setParticipantsInput((prev) => `${approved.name}, ${prev}`);
                    }
                  }}
                  onRejectMember={(rejectedId: string) => {
                    setRegisteredPlayers((prev) => prev.filter((p) => p.id !== rejectedId));
                  }}
                  onUpdateMember={(updated: ManagedMember) => {
                    const updatedAge =
                      calculateKoreanManAge(updated.birthDate) ?? updated.age;
                    setRegisteredPlayers((prev) =>
                      prev.map((p) =>
                        p.id === updated.id
                          ? {
                              ...p,
                              username: updated.username ?? p.username,
                              password:
                                updated.password !== undefined ? updated.password : p.password,
                              name: updated.name,
                              email: updated.email,
                              phone: updated.phone,
                              birthDate: updated.birthDate ?? p.birthDate,
                              age: updatedAge ?? p.age,
                              gender: updated.gender === 'F' || updated.gender === '여' ? 'F' : 'M',
                              grade: updated.grade,
                              role: updated.role,
                            }
                          : p
                      )
                    );
                    if (currentUser && currentUser.id === updated.id) {
                      const nextCurrentUser: RegisteredPlayer = {
                        ...currentUser,
                        username: updated.username ?? currentUser.username,
                        password:
                          updated.password !== undefined
                            ? updated.password
                            : currentUser.password,
                        name: updated.name,
                        email: updated.email,
                        phone: updated.phone,
                        birthDate: updated.birthDate ?? currentUser.birthDate,
                        age: updatedAge ?? currentUser.age,
                        gender: updated.gender === 'F' || updated.gender === '여' ? 'F' : 'M',
                        grade: updated.grade,
                        role: updated.role,
                      };
                      setCurrentUser(nextCurrentUser);
                      const nextRole: 'member' | 'admin' =
                        updated.role === 'admin' ? 'admin' : 'member';
                      setRole(nextRole);
                      if (nextRole !== 'admin' && activeTab === 'admin') {
                        setActiveTab('courts');
                      }
                    }
                  }}
                  onCancelMembership={(cancelledId: string, cancelledName: string) => {
                    setRegisteredPlayers((prev) => prev.filter((p) => p.id !== cancelledId));
                    setParticipantsInput((prev) =>
                      prev
                        .split(',')
                        .map((n) => n.trim())
                        .filter((n) => n.length > 0 && n !== cancelledName)
                        .join(', ')
                    );
                    if (currentUser && currentUser.id === cancelledId) {
                      handleLogout();
                    }
                  }}
                  onAddMember={(newMember: ManagedMember) => {
                    const added: RegisteredPlayer = {
                      id: newMember.id,
                      username: newMember.username,
                      password: newMember.password,
                      name: newMember.name,
                      email: newMember.email,
                      phone: newMember.phone,
                      birthDate: newMember.birthDate,
                      age: calculateKoreanManAge(newMember.birthDate) ?? newMember.age,
                      gender: newMember.gender === 'F' || newMember.gender === '여' ? 'F' : 'M',
                      grade: newMember.grade,
                      role: newMember.role,
                      approvalStatus: 'approved',
                    };
                    setRegisteredPlayers((prev) => [added, ...prev]);
                    if (!participantsInput.includes(added.name)) {
                      setParticipantsInput((prev) => `${added.name}, ${prev}`);
                    }
                  }}
                />
                </SafeBoundary>
              </div>
            )}
          </div>

          {/* ======================================================== */}
          {/* [하단 5대 고정 네비게이션 탭바] */}
          {/* ======================================================== */}
          <nav className="fixed lg:absolute bottom-0 left-0 right-0 max-w-md mx-auto bg-slate-950/95 backdrop-blur-md border-t border-slate-800 px-2 py-2 flex justify-around items-center z-50 shadow-2xl">
            <button
              onClick={() => setActiveTab('courts')}
              className={`flex flex-col items-center py-1 px-2 rounded-xl transition-all ${
                activeTab === 'courts'
                  ? 'text-amber-400 font-bold scale-105 bg-amber-400/10'
                  : 'text-slate-400 hover:text-slate-200 font-medium'
              }`}
            >
              <span className="text-base">🎾</span>
              <span className="text-[10px] mt-0.5">코트현황</span>
            </button>

            {currentTournament.format === 'kdk' && (
              <button
                onClick={() => setActiveTab('kdk')}
                className={`flex flex-col items-center py-1 px-2 rounded-xl transition-all ${
                  activeTab === 'kdk'
                    ? 'text-emerald-400 font-bold scale-105 bg-emerald-400/10'
                    : 'text-slate-400 hover:text-slate-200 font-medium'
                }`}
              >
                <span className="text-base">🔄</span>
                <span className="text-[10px] mt-0.5">KDK진행</span>
              </button>
            )}

            {currentTournament.format === 'tournament' && (
              <button
                onClick={() => setActiveTab('tournament')}
                className={`flex flex-col items-center py-1 px-2 rounded-xl transition-all ${
                  activeTab === 'tournament'
                    ? 'text-amber-400 font-bold scale-105 bg-amber-400/10'
                    : 'text-slate-400 hover:text-slate-200 font-medium'
                }`}
              >
                <span className="text-base">🏆</span>
                <span className="text-[10px] mt-0.5">토너먼트</span>
              </button>
            )}

            <button
              onClick={() => setActiveTab('mypage')}
              className={`flex flex-col items-center py-1 px-2 rounded-xl transition-all ${
                activeTab === 'mypage'
                  ? 'text-amber-400 font-bold scale-105 bg-amber-400/10'
                  : 'text-slate-400 hover:text-slate-200 font-medium'
              }`}
            >
              <span className="text-base">👤</span>
              <span className="text-[10px] mt-0.5">마이페이지</span>
            </button>

            {isAdmin && (
              <button
                onClick={() => setActiveTab('admin')}
                className={`relative flex flex-col items-center py-1 px-2 rounded-xl transition-all cursor-pointer ${
                  activeTab === 'admin'
                    ? 'text-red-400 font-bold scale-105 bg-red-400/10'
                    : 'text-slate-400 hover:text-slate-200 font-medium'
                }`}
              >
                {pendingApprovalCount > 0 && (
                  <span className="absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-slate-950 text-[9px] font-black flex items-center justify-center animate-bounce">
                    {pendingApprovalCount}
                  </span>
                )}
                <span className="text-base">⚙️</span>
                <span className="text-[10px] mt-0.5">운영관리</span>
              </button>
            )}
          </nav>
        </main>
      </div>

            {/* ======================================================== */}
      {/* [모달 1-2]: 진행 중인 대회 수정 모달 (선수 추가, 그룹/코트 재조정) */}
      {/* ======================================================== */}
      {isAdmin && showEditTourModal && editingTournamentRecord && (
        <div className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-slate-900 border border-emerald-500/40 w-full max-w-2xl rounded-3xl p-4 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[94vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-emerald-400 flex items-center gap-2">
                  <span>⚙️</span> 진행중 대회 수정 콘솔 ({editingTournamentRecord.name})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  중도 합류 선수를 추가하고 그룹/코트를 변경합니다. 이미 완료·진행 중인 경기는 안전하게 보존됩니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowEditTourModal(false);
                  setEditingTournamentRecord(null);
                }}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center font-bold text-sm border border-slate-700 cursor-pointer transition shrink-0"
                title="닫기"
              >
                ✕
              </button>
            </div>

            <SafeBoundary title="진행중 대회 수정 콘솔">
              {(() => {
                // 기존 KDK 데이터에서 현재 대회의 참여자 목록, 그룹별 인원 및 코트 매핑 역추출
                let existingParticipants: ParticipantPlayer[] = [];
                let existingMatches: AssignedMatch[] = [];
                let existingCourts: number[] = [];
                let existingMinGames = editingTournamentRecord.minGamesPerPlayer || 3;
                const existingGroupMap: Record<string, { groupName: string; playerIds: string[]; assignedCourts: number[] }> = {};
                const resolvedGroupCourtMap: Record<string, number[]> = { ...(groupCourtMapping || {}) };

                try {
                  const storedKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
                  if (storedKdk) {
                    const parsedCourts = JSON.parse(storedKdk);
                    if (Array.isArray(parsedCourts)) {
                      parsedCourts.forEach((c: any, idx: number) => {
                        const cNum = Number(c.courtNumber) || idx + 1;
                        existingCourts.push(cNum);
                        if (c.minGamesPerPlayer && Number(c.minGamesPerPlayer) > 0) {
                          existingMinGames = Number(c.minGamesPerPlayer);
                        }
                        const rawGName =
                          typeof c.groupName === 'string' && c.groupName.trim()
                            ? c.groupName.trim()
                            : `${String.fromCharCode(65 + idx)}그룹`;
                        const gName = rawGName.endsWith('그룹') ? rawGName : `${rawGName}그룹`;

                        if (!existingGroupMap[gName]) {
                          const mappedCourts =
                            resolvedGroupCourtMap[gName] ||
                            resolvedGroupCourtMap[gName.replace(/그룹$/, '')] ||
                            [cNum];
                          existingGroupMap[gName] = {
                            groupName: gName,
                            playerIds: [],
                            assignedCourts: Array.from(new Set([...mappedCourts, cNum])).sort((a, b) => a - b),
                          };
                          resolvedGroupCourtMap[gName] = existingGroupMap[gName].assignedCourts;
                        } else if (!existingGroupMap[gName].assignedCourts.includes(cNum)) {
                          existingGroupMap[gName].assignedCourts.push(cNum);
                          existingGroupMap[gName].assignedCourts.sort((a, b) => a - b);
                          resolvedGroupCourtMap[gName] = existingGroupMap[gName].assignedCourts;
                        }

                        if (Array.isArray(c.players)) {
                          c.players.forEach((p: any) => {
                            if (p && p.id) {
                              if (!existingGroupMap[gName].playerIds.includes(p.id)) {
                                existingGroupMap[gName].playerIds.push(p.id);
                              }
                              if (!existingParticipants.some((ep) => ep.id === p.id)) {
                                existingParticipants.push({
                                  id: p.id,
                                  name: p.name,
                                  grade: p.grade || '은배',
                                  gender: p.gender === '여' || p.gender === 'F' ? '여' : '남',
                                  birthDate: p.birthDate,
                                  age: resolvePlayerAge(p, 46),
                                  experienceYears: p.experienceYears,
                                  isGuest: Boolean(p.isGuest),
                                  isLoggedInUser: !p.isGuest,
                                });
                              }
                            }
                          });
                        }
                        if (Array.isArray(c.games)) {
                          c.games.forEach((g: any) => {
                            existingMatches.push({
                              id: g.id,
                              round: g.gameNumber || 1,
                              roundName: `${cNum}코트 제 ${g.gameNumber || 1}경기`,
                              courtNumber: cNum,
                              teamA: g.teamA,
                              teamB: g.teamB,
                              teamAWeight: g.teamAWeight,
                              teamBWeight: g.teamBWeight,
                              skillDiff: g.skillDiff,
                              scoreA: g.scoreA || 0,
                              scoreB: g.scoreB || 0,
                              status: g.completed ? 'completed' : 'waiting',
                            });
                          });
                        }
                      });
                    }
                  }
                } catch {}

                const existingGroups = Object.values(existingGroupMap);
                const sortedUniqueCourts =
                  existingCourts.length > 0
                    ? Array.from(new Set(existingCourts)).sort((a, b) => a - b)
                    : Array.from({ length: editingTournamentRecord.courtCount || 3 }, (_, i) => i + 1);

                const activeConfig: TournamentConfig = {
                  id: editingTournamentRecord.id,
                  title: editingTournamentRecord.name,
                  mode: editingTournamentRecord.format === 'kdk' ? 'KDK' : 'TOURNAMENT',
                  assignmentType: 'AUTO',
                  courtsCount: Math.max(editingTournamentRecord.courtCount || 3, sortedUniqueCourts.length),
                  selectedCourts: sortedUniqueCourts,
                  minGamesPerPlayer: existingMinGames,
                  participants: existingParticipants.length > 0 ? existingParticipants : approvedPlayers.slice(0, 8),
                  matches: existingMatches,
                  groups: existingGroups.length > 0 ? existingGroups : undefined,
                  groupCourtMap: resolvedGroupCourtMap,
                  status: editingTournamentRecord.status === 'completed' ? 'finished' : 'ongoing',
                  createdAt: editingTournamentRecord.date || new Date().toISOString(),
                };

                const executeApplyEditedTournament = (
                  config: TournamentConfig,
                  editingRecord: TournamentRecord,
                  applyMode: 'preserve' | 'restart'
                ) => {
                  // 1. 대회 정보 갱신
                  const updatedTour: TournamentRecord = {
                    ...editingRecord,
                    name: config.title,
                    format: config.mode === 'KDK' ? 'kdk' : 'tournament',
                    matchDiscipline: config.matchDiscipline || editingRecord.matchDiscipline || 'DOUBLES',
                    useGroupQualifying:
                      config.useGroupQualifying !== undefined
                        ? config.useGroupQualifying
                        : editingRecord.useGroupQualifying,
                    qualifyingAdvanceCount:
                      config.qualifyingAdvanceCount || editingRecord.qualifyingAdvanceCount || 2,
                    qualifyingAssignMode:
                      config.qualifyingAssignMode || editingRecord.qualifyingAssignMode || 'SNAKE_AUTO',
                    qualifyingGroupCount: config.qualifyingGroupCount,
                    qualifyingTeamsPerGroup: config.qualifyingTeamsPerGroup,
                    participants: Array.isArray(config.participants)
                      ? config.participants.map((p) => ({
                          id: p.id,
                          name: p.name,
                          grade: p.grade,
                          age: p.age,
                        }))
                      : editingRecord.participants,
                    courtCount: config.selectedCourts.length || editingRecord.courtCount,
                    minGamesPerPlayer: config.minGamesPerPlayer || editingRecord.minGamesPerPlayer || 3,
                    status: 'in_progress',
                  };

                  let nextTourList: TournamentRecord[] = [];
                  setTournamentHistory((prev) => {
                    nextTourList = prev.map((t) => (t.id === updatedTour.id ? updatedTour : t));
                    persistTournamentHistory(nextTourList);
                    return nextTourList;
                  });

                  if (currentTournament.id === updatedTour.id) {
                    setCurrentTournament(updatedTour);
                  }

                  // 2. 그룹별 코트 매핑 갱신
                  const nextGroupCourtMap =
                    config.groupCourtMap && Object.keys(config.groupCourtMap).length > 0
                      ? config.groupCourtMap
                      : groupCourtMapping;
                  if (nextGroupCourtMap && Object.keys(nextGroupCourtMap).length > 0) {
                    saveGroupCourtMapping(nextGroupCourtMap);
                  }

                  // 3. KDK 대진표 및 실시간 코트 현황 반영 ('preserve' 부분 반영 vs 'restart' 처음부터 재시작)
                  let nextLiveCourts: CourtMatch[] = courts;
                  if (config.mode === 'KDK') {
                    try {
                      const storedKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
                      const existingKdkCourts: any[] = storedKdk ? JSON.parse(storedKdk) : [];
                      const courtNums =
                        config.selectedCourts && config.selectedCourts.length > 0
                          ? [...config.selectedCourts].sort((a, b) => a - b)
                          : [1, 2];
                      const participantById = new Map<string, ParticipantPlayer>();
                      (config.participants || []).forEach((p) => {
                        if (p && p.id) participantById.set(p.id, p);
                      });

                      const resolveGroupForCourt = (cNum: number, idx: number) => {
                        if (Array.isArray(config.groups) && config.groups.length > 0) {
                          const matchedGroup = config.groups.find(
                            (g) => Array.isArray(g.assignedCourts) && g.assignedCourts.includes(cNum)
                          );
                          if (matchedGroup) return matchedGroup;
                        }
                        const mappedEntry = Object.entries(nextGroupCourtMap || {}).find(
                          ([, nums]) => Array.isArray(nums) && nums.includes(cNum)
                        );
                        if (mappedEntry) {
                          const gName = mappedEntry[0].endsWith('그룹')
                            ? mappedEntry[0]
                            : `${mappedEntry[0]}그룹`;
                          return { groupName: gName, playerIds: [], assignedCourts: [cNum] };
                        }
                        return {
                          groupName: `${String.fromCharCode(65 + idx)}그룹`,
                          playerIds: [],
                          assignedCourts: [cNum],
                        };
                      };

                      const liveCourtNums = courts
                        .filter((c) => c.status === 'playing')
                        .map((c) => c.courtNumber);

                      const updatedKdkCourts = courtNums.map((cNum, idx) => {
                        const groupInfo = resolveGroupForCourt(cNum, idx);
                        const oldCourt = existingKdkCourts.find((c) => c.courtNumber === cNum);
                        const newCourtMatches = (config.matches || []).filter(
                          (m) => m.courtNumber === cNum
                        );

                        // 새 그룹에 배정된 선수 목록 구성
                        const editedGroupPlayers: any[] = [];
                        const editedPlayerIds = new Set<string>();
                        (groupInfo.playerIds || []).forEach((pid) => {
                          const found = participantById.get(pid);
                          if (found && !editedPlayerIds.has(found.id)) {
                            editedPlayerIds.add(found.id);
                            editedGroupPlayers.push(found);
                          }
                        });
                        if (editedGroupPlayers.length === 0) {
                          newCourtMatches.forEach((m) => {
                            [...(m.teamA || []), ...(m.teamB || [])].forEach((p: any) => {
                              if (p && p.id && !editedPlayerIds.has(p.id)) {
                                editedPlayerIds.add(p.id);
                                editedGroupPlayers.push(p);
                              }
                            });
                          });
                        }

                        if (applyMode === 'restart') {
                          const freshGames = newCourtMatches.map((m, gIdx) => ({
                            id: m.id || `c${cNum}_g${gIdx + 1}`,
                            courtNumber: cNum,
                            gameNumber: gIdx + 1,
                            teamA: m.teamA,
                            teamB: m.teamB,
                            teamAWeight: m.teamAWeight || 0,
                            teamBWeight: m.teamBWeight || 0,
                            skillDiff: m.skillDiff || 0,
                            scoreA: 0,
                            scoreB: 0,
                            completed: false,
                            resting: [],
                          }));

                          return {
                            courtNumber: cNum,
                            groupName: groupInfo.groupName,
                            targetPlayerCount: editedGroupPlayers.length,
                            minGamesPerPlayer: config.minGamesPerPlayer || 3,
                            gameCount: freshGames.length,
                            assignMode: 'AUTO',
                            seedPlayerIds: [],
                            players: editedGroupPlayers,
                            games: freshGames,
                            isFinished: false,
                          };
                        }

                        // 'preserve' 모드: 완료된 경기 및 현재 진행중 경기 고정 + 대기 경기만 새 대진으로 반영
                        const oldGames: any[] =
                          oldCourt && Array.isArray(oldCourt.games) ? oldCourt.games : [];
                        const preservedGames = oldGames.filter((g) => {
                          if (g.completed) return true;
                          if (liveCourtNums.includes(cNum) && g.gameNumber === 1) return true;
                          return false;
                        });

                        let nextGameNum = preservedGames.length + 1;
                        const appendedWaitingGames: any[] = [];

                        newCourtMatches.forEach((m) => {
                          const isAlreadyPreserved = preservedGames.some((pg) => {
                            const sameA =
                              (pg.teamA?.[0]?.id === m.teamA?.[0]?.id &&
                                pg.teamA?.[1]?.id === m.teamA?.[1]?.id) ||
                              (pg.teamA?.[0]?.id === m.teamA?.[1]?.id &&
                                pg.teamA?.[1]?.id === m.teamA?.[0]?.id);
                            const sameB =
                              (pg.teamB?.[0]?.id === m.teamB?.[0]?.id &&
                                pg.teamB?.[1]?.id === m.teamB?.[1]?.id) ||
                              (pg.teamB?.[0]?.id === m.teamB?.[1]?.id &&
                                pg.teamB?.[1]?.id === m.teamB?.[0]?.id);
                            return sameA && sameB;
                          });
                          if (!isAlreadyPreserved) {
                            appendedWaitingGames.push({
                              id: m.id || `c${cNum}_g${nextGameNum}`,
                              courtNumber: cNum,
                              gameNumber: nextGameNum,
                              teamA: m.teamA,
                              teamB: m.teamB,
                              teamAWeight: m.teamAWeight || 0,
                              teamBWeight: m.teamBWeight || 0,
                              skillDiff: m.skillDiff || 0,
                              scoreA: 0,
                              scoreB: 0,
                              completed: false,
                              resting: [],
                            });
                            nextGameNum++;
                          }
                        });

                        const finalCourtGames = [...preservedGames, ...appendedWaitingGames];
                        const playerMap: Record<string, any> = {};
                        editedGroupPlayers.forEach((p) => {
                          if (p && p.id) playerMap[p.id] = p;
                        });
                        preservedGames.forEach((g) => {
                          [...(g.teamA || []), ...(g.teamB || [])].forEach((p: any) => {
                            if (p && p.id && !playerMap[p.id]) playerMap[p.id] = p;
                          });
                        });
                        const courtPlayersList = Object.values(playerMap);

                        return {
                          courtNumber: cNum,
                          groupName: groupInfo.groupName,
                          targetPlayerCount: courtPlayersList.length,
                          minGamesPerPlayer: config.minGamesPerPlayer || 3,
                          gameCount: finalCourtGames.length,
                          assignMode: oldCourt?.assignMode || 'AUTO',
                          seedPlayerIds: oldCourt?.seedPlayerIds || [],
                          players: courtPlayersList,
                          games: finalCourtGames,
                          isFinished: false,
                        };
                      });

                      localStorage.setItem(
                        'sun_tennis_kdk_courts_v3',
                        JSON.stringify(updatedKdkCourts)
                      );

                      // 실시간 코트 현황(courts) 상태도 선택한 모드에 맞춰 즉시 동기화
                      const formatNames = (team: any[]) =>
                        (team || []).map((p: any) =>
                          p?.grade ? `${p.name}(${p.grade})` : String(p?.name || '')
                        );

                      nextLiveCourts = updatedKdkCourts.map((kc) => {
                        const prevLive = courts.find((c) => c.courtNumber === kc.courtNumber);
                        if (applyMode === 'preserve' && prevLive && prevLive.status === 'playing') {
                          return {
                            ...prevLive,
                            activeGroupName: kc.groupName || prevLive.activeGroupName,
                          };
                        }
                        const firstPending = (kc.games || []).find((g: any) => !g.completed);
                        if (firstPending) {
                          return {
                            id: kc.courtNumber,
                            courtNumber: kc.courtNumber,
                            teamA: formatNames(firstPending.teamA),
                            teamB: formatNames(firstPending.teamB),
                            scoreA: 0,
                            scoreB: 0,
                            status: 'playing' as const,
                            activeGroupName: kc.groupName,
                          };
                        }
                        return {
                          id: kc.courtNumber,
                          courtNumber: kc.courtNumber,
                          teamA: [],
                          teamB: [],
                          scoreA: 0,
                          scoreB: 0,
                          status: 'waiting' as const,
                          activeGroupName: kc.groupName,
                        };
                      });

                      setCourts(nextLiveCourts);
                      window.dispatchEvent(new Event('sun-tennis-kdk-sync'));
                      void pushCloudSnapshotNow(true, {
                        tournaments: nextTourList.length > 0 ? nextTourList : tournamentHistory,
                        groupCourtMapping: nextGroupCourtMap,
                        liveCourts: nextLiveCourts,
                      });
                    } catch {}
                  }

                  setPendingEditApplyChoice(null);
                  setShowEditTourModal(false);
                  setEditingTournamentRecord(null);
                  alert(
                    applyMode === 'restart'
                      ? `✅ [${updatedTour.name}] 수정된 그룹·인원 구성으로 처음부터 새로 시작되었습니다!`
                      : `✅ [${updatedTour.name}] 기존 진행 경기를 유지하며 수정 내용이 반영되었습니다!`
                  );
                };

                return (
                  <>
                  <AdminTournamentManager
                    registeredUsers={approvedPlayers}
                    currentUser={currentUser}
                    activeTournament={activeConfig}
                    isModal={true}
                    isEditMode={true}
                    onClose={() => {
                      setShowEditTourModal(false);
                      setEditingTournamentRecord(null);
                    }}
                    onApplyTournament={(config: TournamentConfig) => {
                      // 이미 진행중이거나 완료된 경기가 있으면 반영 방식 선택 창(기존 진행 고정 vs 처음부터 재시작) 표시
                      let completedCount = 0;
                      try {
                        const raw = localStorage.getItem('sun_tennis_kdk_courts_v3');
                        if (raw) {
                          const parsed = JSON.parse(raw);
                          if (Array.isArray(parsed)) {
                            parsed.forEach((c: any) => {
                              if (Array.isArray(c.games)) {
                                completedCount += c.games.filter((g: any) => g.completed).length;
                              }
                            });
                          }
                        }
                      } catch {}

                      const playingCount = courts.filter(
                        (c) =>
                          c.status === 'playing' &&
                          (c.scoreA > 0 || c.scoreB > 0 || (c.teamA && c.teamA.length > 0))
                      ).length;

                      if (config.mode === 'KDK' && (playingCount > 0 || completedCount > 0)) {
                        setPendingEditApplyChoice({
                          config,
                          editingRecord: editingTournamentRecord,
                          playingCount,
                          completedCount,
                        });
                        return;
                      }

                      executeApplyEditedTournament(config, editingTournamentRecord, 'restart');
                    }}
                    onAddCustomUserToClub={(newGuest: ParticipantPlayer) => {
                      setRegisteredPlayers((prev) => [
                        ...prev,
                        {
                          id: newGuest.id,
                          name: newGuest.name,
                          grade: newGuest.grade,
                          gender: newGuest.gender === '여' ? 'F' : 'M',
                          birthDate: newGuest.birthDate,
                          age: resolvePlayerAge(newGuest, 46),
                          experienceYears: newGuest.experienceYears,
                          role: 'member',
                          isGuest: true,
                        },
                      ]);
                    }}
                  />

                  {/* 대회 수정 반영 방식 선택 모달 (기존 진행 상태 고정 vs 수정 반영대로 처음부터 재시작) */}
                  {pendingEditApplyChoice && (
                    <div
                      className="fixed inset-0 z-[140] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
                      onClick={() => setPendingEditApplyChoice(null)}
                    >
                      <div
                        className="bg-slate-900 border border-amber-500/45 w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl space-y-4"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                          <h3 className="text-sm font-black text-amber-300 flex items-center gap-1.5">
                            <span>⚙️</span>
                            <span>대회 수정 반영 방식 선택</span>
                          </h3>
                          <button
                            type="button"
                            onClick={() => setPendingEditApplyChoice(null)}
                            className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-black cursor-pointer shrink-0"
                            aria-label="닫기"
                          >
                            ✕
                          </button>
                        </div>

                        <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 space-y-1">
                          <p className="font-bold text-white">
                            현재 진행 중({pendingEditApplyChoice.playingCount}코트) · 완료({pendingEditApplyChoice.completedCount}경기) 기록이 있습니다.
                          </p>
                          <p className="text-[11px] text-slate-400">
                            수정된 그룹·인원 구성을 어떤 방식으로 반영할지 선택해 주세요.
                          </p>
                        </div>

                        <div className="space-y-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              executeApplyEditedTournament(
                                pendingEditApplyChoice.config,
                                pendingEditApplyChoice.editingRecord,
                                'preserve'
                              )
                            }
                            className="w-full text-left p-3 rounded-xl bg-emerald-950/40 hover:bg-emerald-950/70 border border-emerald-500/40 transition cursor-pointer space-y-0.5"
                          >
                            <div className="text-xs font-black text-emerald-300">
                              🔒 기존 진행 상태 고정 (부분 반영)
                            </div>
                            <p className="text-[11px] text-slate-300 leading-snug">
                              완료된 경기와 현재 코트에서 경기중인 스코어·팀은 유지하고, 대기 경기 및 새 그룹/코트만 반영합니다.
                            </p>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              executeApplyEditedTournament(
                                pendingEditApplyChoice.config,
                                pendingEditApplyChoice.editingRecord,
                                'restart'
                              )
                            }
                            className="w-full text-left p-3 rounded-xl bg-amber-950/40 hover:bg-amber-950/70 border border-amber-500/45 transition cursor-pointer space-y-0.5"
                          >
                            <div className="text-xs font-black text-amber-300">
                              🔄 수정 반영대로 처음부터 재시작
                            </div>
                            <p className="text-[11px] text-slate-300 leading-snug">
                              기존 스코어와 코트 진행 상태를 초기화(0:0)하고, 수정한 그룹·인원·최소게임수 기준으로 KDK 대진표를 새로 시작합니다.
                            </p>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setPendingEditApplyChoice(null)}
                          className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer transition"
                        >
                          취소 (수정 화면으로 돌아가기)
                        </button>
                      </div>
                    </div>
                  )}
                  </>
                );
              })()}
            </SafeBoundary>
          </div>
        </div>
      )}

{/* ======================================================== */}
      {/* [모달 1]: 새 대회 개설 모달 (참여선수 선택/임의등록 & 실력균형 자동/수동 배정) */}
      {/* ======================================================== */}
      {isAdmin && showNewTourModal && (
        <div className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-slate-900 border border-amber-500/40 w-full max-w-2xl rounded-3xl p-4 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[94vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-amber-400 flex items-center gap-2">
                  <span>🏆</span> 새로운 대회 개설 & 코트/선수 배정 콘솔
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  1~4단계 설정(대회명 ➔ 방식 ➔ 참여선수 ➔ 코트·선수 배정)을 위에서 아래로 한 번에 설정합니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewTourModal(false)}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center font-bold text-sm border border-slate-700 cursor-pointer transition shrink-0"
                title="닫기"
              >
                ✕
              </button>
            </div>

            <SafeBoundary title="새 대회 개설 콘솔">
              <AdminTournamentManager
                registeredUsers={approvedPlayers}
                currentUser={currentUser}
                activeTournament={null}
                isModal={true}
                onClose={() => setShowNewTourModal(false)}
                onApplyTournament={(config: TournamentConfig) => {
                  const autoDate = new Date().toISOString().split('T')[0];
                  const newTour: TournamentRecord = {
                    id: config.id || `tour-${Date.now()}`,
                    name: config.title,
                    date: autoDate,
                    format: config.mode === 'KDK' ? 'kdk' : 'tournament',
                    matchDiscipline: config.matchDiscipline || 'DOUBLES',
                    useGroupQualifying: config.useGroupQualifying !== false,
                    qualifyingAdvanceCount: config.qualifyingAdvanceCount || 2,
                    qualifyingAssignMode: config.qualifyingAssignMode || 'SNAKE_AUTO',
                    qualifyingGroupCount:
                      config.qualifyingGroupCount ||
                      (Array.isArray(config.groups) && config.groups.length > 0
                        ? config.groups.length
                        : undefined),
                    qualifyingTeamsPerGroup: config.qualifyingTeamsPerGroup,
                    participants: Array.isArray(config.participants)
                      ? config.participants.map((p) => ({
                          id: p.id,
                          name: p.name,
                          grade: p.grade,
                          age: p.age,
                        }))
                      : [],
                    courtCount:
                      config.selectedCourts && config.selectedCourts.length > 0
                        ? config.selectedCourts.length
                        : 2,
                    minGamesPerPlayer: config.minGamesPerPlayer || 3,
                    status: 'in_progress',
                  };
                  setTournamentHistory((prev) => {
                    const next = [newTour, ...prev];
                    persistTournamentHistory(next);
                    return next;
                  });
                  setCurrentTournament(newTour);

                  // 새 대회 개설 시 생성된 모든 그룹(A그룹, B그룹, C그룹...)에 기본 사용 코트(1->1코트, 2->2코트, 3->3코트) 자동 연결
                  const activeCourtNums =
                    config.selectedCourts && config.selectedCourts.length > 0
                      ? [...config.selectedCourts].sort((a, b) => a - b)
                      : [1, 2];
                  const builtGroupMap: Record<string, number[]> = {};
                  if (Array.isArray(config.groups) && config.groups.length > 0) {
                    config.groups.forEach((g, idx) => {
                      if (!g?.groupName) return;
                      const explicit = Array.isArray(config.groupCourtMap?.[g.groupName])
                        ? config.groupCourtMap[g.groupName].filter((cn) => activeCourtNums.includes(cn))
                        : Array.isArray(g.assignedCourts)
                        ? g.assignedCourts.filter((cn) => activeCourtNums.includes(cn))
                        : [];
                      if (explicit.length > 0) {
                        builtGroupMap[g.groupName] = explicit;
                      } else if (idx < activeCourtNums.length) {
                        // 명시적 지정이 없고 현재 운영 코트 범위 내라면 순번 대응 기본 코트 자동 연결
                        builtGroupMap[g.groupName] = [activeCourtNums[idx]];
                      } else {
                        builtGroupMap[g.groupName] = [];
                      }
                    });
                  } else if (config.groupCourtMap && Object.keys(config.groupCourtMap).length > 0) {
                    Object.entries(config.groupCourtMap).forEach(([gName, cList], idx) => {
                      const valid = Array.isArray(cList)
                        ? cList.filter((cn) => activeCourtNums.includes(cn))
                        : [];
                      builtGroupMap[gName] =
                        valid.length > 0 ? valid : idx < activeCourtNums.length ? [activeCourtNums[idx]] : [];
                    });
                  }
                  if (Object.keys(builtGroupMap).length > 0) {
                    saveGroupCourtMapping(builtGroupMap);
                  }

                  // KDK 대회일 경우 KdkCourtOperations 스토리지에 새 대회 매치와 참여자 자동 동기화
                  if (config.mode === 'KDK' && Array.isArray(config.matches) && config.matches.length > 0) {
                    try {
                      const courtNums = config.selectedCourts && config.selectedCourts.length > 0 ? config.selectedCourts : [1, 2];
                      const participantsById = new Map<string, any>(
                        (Array.isArray(config.participants) ? config.participants : []).map((p) => [p.id, p])
                      );
                      const kdkCourtsPayload = courtNums.map((cNum, cIdx) => {
                        const courtMatches = config.matches.filter((m) => m.courtNumber === cNum);
                        const matchedGroup =
                          Array.isArray(config.groups) && config.groups.length > 0
                            ? config.groups.find(
                                (g) => Array.isArray(g.assignedCourts) && g.assignedCourts.includes(cNum)
                              ) || config.groups[cIdx]
                            : undefined;

                        const courtPlayersMap: Record<string, any> = {};
                        if (matchedGroup && Array.isArray(matchedGroup.playerIds) && matchedGroup.playerIds.length > 0) {
                          matchedGroup.playerIds.forEach((pid: string) => {
                            const found = participantsById.get(pid);
                            if (found) {
                              courtPlayersMap[pid] = { ...found, groupName: matchedGroup.groupName };
                            }
                          });
                        } else {
                          courtMatches.forEach((m) => {
                            [...m.teamA, ...m.teamB].forEach((p) => {
                              if (p && p.id) courtPlayersMap[p.id] = p;
                            });
                          });
                        }
                        const cPlayers = Object.values(courtPlayersMap);
                        const cGames = courtMatches.map((m, gIdx) => ({
                          id: m.id || `c${cNum}_g${gIdx + 1}`,
                          courtNumber: cNum,
                          gameNumber: gIdx + 1,
                          teamA: m.teamA,
                          teamB: m.teamB,
                          teamAWeight: m.teamAWeight || 0,
                          teamBWeight: m.teamBWeight || 0,
                          skillDiff: m.skillDiff || 0,
                          scoreA: m.scoreA || 0,
                          scoreB: m.scoreB || 0,
                          completed: m.status === 'completed',
                          resting: [],
                        }));
                        return {
                          courtNumber: cNum,
                          targetPlayerCount: cPlayers.length,
                          minGamesPerPlayer: config.minGamesPerPlayer || 3,
                          gameCount: cGames.length,
                          assignMode: 'AUTO',
                          seedPlayerIds: [],
                          players: cPlayers,
                          games: cGames,
                          isFinished: false,
                        };
                      });
                      localStorage.setItem('sun_tennis_kdk_courts_v3', JSON.stringify(kdkCourtsPayload));
                      window.dispatchEvent(new Event('sun-tennis-kdk-sync'));
                    } catch {}
                  }

                  // 각 선택된 코트별로 '현재 진행할 라이브 경기(1경기)'만 추출하여 courts 상태에 배정
                  // (동일한 4명 선수가 코트 1, 코트 2에 중복 노출되는 문제 완벽 방지)
                  const courtNums = config.selectedCourts && config.selectedCourts.length > 0 ? config.selectedCourts : [1, 2];
                  const liveCourts: CourtMatch[] = [];
                  const usedMatchIds = new Set<string>();

                  courtNums.forEach((cNum, cIdx) => {
                    const courtMatches = (Array.isArray(config?.matches) ? config.matches : [])
                      .filter((m) => m.courtNumber === cNum && m && m.teamA?.[0] && m.teamA?.[1] && m.teamB?.[0] && m.teamB?.[1]);
                    
                    // 해당 코트의 미완료 1번째 경기 또는 전체 매치 중 미배정된 순번 경기
                    let selectedMatch = courtMatches.find((m) => !usedMatchIds.has(m.id));
                    if (!selectedMatch) {
                      selectedMatch = (Array.isArray(config?.matches) ? config.matches : [])
                        .find((m) => !usedMatchIds.has(m.id) && m && m.teamA?.[0] && m.teamA?.[1] && m.teamB?.[0] && m.teamB?.[1]);
                    }

                    if (selectedMatch) {
                      usedMatchIds.add(selectedMatch.id);
                      liveCourts.push({
                        id: cIdx + 1,
                        courtNumber: cNum,
                        status: 'playing',
                        teamA: [
                          `${selectedMatch.teamA[0].name} (${selectedMatch.teamA[0].grade})`,
                          `${selectedMatch.teamA[1].name} (${selectedMatch.teamA[1].grade})`,
                        ],
                        teamB: [
                          `${selectedMatch.teamB[0].name} (${selectedMatch.teamB[0].grade})`,
                          `${selectedMatch.teamB[1].name} (${selectedMatch.teamB[1].grade})`,
                        ],
                        teamAWeight: selectedMatch.teamAWeight,
                        teamBWeight: selectedMatch.teamBWeight,
                        skillDiff: selectedMatch.skillDiff,
                        scoreA: 0,
                        scoreB: 0,
                      });
                    } else {
                      liveCourts.push({
                        id: cIdx + 1,
                        courtNumber: cNum,
                        status: 'waiting',
                        teamA: ['선수 배정 필요', '선수 배정 필요'],
                        teamB: ['선수 배정 필요', '선수 배정 필요'],
                        scoreA: 0,
                        scoreB: 0,
                      });
                    }
                  });

                  if (liveCourts.length > 0) {
                    setCourts(liveCourts);
                  }
                  setShowNewTourModal(false);
                  setActiveTab('courts');
                  alert(
                    `🚀 [${config.title}] (${config.mode === 'KDK' ? 'KDK 방식' : '토너먼트 방식'}) 대회가 개설되어 실시간 코트(${liveCourts.length}개 코트)와 KDK 대진 순서표에 즉시 연동되었습니다!`
                  );
                }}
                onAddCustomUserToClub={(newGuest: ParticipantPlayer) => {
                  setRegisteredPlayers((prev) => [
                    ...prev,
                    {
                      id: newGuest.id,
                      name: newGuest.name,
                      grade: newGuest.grade,
                      gender: newGuest.gender === '여' ? 'F' : 'M',
                      birthDate: newGuest.birthDate,
                      age: resolvePlayerAge(newGuest, 46),
                      experienceYears: newGuest.experienceYears,
                      role: 'member',
                      isGuest: true,
                    },
                  ]);
                }}
              />
            </SafeBoundary>
          </div>
        </div>
      )}


      {/* ======================================================== */}
      {/* [모달 2]: 코트 선수 수동 배정 및 직접 수정 모달 */}
      {/* ======================================================== */}
      {isAdmin && courtEditTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-750 w-full max-w-md rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-black text-amber-400 flex items-center gap-1.5">
                  <span>👤</span> {courtEditTarget.courtNumber}번 코트 선수 수동 배정 및 수정
                </h3>
              </div>
              <button
                onClick={() => setCourtEditTarget(null)}
                className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 flex items-center justify-center font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5">
              {/* 중복 방지 안내 문구 */}
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-2.5 text-[10px] text-amber-300">
                💡 <strong>동일 선수 중복 배정 방지</strong>: 이미 다른 슬롯에 배정된 선수는 드롭다운에서 선택할 수 없습니다(비활성화). 한 경기에는 서로 다른 4명의 선수가 배정되어야 합니다.
              </div>

              {/* TEAM A 배정 */}
              <div className="bg-slate-950 p-3 rounded-2xl border border-amber-500/30 space-y-2">
                <span className="text-[11px] font-black text-amber-400 block">TEAM A 선수 구성</span>
                
                <div>
                  <label className="text-[10px] text-slate-400 block mb-0.5">선수 1 (드롭다운 선택 또는 직접 수정)</label>
                  <div className="flex gap-1.5">
                    <select
                      value={manualPlayerA1}
                      onChange={(e) => {
                        if (e.target.value) setManualPlayerA1(e.target.value);
                      }}
                      className="bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-slate-300 w-28"
                    >
                      <option value="">등록선수 선택</option>
                      {registeredPlayers.map((p) => {
                        const optVal = `${p.name} (${p.grade})`;
                        const isTakenElsewhere =
                          (manualPlayerA2.includes(p.name)) ||
                          (manualPlayerB1.includes(p.name)) ||
                          (manualPlayerB2.includes(p.name));
                        return (
                          <option key={p.id} value={optVal} disabled={isTakenElsewhere}>
                            {p.name} ({p.grade}){isTakenElsewhere ? ' (이미 선택됨)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="text"
                      value={manualPlayerA1}
                      onChange={(e) => setManualPlayerA1(e.target.value)}
                      placeholder="김철수 (금배)"
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 block mb-0.5">선수 2</label>
                  <div className="flex gap-1.5">
                    <select
                      value={manualPlayerA2}
                      onChange={(e) => {
                        if (e.target.value) setManualPlayerA2(e.target.value);
                      }}
                      className="bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-slate-300 w-28"
                    >
                      <option value="">등록선수 선택</option>
                      {registeredPlayers.map((p) => {
                        const optVal = `${p.name} (${p.grade})`;
                        const isTakenElsewhere =
                          (manualPlayerA1.includes(p.name)) ||
                          (manualPlayerB1.includes(p.name)) ||
                          (manualPlayerB2.includes(p.name));
                        return (
                          <option key={p.id} value={optVal} disabled={isTakenElsewhere}>
                            {p.name} ({p.grade}){isTakenElsewhere ? ' (이미 선택됨)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="text"
                      value={manualPlayerA2}
                      onChange={(e) => setManualPlayerA2(e.target.value)}
                      placeholder="강동원 (금배)"
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              {/* TEAM B 배정 */}
              <div className="bg-slate-950 p-3 rounded-2xl border border-emerald-500/30 space-y-2">
                <span className="text-[11px] font-black text-emerald-400 block">TEAM B 선수 구성</span>

                <div>
                  <label className="text-[10px] text-slate-400 block mb-0.5">선수 1</label>
                  <div className="flex gap-1.5">
                    <select
                      value={manualPlayerB1}
                      onChange={(e) => {
                        if (e.target.value) setManualPlayerB1(e.target.value);
                      }}
                      className="bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-slate-300 w-28"
                    >
                      <option value="">등록선수 선택</option>
                      {registeredPlayers.map((p) => {
                        const optVal = `${p.name} (${p.grade})`;
                        const isTakenElsewhere =
                          (manualPlayerA1.includes(p.name)) ||
                          (manualPlayerA2.includes(p.name)) ||
                          (manualPlayerB2.includes(p.name));
                        return (
                          <option key={p.id} value={optVal} disabled={isTakenElsewhere}>
                            {p.name} ({p.grade}){isTakenElsewhere ? ' (이미 선택됨)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="text"
                      value={manualPlayerB1}
                      onChange={(e) => setManualPlayerB1(e.target.value)}
                      placeholder="박민수 (은배)"
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] text-slate-400 block mb-0.5">선수 2</label>
                  <div className="flex gap-1.5">
                    <select
                      value={manualPlayerB2}
                      onChange={(e) => {
                        if (e.target.value) setManualPlayerB2(e.target.value);
                      }}
                      className="bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-slate-300 w-28"
                    >
                      <option value="">등록선수 선택</option>
                      {registeredPlayers.map((p) => {
                        const optVal = `${p.name} (${p.grade})`;
                        const isTakenElsewhere =
                          (manualPlayerA1.includes(p.name)) ||
                          (manualPlayerA2.includes(p.name)) ||
                          (manualPlayerB1.includes(p.name));
                        return (
                          <option key={p.id} value={optVal} disabled={isTakenElsewhere}>
                            {p.name} ({p.grade}){isTakenElsewhere ? ' (이미 선택됨)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="text"
                      value={manualPlayerB2}
                      onChange={(e) => setManualPlayerB2(e.target.value)}
                      placeholder="정지훈 (동배)"
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg p-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setCourtEditTarget(null)}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs transition"
              >
                닫기
              </button>
              <button
                onClick={saveCourtPlayerAssignment}
                className="flex-1 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl text-xs transition shadow-lg shadow-amber-500/20"
              >
                배정 저장 완료
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* [모달 3]: 실시간 점수 수정 모달 */}
      {/* ======================================================== */}
      {isAdmin && selectedCourt && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-750 w-full max-w-sm rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h3 className="text-sm font-black text-amber-400 flex items-center gap-1.5">
                <span>🎾</span> {selectedCourt.courtNumber}번 코트 점수 실시간 조절
              </h3>
              <button
                onClick={() => setSelectedCourt(null)}
                className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 flex items-center justify-center font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 py-2">
              <div className="bg-slate-950 p-3 rounded-2xl border border-slate-800 text-center space-y-2">
                <span className="text-[11px] font-black text-amber-400 block">TEAM A</span>
                <span className="text-3xl font-black text-white block">{inputScoreA}</span>
                <div className="flex justify-center gap-2">
                  <button
                    onClick={() => setInputScoreA((prev) => Math.max(0, Number(prev) - 1))}
                    className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold text-base"
                  >
                    -
                  </button>
                  <button
                    onClick={() => setInputScoreA((prev) => Number(prev) + 1)}
                    className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold text-base"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="bg-slate-950 p-3 rounded-2xl border border-slate-800 text-center space-y-2">
                <span className="text-[11px] font-black text-emerald-400 block">TEAM B</span>
                <span className="text-3xl font-black text-white block">{inputScoreB}</span>
                <div className="flex justify-center gap-2">
                  <button
                    onClick={() => setInputScoreB((prev) => Math.max(0, Number(prev) - 1))}
                    className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold text-base"
                  >
                    -
                  </button>
                  <button
                    onClick={() => setInputScoreB((prev) => Number(prev) + 1)}
                    className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 font-bold text-base"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-400 block">경기 상태</label>
              <select
                value={inputStatus}
                onChange={(e) => setInputStatus(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2 text-xs text-white focus:outline-none"
              >
                <option value="playing">🔴 경기 진행 중</option>
                <option value="completed">🏁 경기 완료</option>
                <option value="waiting">⚪ 대기 중</option>
              </select>
            </div>

            <div className="space-y-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (!selectedCourt) return;
                  const courtToFinish: CourtMatch = {
                    ...selectedCourt,
                    scoreA: Number(inputScoreA),
                    scoreB: Number(inputScoreB),
                  };
                  setSelectedCourt(null);
                  handleFinishCourtMatch(courtToFinish);
                }}
                className="w-full py-2.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black rounded-xl text-xs transition shadow-md flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>🏁</span>
                <span>현재 점수 확정 & 경기종료 (다음 선수 자동배정)</span>
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCourt(null)}
                  className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
                >
                  닫기
                </button>
                <button
                  type="button"
                  onClick={saveCourtScore}
                  className="flex-1 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl text-xs transition shadow-md cursor-pointer"
                >
                  점수만 수정 저장
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* [모달 4]: 관리자·회원 공용 전체 게임현황 & KDK 기록표 모달 */}
      {/* ======================================================== */}
      {showKdkOverallBoard && (
        <div className="fixed inset-0 z-[110] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-emerald-500/40 w-full max-w-4xl rounded-3xl p-4 sm:p-6 shadow-2xl space-y-4 my-auto max-h-[94vh] overflow-y-auto">
            <SafeBoundary title="전체 게임현황 및 KDK 기록표">
              <KdkOverallScheduleBoard
                tournamentName={`${currentTournament.name} (${currentTournament.date})`}
                currentUserName={currentUser?.name}
                isAdmin={isAdmin}
                onNavigateToTab={(tab) => {
                  setActiveTab(tab as any);
                  setShowKdkOverallBoard(false);
                }}
                onClose={() => setShowKdkOverallBoard(false)}
              />
            </SafeBoundary>
          </div>
        </div>
      )}

      {/* 코트 경기종료 확인 모달 (실수 방지 안전장치) */}
      {pendingFinishCourt && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingFinishCourt(null)}
        >
          <div
            className="bg-slate-900 border border-emerald-500/40 w-full max-w-sm rounded-2xl p-4 sm:p-5 shadow-2xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 text-xs font-black whitespace-nowrap">
                  {pendingFinishCourt.court.courtNumber}번 코트
                </span>
                <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-xs font-bold truncate">
                  {pendingFinishCourt.groupLabel} · 경기 {pendingFinishCourt.gameNum}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingFinishCourt(null)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-black cursor-pointer shrink-0"
                aria-label="닫기"
              >
                ✕
              </button>
            </div>

            <div className="space-y-1">
              <h3 className="text-sm font-black text-white">경기를 종료하고 결과를 확정할까요?</h3>
              <p className="text-[11px] text-slate-400">
                확정 시 현재 스코어가 집계되며 다음 대기 경기가 자동 인계됩니다.
              </p>
            </div>

            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
              <div className="flex-1 min-w-0 text-center">
                <p className="text-xs font-bold text-slate-100 truncate">
                  {(pendingFinishCourt.court.teamA || []).join(' · ') || 'A팀'}
                </p>
                <p className="text-xl font-black text-amber-300 mt-0.5">{pendingFinishCourt.court.scoreA}</p>
              </div>
              <span className="text-xs font-black text-slate-500 shrink-0">VS</span>
              <div className="flex-1 min-w-0 text-center">
                <p className="text-xs font-bold text-slate-100 truncate">
                  {(pendingFinishCourt.court.teamB || []).join(' · ') || 'B팀'}
                </p>
                <p className="text-xl font-black text-emerald-300 mt-0.5">{pendingFinishCourt.court.scoreB}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setPendingFinishCourt(null)}
                className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer transition"
              >
                취소
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const target = pendingFinishCourt.court;
                  setPendingFinishCourt(null);
                  handleFinishCourtMatch(target);
                }}
                className="py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-black cursor-pointer shadow-lg shadow-emerald-900/30 transition"
              >
                종료 확정
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 경기중 선수 기권 확인 선택 모달 (기존 득점 유지 + 상대편 자동 6점 승리) */}
      {pendingWithdrawConfirm && (
        <div
          className="fixed inset-0 z-[125] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingWithdrawConfirm(null)}
        >
          <div
            className="bg-slate-900 border border-rose-500/45 w-full max-w-sm rounded-2xl p-4 sm:p-5 shadow-2xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 text-xs font-black whitespace-nowrap">
                  {pendingWithdrawConfirm.courtNum}번 코트
                </span>
                <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-400/40 text-rose-200 text-xs font-black truncate">
                  {pendingWithdrawConfirm.playerName} 기권 확인
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingWithdrawConfirm(null)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-black cursor-pointer shrink-0"
                aria-label="닫기"
              >
                ✕
              </button>
            </div>

            <div className="space-y-1">
              <h3 className="text-sm font-black text-white">
                기권 처리 및 상대편 6점 승리로 확정할까요?
              </h3>
              <p className="text-[11px] text-slate-300">
                기권 팀의 기존 득점은 유지되며 상대편 스코어가 <strong className="text-emerald-300">6점(승리)</strong>으로 자동 반영됩니다.
              </p>
            </div>

            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
              <div className="flex-1 min-w-0 text-center">
                <p className="text-xs font-bold text-slate-100 truncate">
                  {(pendingWithdrawConfirm.court.teamA || []).join(' · ') || 'A팀'}
                </p>
                <p className="text-[10px] font-bold mt-0.5">
                  {pendingWithdrawConfirm.withdrawnSide === 'A' ? (
                    <span className="text-rose-400">기권 (기존 득점 유지)</span>
                  ) : (
                    <span className="text-emerald-400">자동 승리</span>
                  )}
                </p>
                <p
                  className={`text-xl font-black mt-0.5 ${
                    pendingWithdrawConfirm.withdrawnSide === 'A' ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {pendingWithdrawConfirm.nextScoreA}
                </p>
              </div>
              <span className="text-xs font-black text-slate-500 shrink-0">VS</span>
              <div className="flex-1 min-w-0 text-center">
                <p className="text-xs font-bold text-slate-100 truncate">
                  {(pendingWithdrawConfirm.court.teamB || []).join(' · ') || 'B팀'}
                </p>
                <p className="text-[10px] font-bold mt-0.5">
                  {pendingWithdrawConfirm.withdrawnSide === 'B' ? (
                    <span className="text-rose-400">기권 (기존 득점 유지)</span>
                  ) : (
                    <span className="text-emerald-400">자동 승리</span>
                  )}
                </p>
                <p
                  className={`text-xl font-black mt-0.5 ${
                    pendingWithdrawConfirm.withdrawnSide === 'B' ? 'text-rose-300' : 'text-emerald-300'
                  }`}
                >
                  {pendingWithdrawConfirm.nextScoreB}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setPendingWithdrawConfirm(null)}
                className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer transition"
              >
                취소
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const target = pendingWithdrawConfirm;
                  setPendingWithdrawConfirm(null);
                  // 1) 선수 기권 상태 반영
                  handleToggleCourtPlayerWithdrawn(target.kdkCourtNum, target.playerId);
                  // 2) 코트 스코어 업데이트 (기권 팀 기존 점수 유지 + 상대편 6점)
                  const updatedCourt: CourtMatch = {
                    ...target.court,
                    scoreA: target.nextScoreA,
                    scoreB: target.nextScoreB,
                  };
                  setCourts((prev) =>
                    prev.map((c) => (c.id === target.court.id ? updatedCourt : c))
                  );
                  // 3) 상대편 6점 승리로 경기 종료·집계 및 다음 대기 경기 자동 인계
                  handleFinishCourtMatch(updatedCourt, true);
                }}
                className="py-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-amber-500 hover:from-rose-400 hover:to-amber-400 text-slate-950 text-xs font-black cursor-pointer shadow-lg shadow-rose-900/30 transition"
              >
                기권 확정 (상대 6점)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 회원용 새 대회 개설 안내 팝업 모달 (참석 희망 / 불참 / 나중에 결정) */}
      {pendingPopupAnnouncement && currentUser && (
        <div className="fixed inset-0 z-[140] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-indigo-500/50 rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 text-[10px] font-black">
                📢 새 대회 개설 안내
              </span>
              <h3 className="text-base font-black text-white leading-snug">
                {pendingPopupAnnouncement.name}
              </h3>
              <p className="text-xs text-slate-300">
                일시: <strong className="text-amber-300">{pendingPopupAnnouncement.date}</strong> · 방식:{' '}
                <strong className="text-emerald-300">
                  {pendingPopupAnnouncement.format === 'TOURNAMENT'
                    ? `토너먼트 (${pendingPopupAnnouncement.matchDiscipline === 'SINGLES' ? '단식' : '복식'})`
                    : 'KDK 순환'}
                </strong>
              </p>
            </div>

            <p className="text-[11px] text-slate-400 bg-slate-950/70 border border-slate-800 rounded-xl p-3 leading-relaxed">
              참석 희망을 선택하시면 운영진의 대회 참여선수 명단에 <strong className="text-emerald-300">자동으로 출전 희망</strong>으로 반영됩니다.
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  const next = await respondToAnnouncement(
                    pendingPopupAnnouncement.id,
                    currentUser.id,
                    'attending'
                  );
                  setAnnouncements(next);
                  await pushCloudSnapshotNow().catch(() => {});
                }}
                className="py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs shadow-lg cursor-pointer transition"
              >
                ✅ 참석 희망
              </button>
              <button
                type="button"
                onClick={async () => {
                  const next = await respondToAnnouncement(
                    pendingPopupAnnouncement.id,
                    currentUser.id,
                    'declined'
                  );
                  setAnnouncements(next);
                  await pushCloudSnapshotNow().catch(() => {});
                }}
                className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs cursor-pointer transition"
              >
                ❌ 불참
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                dismissAnnouncementTemporarily(pendingPopupAnnouncement.id);
                setDismissedAnnouncementIds(readDismissedAnnouncementIds());
              }}
              className="w-full py-2 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-400 text-[11px] font-bold border border-slate-800 cursor-pointer transition"
            >
              나중에 결정 (닫기)
            </button>
          </div>
        </div>
      )}

      {/* 기권 선수 포함 경기: 대타 투입 선택 모달 (관리자 전용) */}
      {withdrawnMatchModal && isAdmin && !isTournamentLocked && (() => {
        const busyNames = new Set<string>();
        courts
          .filter((c) => c.status === 'playing')
          .forEach((c) => {
            [...c.teamA, ...c.teamB].forEach((m) => busyNames.add(m));
          });
        const withdrawnIdSet = new Set<string>();
        try {
          const rawKdk = localStorage.getItem('sun_tennis_kdk_courts_v3');
          if (rawKdk) {
            const parsed = JSON.parse(rawKdk);
            if (Array.isArray(parsed)) {
              parsed.forEach((kc: any) => {
                (kc.players || []).forEach((pl: any) => {
                  if (pl?.isWithdrawn && pl?.id) withdrawnIdSet.add(pl.id);
                });
              });
            }
          }
        } catch {}

        const availableSubs = approvedPlayers.filter((p) => {
          if (withdrawnIdSet.has(p.id)) return false;
          const isBusy = Array.from(busyNames).some((bn) => bn.includes(p.name));
          return !isBusy;
        });

        return (
          <div
            className="fixed inset-0 z-[130] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setWithdrawnMatchModal(null)}
          >
            <div
              className="w-full max-w-sm bg-slate-900 border border-amber-500/40 rounded-2xl p-4 shadow-2xl space-y-3 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-black text-amber-300">
                    🔄 기권 선수 경기 처리 ({withdrawnMatchModal.court.courtNumber}번 코트 · {withdrawnMatchModal.targetType === 'next' ? `NEXT 대기${withdrawnMatchModal.targetGameNumber ? ` 경기 ${withdrawnMatchModal.targetGameNumber}` : ''}` : '진행중 경기'})
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    기권 대상: <strong className="text-rose-300">{formatPlayerNameWithAge(withdrawnMatchModal.withdrawnPlayerName) || withdrawnMatchModal.withdrawnPlayerName}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setWithdrawnMatchModal(null)}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-black cursor-pointer flex items-center justify-center shrink-0"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-300">
                  출전 가능한 대타 선수 선택 (현재 경기중·기권자 제외)
                </label>
                <select
                  value={withdrawnMatchModal.selectedSubPlayerId}
                  onChange={(e) =>
                    setWithdrawnMatchModal((prev) =>
                      prev ? { ...prev, selectedSubPlayerId: e.target.value } : null
                    )
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="">-- 대타 선수 선택 --</option>
                  {availableSubs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.grade === '고령자부' ? '시니어' : p.grade})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = withdrawnMatchModal;
                    setWithdrawnMatchModal(null);
                    if (target.targetType === 'next') {
                      handleForfeitWaitingKdkGame(
                        target.targetKdkCourtNumber ?? target.court.courtNumber,
                        target.targetKdkGameId,
                        target.withdrawnPlayerName,
                        target.withdrawnSide
                      );
                    } else {
                      handleForfeitWithdrawnCourtMatch(target.court, target.withdrawnSide);
                    }
                  }}
                  className="py-2 rounded-xl bg-rose-950/90 hover:bg-rose-900 text-rose-200 border border-rose-500/40 font-bold cursor-pointer transition"
                >
                  🏳️ 몰수패 (6:0)
                </button>
                <button
                  type="button"
                  disabled={!withdrawnMatchModal.selectedSubPlayerId}
                  onClick={handleApplySubstituteToCourt}
                  className="py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black cursor-pointer shadow-md transition"
                >
                  ✓ 대타 투입 확정
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 백버튼 뒤로가기 안내 토스트 & 2회 연속 입력 앱 종료 확인 모달 */}
      <AppBackExitOverlay
        backToastMessage={backToastMessage}
        showExitConfirmModal={showExitConfirmModal}
        onCancelExit={cancelExitApp}
        onConfirmExit={confirmExitApp}
      />
    </div>
  );
}
