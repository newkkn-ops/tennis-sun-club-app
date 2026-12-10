'use client';
import React, { useState, useEffect, useMemo } from 'react';
import {
  BRACKET_STORAGE_PREFIX,
  TOURNAMENT_BRACKET_SYNC_EVENT,
  QualifyingGroupBox,
  BracketMatch,
  BracketParticipant,
  getRoundLabel,
  applyTournamentMatchResultToStorage,
  TournamentMatchSyncRef,
} from './TournamentBracketManager';
import {
  clampTennisScoreAdjust,
  isValidTennisCompletedScore,
  isTiebreakDeuce,
  getTennisScoreValidationMessage,
} from '../lib/tennisScore';

interface TournamentCourtBoardProps {
  tournamentId: string;
  tournamentName: string;
  initialCourtCount: number;
  qualifyingAdvanceCount?: number | 'ALL';
  participants?: BracketParticipant[];
  isAdmin: boolean;
  isLocked?: boolean;
  onNavigateToTournamentTab?: () => void;
}

interface ReadyTournamentMatchItem {
  key: string;
  ref: TournamentMatchSyncRef;
  stageLabel: string; // e.g. '예선리그 · 1조 · 경기 1' or '본선 토너먼트 · 8강 · 경기 1'
  teamALabel: string;
  teamBLabel: string;
  scoreA: number;
  scoreB: number;
  completed: boolean;
  winnerSide?: 'A' | 'B' | null;
}

const COURT_ASSIGN_PREFIX = 'sun_tennis_tournament_court_assign_v1_';

