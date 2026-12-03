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
  isBye?: boolean;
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
  participants?: BracketParticipant[];
  isAdmin: boolean;
  isLocked?: boolean;
}

const BRACKET_STORAGE_PREFIX = 'sun_tennis_tournament_bracket_v1_';

function getRoundLabel(roundIndex: number, totalRounds: number): string {
  const remaining = totalRounds - roundIndex;
  if (remaining === 1) return '결승 (FINAL)';
  if (remaining === 2) return '4강 (준결승)';
  if (remaining === 3) return '8강';
  if (remaining === 4) return '16강';
  return `${roundIndex + 1}라운드`;
}

/**
 * 참여선수 목록으로 복식(2인 1팀) 또는 단식(1인 1팀) 팀 구성 후
 * 4/8/16강 표준 토너먼트 브래킷 생성 (상위 시드 상/하단 분산 배치)
 */
function buildInitialBracket(
  participants: BracketParticipant[],
  discipline: 'DOUBLES' | 'SINGLES'
): BracketMatch[] {
  const safePlayers = (participants || []).filter((p) => p && p.name);
  // 실력 가중치 기준 내림차순 정렬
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
        seed: idx < 4 ? idx + 1 : undefined,
      });
    });
  } else {
    // 복식: 최상위 + 최하위 페어링으로 실력 균등 2인 1팀 구성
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
        seed: pairIdx <= 4 ? pairIdx : undefined,
      });
    }
    if (pool.length === 1) {
      const lone = pool[0];
      pairIdx += 1;
      teams.push({
        id: `team-${lone.id}`,
        label: `${lone.name} / (파트너 대기)`,
        players: [lone],
      });
    }
  }

  // 기본 샘플 팀 (참여선수가 2팀 미만일 때 최소 4강 구조 생성)
  while (teams.length < 4) {
    const n = teams.length + 1;
    teams.push({
      id: `bye-${n}`,
      label: discipline === 'SINGLES' ? `대기 선수 ${n}` : `대기 팀 ${n}`,
      players: [],
      isBye: true,
    });
  }

  // 2의 거듭제곱 브래킷 크기 결정 (4, 8, 16)
  let bracketSize = 4;
  if (teams.length > 8) bracketSize = 16;
  else if (teams.length > 4) bracketSize = 8;

  // 빈 슬롯은 부전승(BYE) 처리
  const paddedTeams: BracketTeam[] = [...teams];
  while (paddedTeams.length < bracketSize) {
    paddedTeams.push({
      id: `bye-slot-${paddedTeams.length + 1}`,
      label: '부전승 (BYE)',
      players: [],
      isBye: true,
    });
  }

  // 시드 1번은 최상단(0), 시드 2번은 최하단(bracketSize - 1)에 배치
  const seededSlots: (BracketTeam | null)[] = new Array(bracketSize).fill(null);
  if (paddedTeams.length >= 2) {
    seededSlots[0] = paddedTeams[0];
    seededSlots[bracketSize - 1] = paddedTeams[1];
    let cursor = 1;
    for (let i = 2; i < paddedTeams.length; i++) {
      while (cursor < bracketSize && seededSlots[cursor] !== null) cursor++;
      if (cursor < bracketSize) seededSlots[cursor] = paddedTeams[i];
    }
  }

  const totalRounds = Math.log2(bracketSize);
  const matches: BracketMatch[] = [];

  for (let r = 0; r < totalRounds; r++) {
    const matchCount = bracketSize / Math.pow(2, r + 1);
    for (let m = 0; m < matchCount; m++) {
      const teamA = r === 0 ? seededSlots[m * 2] : null;
      const teamB = r === 0 ? seededSlots[m * 2 + 1] : null;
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

  return matches;
}

export default function TournamentBracketManager({
  tournamentId,
  tournamentName,
  matchDiscipline = 'DOUBLES',
  participants = [],
  isAdmin,
  isLocked = false,
}: TournamentBracketManagerProps) {
  const storageKey = `${BRACKET_STORAGE_PREFIX}${tournamentId || 'default'}`;

  const [discipline, setDiscipline] = useState<'DOUBLES' | 'SINGLES'>(matchDiscipline);
  const [matches, setMatches] = useState<BracketMatch[]>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return buildInitialBracket(participants, matchDiscipline);
  });

  // 모바일 가독성을 위해 최상단 [전체 대진표 보기] 토글은 기본 접힘(false)
  const [showFullBracket, setShowFullBracket] = useState<boolean>(false);
  const [selectedRoundFilter, setSelectedRoundFilter] = useState<number | 'all'>('all');
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [editTeamALabel, setEditTeamALabel] = useState<string>('');
  const [editTeamBLabel, setEditTeamBLabel] = useState<string>('');
  const [editSeedA, setEditSeedA] = useState<string>('');
  const [editSeedB, setEditSeedB] = useState<string>('');

  useEffect(() => {
    setDiscipline(matchDiscipline);
  }, [matchDiscipline]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(matches));
    } catch {}
  }, [matches, storageKey]);

  const totalRounds = useMemo(() => {
    if (matches.length === 0) return 2;
    return Math.max(...matches.map((m) => m.roundIndex)) + 1;
  }, [matches]);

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

  // 실력균등 자동 대진표 재생성
  const handleAutoRebuild = (nextDiscipline?: 'DOUBLES' | 'SINGLES') => {
    if (!ensureAdminEditable()) return;
    const targetDisc = nextDiscipline || discipline;
    if (
      !window.confirm(
        `참여선수(${participants.length}명) 기준으로 [${
          targetDisc === 'SINGLES' ? '단식(1vs1)' : '복식(2vs2)'
        }] 실력균등 토너먼트 대진표를 새로 구성하시겠습니까?`
      )
    ) {
      return;
    }
    setDiscipline(targetDisc);
    setMatches(buildInitialBracket(participants, targetDisc));
    setEditingMatchId(null);
  };

  // 스코어 조절 (- / +)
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

  // 경기 확정 및 승자 다음 라운드 자동 진출
  const handleConfirmMatchWinner = (match: BracketMatch, forcedSide?: 'A' | 'B') => {
    if (!ensureAdminEditable()) return;
    if (!match.teamA || !match.teamB) {
      alert('양 팀 선수가 모두 배정된 후 경기를 확정할 수 있습니다.');
      return;
    }
    let winnerSide: 'A' | 'B' | null = forcedSide || null;
    if (!winnerSide) {
      if (match.scoreA > match.scoreB) winnerSide = 'A';
      else if (match.scoreB > match.scoreA) winnerSide = 'B';
      else {
        alert('동점 상태입니다. 점수를 입력하거나 승리 팀을 선택해 주세요.');
        return;
      }
    }

    const winnerTeam = winnerSide === 'A' ? match.teamA : match.teamB;

    setMatches((prev) => {
      const next = prev.map((m) =>
        m.id === match.id ? { ...m, completed: true, winnerSide } : m
      );

      // 다음 라운드가 존재하면 승자를 자동 진출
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
              }
            : null,
          teamB: editTeamBLabel.trim()
            ? {
                id: m.teamB?.id || `manual-b-${Date.now()}`,
                label: editTeamBLabel.trim(),
                players: m.teamB?.players || [],
                seed: seedBNum,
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
      {/* 1. 최상단 헤더 & [전체 대진표 보기] 선택형 토글 */}
      {/* ============================================================== */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950/70 to-slate-900 border border-indigo-500/40 rounded-3xl p-4 shadow-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-lg bg-amber-400 text-slate-950 text-[11px] font-black whitespace-nowrap">
                🏆 토너먼트
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 text-[11px] font-bold whitespace-nowrap">
                {discipline === 'SINGLES' ? '단식 (1인 vs 1인)' : '복식 (2인 1팀 vs 2인 1팀)'}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-black text-white mt-1.5">
              {tournamentName || '토너먼트 대진표'}
            </h3>
          </div>

          {/* 최상단 핵심 버튼: [전체 대진표 보기] */}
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

        {/* 관리자 전용 컨트롤 바 (종목 전환 & 자동 대진표 재구성) */}
        {isAdmin && !isLocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleAutoRebuild('DOUBLES')}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer whitespace-nowrap ${
                  discipline === 'DOUBLES'
                    ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-black'
                    : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
              >
                복식(2vs2) 자동 편성
              </button>
              <button
                type="button"
                onClick={() => handleAutoRebuild('SINGLES')}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer whitespace-nowrap ${
                  discipline === 'SINGLES'
                    ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-black'
                    : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                }`}
              >
                단식(1vs1) 자동 편성
              </button>
            </div>
            <span className="text-[10px] text-slate-400">
              * 경기 확정 시 승자가 다음 라운드로 자동 진출합니다.
            </span>
          </div>
        )}
      </div>

      {/* ============================================================== */}
      {/* 2. [전체 대진표 보기] 펼침 시: 가로 스크롤 토너먼트 브래킷 트리 */}
      {/* ============================================================== */}
      {showFullBracket && (
        <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-4 shadow-2xl space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
              <span>🌳</span> 전체 토너먼트 대진표 진행현황 (브래킷)
            </span>
            <span className="text-[10px] text-slate-400">좌우로 스크롤하여 전체 흐름 확인</span>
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
                          className={`bg-slate-950 rounded-xl border p-2.5 space-y-1.5 relative ${
                            m.completed
                              ? 'border-emerald-500/50'
                              : 'border-slate-800'
                          }`}
                        >
                          {/* Team A Row */}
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

                          {/* Team B Row */}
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
      {/* 3. 라운드별 경기 스코어 입력 · 선수 구성 · 승자 진출 카드 */}
      {/* ============================================================== */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 shadow-xl space-y-3">
        {/* 라운드 필터 탭 */}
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

        {/* 라운드별 경기 리스트 */}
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
                            m.completed
                              ? 'border-emerald-500/40'
                              : 'border-slate-800'
                          }`}
                        >
                          {/* 카드 헤더 */}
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

                          {/* 수동 선수/시드 편집 폼 (관리자 전용) */}
                          {isEditing && isAdmin && !isLocked ? (
                            <div className="bg-slate-900 border border-amber-500/30 rounded-xl p-2.5 space-y-2 text-xs">
                              <div className="grid grid-cols-12 gap-1.5">
                                <input
                                  type="text"
                                  value={editTeamALabel}
                                  onChange={(e) => setEditTeamALabel(e.target.value)}
                                  placeholder={discipline === 'SINGLES' ? '팀 A 선수명' : '팀 A (예: 홍길동 / 이순신)'}
                                  className="col-span-9 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={16}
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
                                  placeholder={discipline === 'SINGLES' ? '팀 B 선수명' : '팀 B (예: 김철수 / 박영희)'}
                                  className="col-span-9 px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-white"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={16}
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
                            /* 매치 스코어 & 팀 표시 */
                            <div className="space-y-2">
                              {/* TEAM A */}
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

                              {/* TEAM B */}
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

                              {/* 관리자 전용: 경기 확정 & 승자 다음 라운드 진출 버튼 */}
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
    </div>
  );
}
