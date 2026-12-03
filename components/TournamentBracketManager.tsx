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

export interface QualifyingMatch {
  id: string;
  groupName: string; // 'A조', 'B조'...
  teamA: BracketTeam;
  teamB: BracketTeam;
  scoreA: number;
  scoreB: number;
  completed: boolean;
}

export interface BracketMatch {
  id: string;
  roundIndex: number; // 0 = 1라운드, 1 = 다음 라운드, ... last = 결승
  matchIndex: number; // 해당 라운드 내 경기 순서 (0, 1, 2...)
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
  participants?: BracketParticipant[];
  isAdmin: boolean;
  isLocked?: boolean;
}

const BRACKET_STORAGE_PREFIX = 'sun_tennis_tournament_bracket_v2_';

function getRoundLabel(roundIndex: number, totalRounds: number): string {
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
 * size: 4, 8, 16, 32, 64, 128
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
 * 팀 목록으로 그룹별 예선전 생성 (팀당 1게임 기준)
 */
function buildQualifyingMatches(teams: BracketTeam[]): QualifyingMatch[] {
  const matches: QualifyingMatch[] = [];
  const groupLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
  for (let i = 0; i < teams.length; i += 2) {
    const groupIdx = Math.floor(i / 2);
    const groupName = `${groupLetters[groupIdx] || `${groupIdx + 1}`}조`;
    const teamA = teams[i];
    const teamB = teams[i + 1] || {
      id: `q-bye-${i}`,
      label: '부전승 (BYE)',
      players: [],
      isBye: true,
      ageMetric: 0,
    };
    matches.push({
      id: `Q-${groupIdx}-${i}`,
      groupName,
      teamA,
      teamB,
      scoreA: teamB.isBye ? 6 : 0,
      scoreB: 0,
      completed: Boolean(teamB.isBye),
    });
  }
  return matches;
}

/**
 * 본선 진출 팀 목록으로 4강~128강 자동 강수 브래킷 생성 + 시드 이격 배치 + BYE 자동 진출
 */
function buildMainBracketFromTeams(teams: BracketTeam[]): BracketMatch[] {
  const validTeams = teams.filter((t) => t && !t.isBye);
  const count = Math.max(4, validTeams.length);
  let bracketSize = 4;
  while (bracketSize < count && bracketSize < 128) {
    bracketSize *= 2;
  }

  // 시드 우선 정렬 (시드 지정된 팀 먼저, 그 외 순서 유지)
  const orderedTeams = [...validTeams].sort((a, b) => {
    const sA = a.seed ?? 9999;
    const sB = b.seed ?? 9999;
    return sA - sB;
  });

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
  const round0 = matches.filter((m) => m.roundIndex === 0);
  round0.forEach((m) => {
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

export default function TournamentBracketManager({
  tournamentId,
  tournamentName,
  matchDiscipline = 'DOUBLES',
  useGroupQualifying = true,
  qualifyingAdvanceCount = 2,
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

  const [qualifyingMatches, setQualifyingMatches] = useState<QualifyingMatch[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.qualifyingMatches) && parsed.qualifyingMatches.length > 0) {
          return parsed.qualifyingMatches;
        }
      }
    } catch {}
    return buildQualifyingMatches(initialTeams);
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

  // 최상단 [전체 대진표 보기] 토글 (모바일 가독성을 위해 기본 접힘)
  const [showFullBracket, setShowFullBracket] = useState<boolean>(false);
  const [selectedRoundFilter, setSelectedRoundFilter] = useState<number | 'all'>('all');
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [editTeamALabel, setEditTeamALabel] = useState<string>('');
  const [editTeamBLabel, setEditTeamBLabel] = useState<string>('');
  const [editSeedA, setEditSeedA] = useState<string>('');
  const [editSeedB, setEditSeedB] = useState<string>('');

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ stage, qualifyingMatches, matches })
      );
    } catch {}
  }, [stage, qualifyingMatches, matches, storageKey]);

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

  // 예선전 순위 산정 (① 승자승 -> ② 득실(동률 시 다득점) -> ③ 연장자)
  const rankQualifyingPair = (qm: QualifyingMatch): [BracketTeam, BracketTeam] => {
    if (qm.teamB.isBye) return [qm.teamA, qm.teamB];
    if (qm.teamA.isBye) return [qm.teamB, qm.teamA];
    // 1) 승자승 (직접 맞대결 승자) & 2) 득실차
    if (qm.scoreA !== qm.scoreB) {
      return qm.scoreA > qm.scoreB ? [qm.teamA, qm.teamB] : [qm.teamB, qm.teamA];
    }
    // 3) 연장자 우선 (만 나이 높은 쪽)
    const ageA = qm.teamA.ageMetric || 40;
    const ageB = qm.teamB.ageMetric || 40;
    return ageA >= ageB ? [qm.teamA, qm.teamB] : [qm.teamB, qm.teamA];
  };

  // 예선전 스코어 조절
  const handleQualifyingScore = (qId: string, side: 'A' | 'B', delta: number) => {
    if (!ensureAdminEditable()) return;
    setQualifyingMatches((prev) =>
      prev.map((q) => {
        if (q.id !== qId) return q;
        return {
          ...q,
          scoreA: side === 'A' ? Math.max(0, q.scoreA + delta) : q.scoreA,
          scoreB: side === 'B' ? Math.max(0, q.scoreB + delta) : q.scoreB,
        };
      })
    );
  };

  // 예선전 경기 확정 (모든 예선전 완료 시 본선 토너먼트 자동 생성 & 전환)
  const handleConfirmQualifyingMatch = (qId: string) => {
    if (!ensureAdminEditable()) return;
    setQualifyingMatches((prev) => {
      const updated = prev.map((q) => (q.id === qId ? { ...q, completed: true } : q));
      const allDone = updated.length > 0 && updated.every((q) => q.completed);
      if (allDone) {
        const advancingTeams: BracketTeam[] = [];
        updated.forEach((qm, idx) => {
          const [first, second] = rankQualifyingPair(qm);
          if (!first.isBye) advancingTeams.push({ ...first, seed: idx + 1 });
          if (qualifyingAdvanceCount !== 1 && !second.isBye) {
            advancingTeams.push({ ...second, seed: undefined });
          }
        });
        setMatches(buildMainBracketFromTeams(advancingTeams));
        setStage('MAIN');
      }
      return updated;
    });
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
      // 동점 시 연장자(만 나이) 우선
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

  // 수동 대진선수 & 시드 편집 열기
  const openManualEdit = (m: BracketMatch) => {
    if (!ensureAdminEditable()) return;
    setEditingMatchId(m.id);
    setEditTeamALabel(m.teamA?.label || '');
    setEditTeamBLabel(m.teamB?.label || '');
    setEditSeedA(m.teamA?.seed ? String(m.teamA.seed) : '');
    setEditSeedB(m.teamB?.seed ? String(m.teamB.seed) : '');
  };

  // 수동 대진선수 & 시드 저장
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

        {/* 예선전 / 본선 토너먼트 단계 전환 탭 */}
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
              📋 그룹별 예선전 ({qualifyingMatches.filter((q) => q.completed).length}/{qualifyingMatches.length})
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

        {/* 최종 우승자 배너 */}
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
      {/* 3-A. 그룹별 예선전 박스 (팀당 1게임 · ① 승자승 -> ② 득실 -> ③ 연장자) */}
      {/* ============================================================== */}
      {stage === 'QUALIFYING' && useGroupQualifying && (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-3xl p-4 shadow-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <h4 className="text-xs sm:text-sm font-black text-emerald-300 flex items-center gap-1.5">
                <span>📋</span> 그룹별 예선전 (팀당 1게임 · 본선 진출:{' '}
                {qualifyingAdvanceCount === 'ALL' ? '전체 진출' : `그룹별 ${qualifyingAdvanceCount}팀`})
              </h4>
              <p className="text-[10px] text-slate-400 mt-0.5">
                예선 순위 기준: ① 승자승 ➔ ② 득실(동률 시 다득점) ➔ ③ 연장자(만 나이) · 전체 예선 확정 시 본선으로 자동 전환됩니다.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {qualifyingMatches.map((qm) => {
              const [first] = rankQualifyingPair(qm);
              return (
                <div
                  key={qm.id}
                  className={`bg-slate-950 rounded-2xl border p-3.5 space-y-2.5 ${
                    qm.completed ? 'border-emerald-500/45' : 'border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-black">
                      예선 {qm.groupName}
                    </span>
                    <span className="text-[10px] text-slate-400 font-bold">
                      {qm.completed ? `✓ 확정 (1위: ${first.label})` : '예선 진행 중'}
                    </span>
                  </div>

                  {/* Team A */}
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-xs font-black text-white truncate">{qm.teamA.label}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleQualifyingScore(qm.id, 'A', -1)}
                          className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-black cursor-pointer"
                        >
                          -
                        </button>
                      )}
                      <span className="w-6 text-center font-mono text-base font-black text-amber-300">
                        {qm.scoreA}
                      </span>
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleQualifyingScore(qm.id, 'A', 1)}
                          className="w-7 h-7 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black cursor-pointer"
                        >
                          +
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Team B */}
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-900 border border-slate-800">
                    <span className="text-xs font-black text-white truncate">{qm.teamB.label}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleQualifyingScore(qm.id, 'B', -1)}
                          className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-black cursor-pointer"
                        >
                          -
                        </button>
                      )}
                      <span className="w-6 text-center font-mono text-base font-black text-emerald-300">
                        {qm.scoreB}
                      </span>
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleQualifyingScore(qm.id, 'B', 1)}
                          className="w-7 h-7 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black cursor-pointer"
                        >
                          +
                        </button>
                      )}
                    </div>
                  </div>

                  {isAdmin && !isLocked && (
                    <button
                      type="button"
                      onClick={() => handleConfirmQualifyingMatch(qm.id)}
                      className="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-black transition cursor-pointer"
                    >
                      {qm.completed ? '✓ 예선 결과 재확정' : '🏁 예선 경기 확정'}
                    </button>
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
