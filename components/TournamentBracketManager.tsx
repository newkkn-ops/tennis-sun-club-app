'use client';
import React, { useState, useEffect, useMemo } from 'react';
import { GRADE_WEIGHTS } from '../lib/kdk';

export interface BracketParticipant {
  id: string;
  name: string;
  grade?: string;
  age?: number;
}

export interface BracketTeam {
  id: string;
  label: string; // 단식: '홍길동' | 복식: '홍길동 / 이순신'
  players: BracketParticipant[];
  seed?: number; // 1, 2, 3, 4...
  ageMetric?: number; // 연장자 판정용 만 나이(단식: 본인 나이, 복식: 팀 합산 나이)
  isBye?: boolean;
}

export interface GroupMatrixMatch {
  id: string;
  matchNumber: number; // 1, 2, 3, 4, 5, 6...
  teamAId: string;
  teamBId: string;
  scoreA: number;
  scoreB: number;
  completed: boolean;
}

export interface QualifyingGroupBox {
  groupId: string;
  groupName: string; // '1조', '2조', '3조'...
  teams: BracketTeam[];
  matches: GroupMatrixMatch[];
}

export interface BracketMatch {
  id: string;
  roundIndex: number;
  matchIndex: number;
  teamA: BracketTeam | null;
  teamB: BracketTeam | null;
  scoreA: number;
  scoreB: number;
  winnerSide: 'A' | 'B' | null;
  completed: boolean;
}

interface TournamentBracketManagerProps {
  tournamentId: string;
  tournamentName: string;
  matchDiscipline?: 'DOUBLES' | 'SINGLES';
  useGroupQualifying?: boolean;
  qualifyingAdvanceCount?: 1 | 2 | 'ALL';
  qualifyingAssignMode?: 'SNAKE_AUTO' | 'MANUAL_GROUP';
  participants?: BracketParticipant[];
  isAdmin: boolean;
  isLocked?: boolean;
}

export const BRACKET_STORAGE_PREFIX = 'sun_tennis_tournament_bracket_v3_';
export const TOURNAMENT_BRACKET_SYNC_EVENT = 'sun-tennis-tournament-bracket-sync';

export function getRoundLabel(roundIndex: number, totalRounds: number): string {
  const remaining = totalRounds - roundIndex;
  if (remaining === 1) return '결승 (FINAL)';
  if (remaining === 2) return '4강 (준결승)';
  if (remaining === 3) return '8강';
  if (remaining === 4) return '16강';
  if (remaining === 5) return '32강';
  if (remaining === 6) return '64강';
  if (remaining === 7) return '128강';
  return `${roundIndex + 1}라운드`;
}

/**
 * 표준 토너먼트 시드 이격 배치 순서 (1번·2번 시드 최상/최하단, 3·4번 반대 사분면 분산)
 */
function getStandardSeedOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const nextSize = order.length * 2;
    const next: number[] = [];
    for (const seed of order) {
      next.push(seed);
      next.push(nextSize + 1 - seed);
    }
    order = next;
  }
  return order;
}

/**
 * 참여선수 목록으로 단식(1인) 또는 복식(2인 1팀 실력균등) 팀 목록 생성
 */
function buildTeamsFromParticipants(
  participants: BracketParticipant[],
  discipline: 'DOUBLES' | 'SINGLES'
): BracketTeam[] {
  const safePlayers = (participants || []).filter((p) => p && p.name);
  const sorted = [...safePlayers].sort(
    (a, b) => (GRADE_WEIGHTS[b.grade || '동배'] || 6) - (GRADE_WEIGHTS[a.grade || '동배'] || 6)
  );

  const teams: BracketTeam[] = [];
  if (discipline === 'SINGLES') {
    sorted.forEach((p, idx) => {
      teams.push({
        id: `team-${p.id || idx}`,
        label: p.name,
        players: [p],
        seed: idx < 8 ? idx + 1 : undefined,
        ageMetric: p.age || 40,
      });
    });
  } else {
    const pool = [...sorted];
    let pairIdx = 0;
    while (pool.length >= 2) {
      const strong = pool.shift()!;
      const partner = pool.pop()!;
      pairIdx += 1;
      teams.push({
        id: `team-${strong.id}-${partner.id}`,
        label: `${strong.name} / ${partner.name}`,
        players: [strong, partner],
        seed: pairIdx <= 8 ? pairIdx : undefined,
        ageMetric: (strong.age || 40) + (partner.age || 40),
      });
    }
    if (pool.length === 1) {
      const lone = pool[0];
      pairIdx += 1;
      teams.push({
        id: `team-${lone.id}`,
        label: `${lone.name} / (파트너 대기)`,
        players: [lone],
        ageMetric: (lone.age || 40) * 2,
      });
    }
  }

  while (teams.length < 4) {
    const n = teams.length + 1;
    teams.push({
      id: `sample-${n}`,
      label: discipline === 'SINGLES' ? `대기 선수 ${n}` : `대기 팀 ${n}`,
      players: [],
      ageMetric: 40,
    });
  }

  return teams;
}

/**
 * 조 내 모든 팀 간 크로스 매치(풀리그) 생성
 */
function buildGroupMatches(groupId: string, teams: BracketTeam[]): GroupMatrixMatch[] {
  const matches: GroupMatrixMatch[] = [];
  let num = 0;
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      num += 1;
      matches.push({
        id: `${groupId}-M${num}`,
        matchNumber: num,
        teamAId: teams[i].id,
        teamBId: teams[j].id,
        scoreA: 0,
        scoreB: 0,
        completed: false,
      });
    }
  }
  return matches;
}

/**
 * 시드별 실력균등 스네이크 방식 예선 조 편성
 * 시드 1 -> 1조, 시드 2 -> 2조, ..., 다음 라운드는 역순으로 분산 배치
 */
function buildSnakeQualifyingGroups(teams: BracketTeam[]): QualifyingGroupBox[] {
  const groupCount = teams.length <= 5 ? 1 : Math.max(2, Math.round(teams.length / 4));
  const buckets: BracketTeam[][] = Array.from({ length: groupCount }, () => []);

  const ordered = [...teams].sort((a, b) => (a.seed ?? 9999) - (b.seed ?? 9999));
  ordered.forEach((team, idx) => {
    const round = Math.floor(idx / groupCount);
    const pos = idx % groupCount;
    const targetGroupIdx = round % 2 === 0 ? pos : groupCount - 1 - pos;
    buckets[targetGroupIdx].push(team);
  });

  return buckets.map((groupTeams, idx) => {
    const groupId = `group-${idx + 1}`;
    return {
      groupId,
      groupName: `${idx + 1}조`,
      teams: groupTeams,
      matches: buildGroupMatches(groupId, groupTeams),
    };
  });
}

/**
 * 조별 예선 순위 계산 (4단계 공식 기준):
 * ① 다승(승수) -> ② 승자승(2팀 동률 시 맞대결 승자) -> ③ 득실차(동률 시 다득점) -> ④ 연장자순(만 나이)
 */