export default function TournamentCourtBoard({
  tournamentId,
  tournamentName,
  initialCourtCount,
  qualifyingAdvanceCount = 2,
  isAdmin,
  isLocked = false,
  onNavigateToTournamentTab,
}: TournamentCourtBoardProps) {
  const bracketStorageKey = `${BRACKET_STORAGE_PREFIX}${tournamentId || 'default'}`;
  const assignStorageKey = `${COURT_ASSIGN_PREFIX}${tournamentId || 'default'}`;

  const [courtCount, setCourtCount] = useState<number>(Math.max(1, initialCourtCount || 2));
  const [stage, setStage] = useState<'QUALIFYING' | 'MAIN'>('QUALIFYING');
  const [qualifyingGroups, setQualifyingGroups] = useState<QualifyingGroupBox[]>([]);
  const [matches, setMatches] = useState<BracketMatch[]>([]);
  const [notice, setNotice] = useState<string>('');

  // 대회 생성/변경 시 지정된 코트 수(initialCourtCount)를 즉시 동기화
  useEffect(() => {
    setCourtCount(Math.max(1, initialCourtCount || 2));
  }, [tournamentId, initialCourtCount]);

  // courtNumber -> assigned match key ('Q:groupId:matchId' | 'M:matchId')
  const [courtAssignments, setCourtAssignments] = useState<Record<number, string>>(() => {
    try {
      const raw = localStorage.getItem(assignStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });
  // 빈 코트/완료 코트에서 관리자가 수동으로 고른 다음 경기 선택 임시 상태
  const [pendingSelections, setPendingSelections] = useState<Record<number, string>>({});
  // 코트 이동 모달 상태 (관리자 전용 · 빈 코트 선택 -> 이동 전 확인 알림 -> 이동 확정)
  const [moveCourtTarget, setMoveCourtTarget] = useState<{
    fromCourtNum: number;
    item: ReadyTournamentMatchItem;
    selectedToCourtNum?: number | null;
  } | null>(null);

  const handleMoveMatchToCourt = (
    fromCourtNum: number,
    toCourtNum: number,
    item: ReadyTournamentMatchItem
  ) => {
    if (!ensureAdminEditable()) return;
    if (fromCourtNum === toCourtNum) return;
    setCourtAssignments((prev) => {
      // 대상 코트가 이미 사용 중이면 이동 차단
      if (prev[toCourtNum] && matchByKey.has(prev[toCourtNum])) return prev;
      const next = { ...prev };
      delete next[fromCourtNum];
      next[toCourtNum] = item.key;
      return next;
    });
    setNotice(
      `🔄 [${item.stageLabel}] 경기가 ${fromCourtNum}번 코트 ➔ ${toCourtNum}번 코트로 이동되었습니다. (점수 ${item.scoreA}:${item.scoreB} 유지)`
    );
    window.dispatchEvent(
      new CustomEvent(TOURNAMENT_BRACKET_SYNC_EVENT, {
        detail: { tournamentId, source: 'courts' },
      })
    );
    setMoveCourtTarget(null);
  };
  // 코트별 담당 조/리그 필터 (courtNumber -> 'ALL' | 'MAIN' | groupId)
  const groupFilterStorageKey = `sun_tennis_tour_court_groups_v1_${tournamentId || 'default'}`;
  // 경기종료 실수 방지 확인 모달 상태
  const [pendingFinishTarget, setPendingFinishTarget] = useState<{
    courtNum: number;
    item: ReadyTournamentMatchItem;
  } | null>(null);

  useEffect(() => {
    if (!pendingFinishTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPendingFinishTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingFinishTarget]);
  const [courtGroupFilter, setCourtGroupFilter] = useState<Record<number, string>>(() => {
    try {
      const raw = localStorage.getItem(groupFilterStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });

  useEffect(() => {
    try {
      localStorage.setItem(groupFilterStorageKey, JSON.stringify(courtGroupFilter));
    } catch {}
  }, [courtGroupFilter, groupFilterStorageKey]);

  // 팀 라벨에서 개별 선수/팀명 토큰 추출 (동시 출전 충돌 검사용)
  const extractPlayerTokens = (label: string): string[] => {
    return (label || '')
      .split(/[/,·]+/)
      .map((s) => s.replace(/\(.*?\)/g, '').trim())
      .filter((s) => s.length > 0 && s !== 'BYE' && s !== '대기');
  };

  // 특정 코트의 기본 담당 조/리그 반환 (수동 지정 없으면 1:1 / 라운드-로빈 매핑)
  const getPreferredGroupForCourt = (courtNum: number): string => {
    if (courtGroupFilter[courtNum]) return courtGroupFilter[courtNum];
    if (stage === 'QUALIFYING' && qualifyingGroups.length > 0) {
      const idx = (courtNum - 1) % qualifyingGroups.length;
      return qualifyingGroups[idx]?.groupId || 'ALL';
    }
    return 'ALL';
  };

  const loadBracketState = () => {
    try {
      const raw = localStorage.getItem(bracketStorageKey);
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

  useEffect(() => {
    loadBracketState();
    const handleSync = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.tournamentId && detail.tournamentId !== tournamentId) return;
      loadBracketState();
    };
    window.addEventListener(TOURNAMENT_BRACKET_SYNC_EVENT, handleSync);
    return () => window.removeEventListener(TOURNAMENT_BRACKET_SYNC_EVENT, handleSync);
  }, [bracketStorageKey, tournamentId]);

  useEffect(() => {
    try {
      localStorage.setItem(assignStorageKey, JSON.stringify(courtAssignments));
    } catch {}
  }, [courtAssignments, assignStorageKey]);

  const totalRounds = useMemo(() => {
    if (matches.length === 0) return 2;
    return Math.max(...matches.map((m) => m.roundIndex)) + 1;
  }, [matches]);

  // 전체 예선 + 본선 중 양 팀이 확정된 경기 목록
  const allReadyMatches = useMemo<ReadyTournamentMatchItem[]>(() => {
    const list: ReadyTournamentMatchItem[] = [];

    // 1) 예선리그 매치
    qualifyingGroups.forEach((g) => {
      const teamMap = new Map(g.teams.map((t) => [t.id, t]));
      g.matches.forEach((m) => {
        const tA = teamMap.get(m.teamAId);
        const tB = teamMap.get(m.teamBId);
        if (!tA || !tB) return;
        list.push({
          key: `Q:${g.groupId}:${m.id}`,
          ref: { stage: 'QUALIFYING', groupId: g.groupId, matchId: m.id },
          stageLabel: `${g.groupName} · 경기 ${m.matchNumber}`,
          teamALabel: tA.label,
          teamBLabel: tB.label,
          scoreA: m.scoreA,
          scoreB: m.scoreB,
          completed: m.completed,
        });
      });
    });

    // 2) 본선 토너먼트 매치 (양 팀이 모두 배정되고 BYE가 아닌 경기)
    matches
      .slice()
      .sort((a, b) => a.roundIndex - b.roundIndex || a.matchIndex - b.matchIndex)
      .forEach((m) => {
        if (!m.teamA || !m.teamB) return;
        if (m.teamA.isBye || m.teamB.isBye) return;
        if (m.teamA.isPendingQualifying || m.teamB.isPendingQualifying) return;
        const roundName = getRoundLabel(m.roundIndex, totalRounds);
        const isFinalRound = roundName.includes('결승') && !roundName.includes('준결승');
        list.push({
          key: `M:${m.id}`,
          ref: { stage: 'MAIN', matchId: m.id },
          stageLabel: isFinalRound ? roundName : `${roundName} · 경기 ${m.matchIndex + 1}`,
          teamALabel: m.teamA.label,
          teamBLabel: m.teamB.label,
          scoreA: m.scoreA,
          scoreB: m.scoreB,
          completed: m.completed,
          winnerSide: m.winnerSide,
        });
      });

    return list;
  }, [qualifyingGroups, matches, totalRounds]);

  const matchByKey = useMemo(() => {
    const map = new Map<string, ReadyTournamentMatchItem>();
    allReadyMatches.forEach((item) => map.set(item.key, item));
    return map;
  }, [allReadyMatches]);

  // 현재 활성 코트(1~courtCount)에 배정되지 않은 미완료 대기 경기 목록 (현재 stage 우선)
  const waitingMatches = useMemo(() => {
    const assignedKeys = new Set<string>();
    for (let c = 1; c <= courtCount; c++) {
      if (courtAssignments[c]) assignedKeys.add(courtAssignments[c]);
    }
    return allReadyMatches
      .filter((item) => !item.completed && !assignedKeys.has(item.key))
      .sort((a, b) => {
        const aPref = a.ref.stage === stage ? 0 : 1;
        const bPref = b.ref.stage === stage ? 0 : 1;
        return aPref - bPref;
      });
  }, [allReadyMatches, courtAssignments, courtCount, stage]);

  // 특정 코트에 배정할 최적의 다음 경기 탐색
  // 1순위: 담당 조 예선(선수 충돌 없음) -> 2순위: 타 조 예선 잔여 경기(선수 충돌 없음) -> 3순위: 본선 경기(선수 충돌 없음)
  const pickBestNextMatch = (
    courtNum: number,
    usedKeys: Set<string>,
    busyPlayers: Set<string>,
    excludeKey?: string,
    overrideReadyList?: ReadyTournamentMatchItem[]
  ): ReadyTournamentMatchItem | undefined => {
    const sourceList = overrideReadyList || allReadyMatches;
    const preferred = getPreferredGroupForCourt(courtNum);
    const candidates = sourceList
      .filter((item) => !item.completed && !usedKeys.has(item.key) && item.key !== excludeKey)
      .sort((a, b) => {
        // 예선 잔여 경기 우선 소화
        const aQual = a.ref.stage === 'QUALIFYING' ? 0 : 1;
        const bQual = b.ref.stage === 'QUALIFYING' ? 0 : 1;
        if (aQual !== bQual) return aQual - bQual;
        return (a.ref.stage === stage ? 0 : 1) - (b.ref.stage === stage ? 0 : 1);
      });

    const hasConflict = (m: ReadyTournamentMatchItem) => {
      const tokens = [...extractPlayerTokens(m.teamALabel), ...extractPlayerTokens(m.teamBLabel)];
      return tokens.some((t) => busyPlayers.has(t));
    };

    const matchesPreferred = (m: ReadyTournamentMatchItem) => {
      if (preferred === 'ALL') return true;
      if (preferred === 'MAIN') return m.ref.stage === 'MAIN';
      return m.ref.stage === 'QUALIFYING' && m.ref.groupId === preferred;
    };

    // 1순위: 담당 조(또는 본선) 경기 중 현재 다른 코트 출전 선수와 충돌이 없는 경기
    const preferredNoConflict = candidates.find((m) => matchesPreferred(m) && !hasConflict(m));
    if (preferredNoConflict) return preferredNoConflict;

    // 2순위: 타 조에 남은 미진행 예선 잔여 경기 중 선수 충돌이 없는 경기 자동 인계
    const otherQualNoConflict = candidates.find(
      (m) => m.ref.stage === 'QUALIFYING' && !hasConflict(m)
    );
    if (otherQualNoConflict) return otherQualNoConflict;

    // 3순위: 본선 토너먼트 대기 경기 중 선수 충돌이 없는 경기 자동 인계
    const anyNoConflict = candidates.find((m) => !hasConflict(m));
    if (anyNoConflict) return anyNoConflict;

    // 모든 잔여 경기가 다른 코트 진행 중 선수와 겹칠 때는 중복 투입 방지를 위해 자동 배정 보류
    return undefined;
  };

  // 빈 코트에 그룹(조) 중복 방지 + 선수 충돌 방지 자동 배정
  useEffect(() => {
    if (allReadyMatches.length === 0) return;
    setCourtAssignments((prev) => {
      const next: Record<number, string> = {};
      let changed = false;
      const used = new Set<string>();
      const busyPlayers = new Set<string>();

      // 1) 현재 활성 코트(1~courtCount) 범위 내 유효하고 중복 없는 배정만 유지
      for (let c = 1; c <= courtCount; c++) {
        const key = prev[c];
        if (key && matchByKey.has(key) && !used.has(key)) {
          next[c] = key;
          used.add(key);
          const item = matchByKey.get(key);
          if (item && !item.completed) {
            extractPlayerTokens(item.teamALabel).forEach((t) => busyPlayers.add(t));
            extractPlayerTokens(item.teamBLabel).forEach((t) => busyPlayers.add(t));
          }
        } else if (key) {
          changed = true;
        }
      }
      if (Object.keys(prev).some((k) => Number(k) > courtCount)) {
        changed = true;
      }

      // 2) 빈 코트에 담당 조 우선 + 타 조 폴백 + 선수 충돌 검사로 1경기씩 자동 배정
      for (let c = 1; c <= courtCount; c++) {
        if (!next[c]) {
          const picked = pickBestNextMatch(c, used, busyPlayers);
          if (picked) {
            next[c] = picked.key;
            used.add(picked.key);
            extractPlayerTokens(picked.teamALabel).forEach((t) => busyPlayers.add(t));
            extractPlayerTokens(picked.teamBLabel).forEach((t) => busyPlayers.add(t));
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [allReadyMatches.length, courtCount, stage, qualifyingGroups.length]);

  const ensureAdminEditable = (): boolean => {
    if (!isAdmin) {
      alert('관리자 모드에서만 수정할 수 있습니다.');
      return false;
    }
    if (isLocked) {
      alert('🔒 종료된 대회입니다. 스코어 및 코트 배정을 수정할 수 없습니다.');
      return false;
    }
    return true;
  };

  const handleAdjustScore = (item: ReadyTournamentMatchItem, side: 'A' | 'B', delta: number) => {
    if (!ensureAdminEditable()) return;
    const { scoreA: nextA, scoreB: nextB } = clampTennisScoreAdjust(item.scoreA, item.scoreB, side, delta);
    const nextCompleted = item.completed && isValidTennisCompletedScore(nextA, nextB);
    const res = applyTournamentMatchResultToStorage(
      tournamentId,
      item.ref,
      nextA,
      nextB,
      nextCompleted,
      qualifyingAdvanceCount
    );
    if (res) {
      setStage(res.stage);
      setQualifyingGroups(res.qualifyingGroups);
      setMatches(res.matches);
    }
  };

  const handleFinishMatch = (courtNum: number, item: ReadyTournamentMatchItem) => {
    if (!ensureAdminEditable()) return;
    const validationMsg = getTennisScoreValidationMessage(item.scoreA, item.scoreB);
    if (validationMsg) {
      alert(validationMsg);
      return;
    }
    const res = applyTournamentMatchResultToStorage(
      tournamentId,
      item.ref,
      item.scoreA,
      item.scoreB,
      true,
      qualifyingAdvanceCount
    );
    if (!res) return;
    setStage(res.stage);
    setQualifyingGroups(res.qualifyingGroups);
    setMatches(res.matches);

    // 최신 저장 결과(res.qualifyingGroups, res.matches) 기준으로 즉시 잔여 경기 목록 재구성
    const freshReadyList: ReadyTournamentMatchItem[] = [];
    const freshTotalRounds =
      res.matches.length > 0 ? Math.max(...res.matches.map((m) => m.roundIndex)) + 1 : 2;

    res.qualifyingGroups.forEach((g) => {
      const teamMap = new Map(g.teams.map((t) => [t.id, t]));
      g.matches.forEach((m) => {
        const tA = teamMap.get(m.teamAId);
        const tB = teamMap.get(m.teamBId);
        if (!tA || !tB) return;
        freshReadyList.push({
          key: `Q:${g.groupId}:${m.id}`,
          ref: { stage: 'QUALIFYING', groupId: g.groupId, matchId: m.id },
          stageLabel: `예선리그 · ${g.groupName} · 경기 ${m.matchNumber}`,
          teamALabel: tA.label,
          teamBLabel: tB.label,
          scoreA: m.scoreA,
          scoreB: m.scoreB,
          completed: m.completed,
        });
      });
    });

    res.matches
      .slice()
      .sort((a, b) => a.roundIndex - b.roundIndex || a.matchIndex - b.matchIndex)
      .forEach((m) => {
        if (!m.teamA || !m.teamB || m.teamA.isBye || m.teamB.isBye || m.teamA.isPendingQualifying || m.teamB.isPendingQualifying) return;
        const roundName = getRoundLabel(m.roundIndex, freshTotalRounds);
        const isFinalRound = m.roundIndex === freshTotalRounds - 1;
        freshReadyList.push({
          key: `M:${m.id}`,
          ref: { stage: 'MAIN', matchId: m.id },
          stageLabel: isFinalRound ? roundName : `${roundName} · 경기 ${m.matchIndex + 1}`,
          teamALabel: m.teamA.label,
          teamBLabel: m.teamB.label,
          scoreA: m.scoreA,
          scoreB: m.scoreB,
          completed: m.completed,
          winnerSide: m.winnerSide,
        });
      });

    const freshMap = new Map(freshReadyList.map((entry) => [entry.key, entry]));

    // 다음 대기 경기를 해당 코트에 자동 인계·배정 (담당 조 예선 -> 타 조 잔여 예선 -> 본선 + 선수 충돌 방지)
    let autoAssignedLabel = '';
    setCourtAssignments((prev) => {
      const next = { ...prev };
      const used = new Set<string>();
      const busyPlayers = new Set<string>();
      for (let c = 1; c <= courtCount; c++) {
        if (c !== courtNum && next[c]) {
          used.add(next[c]);
          const otherItem = freshMap.get(next[c]) || matchByKey.get(next[c]);
          if (otherItem && !otherItem.completed) {
            extractPlayerTokens(otherItem.teamALabel).forEach((t) => busyPlayers.add(t));
            extractPlayerTokens(otherItem.teamBLabel).forEach((t) => busyPlayers.add(t));
          }
        }
      }
      const nextWaiting = pickBestNextMatch(courtNum, used, busyPlayers, item.key, freshReadyList);
      if (nextWaiting) {
        next[courtNum] = nextWaiting.key;
        autoAssignedLabel = nextWaiting.stageLabel;
      } else {
        delete next[courtNum];
      }
      return next;
    });

    if (res.advancedToMain) {
      setNotice(
        `🎉 모든 예선리그 경기가 종료되어 본선 토너먼트가 자동 확정되었습니다!${
          autoAssignedLabel ? ` (${courtNum}번 코트에 [${autoAssignedLabel}] 자동 배정)` : ''
        }`
      );
    } else if (item.ref.stage === 'MAIN' && res.winnerLabel) {
      setNotice(
        `🏆 [${item.stageLabel}] 종료! 승자 '${res.winnerLabel}' 팀이 다음 라운드에 자동 진출했습니다.${
          autoAssignedLabel ? ` ➔ ${courtNum}번 코트 [${autoAssignedLabel}] 자동 배정` : ''
        }`
      );
    } else {
      setNotice(
        `✅ [${item.stageLabel}] 결과 반영 완료!${
          autoAssignedLabel
            ? ` ➔ 잔여 경기 [${autoAssignedLabel}]가 ${courtNum}번 코트로 자동 인계·배정되었습니다.`
            : ''
        }`
      );
    }
  };

  const handleAssignMatchToCourt = (courtNum: number, matchKey: string) => {
    if (!ensureAdminEditable()) return;
    setCourtAssignments((prev) => {
      const next = { ...prev };
      if (!matchKey) {
        delete next[courtNum];
      } else {
        // 다른 코트에 동일 경기가 이미 배정되어 있으면 중복 방지를 위해 기존 코트에서 해제
        Object.keys(next).forEach((k) => {
          const c = Number(k);
          if (c !== courtNum && next[c] === matchKey) {
            delete next[c];
          }
        });
        next[courtNum] = matchKey;
      }
      return next;
    });
  };

  const courtNumbers = Array.from({ length: courtCount }, (_, i) => i + 1);

  return (
    <div className="space-y-3.5">
      {/* 한 줄 얇은 토너먼트 코트 운영 요약 배지 바 */}
      {(() => {
        const playingItems = courtNumbers
          .map((n) => (courtAssignments[n] ? matchByKey.get(courtAssignments[n]) : undefined))
          .filter((it): it is ReadyTournamentMatchItem => Boolean(it && !it.completed));
        const playingCnt = playingItems.length;
        const waitingCourtCnt = Math.max(0, courtNumbers.length - playingCnt);

        const qualLabels: string[] = [];
        const mainLabels: string[] = [];
        playingItems.forEach((it) => {
          const baseLabel = (it.stageLabel || '').split(' · ')[0].trim();
          if (it.ref.stage === 'QUALIFYING') {
            if (baseLabel && !qualLabels.includes(baseLabel)) qualLabels.push(baseLabel);
          } else {
            const shortRound = baseLabel.replace(/\s*\(.*?\)\s*/g, '').trim() || baseLabel;
            if (shortRound && !mainLabels.includes(shortRound)) mainLabels.push(shortRound);
          }
        });

        let activeSummaryText = stage === 'QUALIFYING' ? '예선 대기중' : '본선 대기중';
        if (qualLabels.length > 0 && mainLabels.length === 0) {
          activeSummaryText = `${qualLabels.join('·')} 예선 진행중`;
        } else if (mainLabels.length > 0 && qualLabels.length === 0) {
          activeSummaryText = `${mainLabels.join('·')} 진행중`;
        } else if (qualLabels.length > 0 && mainLabels.length > 0) {
          activeSummaryText = `${[...qualLabels, ...mainLabels].join('·')} 진행중`;
        }

        return (
          <div className="space-y-2">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                <span className="font-black text-amber-300">🏟️ {courtCount}코트</span>
                <span className="text-slate-600">·</span>
                <span className="font-bold text-emerald-400">진행 {playingCnt}</span>
                <span className="text-slate-600">/</span>
                <span className="font-bold text-slate-300">대기 {waitingCourtCnt}</span>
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

            {allReadyMatches.length === 0 && (
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5 text-center text-xs text-slate-400">
                생성된 대진이 없습니다.
              </div>
            )}
          </div>
        );
      })()}

      {/* 코트별 토너먼트 와이드 가로형 스코어 카드 (1열 전체 너비) */}
      <div className="flex flex-col gap-2.5">
        {courtNumbers.map((courtNum) => {
          const assignedKey = courtAssignments[courtNum];
          const item = assignedKey ? matchByKey.get(assignedKey) : undefined;
          const statusText = !item ? '대기' : item.completed ? '완료' : '진행중';

          return (
            <div
              key={courtNum}
              className="w-full bg-slate-900/90 border border-slate-800 rounded-2xl p-3 sm:p-3.5 shadow-xl space-y-2.5 overflow-hidden"
            >
              {/* 코트 헤더 2단 분리: 1행(코트 번호 단독) + 2행(단계·상태 배지 & 경기종료·해제 버튼) */}
              <div className="space-y-2 border-b border-slate-800 pb-2.5 min-w-0">
                {/* 1행: N번 코트 배지 + 담당 조/리그 선택 셀렉트 */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="h-7 px-2.5 rounded-lg text-xs font-black bg-amber-400 text-slate-950 whitespace-nowrap shrink-0 inline-flex items-center">
                    {courtNum}번 코트
                  </span>
                  {(() => {
                    const currentGroupVal = getPreferredGroupForCourt(courtNum);
                    const currentGroupObj = qualifyingGroups.find((g) => g.groupId === currentGroupVal);
                    const currentGroupLabel =
                      currentGroupVal === 'ALL'
                        ? '전체 조/본선'
                        : currentGroupVal === 'MAIN'
                        ? '본선 토너먼트'
                        : currentGroupObj?.groupName || currentGroupVal;

                    return isAdmin && !isLocked ? (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap shrink-0">
                          담당 조:
                        </span>
                        <select
                          value={currentGroupVal}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setCourtGroupFilter((prev) => ({ ...prev, [courtNum]: nextVal }));
                            setPendingSelections((prev) => ({ ...prev, [courtNum]: '' }));
                          }}
                          className="h-7 px-2 rounded-lg bg-slate-950 border border-slate-700 text-[11px] font-bold text-amber-300 focus:outline-none focus:border-amber-400 cursor-pointer"
                          title="이 코트에서 우선 진행할 담당 조 또는 본선을 선택합니다"
                        >
                          <option value="ALL">전체 조/본선</option>
                          {qualifyingGroups.map((g) => (
                            <option key={g.groupId} value={g.groupId}>
                              {g.groupName} 우선
                            </option>
                          ))}
                          <option value="MAIN">본선 토너먼트</option>
                        </select>
                      </div>
                    ) : (
                      <span className="text-[11px] font-bold text-slate-400 whitespace-nowrap shrink-0">
                        담당: {currentGroupLabel}
                      </span>
                    );
                  })()}
                </div>

                {/* 2행: 단계/매치 + 상태 배지 (좌) / 경기종료 + 닫기 ✕ (우) */}
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    {item && (
                      <span className="h-7 px-2.5 rounded-lg text-xs font-bold text-amber-300 bg-amber-400/10 border border-amber-400/25 whitespace-nowrap shrink-0 inline-flex items-center">
                        {item.stageLabel}
                      </span>
                    )}
                    <span
                      className={`h-7 px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center ${
                        statusText === '진행중'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : statusText === '완료'
                          ? 'bg-slate-800 text-slate-300 border border-slate-700'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {statusText}
                    </span>
                    {item?.completed && item.winnerSide && (
                      <span className="text-[11px] font-black text-emerald-300 whitespace-nowrap shrink-0">
                        🏆 승자: {item.winnerSide === 'A' ? item.teamALabel : item.teamBLabel}
                      </span>
                    )}
                  </div>

                  {isAdmin && !isLocked && item && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!item.completed && (
                        <button
                          type="button"
                          onClick={() => setMoveCourtTarget({ fromCourtNum: courtNum, item })}
                          className="h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-amber-400 hover:text-slate-950 text-amber-300 border border-amber-500/40 font-bold text-xs whitespace-nowrap shrink-0 cursor-pointer active:scale-95 transition inline-flex items-center gap-1"
                          title="이 경기를 비어 있는 다른 코트로 이동합니다 (점수·상태 유지)"
                        >
                          <span>🔄</span>
                          <span>코트 이동</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const msg = getTennisScoreValidationMessage(item.scoreA, item.scoreB);
                          if (msg) {
                            alert(msg);
                            return;
                          }
                          setPendingFinishTarget({ courtNum, item });
                        }}
                        className={`h-7 px-3 rounded-lg font-black text-xs whitespace-nowrap shrink-0 transition shadow-sm ${
                          isValidTennisCompletedScore(item.scoreA, item.scoreB)
                            ? 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 cursor-pointer active:scale-95'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer'
                        }`}
                      >
                        {item.completed ? '결과 재확정' : isTiebreakDeuce(item.scoreA, item.scoreB) ? '타이브레이크' : '경기종료'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {item ? (
                <div className="bg-slate-950/85 border border-slate-800/90 rounded-xl p-2 space-y-1.5">
                  {/* 1단: 좌측 팀 이름 vs 우측 팀 이름 (슬림 높이 & 가로·세로 정렬) */}
                  <div className="grid grid-cols-2 gap-2 items-stretch min-w-0">
                    <div className="min-w-0 min-h-0 bg-slate-900/90 py-1.5 px-2.5 rounded-lg border border-amber-500/30 flex items-center justify-center text-center">
                      <span
                        className="block text-xs sm:text-sm font-bold text-slate-100 break-keep leading-snug line-clamp-2"
                        title={item.teamALabel}
                      >
                        {item.teamALabel}
                      </span>
                    </div>
                    <div className="min-w-0 min-h-0 bg-slate-900/90 py-1.5 px-2.5 rounded-lg border border-emerald-500/30 flex items-center justify-center text-center">
                      <span
                        className="block text-xs sm:text-sm font-bold text-slate-100 break-keep leading-snug line-clamp-2"
                        title={item.teamBLabel}
                      >
                        {item.teamBLabel}
                      </span>
                    </div>
                  </div>

                  {/* 2단: 좌측 점수 조작부 : 우측 점수 조작부 (위쪽 팀 컬럼과 수직선상 정렬) */}
                  <div className="flex items-center justify-between gap-2 py-1.5 px-2.5 bg-slate-900 rounded-lg border border-slate-700/80 shadow-inner">
                    {/* 좌측 팀 점수 그룹 */}
                    <div className="flex-1 flex items-center justify-center gap-1.5">
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleAdjustScore(item, 'A', -1)}
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-white text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer border border-slate-600 shrink-0 active:scale-95 transition"
                          title="좌측 팀 점수 1 감소"
                        >
                          -
                        </button>
                      )}
                      <span className="min-w-[1.75rem] text-center text-base sm:text-lg font-extrabold font-mono tabular-nums text-amber-300 select-none shrink-0">
                        {item.scoreA}
                      </span>
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleAdjustScore(item, 'A', 1)}
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer border border-amber-300 shrink-0 active:scale-95 transition"
                          title="좌측 팀 점수 1 증가"
                        >
                          +
                        </button>
                      )}
                    </div>

                    {/* 중앙 구분자 */}
                    <span className="text-base sm:text-lg font-black text-slate-400 px-0.5 shrink-0 select-none">
                      :
                    </span>

                    {/* 우측 팀 점수 그룹 */}
                    <div className="flex-1 flex items-center justify-center gap-1.5">
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleAdjustScore(item, 'B', -1)}
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-white text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer border border-slate-600 shrink-0 active:scale-95 transition"
                          title="우측 팀 점수 1 감소"
                        >
                          -
                        </button>
                      )}
                      <span className="min-w-[1.75rem] text-center text-base sm:text-lg font-extrabold font-mono tabular-nums text-emerald-300 select-none shrink-0">
                        {item.scoreB}
                      </span>
                      {isAdmin && !isLocked && (
                        <button
                          type="button"
                          onClick={() => handleAdjustScore(item, 'B', 1)}
                          className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm sm:text-base font-bold flex items-center justify-center cursor-pointer border border-emerald-300 shrink-0 active:scale-95 transition"
                          title="우측 팀 점수 1 증가"
                        >
                          +
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-slate-950/70 border border-dashed border-slate-800 rounded-xl p-2.5 text-center space-y-1.5">
                  <p className="text-xs text-slate-400 font-bold">
                    {waitingMatches.length === 0
                      ? stage === 'QUALIFYING'
                        ? '배정 가능한 대기 예선 경기 없음'
                        : '배정 가능한 대기 경기 없음'
                      : '현재 배정된 경기가 없습니다. 아래에서 다음 경기를 선택해 배정하세요.'}
                  </p>
                </div>
              )}

              {/* 관리자 전용: 빈 코트 / 완료 후 수동 경기 지정 드롭다운 + [경기 배정 및 시작] 버튼 */}
              {isAdmin && !isLocked && allReadyMatches.length > 0 && (() => {
                const busyMatchToCourt: Record<string, number> = {};
                for (let c = 1; c <= courtCount; c++) {
                  if (c !== courtNum && courtAssignments[c]) {
                    const mItem = matchByKey.get(courtAssignments[c]);
                    if (mItem && !mItem.completed) {
                      busyMatchToCourt[courtAssignments[c]] = c;
                    }
                  }
                }
                const preferredGroup = getPreferredGroupForCourt(courtNum);
                const isPreferredMatch = (m: ReadyTournamentMatchItem) => {
                  if (preferredGroup === 'ALL') return true;
                  if (preferredGroup === 'MAIN') return m.ref.stage === 'MAIN';
                  return m.ref.stage === 'QUALIFYING' && m.ref.groupId === preferredGroup;
                };
                const selectableMatches = allReadyMatches
                  .filter((m) => m.key === assignedKey || !m.completed)
                  .sort((a, b) => {
                    const aPref = isPreferredMatch(a) ? 0 : 1;
                    const bPref = isPreferredMatch(b) ? 0 : 1;
                    return aPref - bPref;
                  });
                const selectedPendingKey = pendingSelections[courtNum] || '';
                const isNeedsManualAssign = !item || item.completed;

                return (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 pt-0.5">
                    <select
                      value={isNeedsManualAssign ? selectedPendingKey : (assignedKey || '')}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (isNeedsManualAssign) {
                          setPendingSelections((prev) => ({ ...prev, [courtNum]: val }));
                        } else {
                          handleAssignMatchToCourt(courtNum, val);
                        }
                      }}
                      className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg py-1.5 px-2.5 text-xs font-bold text-slate-200 truncate focus:outline-none focus:border-amber-400"
                    >
                      <option value="">
                        {selectableMatches.length > 0
                          ? '-- 다음 진행할 예선/본선 경기 선택 (담당 조 우선 · 타 조 포함) --'
                          : '-- 배정 가능한 대기 경기 없음 --'}
                      </option>
                      {selectableMatches.map((m) => {
                        const busyCourt = busyMatchToCourt[m.key];
                        const isBusy = Boolean(busyCourt);
                        const isOtherGroup = preferredGroup !== 'ALL' && !isPreferredMatch(m);
                        return (
                          <option key={m.key} value={m.key} disabled={isBusy}>
                            {isBusy
                              ? `[${busyCourt}번 코트 진행중]`
                              : m.completed
                              ? '[완료]'
                              : isOtherGroup
                              ? '[타 조 대기]'
                              : '[담당 조 대기]'}{' '}
                            {m.stageLabel} ({m.teamALabel} vs {m.teamBLabel})
                          </option>
                        );
                      })}
                    </select>
                    {isNeedsManualAssign && (
                      <button
                        type="button"
                        disabled={!selectedPendingKey}
                        onClick={() => {
                          if (!selectedPendingKey) return;
                          handleAssignMatchToCourt(courtNum, selectedPendingKey);
                          setPendingSelections((prev) => ({ ...prev, [courtNum]: '' }));
                        }}
                        className={`h-8 px-3 rounded-lg text-xs font-black whitespace-nowrap shrink-0 transition ${
                          selectedPendingKey
                            ? 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 cursor-pointer shadow-sm active:scale-95'
                            : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-60'
                        }`}
                      >
                        경기 배정 및 시작
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>

      {/* 토너먼트 코트 경기종료 확인 모달 (실수 방지 안전장치) */}
      {pendingFinishTarget && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPendingFinishTarget(null)}
        >
          <div
            className="bg-slate-900 border border-emerald-500/40 w-full max-w-sm rounded-2xl p-4 sm:p-5 shadow-2xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 text-xs font-black whitespace-nowrap">
                  {pendingFinishTarget.courtNum}번 코트
                </span>
                <span className="px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-300 text-xs font-bold truncate">
                  {pendingFinishTarget.item.stageLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingFinishTarget(null)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-black cursor-pointer shrink-0"
                aria-label="닫기"
              >
                ✕
              </button>
            </div>

            <div className="space-y-1">
              <h3 className="text-sm font-black text-white">
                {pendingFinishTarget.item.completed
                  ? '경기 결과를 다시 확정할까요?'
                  : '경기를 종료하고 결과를 확정할까요?'}
              </h3>
              <p className="text-[11px] text-slate-400">
                확정 시 대진표에 즉시 반영되며 다음 대기 경기가 자동 인계됩니다.
              </p>
            </div>

            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
              <div className="flex-1 min-w-0 text-center">
                <p className="text-xs font-bold text-slate-100 truncate">
                  {pendingFinishTarget.item.teamALabel}
                </p>
                <p className="text-xl font-black text-amber-300 mt-0.5">{pendingFinishTarget.item.scoreA}</p>
              </div>
              <span className="text-xs font-black text-slate-500 shrink-0">VS</span>
              <div className="flex-1 min-w-0 text-center">
                <p className="text-xs font-bold text-slate-100 truncate">
                  {pendingFinishTarget.item.teamBLabel}
                </p>
                <p className="text-xl font-black text-emerald-300 mt-0.5">{pendingFinishTarget.item.scoreB}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setPendingFinishTarget(null)}
                className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer transition"
              >
                취소
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const { courtNum, item } = pendingFinishTarget;
                  setPendingFinishTarget(null);
                  handleFinishMatch(courtNum, item);
                }}
                className="py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-black cursor-pointer shadow-lg shadow-emerald-900/30 transition"
              >
                종료 확정
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 코트 이동 모달 (관리자 전용 · 빈 코트로 경기 및 점수 승계 이동) */}
      {moveCourtTarget && isAdmin && !isLocked && (() => {
        const emptyCourts = courtNumbers.filter(
          (c) => c !== moveCourtTarget.fromCourtNum && (!courtAssignments[c] || !matchByKey.has(courtAssignments[c]))
        );
        return (
          <div
            className="fixed inset-0 z-[130] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setMoveCourtTarget(null)}
          >
            <div
              className="w-full max-w-sm bg-slate-900 border border-amber-500/40 rounded-2xl p-4 shadow-2xl space-y-3 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div>
                  <h4 className="text-sm font-black text-amber-300">
                    🔄 경기 코트 이동 ({moveCourtTarget.fromCourtNum}번 코트 ➔ 빈 코트)
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                    {moveCourtTarget.item.stageLabel} · 현재 스코어 {moveCourtTarget.item.scoreA} : {moveCourtTarget.item.scoreB}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMoveCourtTarget(null)}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-black cursor-pointer flex items-center justify-center shrink-0"
                >
                  ✕
                </button>
              </div>

              {emptyCourts.length === 0 ? (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-center text-slate-400 font-bold">
                  이동 가능한 빈 코트가 없습니다.
                </div>
              ) : moveCourtTarget.selectedToCourtNum ? (
                /* 2단계: 이동 전 최종 확인 알림 */
                <div className="bg-slate-950 border border-emerald-500/40 rounded-xl p-3 space-y-2.5">
                  <div className="text-center space-y-1">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30 text-[10px] font-black">
                      이동 전 확인
                    </span>
                    <p className="text-sm font-black text-white">
                      {moveCourtTarget.fromCourtNum}번 코트 ➔{' '}
                      <span className="text-emerald-400">{moveCourtTarget.selectedToCourtNum}번 코트</span>로 이동할까요?
                    </p>
                  </div>
                  <div className="bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400 font-bold">경기</span>
                      <span className="text-amber-300 font-black truncate">{moveCourtTarget.item.stageLabel}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400 font-bold">대진</span>
                      <span className="text-white font-bold truncate">
                        {moveCourtTarget.item.teamALabel} vs {moveCourtTarget.item.teamBLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400 font-bold">현재 스코어</span>
                      <span className="text-emerald-300 font-black font-mono">
                        {moveCourtTarget.item.scoreA} : {moveCourtTarget.item.scoreB}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setMoveCourtTarget(null)}
                      className="py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer transition"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      autoFocus
                      onClick={() =>
                        handleMoveMatchToCourt(
                          moveCourtTarget.fromCourtNum,
                          moveCourtTarget.selectedToCourtNum!,
                          moveCourtTarget.item
                        )
                      }
                      className="py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black cursor-pointer shadow-md transition"
                    >
                      이동 확정
                    </button>
                  </div>
                </div>
              ) : (
                /* 1단계: 이동할 빈 코트 선택 */
                <div className="space-y-1.5">
                  {courtNumbers.map((cNum) => {
                    const isCurrent = cNum === moveCourtTarget.fromCourtNum;
                    const isEmpty = !courtAssignments[cNum] || !matchByKey.has(courtAssignments[cNum]);
                    const disabled = isCurrent || !isEmpty;

                    return (
                      <button
                        key={cNum}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setMoveCourtTarget((prev) =>
                            prev ? { ...prev, selectedToCourtNum: cNum } : null
                          )
                        }
                        className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 font-bold transition ${
                          !disabled
                            ? 'bg-slate-950 border-emerald-500/40 text-white hover:bg-emerald-500/15 hover:border-emerald-400 cursor-pointer'
                            : 'bg-slate-950/50 border-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <span>🏟️ {cNum}번 코트</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                            isCurrent
                              ? 'bg-amber-400/20 text-amber-300'
                              : isEmpty
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {isCurrent ? '현재 코트' : isEmpty ? '대기 · 이동 가능' : '진행중 · 선택 불가'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!moveCourtTarget.selectedToCourtNum && (
                <button
                  type="button"
                  onClick={() => setMoveCourtTarget(null)}
                  className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer transition"
                >
                  닫기
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
