'use client';
import React, { useState, useEffect, useMemo } from 'react';
import { GRADE_WEIGHTS } from '../lib/kdk';
import {
  TENNIS_WIN_SCORE,
  clampTennisScoreAdjust,
  isValidTennisCompletedScore,
  getTennisScoreValidationMessage,
} from '../lib/tennisScore';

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
  isPendingQualifying?: boolean; // 아직 예선전이 끝나지 않은 조의 진출 대기 슬롯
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
  qualifyingAdvanceCount?: number | 'ALL';
  qualifyingAssignMode?: 'SNAKE_AUTO' | 'MANUAL_GROUP';
  qualifyingGroupCount?: number;
  qualifyingTeamsPerGroup?: number;
  participants?: BracketParticipant[];
  clubMembers?: BracketParticipant[];
  onSubstituteParticipant?: (newMember: BracketParticipant) => void;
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
 * 조 내 예선 매치 생성 (조 구성 팀/선수 수 N 기준 N - 1 경기: 5팀=4경기, 4팀=3경기, 3팀=2경기)
 */
function buildGroupMatches(groupId: string, teams: BracketTeam[]): GroupMatrixMatch[] {
  const matches: GroupMatrixMatch[] = [];
  if (teams.length < 2) return matches;
  for (let i = 0; i < teams.length - 1; i++) {
    const num = i + 1;
    matches.push({
      id: `${groupId}-M${num}`,
      matchNumber: num,
      teamAId: teams[i].id,
      teamBId: teams[i + 1].id,
      scoreA: 0,
      scoreB: 0,
      completed: false,
    });
  }
  return matches;
}

/**
 * 시드별 실력균등 스네이크 방식 예선 조 편성
 * 시드 1 -> 1조, 시드 2 -> 2조, ..., 다음 라운드는 역순으로 분산 배치
 */