interface GroupTeamStanding {
  team: BracketTeam;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  pointDiff: number;
  rank: number;
}

export function computeGroupStandings(group: QualifyingGroupBox): GroupTeamStanding[] {
  const map: Record<string, GroupTeamStanding> = {};
  group.teams.forEach((t) => {
    map[t.id] = {
      team: t,
      wins: 0,
      losses: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      pointDiff: 0,
      rank: 1,
    };
  });

  group.matches.forEach((m) => {
    if (!m.completed && m.scoreA === 0 && m.scoreB === 0) return;
    const rowA = map[m.teamAId];
    const rowB = map[m.teamBId];
    if (!rowA || !rowB) return;

    rowA.pointsFor += m.scoreA;
    rowA.pointsAgainst += m.scoreB;
    rowA.pointDiff = rowA.pointsFor - rowA.pointsAgainst;

    rowB.pointsFor += m.scoreB;
    rowB.pointsAgainst += m.scoreA;
    rowB.pointDiff = rowB.pointsFor - rowB.pointsAgainst;

    if (m.scoreA > m.scoreB) {
      rowA.wins += 1;
      rowB.losses += 1;
    } else if (m.scoreB > m.scoreA) {
      rowB.wins += 1;
      rowA.losses += 1;
    }
  });

  const rows = Object.values(map);

  // 승자승 헬퍼: 두 팀의 직접 맞대결 승자 판별
  const getHeadToHeadWinner = (idA: string, idB: string): number => {
    const h2h = group.matches.find(
      (m) =>
        (m.completed || m.scoreA > 0 || m.scoreB > 0) &&
        ((m.teamAId === idA && m.teamBId === idB) || (m.teamAId === idB && m.teamBId === idA))
    );
    if (!h2h || h2h.scoreA === h2h.scoreB) return 0;
    const aWon =
      (h2h.teamAId === idA && h2h.scoreA > h2h.scoreB) ||
      (h2h.teamBId === idA && h2h.scoreB > h2h.scoreA);
    return aWon ? -1 : 1;
  };

  rows.sort((a, b) => {
    // 1) 다승(승수)
    if (b.wins !== a.wins) return b.wins - a.wins;
    // 2) 승자승 (맞대결 승자 우선)
    const h2h = getHeadToHeadWinner(a.team.id, b.team.id);
    if (h2h !== 0) return h2h;
    // 3) 득실차 -> 다득점
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff;
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    // 4) 연장자순 (만 나이 높은 쪽 우선)
    const ageA = a.team.ageMetric || 40;
    const ageB = b.team.ageMetric || 40;
    if (ageB !== ageA) return ageB - ageA;
    return a.team.label.localeCompare(b.team.label, 'ko');
  });

  rows.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  return rows;
}

/**
 * 본선 진출 팀 목록으로 4강~128강 자동 강수 브래킷 생성 + 시드 이격 배치 + BYE 자동 진출
 */
export function buildMainBracketFromTeams(teams: BracketTeam[]): BracketMatch[] {
  const validTeams = teams.filter((t) => t && !t.isBye);
  const count = Math.max(4, validTeams.length);
  let bracketSize = 4;
  while (bracketSize < count && bracketSize < 128) {
    bracketSize *= 2;
  }

  const orderedTeams = [...validTeams].sort((a, b) => (a.seed ?? 9999) - (b.seed ?? 9999));
  const seedOrder = getStandardSeedOrder(bracketSize);
  const slots: BracketTeam[] = seedOrder.map((seedPos) => {
    const team = orderedTeams[seedPos - 1];
    if (team) return team;
    return {
      id: `bye-slot-${seedPos}`,
      label: '부전승 (BYE)',
      players: [],
      isBye: true,
    };
  });

  const totalRounds = Math.log2(bracketSize);
  const matches: BracketMatch[] = [];

  for (let r = 0; r < totalRounds; r++) {
    const matchCount = bracketSize / Math.pow(2, r + 1);
    for (let m = 0; m < matchCount; m++) {
      const teamA = r === 0 ? slots[m * 2] : null;
      const teamB = r === 0 ? slots[m * 2 + 1] : null;
      matches.push({
        id: `R${r}-M${m}`,
        roundIndex: r,
        matchIndex: m,
        teamA,
        teamB,
        scoreA: 0,
        scoreB: 0,
        winnerSide: null,
        completed: false,
      });
    }
  }

  // 1라운드 BYE(부전승) 자동 진출 처리
  matches
    .filter((m) => m.roundIndex === 0)
    .forEach((m) => {
      if (m.teamA && m.teamB) {
        if (m.teamB.isBye && !m.teamA.isBye) {
          m.completed = true;
          m.winnerSide = 'A';
          const nextM = matches.find(
            (nm) => nm.roundIndex === 1 && nm.matchIndex === Math.floor(m.matchIndex / 2)
          );
          if (nextM) {
            if (m.matchIndex % 2 === 0) nextM.teamA = m.teamA;
            else nextM.teamB = m.teamA;
          }
        } else if (m.teamA.isBye && !m.teamB.isBye) {
          m.completed = true;
          m.winnerSide = 'B';
          const nextM = matches.find(
            (nm) => nm.roundIndex === 1 && nm.matchIndex === Math.floor(m.matchIndex / 2)
          );
          if (nextM) {
            if (m.matchIndex % 2 === 0) nextM.teamA = m.teamB;
            else nextM.teamB = m.teamB;
          }
        }
      }
    });

  return matches;
}

export interface TournamentMatchSyncRef {
  stage: 'QUALIFYING' | 'MAIN';
  groupId?: string;
  matchId: string;
}

/**
 * 코트 현황 & 선수 배정 화면에서 스코어 입력 또는 경기종료 시
 * 토너먼트(예선리그 + 본선 브래킷) 저장소에 즉시 반영하고 다음 라운드 승자 자동 진출을 수행하는 공용 헬퍼
 */
export function applyTournamentMatchResultToStorage(
  tournamentId: string,
  ref: TournamentMatchSyncRef,
  scoreA: number,
  scoreB: number,
  completed: boolean,
  qualifyingAdvanceCount: 1 | 2 | 'ALL' = 2
): {
  stage: 'QUALIFYING' | 'MAIN';
  qualifyingGroups: QualifyingGroupBox[];
  matches: BracketMatch[];
  advancedToMain?: boolean;
  winnerLabel?: string;
} | null {
  const storageKey = `${BRACKET_STORAGE_PREFIX}${tournamentId || 'default'}`;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    let stage: 'QUALIFYING' | 'MAIN' = parsed?.stage === 'MAIN' ? 'MAIN' : 'QUALIFYING';
    let qualifyingGroups: QualifyingGroupBox[] = Array.isArray(parsed?.qualifyingGroups)
      ? parsed.qualifyingGroups
      : [];
    let matches: BracketMatch[] = Array.isArray(parsed?.matches) ? parsed.matches : [];
    let advancedToMain = false;
    let winnerLabel: string | undefined;

    if (ref.stage === 'QUALIFYING' && ref.groupId) {
      qualifyingGroups = qualifyingGroups.map((g) => {
        if (g.groupId !== ref.groupId) return g;
        return {
          ...g,
          matches: g.matches.map((m) =>
            m.id === ref.matchId
              ? { ...m, scoreA: Math.max(0, scoreA), scoreB: Math.max(0, scoreB), completed }
              : m
          ),
        };
      });

      // 모든 예선 경기가 완료되었으면 본선 토너먼트 진출 팀 자동 확정 및 브래킷 생성
      const allQualDone =
        qualifyingGroups.length > 0 &&
        qualifyingGroups.every((g) => g.matches.length > 0 && g.matches.every((m) => m.completed));
      const anyMainStarted = matches.some((m) => m.completed || m.scoreA > 0 || m.scoreB > 0);

      if (allQualDone && !anyMainStarted) {
        const firstPlaceTeams: BracketTeam[] = [];
        const otherAdvancingTeams: BracketTeam[] = [];
        qualifyingGroups.forEach((g) => {
          const rows = computeGroupStandings(g);
          const count = qualifyingAdvanceCount === 'ALL' ? rows.length : qualifyingAdvanceCount;
          rows.slice(0, count).forEach((row, idx) => {
            const teamObj: BracketTeam = {
              ...row.team,
              seed: idx === 0 ? firstPlaceTeams.length + 1 : undefined,
            };
            if (idx === 0) firstPlaceTeams.push(teamObj);
            else otherAdvancingTeams.push(teamObj);
          });
        });
        const allAdvancing = [...firstPlaceTeams, ...otherAdvancingTeams];
        if (allAdvancing.length >= 2) {
          matches = buildMainBracketFromTeams(allAdvancing);
          stage = 'MAIN';
          advancedToMain = true;
        }
      }
    } else if (ref.stage === 'MAIN') {
      const target = matches.find((m) => m.id === ref.matchId);
      if (target) {
        let winnerSide: 'A' | 'B' | null = target.winnerSide;
        let winnerTeam: BracketTeam | null = null;

        if (completed && target.teamA && target.teamB) {
          if (scoreA > scoreB) winnerSide = 'A';
          else if (scoreB > scoreA) winnerSide = 'B';
          else {
            const ageA = target.teamA.ageMetric || 40;
            const ageB = target.teamB.ageMetric || 40;
            winnerSide = ageA >= ageB ? 'A' : 'B';
          }
          winnerTeam = winnerSide === 'A' ? target.teamA : target.teamB;
          winnerLabel = winnerTeam.label;
        } else if (!completed) {
          winnerSide = null;
        }

        matches = matches.map((m) =>
          m.id === ref.matchId
            ? {
                ...m,
                scoreA: Math.max(0, scoreA),
                scoreB: Math.max(0, scoreB),
                completed,
                winnerSide,
              }
            : m
        );

        // 경기 완료 시 승자를 다음 라운드 슬롯에 자동 배치 (점수 정정 시에도 안전하게 재계산)
        if (completed && winnerTeam) {
          const nextRoundIdx = target.roundIndex + 1;
          const nextMatchIdx = Math.floor(target.matchIndex / 2);
          const isTopSlot = target.matchIndex % 2 === 0;
          matches = matches.map((m) => {
            if (m.roundIndex === nextRoundIdx && m.matchIndex === nextMatchIdx) {
              const prevTeam = isTopSlot ? m.teamA : m.teamB;
              const teamChanged = prevTeam?.id !== winnerTeam?.id;
              return {
                ...m,
                teamA: isTopSlot ? winnerTeam : m.teamA,
                teamB: !isTopSlot ? winnerTeam : m.teamB,
                ...(teamChanged ? { completed: false, winnerSide: null, scoreA: 0, scoreB: 0 } : {}),
              };
            }
            return m;
          });
        }
      }
    }

    localStorage.setItem(storageKey, JSON.stringify({ stage, qualifyingGroups, matches }));
    window.dispatchEvent(
      new CustomEvent(TOURNAMENT_BRACKET_SYNC_EVENT, { detail: { tournamentId, source: 'courts' } })
    );
    return { stage, qualifyingGroups, matches, advancedToMain, winnerLabel };
  } catch {
    return null;
  }
}