function buildSnakeQualifyingGroups(
  teams: BracketTeam[],
  requestedGroupCount?: number
): QualifyingGroupBox[] {
  const maxFeasibleGroups = Math.max(1, Math.floor(teams.length / 2));
  const autoCount = teams.length <= 5 ? 1 : Math.max(2, Math.round(teams.length / 4));
  const groupCount =
    typeof requestedGroupCount === 'number' && requestedGroupCount >= 1
      ? Math.min(requestedGroupCount, maxFeasibleGroups)
      : autoCount;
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
  const count = Math.max(2, validTeams.length);
  let bracketSize = 2;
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

  // 1라운드 BYE(부전승) 자동 진출 처리 (예선 대기중 플레이스홀더는 자동 진출 보류)
  if (totalRounds > 1) {
    matches
      .filter((m) => m.roundIndex === 0)
      .forEach((m) => {
        if (m.teamA && m.teamB) {
          if (m.teamB.isBye && !m.teamA.isBye && !m.teamA.isPendingQualifying) {
            m.completed = true;
            m.winnerSide = 'A';
            const nextM = matches.find(
              (nm) => nm.roundIndex === 1 && nm.matchIndex === Math.floor(m.matchIndex / 2)
            );
            if (nextM) {
              if (m.matchIndex % 2 === 0) nextM.teamA = m.teamA;
              else nextM.teamB = m.teamA;
            }
          } else if (m.teamA.isBye && !m.teamB.isBye && !m.teamB.isPendingQualifying) {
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
  }

  return matches;
}

/**
 * 조별 예선 진행 상태를 반영해 본선 브래킷(결승/4강/8강/16강...)을 동적 생성:
 * - 예선이 완료된 조: 확정 순위(승수 -> 승자승 -> 득실 -> 연장자) 기준 진출 팀 우선 배치
 * - 예선 진행 중인 조: 특정 팀 이름을 미리 노출하지 않고 'N조 예선전 진행중 (X위 대기)' 슬롯으로 표시
 */
export function buildMainBracketFromQualifyingGroups(
  qualifyingGroups: QualifyingGroupBox[],
  qualifyingAdvanceCount: 1 | 2 | 'ALL' = 2
): BracketMatch[] {
  const firstPlaceSlots: BracketTeam[] = [];
  const otherSlots: BracketTeam[] = [];

  qualifyingGroups.forEach((g, gIdx) => {
    const advCount =
      qualifyingAdvanceCount === 'ALL'
        ? g.teams.length
        : Math.min(g.teams.length, qualifyingAdvanceCount);
    const isGroupDone = g.matches.length > 0 && g.matches.every((m) => m.completed);

    if (isGroupDone) {
      const rows = computeGroupStandings(g);
      rows.slice(0, advCount).forEach((row, rIdx) => {
        const teamObj: BracketTeam = {
          ...row.team,
          seed: rIdx === 0 ? gIdx + 1 : undefined,
          isPendingQualifying: false,
        };
        if (rIdx === 0) firstPlaceSlots.push(teamObj);
        else otherSlots.push(teamObj);
      });
    } else {
      for (let rIdx = 0; rIdx < advCount; rIdx++) {
        const pendingObj: BracketTeam = {
          id: `pending-${g.groupId}-rank-${rIdx + 1}`,
          label: `${g.groupName} 예선전 진행중 (${rIdx + 1}위 대기)`,
          players: [],
          seed: rIdx === 0 ? gIdx + 1 : undefined,
          isPendingQualifying: true,
        };
        if (rIdx === 0) firstPlaceSlots.push(pendingObj);
        else otherSlots.push(pendingObj);
      }
    }
  });

  const allSlots = [...firstPlaceSlots, ...otherSlots];
  if (allSlots.length < 2) return [];
  return buildMainBracketFromTeams(allSlots);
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
  qualifyingAdvanceCount: number | 'ALL' = 2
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

    const safeScoreA = Math.max(0, Math.min(TENNIS_WIN_SCORE, Number(scoreA) || 0));
    const safeScoreB = Math.max(0, Math.min(TENNIS_WIN_SCORE, Number(scoreB) || 0));
    const effectiveCompleted = Boolean(completed) && isValidTennisCompletedScore(safeScoreA, safeScoreB);

    if (ref.stage === 'QUALIFYING' && ref.groupId) {
      qualifyingGroups = qualifyingGroups.map((g) => {
        if (g.groupId !== ref.groupId) return g;
        return {
          ...g,
          matches: g.matches.map((m) =>
            m.id === ref.matchId
              ? { ...m, scoreA: safeScoreA, scoreB: safeScoreB, completed: effectiveCompleted }
              : m
          ),
        };
      });

      // 예선 진행/완료 상태를 본선 브래킷에 즉시 반영 (완료된 조는 확정 팀 배치, 미완료 조는 대기 슬롯 유지)
      // 주의: 부전승(BYE) 자동 완료 매치는 '실제 본선 경기 시작'으로 간주하지 않음
      const allQualDone =
        qualifyingGroups.length > 0 &&
        qualifyingGroups.every((g) => g.matches.length > 0 && g.matches.every((m) => m.completed));
      const anyMainStarted = matches.some(
        (m) => !(m.teamA?.isBye || m.teamB?.isBye) && (m.completed || m.scoreA > 0 || m.scoreB > 0)
      );

      if (!anyMainStarted && qualifyingGroups.length > 0) {
        const rebuilt = buildMainBracketFromQualifyingGroups(
          qualifyingGroups,
          qualifyingAdvanceCount
        );
        if (rebuilt.length > 0) {
          matches = rebuilt;
        }
        if (allQualDone) {
          stage = 'MAIN';
          advancedToMain = true;
        }
      }
    } else if (ref.stage === 'MAIN') {
      const target = matches.find((m) => m.id === ref.matchId);
      if (target) {
        let winnerSide: 'A' | 'B' | null = target.winnerSide;
        let winnerTeam: BracketTeam | null = null;

        if (effectiveCompleted && target.teamA && target.teamB) {
          if (safeScoreA > safeScoreB) winnerSide = 'A';
          else if (safeScoreB > safeScoreA) winnerSide = 'B';
          else {
            const ageA = target.teamA.ageMetric || 40;
            const ageB = target.teamB.ageMetric || 40;
            winnerSide = ageA >= ageB ? 'A' : 'B';
          }
          winnerTeam = winnerSide === 'A' ? target.teamA : target.teamB;
          winnerLabel = winnerTeam.label;
        } else if (!effectiveCompleted) {
          winnerSide = null;
        }

        matches = matches.map((m) =>
          m.id === ref.matchId
            ? {
                ...m,
                scoreA: safeScoreA,
                scoreB: safeScoreB,
                completed: effectiveCompleted,
                winnerSide,
              }
            : m
        );

        // 경기 완료 시 승자를 다음 라운드 슬롯에 자동 배치 (점수 정정 시에도 안전하게 재계산)
        if (effectiveCompleted && winnerTeam) {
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
  qualifyingGroupCount,
  participants = [],
  clubMembers = [],
  onSubstituteParticipant,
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
    return buildSnakeQualifyingGroups(initialTeams, qualifyingGroupCount);
  });

  const [matches, setMatches] = useState<BracketMatch[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.matches) && parsed.matches.length > 0) return parsed.matches;
      }
    } catch {}
    if (useGroupQualifying && qualifyingGroups.length > 0) {
      return buildMainBracketFromQualifyingGroups(qualifyingGroups, qualifyingAdvanceCount);
    }
    return buildMainBracketFromTeams(initialTeams);
  });

  const [selectedRoundFilter, setSelectedRoundFilter] = useState<number | 'all'>('all');
  // 예선 크로스 매치표에서 클릭해 모달로 점수 수정 중인 매치 (관리자 전용)
  const [activeMatrixEdit, setActiveMatrixEdit] = useState<{
    groupId: string;
    matchId: string;
  } | null>(null);
  const [modalDraftScoreA, setModalDraftScoreA] = useState<number>(0);
  const [modalDraftScoreB, setModalDraftScoreB] = useState<number>(0);
  // 조별 예선 크로스 매치표 접기/펼치기 상태 (기본 접힘)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const toggleGroupMatrix = (groupId: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };
  // 수동 조/시드 편집 패널 토글
  const [showGroupEditPanel, setShowGroupEditPanel] = useState<boolean>(
    qualifyingAssignMode === 'MANUAL_GROUP'
  );
  // 그룹 간 팀/선수 맞교환(스왑) 선택 상태
  const [swapSource, setSwapSource] = useState<{
    groupId: string;
    teamId: string;
    label: string;
  } | null>(null);
  // 본선 수동 편집 상태
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [editTeamALabel, setEditTeamALabel] = useState<string>('');
  const [editTeamBLabel, setEditTeamBLabel] = useState<string>('');
  const [editSeedA, setEditSeedA] = useState<string>('');
  const [editSeedB, setEditSeedB] = useState<string>('');

  // 예선 선수 교체 모달 상태 (관리자 전용)
  const [replaceModal, setReplaceModal] = useState<{
    groupId: string;
    groupName: string;
    teamId: string;
    teamLabel: string;
    players: BracketParticipant[];
  } | null>(null);
  const [replaceSlotIndex, setReplaceSlotIndex] = useState<0 | 1>(0);
  const [replaceNewPlayerId, setReplaceNewPlayerId] = useState<string>('');

  const openQualifyingReplaceModal = (group: QualifyingGroupBox, team: BracketTeam) => {
    if (!ensureAdminEditable()) return;
    setReplaceModal({
      groupId: group.groupId,
      groupName: group.groupName,
      teamId: team.id,
      teamLabel: team.label,
      players: team.players && team.players.length > 0
        ? team.players
        : team.label.split(' / ').map((name, idx) => ({
            id: `${team.id}_p${idx}`,
            name: name.trim(),
            grade: '은배',
            age: 40,
          })),
    });
    setReplaceSlotIndex(0);
    setReplaceNewPlayerId('');
  };

  const handleConfirmQualifyingPlayerReplace = () => {
    if (!ensureAdminEditable() || !replaceModal || !replaceNewPlayerId) return;

    // 전체 후보 풀(가입 회원 전체 + 대회 참여선수 + 현재 조 배정 선수)에서 새 선수 조회
    const allKnownPlayers = new Map<string, BracketParticipant>();
    clubMembers.forEach((p) => allKnownPlayers.set(p.id, p));
    participants.forEach((p) => allKnownPlayers.set(p.id, p));
    qualifyingGroups.forEach((g) =>
      g.teams.forEach((t) => (t.players || []).forEach((p) => allKnownPlayers.set(p.id, p)))
    );

    const newPlayer = allKnownPlayers.get(replaceNewPlayerId);
    if (!newPlayer) return;

    const outgoingPlayer = replaceModal.players[replaceSlotIndex];
    if (!outgoingPlayer || outgoingPlayer.id === newPlayer.id) {
      setReplaceModal(null);
      return;
    }

    const rebuildTeam = (team: BracketTeam, nextPlayers: BracketParticipant[]): BracketTeam => {
      const cleanPlayers = nextPlayers.filter(Boolean);
      const label =
        matchDiscipline === 'SINGLES'
          ? cleanPlayers[0]?.name || team.label
          : cleanPlayers.map((p) => p.name).join(' / ');
      const ageMetric = cleanPlayers.reduce((sum, p) => sum + (p.age || 40), 0);
      return {
        ...team,
        players: cleanPlayers,
        label,
        ageMetric: ageMetric > 0 ? ageMetric : team.ageMetric || 40,
      };
    };

    const updatedTeamsById = new Map<string, BracketTeam>();

    // 기존 경기 기록(matches: 스코어·승패·대진)은 100% 유지하고, 대상 팀/슬롯의 선수 정보만 대타로 교체
    setQualifyingGroups((prev) =>
      prev.map((g) => {
        if (g.groupId !== replaceModal.groupId) return g;
        return {
          ...g,
          teams: g.teams.map((t) => {
            if (t.id !== replaceModal.teamId) return t;
            const basePlayers: BracketParticipant[] =
              t.players && t.players.length > 0
                ? [...t.players]
                : t.label.split(' / ').map((name, idx) => ({
                    id: `${t.id}_p${idx}`,
                    name: name.trim(),
                    grade: '은배',
                    age: 40,
                  }));

            const nextPlayers = basePlayers.map((p, idx) =>
              idx === replaceSlotIndex ? newPlayer : p
            );
            const rebuilt = rebuildTeam(t, nextPlayers);
            updatedTeamsById.set(rebuilt.id, rebuilt);
            return rebuilt;
          }),
        };
      })
    );

    // 본선 브래킷에 동일 팀 ID가 이미 반영되어 있다면 팀명/선수 정보도 실시간 동기화
    setMatches((prev) =>
      prev.map((m) => {
        const nextA = m.teamA && updatedTeamsById.has(m.teamA.id) ? updatedTeamsById.get(m.teamA.id)! : m.teamA;
        const nextB = m.teamB && updatedTeamsById.has(m.teamB.id) ? updatedTeamsById.get(m.teamB.id)! : m.teamB;
        return nextA !== m.teamA || nextB !== m.teamB ? { ...m, teamA: nextA, teamB: nextB } : m;
      })
    );

    // 대타 투입 선수가 대회 참여선수 목록에 없으면 자동 추가하여 개인 전적·승률 집계에 연계
    onSubstituteParticipant?.(newPlayer);

    setReplaceModal(null);
  };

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

  // 이미 예선 조가 완료되었으나 본선 대진표에 '예선전 진행중 (대기)' 플레이스홀더가 남아 있으면 자동 복구 동기화
  useEffect(() => {
    if (!useGroupQualifying || qualifyingGroups.length === 0) return;
    const anyGroupDone = qualifyingGroups.some(
      (g) => g.matches.length > 0 && g.matches.every((m) => m.completed)
    );
    if (!anyGroupDone) return;

    const hasPendingPlaceholder = matches.some(
      (m) => m.teamA?.isPendingQualifying || m.teamB?.isPendingQualifying
    );
    const anyRealMainStarted = matches.some(
      (m) => !(m.teamA?.isBye || m.teamB?.isBye) && (m.completed || m.scoreA > 0 || m.scoreB > 0)
    );

    if ((hasPendingPlaceholder || matches.length === 0) && !anyRealMainStarted) {
      const rebuilt = buildMainBracketFromQualifyingGroups(
        qualifyingGroups,
        qualifyingAdvanceCount
      );
      if (rebuilt.length > 0) {
        setMatches(rebuilt);
      }
    }
  }, [useGroupQualifying, qualifyingGroups, qualifyingAdvanceCount, matches]);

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

  // 예선 크로스 매치 관리자 전용 수정 모달 열기
  const openMatrixScoreModal = (groupId: string, match: QualifyingGroupMatch) => {
    if (!isAdmin || isLocked) return;
    setActiveMatrixEdit({ groupId, matchId: match.id });
    setModalDraftScoreA(Number(match.scoreA || 0));
    setModalDraftScoreB(Number(match.scoreB || 0));
  };

  // 예선 크로스 매치 수정 모달 저장 (양방향 셀·순위·코트현황 실시간 동기화)
  const handleSaveMatrixScoreModal = () => {
    if (!ensureAdminEditable() || !activeMatrixEdit) return;
    const { groupId, matchId } = activeMatrixEdit;
    const nextA = Math.max(0, Number(modalDraftScoreA || 0));
    const nextB = Math.max(0, Number(modalDraftScoreB || 0));
    setQualifyingGroups((prev) =>
      prev.map((g) => {
        if (g.groupId !== groupId) return g;
        return {
          ...g,
          matches: g.matches.map((m) =>
            m.id === matchId
              ? {
                  ...m,
                  scoreA: nextA,
                  scoreB: nextB,
                  completed: nextA > 0 || nextB > 0,
                }
              : m
          ),
        };
      })
    );
    setActiveMatrixEdit(null);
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
            const clamped = clampTennisScoreAdjust(m.scoreA, m.scoreB, side, delta);
            return {
              ...m,
              scoreA: clamped.scoreA,
              scoreB: clamped.scoreB,
              completed: m.completed && isValidTennisCompletedScore(clamped.scoreA, clamped.scoreB),
            };
          }),
        };
      })
    );
  };

  // 예선 크로스 매치 완료 확정 (6점 선승제 · 5:5 타이브레이크 6:5 검증 후 본선 브래킷 자동 반영)
  const handleMatrixMatchComplete = (groupId: string, matchId: string) => {
    if (!ensureAdminEditable()) return;
    const targetGroup = qualifyingGroups.find((g) => g.groupId === groupId);
    const targetMatch = targetGroup?.matches.find((m) => m.id === matchId);
    if (targetMatch) {
      const msg = getTennisScoreValidationMessage(targetMatch.scoreA, targetMatch.scoreB);
      if (msg) {
        alert(msg);
        return;
      }
    }
    setQualifyingGroups((prev) => {
      const nextGroups = prev.map((g) => {
        if (g.groupId !== groupId) return g;
        return {
          ...g,
          matches: g.matches.map((m) =>
            m.id === matchId ? { ...m, completed: true } : m
          ),
        };
      });

      const anyMainStarted = matches.some(
        (m) => !(m.teamA?.isBye || m.teamB?.isBye) && (m.completed || m.scoreA > 0 || m.scoreB > 0)
      );

      if (!anyMainStarted && nextGroups.length > 0) {
        const rebuilt = buildMainBracketFromQualifyingGroups(nextGroups, qualifyingAdvanceCount);
        if (rebuilt.length > 0) {
          setMatches(rebuilt);
        }
      }

      return nextGroups;
    });
    setActiveMatrixEdit(null);
  };

  // 수동 조 이동 (관리자 전용 · 완료된 경기가 있는 조는 확인 후 재구성)
  const handleMoveTeamToGroup = (teamId: string, fromGroupId: string, toGroupId: string) => {
    if (!ensureAdminEditable()) return;
    if (fromGroupId === toGroupId) return;
    const fromG = qualifyingGroups.find((g) => g.groupId === fromGroupId);
    const toG = qualifyingGroups.find((g) => g.groupId === toGroupId);
    const hasCompleted =
      (fromG?.matches.some((m) => m.completed) || false) ||
      (toG?.matches.some((m) => m.completed) || false);
    if (
      hasCompleted &&
      !window.confirm(
        '이미 완료된 예선 경기가 있는 조입니다. 이동 시 해당 조의 크로스 매치표가 새 멤버 기준으로 재구성됩니다. 계속하시겠습니까?'
      )
    ) {
      return;
    }
    setSwapSource(null);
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

  // 그룹 간 팀/선수 1:1 맞교환 (스왑 · 관리자 전용)
  const handleSwapTeamsAcrossGroups = (targetGroupId: string, targetTeam: BracketTeam) => {
    if (!ensureAdminEditable()) return;
    if (!swapSource) {
      setSwapSource({
        groupId: targetGroupId,
        teamId: targetTeam.id,
        label: targetTeam.label,
      });
      return;
    }
    if (swapSource.teamId === targetTeam.id) {
      setSwapSource(null);
      return;
    }
    if (swapSource.groupId === targetGroupId) {
      setSwapSource({
        groupId: targetGroupId,
        teamId: targetTeam.id,
        label: targetTeam.label,
      });
      return;
    }

    const srcG = qualifyingGroups.find((g) => g.groupId === swapSource.groupId);
    const dstG = qualifyingGroups.find((g) => g.groupId === targetGroupId);
    const hasCompleted =
      (srcG?.matches.some((m) => m.completed) || false) ||
      (dstG?.matches.some((m) => m.completed) || false);
    if (
      hasCompleted &&
      !window.confirm(
        '이미 완료된 예선 경기가 있는 조입니다. 맞교환 시 두 조의 크로스 매치표가 새 멤버 기준으로 재구성됩니다. 계속하시겠습니까?'
      )
    ) {
      return;
    }

    setQualifyingGroups((prev) => {
      const srcGroup = prev.find((g) => g.groupId === swapSource.groupId);
      const dstGroup = prev.find((g) => g.groupId === targetGroupId);
      const srcTeam = srcGroup?.teams.find((t) => t.id === swapSource.teamId);
      const dstTeam = dstGroup?.teams.find((t) => t.id === targetTeam.id);
      if (!srcTeam || !dstTeam) return prev;

      return prev.map((g) => {
        if (g.groupId === swapSource.groupId) {
          const nextTeams = g.teams.map((t) => (t.id === srcTeam.id ? dstTeam : t));
          return { ...g, teams: nextTeams, matches: buildGroupMatches(g.groupId, nextTeams) };
        }
        if (g.groupId === targetGroupId) {
          const nextTeams = g.teams.map((t) => (t.id === dstTeam.id ? srcTeam : t));
          return { ...g, teams: nextTeams, matches: buildGroupMatches(g.groupId, nextTeams) };
        }
        return g;
      });
    });
    setSwapSource(null);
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
        const clamped = clampTennisScoreAdjust(m.scoreA, m.scoreB, side, delta);
        const stillValid = m.completed && isValidTennisCompletedScore(clamped.scoreA, clamped.scoreB);
        return {
          ...m,
          scoreA: clamped.scoreA,
          scoreB: clamped.scoreB,
          completed: stillValid,
          winnerSide: stillValid ? m.winnerSide : null,
        };
      })
    );
  };

  // 본선 경기 확정 및 승자 다음 라운드 자동 진출 (6점 선승제 · 5:5 타이브레이크 6:5 검증)
  const handleConfirmMatchWinner = (match: BracketMatch) => {
    if (!ensureAdminEditable()) return;
    if (!match.teamA || !match.teamB) {
      alert('양 팀 선수가 모두 배정된 후 경기를 확정할 수 있습니다.');
      return;
    }
    const validationMsg = getTennisScoreValidationMessage(match.scoreA, match.scoreB);
    if (validationMsg) {
      alert(validationMsg);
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
    setMatches((prev) => {
      const targetMatch = prev.find((m) => m.id === matchId);
      if (!targetMatch) return prev;

      const parsedA = Number(editSeedA);
      const parsedB = Number(editSeedB);
      const seedANum = Number.isInteger(parsedA) && parsedA > 0 ? parsedA : undefined;
      let seedBNum = Number.isInteger(parsedB) && parsedB > 0 ? parsedB : undefined;

      // 같은 경기 내 A/B 팀 시드 중복 방지
      if (seedANum !== undefined && seedBNum !== undefined && seedANum === seedBNum) {
        seedBNum = undefined;
      }

      const oldSeedA = targetMatch.teamA?.seed;
      const oldSeedB = targetMatch.teamB?.seed;
      const teamAId = targetMatch.teamA?.id || `manual-a-${Date.now()}`;
      const teamBId = targetMatch.teamB?.id || `manual-b-${Date.now()}`;

      // 1단계: 편집 대상 경기 업데이트 + 다른 팀과 시드 충돌 시 스왑 또는 일반(해제) 처리
      const updated = prev.map((m) => {
        if (m.id === matchId) {
          return {
            ...m,
            teamA: editTeamALabel.trim()
              ? {
                  id: teamAId,
                  label: editTeamALabel.trim(),
                  players: m.teamA?.players || [],
                  seed: seedANum,
                  ageMetric: m.teamA?.ageMetric || 40,
                }
              : null,
            teamB: editTeamBLabel.trim()
              ? {
                  id: teamBId,
                  label: editTeamBLabel.trim(),
                  players: m.teamB?.players || [],
                  seed: seedBNum,
                  ageMetric: m.teamB?.ageMetric || 40,
                }
              : null,
          };
        }

        // 다른 경기의 팀이 새로 지정한 시드(seedANum / seedBNum)를 이미 보유 중이면 스왑 또는 일반(undefined)으로 해제
        let nextTeamA = m.teamA;
        let nextTeamB = m.teamB;

        if (nextTeamA?.seed !== undefined) {
          if (seedANum !== undefined && nextTeamA.seed === seedANum && nextTeamA.id !== teamAId) {
            const swapSeed = oldSeedA !== undefined && oldSeedA !== seedBNum ? oldSeedA : undefined;
            nextTeamA = { ...nextTeamA, seed: swapSeed };
          } else if (seedBNum !== undefined && nextTeamA.seed === seedBNum && nextTeamA.id !== teamBId) {
            const swapSeed = oldSeedB !== undefined && oldSeedB !== seedANum ? oldSeedB : undefined;
            nextTeamA = { ...nextTeamA, seed: swapSeed };
          }
        }

        if (nextTeamB?.seed !== undefined) {
          if (seedANum !== undefined && nextTeamB.seed === seedANum && nextTeamB.id !== teamAId) {
            const swapSeed = oldSeedA !== undefined && oldSeedA !== seedBNum ? oldSeedA : undefined;
            nextTeamB = { ...nextTeamB, seed: swapSeed };
          } else if (seedBNum !== undefined && nextTeamB.seed === seedBNum && nextTeamB.id !== teamBId) {
            const swapSeed = oldSeedB !== undefined && oldSeedB !== seedANum ? oldSeedB : undefined;
            nextTeamB = { ...nextTeamB, seed: swapSeed };
          }
        }

        return nextTeamA !== m.teamA || nextTeamB !== m.teamB
          ? { ...m, teamA: nextTeamA, teamB: nextTeamB }
          : m;
      });

      // 2단계: 동일 라운드 내 최종 중복 시드 정규화 (편집한 경기의 시드를 최우선 보존)
      const usedSeeds = new Set<number>();
      if (seedANum !== undefined) usedSeeds.add(seedANum);
      if (seedBNum !== undefined) usedSeeds.add(seedBNum);

      return updated.map((m) => {
        if (m.id === matchId || m.roundIndex !== targetMatch.roundIndex) return m;
        let tA = m.teamA;
        let tB = m.teamB;
        if (tA?.seed !== undefined) {
          if (usedSeeds.has(tA.seed)) {
            tA = { ...tA, seed: undefined };
          } else {
            usedSeeds.add(tA.seed);
          }
        }
        if (tB?.seed !== undefined) {
          if (usedSeeds.has(tB.seed)) {
            tB = { ...tB, seed: undefined };
          } else {
            usedSeeds.add(tB.seed);
          }
        }
        return tA !== m.teamA || tB !== m.teamB ? { ...m, teamA: tA, teamB: tB } : m;
      });
    });
    setEditingMatchId(null);
  };

  return (
    <div className="space-y-4">
      {/* ============================================================== */}
      {/* 1. 최상단 헤더 & 예선/본선 전환 탭 */}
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
        </div>

        {useGroupQualifying && (
          <div className="grid grid-cols-2 gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
            <button
              type="button"
              onClick={() => setStage('QUALIFYING')}
              className={`py-2 px-2 rounded-xl text-xs font-black transition cursor-pointer whitespace-nowrap truncate ${
                stage === 'QUALIFYING'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              📋 조별 예선 ({qualifyingGroups.length}개 조)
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
      {/* 2-A. 조별 예선 크로스 매치표 박스 (매트릭스 + 실시간 결과/순위) */}
      {/* ============================================================== */}
      {stage === 'QUALIFYING' && useGroupQualifying && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl p-4 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <h4 className="text-xs sm:text-sm font-black text-emerald-300 flex items-center gap-1.5">
                <span>📋</span> 조별 예선 (본선 진출:{' '}
                {qualifyingAdvanceCount === 'ALL'
                  ? '전체 진출'
                  : qualifyingAdvanceCount === 1
                  ? '조별 1위'
                  : '조별 1·2위'}
                )
              </h4>
              <p className="text-[10px] text-slate-400 mt-0.5">
                순위 기준: ① 다승 ➔ ② 승자승 ➔ ③ 득실차(다득점) ➔ ④ 연장자순
                {isAdmin && !isLocked ? (
                  <span className="text-amber-300 font-bold ml-1.5">
                    · 관리자 모드: 스코어 칸을 클릭하면 점수를 수정할 수 있습니다
                  </span>
                ) : (
                  <span> · 코트 현황 &amp; 선수 배정에서 입력된 스코어와 순위가 실시간 반영됩니다.</span>
                )}
              </p>
            </div>
            {isAdmin && !isLocked && qualifyingGroups.length > 1 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowGroupEditPanel((prev) => !prev)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                >
                  🖐️ {showGroupEditPanel ? '수동 조 편성 닫기' : '수동 조 변경'}
                </button>
              </div>
            )}
          </div>

          {/* 수동 조 이동 및 선수 교체 패널 (관리자 전용) */}
          {showGroupEditPanel && isAdmin && !isLocked && qualifyingGroups.length > 1 && (
            <div className="bg-slate-950 border border-amber-500/30 rounded-2xl p-2.5 sm:p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-black text-amber-300">
                  🖐️ 그룹별 {matchDiscipline === 'SINGLES' ? '단식 선수' : '복식 팀'} 확인 · 선수 교체 및 조 이동
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {qualifyingGroups.map((g) => (
                  <div
                    key={g.groupId}
                    className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 space-y-1.5 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
                      <span className="text-xs font-black text-emerald-300 whitespace-nowrap">
                        {g.groupName} ({g.teams.length}{matchDiscipline === 'SINGLES' ? '명' : '팀'})
                      </span>
                      {g.matches.some((m) => m.completed) && (
                        <span className="text-[10px] text-amber-300 font-bold whitespace-nowrap">
                          진행/완료 경기 있음
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {g.teams.map((t) => {
                        const displayTeamName =
                          (t.label && t.label.trim()) ||
                          (Array.isArray(t.players) && t.players.length > 0
                            ? t.players.map((p) => p?.name || '').filter(Boolean).join(' / ')
                            : '') ||
                          '미지정';

                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-950/90 min-w-0"
                          >
                            {/* 좌측: 시드 배지 + 팀/선수 이름 (넓은 1열 폭으로 가로 한 줄 선명 표기) */}
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              {t.seed && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black whitespace-nowrap shrink-0">
                                  S{t.seed}
                                </span>
                              )}
                              <span
                                className="text-xs sm:text-sm font-semibold text-white whitespace-nowrap truncate min-w-0"
                                title={displayTeamName}
                              >
                                {displayTeamName}
                              </span>
                            </div>

                            {/* 우측: 컴팩트 선수 교체 버튼 + 대상 조 선택 셀렉트 */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => openQualifyingReplaceModal(g, t)}
                                className="px-2 py-1 rounded-md bg-slate-800 hover:bg-amber-400 hover:text-slate-950 text-amber-300 border border-amber-500/35 text-[11px] sm:text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center justify-center"
                                title="기존 경기·스코어는 유지하고 출전 선수를 교체합니다"
                              >
                                선수 교체
                              </button>
                              <select
                                value={g.groupId}
                                onChange={(e) => handleMoveTeamToGroup(t.id, g.groupId, e.target.value)}
                                className="w-auto px-2 py-1 rounded-md bg-slate-900 border border-slate-700 text-amber-300 font-bold text-[11px] sm:text-xs focus:outline-none focus:border-amber-400 shrink-0 cursor-pointer"
                                title="이동할 조 선택"
                              >
                                {qualifyingGroups.map((optG) => (
                                  <option key={optG.groupId} value={optG.groupId}>
                                    {optG.groupName}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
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
                        {group.groupName} 예선 ({group.teams.length}팀)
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
                                  {isAdmin && !isLocked && (
                                    <button
                                      type="button"
                                      onClick={() => openQualifyingReplaceModal(group, rowTeam)}
                                      className="ml-auto px-1.5 py-0.5 rounded bg-slate-800 hover:bg-amber-400 hover:text-slate-950 text-amber-300 border border-amber-500/30 text-[9px] font-bold cursor-pointer whitespace-nowrap shrink-0 transition"
                                      title="이 팀/선수의 출전 선수를 교체합니다"
                                    >
                                      선수 교체
                                    </button>
                                  )}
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
                                    className="py-1 px-1 border-r border-slate-800"
                                    title={
                                      isAdmin && !isLocked
                                        ? `경기 #${match.matchNumber} 클릭하여 스코어 수정 (${rowTeam.label} vs ${colTeam.label})`
                                        : `경기 #${match.matchNumber}: ${rowTeam.label} vs ${colTeam.label}`
                                    }
                                  >
                                    {isAdmin && !isLocked ? (
                                      <button
                                        type="button"
                                        onClick={() => openMatrixScoreModal(group.groupId, match)}
                                        className={`w-full py-1 px-1 rounded-lg flex flex-col items-center justify-center leading-tight cursor-pointer transition border ${
                                          isSelected
                                            ? 'bg-amber-400/20 border-amber-400/70'
                                            : 'border-transparent hover:bg-amber-400/15 hover:border-amber-400/50'
                                        }`}
                                      >
                                        <span className="text-[9px] text-slate-400 font-mono">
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
                                          <span className="text-[10px] text-amber-300/70 font-bold">-</span>
                                        )}
                                      </button>
                                    ) : (
                                      <div className="py-1 flex flex-col items-center justify-center leading-tight select-none">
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
                                    )}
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

                  {/* 예선 스코어 입력은 '코트 현황 & 선수 배정' 창 전담 (조회 전용) */}
                  {false && activeMatchInGroup && isAdmin && !isLocked && (() => {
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
                    <div className="flex flex-col gap-2">
                      {roundMatches.map((m) => {
                        const isEditing = editingMatchId === m.id;
                        const statusLabel = m.completed ? '진출완료' : m.teamA && m.teamB ? '대기' : '미정';
                        return (
                          <div
                            key={m.id}
                            className={`w-full bg-slate-950 rounded-xl border p-2.5 sm:p-3 space-y-2 ${
                              m.completed ? 'border-emerald-500/40' : 'border-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <span className="text-xs font-black text-slate-200 whitespace-nowrap shrink-0">
                                  {getRoundLabel(rIdx, totalRounds)} · 제 {m.matchIndex + 1} 경기
                                </span>
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded-md font-black whitespace-nowrap shrink-0 ${
                                    m.completed
                                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  {statusLabel}
                                </span>
                              </div>
                              {isAdmin && !isLocked && (
                                <button
                                  type="button"
                                  onClick={() => (isEditing ? setEditingMatchId(null) : openManualEdit(m))}
                                  className="text-[11px] px-2.5 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold border border-slate-700 cursor-pointer whitespace-nowrap shrink-0 transition"
                                >
                                  {isEditing ? '편집 닫기' : '선수/시드 편집'}
                                </button>
                              )}
                            </div>

                            {isEditing && isAdmin && !isLocked ? (
                              <div className="bg-slate-900 border border-amber-500/30 rounded-xl p-2.5 space-y-2 text-xs">
                                {(() => {
                                  const maxSeedCount = Math.max(4, Math.pow(2, totalRounds));
                                  const seedOptions = Array.from({ length: maxSeedCount }, (_, i) => i + 1);
                                  const otherRoundSeeds = new Set<number>();
                                  matches
                                    .filter((om) => om.roundIndex === m.roundIndex && om.id !== m.id)
                                    .forEach((om) => {
                                      if (om.teamA?.seed) otherRoundSeeds.add(om.teamA.seed);
                                      if (om.teamB?.seed) otherRoundSeeds.add(om.teamB.seed);
                                    });

                                  return (
                                    <>
                                      <div className="grid grid-cols-12 gap-1.5 items-center">
                                        <input
                                          type="text"
                                          value={editTeamALabel}
                                          onChange={(e) => setEditTeamALabel(e.target.value)}
                                          placeholder={matchDiscipline === 'SINGLES' ? '팀 A 선수명' : '팀 A (예: 홍길동 / 이순신)'}
                                          className="col-span-7 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                                        />
                                        <select
                                          value={editSeedA}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            if (val && val === editSeedB) {
                                              setEditSeedB(editSeedA);
                                            }
                                            setEditSeedA(val);
                                          }}
                                          className="col-span-5 px-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-amber-300 font-bold focus:outline-none focus:border-amber-400"
                                        >
                                          <option value="">일반 (시드 없음)</option>
                                          {seedOptions.map((num) => (
                                            <option key={num} value={String(num)}>
                                              {num}시드{otherRoundSeeds.has(num) ? ' (교체)' : ''}
                                            </option>
                                          ))}
                                        </select>
                                      </div>

                                      <div className="grid grid-cols-12 gap-1.5 items-center">
                                        <input
                                          type="text"
                                          value={editTeamBLabel}
                                          onChange={(e) => setEditTeamBLabel(e.target.value)}
                                          placeholder={matchDiscipline === 'SINGLES' ? '팀 B 선수명' : '팀 B (예: 김철수 / 박영희)'}
                                          className="col-span-7 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                                        />
                                        <select
                                          value={editSeedB}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            if (val && val === editSeedA) {
                                              setEditSeedA(editSeedB);
                                            }
                                            setEditSeedB(val);
                                          }}
                                          className="col-span-5 px-2 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-amber-300 font-bold focus:outline-none focus:border-amber-400"
                                        >
                                          <option value="">일반 (시드 없음)</option>
                                          {seedOptions.map((num) => (
                                            <option key={num} value={String(num)}>
                                              {num}시드{otherRoundSeeds.has(num) ? ' (교체)' : ''}
                                            </option>
                                          ))}
                                        </select>
                                      </div>

                                      <div className="flex items-center justify-between gap-2 pt-0.5">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditSeedA('');
                                            setEditSeedB('');
                                          }}
                                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold border border-slate-700 whitespace-nowrap shrink-0 cursor-pointer transition"
                                        >
                                          시드 모두 해제(일반)
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => saveManualEdit(m.id)}
                                          className="flex-1 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black cursor-pointer transition"
                                        >
                                          💾 대진/시드 저장
                                        </button>
                                      </div>
                                    </>
                                  );
                                })()}
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                {/* 1행: 상단 팀/선수 + 우측 스코어 */}
                                <div
                                  className={`flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg border ${
                                    m.winnerSide === 'A'
                                      ? 'bg-emerald-500/15 border-emerald-400/50'
                                      : 'bg-slate-900/90 border-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    {m.teamA?.seed && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black whitespace-nowrap shrink-0">
                                        {m.teamA.seed}시드
                                      </span>
                                    )}
                                    <span className="text-xs sm:text-sm font-bold text-white break-keep leading-snug">
                                      {m.teamA?.label || '이전 라운드 승자 대기'}
                                    </span>
                                  </div>
                                  <span className="min-w-[1.75rem] text-center font-mono text-base font-extrabold tabular-nums text-amber-300 shrink-0">
                                    {m.scoreA}
                                  </span>
                                </div>

                                {/* 2행: 하단 팀/선수 + 우측 스코어 */}
                                <div
                                  className={`flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg border ${
                                    m.winnerSide === 'B'
                                      ? 'bg-emerald-500/15 border-emerald-400/50'
                                      : 'bg-slate-900/90 border-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    {m.teamB?.seed && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black whitespace-nowrap shrink-0">
                                        {m.teamB.seed}시드
                                      </span>
                                    )}
                                    <span className="text-xs sm:text-sm font-bold text-white break-keep leading-snug">
                                      {m.teamB?.label || '이전 라운드 승자 대기'}
                                    </span>
                                  </div>
                                  <span className="min-w-[1.75rem] text-center font-mono text-base font-extrabold tabular-nums text-emerald-300 shrink-0">
                                    {m.scoreB}
                                  </span>
                                </div>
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
      {/* ============================================================== */}
      {/* 관리자 전용 조별 예선 스코어 수정 모달 (팝업 창) */}
      {/* ============================================================== */}
      {isAdmin && !isLocked && activeMatrixEdit && (() => {
        const targetGroup = qualifyingGroups.find((g) => g.groupId === activeMatrixEdit.groupId);
        const targetMatch = targetGroup?.matches.find((m) => m.id === activeMatrixEdit.matchId);
        if (!targetGroup || !targetMatch) return null;
        const teamA = targetGroup.teams.find((t) => t.id === targetMatch.teamAId);
        const teamB = targetGroup.teams.find((t) => t.id === targetMatch.teamBId);

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setActiveMatrixEdit(null)}
          >
            <div
              className="bg-slate-900 border border-amber-400/50 max-w-sm w-full rounded-2xl p-4 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 상단 헤더 */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/15 text-amber-300 border border-amber-400/40 text-xs sm:text-sm font-black">
                  <span>✎</span>
                  <span>
                    {targetGroup.groupName} · 경기 #{targetMatch.matchNumber} 스코어 수정
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveMatrixEdit(null)}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-black flex items-center justify-center cursor-pointer shrink-0 transition"
                  aria-label="닫기"
                >
                  ✕
                </button>
              </div>

              {/* 중단: 양쪽 팀/선수명 & [- 점수 +] 2열 정렬 그리드 */}
              <div className="grid grid-cols-2 gap-2.5 items-stretch">
                {/* 좌측 팀 A */}
                <div className="bg-slate-950/90 border border-emerald-500/35 rounded-xl p-2.5 flex flex-col justify-between gap-2 min-w-0">
                  <div className="min-h-[2.4rem] flex items-center justify-center text-center min-w-0">
                    <span className="text-xs sm:text-sm font-bold text-white leading-snug line-clamp-2 break-keep">
                      {teamA?.label || '팀 A'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => setModalDraftScoreA((s) => Math.max(0, s - 1))}
                      className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-black text-base flex items-center justify-center border border-slate-600 cursor-pointer shrink-0 active:scale-95 transition"
                      aria-label="좌측 팀 점수 감소"
                    >
                      -
                    </button>
                    <span className="h-8 flex-1 flex items-center justify-center font-mono text-base font-extrabold tabular-nums text-emerald-300 select-none">
                      {modalDraftScoreA}
                    </span>
                    <button
                      type="button"
                      onClick={() => setModalDraftScoreA((s) => s + 1)}
                      className="w-8 h-8 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-base flex items-center justify-center border border-emerald-300 cursor-pointer shrink-0 active:scale-95 transition"
                      aria-label="좌측 팀 점수 증가"
                    >
                      +
                    </button>
                  </div>
                </div>

                {/* 우측 팀 B */}
                <div className="bg-slate-950/90 border border-amber-500/35 rounded-xl p-2.5 flex flex-col justify-between gap-2 min-w-0">
                  <div className="min-h-[2.4rem] flex items-center justify-center text-center min-w-0">
                    <span className="text-xs sm:text-sm font-bold text-white leading-snug line-clamp-2 break-keep">
                      {teamB?.label || '팀 B'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => setModalDraftScoreB((s) => Math.max(0, s - 1))}
                      className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-black text-base flex items-center justify-center border border-slate-600 cursor-pointer shrink-0 active:scale-95 transition"
                      aria-label="우측 팀 점수 감소"
                    >
                      -
                    </button>
                    <span className="h-8 flex-1 flex items-center justify-center font-mono text-base font-extrabold tabular-nums text-amber-300 select-none">
                      {modalDraftScoreB}
                    </span>
                    <button
                      type="button"
                      onClick={() => setModalDraftScoreB((s) => s + 1)}
                      className="w-8 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-base flex items-center justify-center border border-amber-300 cursor-pointer shrink-0 active:scale-95 transition"
                      aria-label="우측 팀 점수 증가"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              {/* 하단 액션 버튼 */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveMatrixEdit(null)}
                  className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs sm:text-sm font-bold cursor-pointer transition"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={handleSaveMatrixScoreModal}
                  className="flex-[1.4] py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs sm:text-sm font-bold shadow-md cursor-pointer transition active:scale-98"
                >
                  ✓ 수정 내용 저장
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================== */}
      {/* 예선 선수 교체 모달 (관리자 전용 · 중복 방지 1:1 스왑 / 대기 선수 대체) */}
      {/* ============================================================== */}
      {replaceModal && isAdmin && !isLocked && (() => {
        const assignedInfoByPlayerId = new Map<string, string>();
        qualifyingGroups.forEach((g) => {
          g.teams.forEach((t) => {
            (t.players || []).forEach((p) => {
              assignedInfoByPlayerId.set(p.id, `${g.groupName} · ${t.label}`);
            });
          });
        });

        const candidateMap = new Map<string, BracketParticipant>();
        clubMembers.forEach((p) => candidateMap.set(p.id, p));
        participants.forEach((p) => candidateMap.set(p.id, p));
        qualifyingGroups.forEach((g) =>
          g.teams.forEach((t) => (t.players || []).forEach((p) => candidateMap.set(p.id, p)))
        );
        const currentTargetPlayer = replaceModal.players[replaceSlotIndex];
        const allCandidates = Array.from(candidateMap.values())
          .filter((c) => c.id !== currentTargetPlayer?.id)
          .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        const unassignedCandidates = allCandidates.filter((c) => !assignedInfoByPlayerId.has(c.id));
        const assignedCandidates = allCandidates.filter((c) => assignedInfoByPlayerId.has(c.id));
        const selectedAssignedInfo = replaceNewPlayerId
          ? assignedInfoByPlayerId.get(replaceNewPlayerId)
          : undefined;

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setReplaceModal(null)}
          >
            <div
              className="w-full max-w-md bg-slate-900 border border-amber-500/40 rounded-2xl p-4 shadow-2xl space-y-3.5 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div>
                  <h4 className="text-sm font-black text-amber-300 flex items-center gap-1.5">
                    <span>🔄</span> 예선 선수 교체 ({replaceModal.groupName})
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    대상: <strong className="text-white">{replaceModal.teamLabel}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplaceModal(null)}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-black cursor-pointer flex items-center justify-center"
                >
                  ✕
                </button>
              </div>

              {/* 복식일 경우 교체할 팀원(선수 1 / 선수 2) 선택 */}
              {matchDiscipline !== 'SINGLES' && replaceModal.players.length >= 2 && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold text-slate-300">
                    1. 교체할 팀원 선택
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[0, 1].map((idx) => {
                      const pl = replaceModal.players[idx];
                      const active = replaceSlotIndex === idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setReplaceSlotIndex(idx as 0 | 1)}
                          className={`px-2.5 py-2 rounded-xl border text-left font-bold transition cursor-pointer ${
                            active
                              ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                              : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <div className="text-[10px] opacity-80">선수 {idx + 1}</div>
                          <div className="truncate">{pl?.name || '-'}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 교체할 새 선수 선택 */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-slate-300">
                  {matchDiscipline !== 'SINGLES' ? '2. 새로 투입할 선수 선택' : '새로 투입할 선수 선택'}
                </label>
                <select
                  value={replaceNewPlayerId}
                  onChange={(e) => setReplaceNewPlayerId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="">-- 대타 투입할 가입 회원 선택 --</option>
                  {unassignedCandidates.length > 0 && (
                    <optgroup label={`✅ 미출전 / 대기 중 가입 회원 (${unassignedCandidates.length}명 · 대타 추천)`}>
                      {unassignedCandidates.map((c) => {
                        const gradeLabel = c.grade === '고령자부' ? '시니어' : c.grade || '은배';
                        return (
                          <option key={c.id} value={c.id}>
                            {c.name} ({gradeLabel}{c.age ? `·만 ${c.age}세` : ''}) — 미출전 대기
                          </option>
                        );
                      })}
                    </optgroup>
                  )}
                  {assignedCandidates.length > 0 && (
                    <optgroup label={`📌 현재 타 조/팀 출전 중 (${assignedCandidates.length}명)`}>
                      {assignedCandidates.map((c) => {
                        const loc = assignedInfoByPlayerId.get(c.id);
                        const gradeLabel = c.grade === '고령자부' ? '시니어' : c.grade || '은배';
                        return (
                          <option key={c.id} value={c.id}>
                            {c.name} ({gradeLabel}{c.age ? `·만 ${c.age}세` : ''}) — 출전중: {loc}
                          </option>
                        );
                      })}
                    </optgroup>
                  )}
                </select>
                {selectedAssignedInfo ? (
                  <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                    📌 현재 <strong>{selectedAssignedInfo}</strong>에 출전 중인 회원입니다. 기존 경기 기록·스코어와 타 조 대진은 유지되며, 이 자리의 선수 정보만 대타로 교체됩니다.
                  </p>
                ) : replaceNewPlayerId ? (
                  <p className="text-[11px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
                    ✅ 기존 예선 경기 스코어·승패·대진은 그대로 유지되며, 해당 자리의 선수 이름과 전적만 대타 회원으로 교체됩니다.
                  </p>
                ) : null}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setReplaceModal(null)}
                  className="flex-1 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold cursor-pointer transition"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={!replaceNewPlayerId}
                  onClick={handleConfirmQualifyingPlayerReplace}
                  className="flex-[1.4] py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-black shadow-md cursor-pointer transition"
                >
                  🔄 선수 교체 적용
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