export default function TournamentBracketManager({
  tournamentId,
  tournamentName,
  matchDiscipline = 'DOUBLES',
  useGroupQualifying = true,
  qualifyingAdvanceCount = 2,
  qualifyingAssignMode = 'SNAKE_AUTO',
  participants = [],
  isAdmin,
  isLocked = false,
}: TournamentBracketManagerProps) {
  const storageKey = `${BRACKET_STORAGE_PREFIX}${tournamentId || 'default'}`;

  const initialTeams = useMemo(
    () => buildTeamsFromParticipants(participants, matchDiscipline),
    [participants, matchDiscipline]
  );

  const [stage, setStage] = useState<'QUALIFYING' | 'MAIN'>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.stage === 'QUALIFYING' || parsed?.stage === 'MAIN') return parsed.stage;
      }
    } catch {}
    return useGroupQualifying ? 'QUALIFYING' : 'MAIN';
  });

  const [qualifyingGroups, setQualifyingGroups] = useState<QualifyingGroupBox[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.qualifyingGroups) && parsed.qualifyingGroups.length > 0) {
          return parsed.qualifyingGroups;
        }
      }
    } catch {}
    return buildSnakeQualifyingGroups(initialTeams);
  });

  const [matches, setMatches] = useState<BracketMatch[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.matches) && parsed.matches.length > 0) return parsed.matches;
      }
    } catch {}
    return buildMainBracketFromTeams(initialTeams);
  });

  // 최상단 [전체 대진표 보기] 토글 (기본 접힘)
  const [showFullBracket, setShowFullBracket] = useState<boolean>(false);
  const [selectedRoundFilter, setSelectedRoundFilter] = useState<number | 'all'>('all');
  // 예선 크로스 매치표에서 클릭해 점수 입력 중인 매치
  const [activeMatrixEdit, setActiveMatrixEdit] = useState<{
    groupId: string;
    matchId: string;
  } | null>(null);
  // 조별 예선 크로스 매치표 접기/펼치기 상태 (기본 접힘)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const toggleGroupMatrix = (groupId: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };
  // 수동 조/시드 편집 패널 토글
  const [showGroupEditPanel, setShowGroupEditPanel] = useState<boolean>(
    qualifyingAssignMode === 'MANUAL_GROUP'
  );
  // 본선 수동 편집 상태
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [editTeamALabel, setEditTeamALabel] = useState<string>('');
  const [editTeamBLabel, setEditTeamBLabel] = useState<string>('');
  const [editSeedA, setEditSeedA] = useState<string>('');
  const [editSeedB, setEditSeedB] = useState<string>('');

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ stage, qualifyingGroups, matches })
      );
      window.dispatchEvent(
        new CustomEvent(TOURNAMENT_BRACKET_SYNC_EVENT, {
          detail: { tournamentId, source: 'bracket' },
        })
      );
    } catch {}
  }, [stage, qualifyingGroups, matches, storageKey, tournamentId]);

  // 코트 현황 & 선수 배정에서 스코어 입력/경기종료 시 실시간 동기화 수신
  useEffect(() => {
    const handleSync = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.source === 'bracket') return;
      if (detail?.tournamentId && detail.tournamentId !== tournamentId) return;
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed?.stage === 'QUALIFYING' || parsed?.stage === 'MAIN') {
          setStage(parsed.stage);
        }
        if (Array.isArray(parsed?.qualifyingGroups)) {
          setQualifyingGroups(parsed.qualifyingGroups);
        }
        if (Array.isArray(parsed?.matches)) {
          setMatches(parsed.matches);
        }
      } catch {}
    };
    window.addEventListener(TOURNAMENT_BRACKET_SYNC_EVENT, handleSync);
    return () => window.removeEventListener(TOURNAMENT_BRACKET_SYNC_EVENT, handleSync);
  }, [storageKey, tournamentId]);

  const totalRounds = useMemo(() => {
    if (matches.length === 0) return 2;
    return Math.max(...matches.map((m) => m.roundIndex)) + 1;
  }, [matches]);

  const bracketSizeLabel = `${Math.pow(2, totalRounds)}강`;

  const matchesByRound = useMemo(() => {
    const grouped: Record<number, BracketMatch[]> = {};
    for (let r = 0; r < totalRounds; r++) {
      grouped[r] = matches
        .filter((m) => m.roundIndex === r)
        .sort((a, b) => a.matchIndex - b.matchIndex);
    }
    return grouped;
  }, [matches, totalRounds]);

  const finalMatch = matchesByRound[totalRounds - 1]?.[0];
  const championTeam =
    finalMatch?.completed && finalMatch.winnerSide
      ? finalMatch.winnerSide === 'A'
        ? finalMatch.teamA
        : finalMatch.teamB
      : null;

  const ensureAdminEditable = (): boolean => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return false;
    }
    if (isLocked) {
      alert('🔒 종료된 대회입니다. 대진표 및 점수를 수정할 수 없습니다.');
      return false;
    }
    return true;
  };

  // 예선 크로스 매치 점수 조절 (- / +)
  const handleMatrixScoreAdjust = (
    groupId: string,
    matchId: string,
    side: 'A' | 'B',
    delta: number
  ) => {
    if (!ensureAdminEditable()) return;
    setQualifyingGroups((prev) =>
      prev.map((g) => {
        if (g.groupId !== groupId) return g;
        return {
          ...g,
          matches: g.matches.map((m) => {
            if (m.id !== matchId) return m;
            return {
              ...m,
              scoreA: side === 'A' ? Math.max(0, m.scoreA + delta) : m.scoreA,
              scoreB: side === 'B' ? Math.max(0, m.scoreB + delta) : m.scoreB,
            };
          }),
        };
      })
    );
  };

  // 예선 크로스 매치 완료 확정
  const handleMatrixMatchComplete = (groupId: string, matchId: string) => {
    if (!ensureAdminEditable()) return;
    setQualifyingGroups((prev) =>
      prev.map((g) => {
        if (g.groupId !== groupId) return g;
        return {
          ...g,
          matches: g.matches.map((m) =>
            m.id === matchId ? { ...m, completed: true } : m
          ),
        };
      })
    );
    setActiveMatrixEdit(null);
  };

  // 수동 조 이동 (관리자 전용)
  const handleMoveTeamToGroup = (teamId: string, fromGroupId: string, toGroupId: string) => {
    if (!ensureAdminEditable()) return;
    if (fromGroupId === toGroupId) return;
    setQualifyingGroups((prev) => {
      let movingTeam: BracketTeam | null = null;
      const removed = prev.map((g) => {
        if (g.groupId !== fromGroupId) return g;
        const found = g.teams.find((t) => t.id === teamId);
        if (found) movingTeam = found;
        const nextTeams = g.teams.filter((t) => t.id !== teamId);
        return { ...g, teams: nextTeams, matches: buildGroupMatches(g.groupId, nextTeams) };
      });
      if (!movingTeam) return prev;
      return removed.map((g) => {
        if (g.groupId !== toGroupId) return g;
        const nextTeams = [...g.teams, movingTeam!];
        return { ...g, teams: nextTeams, matches: buildGroupMatches(g.groupId, nextTeams) };
      });
    });
  };

  // 예선 종료 -> 본선 토너먼트 진출 팀 자동 시드 배치 및 전환
  const handleAdvanceQualifyingToMain = () => {
    if (!ensureAdminEditable()) return;
    const firstPlaceTeams: BracketTeam[] = [];
    const otherAdvancingTeams: BracketTeam[] = [];

    qualifyingGroups.forEach((group, gIdx) => {
      const standings = computeGroupStandings(group);
      standings.forEach((st, rankIdx) => {
        const shouldAdvance =
          qualifyingAdvanceCount === 'ALL'
            ? true
            : rankIdx < qualifyingAdvanceCount;
        if (!shouldAdvance) return;
        if (rankIdx === 0) {
          // 조 1위는 본선 상위 시드(1~G번 시드)로 이격 배치
          firstPlaceTeams.push({ ...st.team, seed: gIdx + 1 });
        } else {
          otherAdvancingTeams.push({ ...st.team, seed: undefined });
        }
      });
    });

    const allAdvancing = [...firstPlaceTeams, ...otherAdvancingTeams];
    if (allAdvancing.length < 2) {
      alert('본선 진출 팀이 2팀 이상 필요합니다.');
      return;
    }

    setMatches(buildMainBracketFromTeams(allAdvancing));
    setStage('MAIN');
  };

  // 본선 스코어 조절 (- / +)
  const handleAdjustScore = (matchId: string, side: 'A' | 'B', delta: number) => {
    if (!ensureAdminEditable()) return;
    setMatches((prev) =>
      prev.map((m) => {
        if (m.id !== matchId) return m;
        return {
          ...m,
          scoreA: side === 'A' ? Math.max(0, m.scoreA + delta) : m.scoreA,
          scoreB: side === 'B' ? Math.max(0, m.scoreB + delta) : m.scoreB,
        };
      })
    );
  };

  // 본선 경기 확정 및 승자 다음 라운드 자동 진출
  const handleConfirmMatchWinner = (match: BracketMatch) => {
    if (!ensureAdminEditable()) return;
    if (!match.teamA || !match.teamB) {
      alert('양 팀 선수가 모두 배정된 후 경기를 확정할 수 있습니다.');
      return;
    }
    let winnerSide: 'A' | 'B';
    if (match.scoreA > match.scoreB) winnerSide = 'A';
    else if (match.scoreB > match.scoreA) winnerSide = 'B';
    else {
      const ageA = match.teamA.ageMetric || 40;
      const ageB = match.teamB.ageMetric || 40;
      winnerSide = ageA >= ageB ? 'A' : 'B';
    }

    const winnerTeam = winnerSide === 'A' ? match.teamA : match.teamB;

    setMatches((prev) => {
      const next = prev.map((m) =>
        m.id === match.id ? { ...m, completed: true, winnerSide } : m
      );

      const nextRoundIdx = match.roundIndex + 1;
      const nextMatchIdx = Math.floor(match.matchIndex / 2);
      const isTopSlot = match.matchIndex % 2 === 0;

      return next.map((m) => {
        if (m.roundIndex === nextRoundIdx && m.matchIndex === nextMatchIdx) {
          return {
            ...m,
            teamA: isTopSlot ? winnerTeam : m.teamA,
            teamB: !isTopSlot ? winnerTeam : m.teamB,
            completed: false,
            winnerSide: null,
          };
        }
        return m;
      });
    });
  };

  const openManualEdit = (m: BracketMatch) => {
    if (!ensureAdminEditable()) return;
    setEditingMatchId(m.id);
    setEditTeamALabel(m.teamA?.label || '');
    setEditTeamBLabel(m.teamB?.label || '');
    setEditSeedA(m.teamA?.seed ? String(m.teamA.seed) : '');
    setEditSeedB(m.teamB?.seed ? String(m.teamB.seed) : '');
  };

  const saveManualEdit = (matchId: string) => {
    if (!ensureAdminEditable()) return;
    setMatches((prev) =>
      prev.map((m) => {
        if (m.id !== matchId) return m;
        const seedANum = Number(editSeedA) > 0 ? Number(editSeedA) : undefined;
        const seedBNum = Number(editSeedB) > 0 ? Number(editSeedB) : undefined;
        return {
          ...m,
          teamA: editTeamALabel.trim()
            ? {
                id: m.teamA?.id || `manual-a-${Date.now()}`,
                label: editTeamALabel.trim(),
                players: m.teamA?.players || [],
                seed: seedANum,
                ageMetric: m.teamA?.ageMetric || 40,
              }
            : null,
          teamB: editTeamBLabel.trim()
            ? {
                id: m.teamB?.id || `manual-b-${Date.now()}`,
                label: editTeamBLabel.trim(),
                players: m.teamB?.players || [],
                seed: seedBNum,
                ageMetric: m.teamB?.ageMetric || 40,
              }
            : null,
        };
      })
    );
    setEditingMatchId(null);
  };

  return (
    <div className="space-y-4">
      {/* ============================================================== */}
      {/* 1. 최상단 헤더 & [전체 대진표 보기] 토글 + 예선/본선 전환 탭 */}
      {/* ============================================================== */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950/70 to-slate-900 border border-indigo-500/40 rounded-3xl p-4 shadow-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-lg bg-amber-400 text-slate-950 text-[11px] font-black whitespace-nowrap">
                🏆 토너먼트 ({bracketSizeLabel})
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 text-[11px] font-bold whitespace-nowrap">
                {matchDiscipline === 'SINGLES' ? '단식 (1vs1)' : '복식 (2vs2)'}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-black text-white mt-1.5">
              {tournamentName || '토너먼트 대진표'}
            </h3>
          </div>

          <button
            type="button"
            onClick={() => setShowFullBracket((prev) => !prev)}
            className={`px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shadow-md ${
              showFullBracket
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-slate-950 hover:bg-slate-800 text-amber-300 border-amber-400/50'
            }`}
          >
            <span>🌳</span>
            <span>{showFullBracket ? '전체 대진표 접기 ▲' : '전체 대진표 보기 ▼'}</span>
          </button>
        </div>

        {useGroupQualifying && (
          <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
            <button
              type="button"
              onClick={() => setStage('QUALIFYING')}
              className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                stage === 'QUALIFYING'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              📋 조별 예선 크로스 매치표 ({qualifyingGroups.length}개 조)
            </button>
            <button
              type="button"
              onClick={() => setStage('MAIN')}
              className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                stage === 'MAIN'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              🏆 본선 토너먼트 ({bracketSizeLabel})
            </button>
          </div>
        )}

        {championTeam && (
          <div className="bg-gradient-to-r from-amber-500/25 via-yellow-500/15 to-amber-500/25 border border-amber-400/60 rounded-2xl p-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="text-2xl">👑</span>
              <div>
                <p className="text-[10px] font-black text-amber-300 uppercase">TOURNAMENT CHAMPION</p>
                <p className="text-sm sm:text-base font-black text-white">{championTeam.label}</p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-amber-400 text-slate-950 text-xs font-black whitespace-nowrap">
              최종 우승
            </span>
          </div>
        )}
      </div>

      {/* ============================================================== */}
      {/* 2. [전체 대진표 보기] 펼침 시: 4강~128강 가로 스크롤 브래킷 트리 */}
      {/* ============================================================== */}
      {showFullBracket && (
        <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-4 shadow-2xl space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
              <span>🌳</span> 본선 전체 대진표 ({bracketSizeLabel} · 시드 이격 배치 적용)
            </span>
            <span className="text-[10px] text-slate-400">좌우 스크롤로 전체 흐름 확인</span>
          </div>

          <div className="overflow-x-auto pb-2">
            <div className="flex items-stretch gap-6 min-w-max py-2">
              {Array.from({ length: totalRounds }).map((_, rIdx) => {
                const roundMatches = matchesByRound[rIdx] || [];
                return (
                  <div key={rIdx} className="w-56 flex flex-col justify-around gap-3">
                    <div className="text-center text-[11px] font-black text-emerald-300 bg-slate-950 py-1.5 rounded-xl border border-slate-800">
                      {getRoundLabel(rIdx, totalRounds)}
                    </div>
                    <div className="flex-1 flex flex-col justify-around gap-4">
                      {roundMatches.map((m) => (
                        <div
                          key={m.id}
                          className={`bg-slate-950 rounded-xl border p-2.5 space-y-1.5 ${
                            m.completed ? 'border-emerald-500/50' : 'border-slate-800'
                          }`}
                        >
                          <div
                            className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg text-xs ${
                              m.winnerSide === 'A'
                                ? 'bg-amber-400/20 text-amber-300 font-black border border-amber-400/40'
                                : 'bg-slate-900/90 text-slate-200 font-bold'
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              {m.teamA?.seed && (
                                <span className="px-1 py-0.2 rounded bg-amber-400 text-slate-950 text-[9px] font-black shrink-0">
                                  S{m.teamA.seed}
                                </span>
                              )}
                              <span className="truncate">{m.teamA?.label || '대기 중'}</span>
                            </div>
                            <span className="font-mono font-black shrink-0">{m.scoreA}</span>
                          </div>
                          <div
                            className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg text-xs ${
                              m.winnerSide === 'B'
                                ? 'bg-amber-400/20 text-amber-300 font-black border border-amber-400/40'
                                : 'bg-slate-900/90 text-slate-200 font-bold'
                            }`}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              {m.teamB?.seed && (
                                <span className="px-1 py-0.2 rounded bg-amber-400 text-slate-950 text-[9px] font-black shrink-0">
                                  S{m.teamB.seed}
                                </span>
                              )}
                              <span className="truncate">{m.teamB?.label || '대기 중'}</span>
                            </div>
                            <span className="font-mono font-black shrink-0">{m.scoreB}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* 3-A. 조별 예선 크로스 매치표 박스 (매트릭스 + 실시간 결과/순위) */}
      {/* ============================================================== */}
      {stage === 'QUALIFYING' && useGroupQualifying && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl p-4 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <h4 className="text-xs sm:text-sm font-black text-emerald-300 flex items-center gap-1.5">
                <span>📋</span> 조별 예선 크로스 매치표 (본선 진출:{' '}
                {qualifyingAdvanceCount === 'ALL'
                  ? '전체 진출'
                  : qualifyingAdvanceCount === 1
                  ? '조별 1위'
                  : '조별 1·2위'}
                )
              </h4>
              <p className="text-[10px] text-slate-400 mt-0.5">
                순위 기준: ① 다승 ➔ ② 승자승 ➔ ③ 득실차(다득점) ➔ ④ 연장자순 · 대진 칸 클릭 시 점수 입력
              </p>
            </div>
            {isAdmin && !isLocked && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {qualifyingGroups.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowGroupEditPanel((prev) => !prev)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    🖐️ {showGroupEditPanel ? '수동 조 편성 닫기' : '수동 조 변경'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleAdvanceQualifyingToMain}
                  className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-[11px] font-black shadow-md cursor-pointer whitespace-nowrap"
                >
                  🏆 예선 확정 · 본선 진출 배치
                </button>
              </div>
            )}
          </div>

          {/* 수동 조 이동 패널 (관리자 전용) */}
          {showGroupEditPanel && isAdmin && !isLocked && qualifyingGroups.length > 1 && (
            <div className="bg-slate-950 border border-amber-500/30 rounded-2xl p-3 space-y-2 text-xs">
              <p className="text-[11px] font-black text-amber-300">
                🖐️ 수동 조 배정 (각 팀의 소속 조를 변경하면 해당 조의 크로스 매치표가 즉시 갱신됩니다)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {qualifyingGroups.flatMap((g) =>
                  g.teams.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-800"
                    >
                      <span className="truncate font-bold text-slate-200">
                        {t.seed ? `[S${t.seed}] ` : ''}
                        {t.label}
                      </span>
                      <select
                        value={g.groupId}
                        onChange={(e) => handleMoveTeamToGroup(t.id, g.groupId, e.target.value)}
                        className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-amber-300 font-bold text-[11px]"
                      >
                        {qualifyingGroups.map((optG) => (
                          <option key={optG.groupId} value={optG.groupId}>
                            {optG.groupName}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 각 조별 크로스 매치표 매트릭스 박스 */}
          <div className="space-y-4">
            {qualifyingGroups.map((group) => {
              const standings = computeGroupStandings(group);
              const standingById: Record<string, GroupTeamStanding> = {};
              standings.forEach((s) => {
                standingById[s.team.id] = s;
              });

              const activeMatchInGroup =
                activeMatrixEdit?.groupId === group.groupId
                  ? group.matches.find((m) => m.id === activeMatrixEdit.matchId) || null
                  : null;
              const isGroupOpen = Boolean(openGroups[group.groupId] || activeMatchInGroup);
              const completedCnt = group.matches.filter((m) => m.completed).length;

              return (
                <div
                  key={group.groupId}
                  className="bg-slate-950/90 border border-slate-800 rounded-2xl p-3 space-y-2.5"
                >
                  <button
                    type="button"
                    onClick={() => toggleGroupMatrix(group.groupId)}
                    className="w-full flex items-center justify-between gap-2 text-left cursor-pointer group"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs font-black whitespace-nowrap">
                        {group.groupName} 예선 크로스 매치표 ({group.teams.length}팀)
                      </span>
                      <span className="text-[11px] font-bold text-slate-400 whitespace-nowrap">
                        완료 {completedCnt}/{group.matches.length}경기
                      </span>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-900 group-hover:bg-slate-800 border border-slate-700 text-amber-300 text-[11px] font-black whitespace-nowrap shrink-0 transition">
                      {isGroupOpen ? '접기 ▲' : '펼치기 ▼'}
                    </span>
                  </button>

                  {isGroupOpen && (
                    <>
                  {/* 크로스 매트릭스 테이블 (모바일 가로 스크롤 대응) */}
                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-center text-[11px] border-collapse min-w-[440px]">
                      <thead>
                        <tr className="bg-slate-900 text-slate-300 border-b border-slate-800">
                          <th className="py-2 px-2 text-left font-black border-r border-slate-800 min-w-[110px]">
                            {group.groupName}
                          </th>
                          {group.teams.map((colTeam, cIdx) => (
                            <th
                              key={colTeam.id}
                              className="py-2 px-1.5 font-bold border-r border-slate-800 min-w-[68px]"
                              title={colTeam.label}
                            >
                              <div className="truncate max-w-[80px] mx-auto">
                                {colTeam.seed && (
                                  <span className="text-[9px] text-amber-300 mr-0.5">S{colTeam.seed}</span>
                                )}
                                {colTeam.label.split(' / ')[0]}
                                {colTeam.label.includes(' / ') ? `/${colTeam.label.split(' / ')[1].slice(0, 2)}` : ''}
                              </div>
                            </th>
                          ))}
                          <th className="py-2 px-2 font-black text-emerald-300 border-r border-slate-800 whitespace-nowrap">
                            결과
                          </th>
                          <th className="py-2 px-2 font-black text-amber-300 whitespace-nowrap">
                            순위
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {group.teams.map((rowTeam, rIdx) => {
                          const st = standingById[rowTeam.id];
                          const isAdvancing =
                            st &&
                            (qualifyingAdvanceCount === 'ALL' || st.rank <= qualifyingAdvanceCount);

                          return (
                            <tr key={rowTeam.id} className="hover:bg-slate-900/40">
                              {/* 좌측 팀명 헤더 */}
                              <td className="py-2 px-2 text-left font-black text-white border-r border-slate-800 whitespace-nowrap">
                                <div className="flex items-center gap-1">
                                  {rowTeam.seed && (
                                    <span className="px-1 py-0.2 rounded bg-amber-400 text-slate-950 text-[9px] font-black shrink-0">
                                      S{rowTeam.seed}
                                    </span>
                                  )}
                                  <span className="truncate max-w-[120px]" title={rowTeam.label}>
                                    {rowTeam.label}
                                  </span>
                                </div>
                              </td>

                              {/* 크로스 매치 셀 */}
                              {group.teams.map((colTeam, cIdx) => {
                                if (rIdx === cIdx) {
                                  return (
                                    <td
                                      key={colTeam.id}
                                      className="py-2 px-1 bg-slate-900/90 text-slate-600 font-black border-r border-slate-800 select-none"
                                    >
                                      /
                                    </td>
                                  );
                                }

                                const match = group.matches.find(
                                  (m) =>
                                    (m.teamAId === rowTeam.id && m.teamBId === colTeam.id) ||
                                    (m.teamAId === colTeam.id && m.teamBId === rowTeam.id)
                                );
                                if (!match) {
                                  return (
                                    <td key={colTeam.id} className="py-2 px-1 border-r border-slate-800 text-slate-600">
                                      -
                                    </td>
                                  );
                                }

                                const isRowA = match.teamAId === rowTeam.id;
                                const myScore = isRowA ? match.scoreA : match.scoreB;
                                const oppScore = isRowA ? match.scoreB : match.scoreA;
                                const hasScore = match.completed || match.scoreA > 0 || match.scoreB > 0;
                                const isWin = hasScore && myScore > oppScore;
                                const isLoss = hasScore && myScore < oppScore;
                                const isSelected =
                                  activeMatrixEdit?.groupId === group.groupId &&
                                  activeMatrixEdit?.matchId === match.id;

                                return (
                                  <td
                                    key={colTeam.id}
                                    onClick={() => {
                                      if (isAdmin && !isLocked) {
                                        setActiveMatrixEdit({
                                          groupId: group.groupId,
                                          matchId: match.id,
                                        });
                                      }
                                    }}
                                    className={`py-1.5 px-1 border-r border-slate-800 transition ${
                                      isAdmin && !isLocked ? 'cursor-pointer hover:bg-amber-400/15' : ''
                                    } ${isSelected ? 'bg-amber-400/20 ring-1 ring-inset ring-amber-400' : ''}`}
                                    title={`경기 #${match.matchNumber}: ${rowTeam.label} vs ${colTeam.label}`}
                                  >
                                    <div className="flex flex-col items-center justify-center leading-tight">
                                      <span className="text-[9px] text-slate-500 font-mono">
                                        #{match.matchNumber}
                                      </span>
                                      {hasScore ? (
                                        <span
                                          className={`font-mono font-black text-xs ${
                                            isWin
                                              ? 'text-emerald-300'
                                              : isLoss
                                              ? 'text-rose-300'
                                              : 'text-amber-300'
                                          }`}
                                        >
                                          {myScore}:{oppScore}
                                        </span>
                                      ) : (
                                        <span className="text-[10px] text-slate-500">-</span>
                                      )}
                                    </div>
                                  </td>
                                );
                              })}

                              {/* 우측 결과 열 (O승 O패) */}
                              <td className="py-2 px-2 font-mono font-bold text-slate-200 border-r border-slate-800 whitespace-nowrap">
                                {st ? `${st.wins}승 ${st.losses}패` : '0승 0패'}
                              </td>

                              {/* 우측 순위 열 */}
                              <td className="py-2 px-2 font-black whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded-lg text-[10px] ${
                                    isAdvancing
                                      ? 'bg-amber-400 text-slate-950'
                                      : 'bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  {st ? `${st.rank}위` : '-'}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 선택된 크로스 매치 셀 점수 입력 박스 (2단 대칭 카드 레이아웃 · 이름 가독성 최우선) */}
                  {activeMatchInGroup && isAdmin && !isLocked && (() => {
                    const tA = group.teams.find((t) => t.id === activeMatchInGroup.teamAId);
                    const tB = group.teams.find((t) => t.id === activeMatchInGroup.teamBId);
                    return (
                      <div className="bg-slate-900 border border-amber-400/50 rounded-2xl p-2.5 sm:p-3 space-y-2 shadow-lg">
                        {/* 상단 헤더: 경기 번호 + 닫기 */}
                        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
                          <span className="inline-flex items-center py-1 px-2.5 rounded-lg bg-amber-400/20 text-amber-300 border border-amber-400/40 text-xs sm:text-sm font-bold">
                            경기 #{activeMatchInGroup.matchNumber} 점수 입력
                          </span>
                          <button
                            type="button"
                            onClick={() => setActiveMatrixEdit(null)}
                            className="py-1 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs sm:text-sm font-bold shrink-0 cursor-pointer"
                          >
                            ✕ 닫기
                          </button>
                        </div>

                        {/* 중단: 좌우 동일 높이 2열 콤팩트 그리드 */}
                        <div className="grid grid-cols-2 gap-2 items-stretch">
                          {/* 팀 A 카드 */}
                          <div className="bg-slate-950/90 border border-emerald-500/35 rounded-xl p-2 sm:p-2.5 flex flex-col justify-between gap-1.5 min-w-0">
                            <div className="min-h-[2.25rem] flex items-center min-w-0">
                              <p
                                className="text-xs sm:text-[13px] font-bold text-emerald-300 leading-tight line-clamp-2 break-keep"
                                title={tA?.label || '팀 A'}
                              >
                                {tA?.seed && (
                                  <span className="inline-flex items-center align-middle mr-1 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black leading-none">
                                    S{tA.seed}
                                  </span>
                                )}
                                {tA?.label || '팀 A'}
                              </p>
                            </div>
                            <div className="pt-1 flex items-center justify-between gap-1.5 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleMatrixScoreAdjust(group.groupId, activeMatchInGroup.id, 'A', -1)
                                }
                                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
                              >
                                -
                              </button>
                              <span className="min-w-[1.75rem] text-center text-base sm:text-lg font-extrabold font-mono tabular-nums text-white select-none shrink-0">
                                {activeMatchInGroup.scoreA}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleMatrixScoreAdjust(group.groupId, activeMatchInGroup.id, 'A', 1)
                                }
                                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
                              >
                                +
                              </button>
                            </div>
                          </div>

                          {/* 팀 B 카드 */}
                          <div className="bg-slate-950/90 border border-amber-500/35 rounded-xl p-2 sm:p-2.5 flex flex-col justify-between gap-1.5 min-w-0">
                            <div className="min-h-[2.25rem] flex items-center min-w-0">
                              <p
                                className="text-xs sm:text-[13px] font-bold text-amber-300 leading-tight line-clamp-2 break-keep"
                                title={tB?.label || '팀 B'}
                              >
                                {tB?.seed && (
                                  <span className="inline-flex items-center align-middle mr-1 px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black leading-none">
                                    S{tB.seed}
                                  </span>
                                )}
                                {tB?.label || '팀 B'}
                              </p>
                            </div>
                            <div className="pt-1 flex items-center justify-between gap-1.5 bg-slate-900/90 border border-slate-800 rounded-lg px-2 py-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleMatrixScoreAdjust(group.groupId, activeMatchInGroup.id, 'B', -1)
                                }
                                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
                              >
                                -
                              </button>
                              <span className="min-w-[1.75rem] text-center text-base sm:text-lg font-extrabold font-mono tabular-nums text-white select-none shrink-0">
                                {activeMatchInGroup.scoreB}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleMatrixScoreAdjust(group.groupId, activeMatchInGroup.id, 'B', 1)
                                }
                                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* 하단 확정 버튼 (슬림형) */}
                        <button
                          type="button"
                          onClick={() =>
                            handleMatrixMatchComplete(group.groupId, activeMatchInGroup.id)
                          }
                          className="w-full py-1.5 sm:py-2 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs sm:text-sm font-bold shadow-md transition cursor-pointer active:scale-[0.99]"
                        >
                          ✓ 경기 #{activeMatchInGroup.matchNumber} 점수 확정 ({activeMatchInGroup.scoreA} : {activeMatchInGroup.scoreB})
                        </button>
                      </div>
                    );
                  })()}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* 3-B. 본선 토너먼트 라운드별 경기 스코어 입력 · 승자 진출 카드 */}
      {/* ============================================================== */}
      {stage === 'MAIN' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 shadow-xl space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 pb-2.5">
            <button
              type="button"
              onClick={() => setSelectedRoundFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer whitespace-nowrap ${
                selectedRoundFilter === 'all'
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                  : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
              }`}
            >
              전체 라운드
            </button>
            {Array.from({ length: totalRounds }).map((_, rIdx) => (
              <button
                key={rIdx}
                type="button"
                onClick={() => setSelectedRoundFilter(rIdx)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer whitespace-nowrap ${
                  selectedRoundFilter === rIdx
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                }`}
              >
                {getRoundLabel(rIdx, totalRounds)}
              </button>
            ))}
          </div>

          <div className="space-y-4">
            {Array.from({ length: totalRounds })
              .map((_, rIdx) => rIdx)
              .filter((rIdx) => selectedRoundFilter === 'all' || selectedRoundFilter === rIdx)
              .map((rIdx) => {
                const roundMatches = matchesByRound[rIdx] || [];
                return (
                  <div key={rIdx} className="space-y-2.5">
                    <h4 className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                      <span>🎾</span> {getRoundLabel(rIdx, totalRounds)} ({roundMatches.length}경기)
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {roundMatches.map((m) => {
                        const isEditing = editingMatchId === m.id;
                        return (
                          <div
                            key={m.id}
                            className={`bg-slate-950 rounded-2xl border p-3.5 space-y-3 ${
                              m.completed ? 'border-emerald-500/40' : 'border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-black text-slate-300">
                                {getRoundLabel(rIdx, totalRounds)} · 제 {m.matchIndex + 1} 경기
                              </span>
                              <div className="flex items-center gap-1.5">
                                {m.completed && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 font-black">
                                    ✓ 승자 진출 완료
                                  </span>
                                )}
                                {isAdmin && !isLocked && (
                                  <button
                                    type="button"
                                    onClick={() => (isEditing ? setEditingMatchId(null) : openManualEdit(m))}
                                    className="text-[10px] px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold border border-slate-700 cursor-pointer"
                                  >
                                    {isEditing ? '편집 닫기' : '선수/시드 편집'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {isEditing && isAdmin && !isLocked ? (
                              <div className="bg-slate-900 border border-amber-500/30 rounded-xl p-2.5 space-y-2 text-xs">
                                <div className="grid grid-cols-12 gap-1.5">
                                  <input
                                    type="text"
                                    value={editTeamALabel}
                                    onChange={(e) => setEditTeamALabel(e.target.value)}
                                    placeholder={matchDiscipline === 'SINGLES' ? '팀 A 선수명' : '팀 A (예: 홍길동 / 이순신)'}
                                    className="col-span-9 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    max={128}
                                    value={editSeedA}
                                    onChange={(e) => setEditSeedA(e.target.value)}
                                    placeholder="시드"
                                    className="col-span-3 px-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-amber-300 text-center"
                                  />
                                </div>
                                <div className="grid grid-cols-12 gap-1.5">
                                  <input
                                    type="text"
                                    value={editTeamBLabel}
                                    onChange={(e) => setEditTeamBLabel(e.target.value)}
                                    placeholder={matchDiscipline === 'SINGLES' ? '팀 B 선수명' : '팀 B (예: 김철수 / 박영희)'}
                                    className="col-span-9 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    max={128}
                                    value={editSeedB}
                                    onChange={(e) => setEditSeedB(e.target.value)}
                                    placeholder="시드"
                                    className="col-span-3 px-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-amber-300 text-center"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => saveManualEdit(m.id)}
                                  className="w-full py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black cursor-pointer"
                                >
                                  💾 대진/시드 저장
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <div
                                  className={`flex items-center justify-between gap-2 p-2 rounded-xl border ${
                                    m.winnerSide === 'A'
                                      ? 'bg-emerald-500/15 border-emerald-400/50'
                                      : 'bg-slate-900/90 border-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {m.teamA?.seed && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black shrink-0">
                                        {m.teamA.seed}시드
                                      </span>
                                    )}
                                    <span className="text-xs font-black text-white truncate">
                                      {m.teamA?.label || '이전 라운드 승자 대기'}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {isAdmin && !isLocked && (
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustScore(m.id, 'A', -1)}
                                        className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-black cursor-pointer"
                                      >
                                        -
                                      </button>
                                    )}
                                    <span className="w-6 text-center font-mono text-base font-black text-amber-300">
                                      {m.scoreA}
                                    </span>
                                    {isAdmin && !isLocked && (
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustScore(m.id, 'A', 1)}
                                        className="w-7 h-7 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black cursor-pointer"
                                      >
                                        +
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div
                                  className={`flex items-center justify-between gap-2 p-2 rounded-xl border ${
                                    m.winnerSide === 'B'
                                      ? 'bg-emerald-500/15 border-emerald-400/50'
                                      : 'bg-slate-900/90 border-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {m.teamB?.seed && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black shrink-0">
                                        {m.teamB.seed}시드
                                      </span>
                                    )}
                                    <span className="text-xs font-black text-white truncate">
                                      {m.teamB?.label || '이전 라운드 승자 대기'}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {isAdmin && !isLocked && (
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustScore(m.id, 'B', -1)}
                                        className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-black cursor-pointer"
                                      >
                                        -
                                      </button>
                                    )}
                                    <span className="w-6 text-center font-mono text-base font-black text-emerald-300">
                                      {m.scoreB}
                                    </span>
                                    {isAdmin && !isLocked && (
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustScore(m.id, 'B', 1)}
                                        className="w-7 h-7 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black cursor-pointer"
                                      >
                                        +
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {isAdmin && !isLocked && m.teamA && m.teamB && (
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmMatchWinner(m)}
                                    className="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-black transition cursor-pointer shadow-sm"
                                  >
                                    🏁 경기 확정 · 승자 다음 라운드 진출
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}
