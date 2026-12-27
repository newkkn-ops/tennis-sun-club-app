'use client';
import React, { useState, useEffect, useMemo } from 'react';
import {
  generateKDKSchedule,
  generateCourtKDKGames,
  GRADE_WEIGHTS,
  getCompositeSkillScore,
  resolvePlayerAge,
} from '../lib/kdk';
import { formatManAgeLabel } from '../lib/age';
import {
  TournamentAnnouncement,
  readLocalAnnouncements,
  upsertLocalAnnouncement,
  ANNOUNCEMENTS_SYNC_EVENT,
} from '../lib/tournamentAnnouncements';
import { pushCloudSnapshotNow } from '../lib/cloudSync';

export interface ParticipantPlayer {
  id: string;
  name: string;
  grade: string;
  gender: string;
  birthDate?: string; // 생년월일 (YYYY-MM-DD)
  age?: number; // 만 나이 (실력 균등 자동 배정 반영)
  experienceYears?: number; // 구력(년)
  isGuest?: boolean; // 미가입 회원 / 임의 등록 선수 여부
  isLoggedInUser?: boolean; // 가입회원 여부
}

export interface AssignedMatch {
  id: string;
  round: number;
  roundName: string;
  courtNumber: number;
  teamA: [ParticipantPlayer, ParticipantPlayer];
  teamB: [ParticipantPlayer, ParticipantPlayer];
  teamAWeight?: number;
  teamBWeight?: number;
  skillDiff?: number;
  scoreA: number;
  scoreB: number;
  status: 'waiting' | 'playing' | 'completed';
}

export interface GroupCourtInfo {
  groupId: string;
  groupName: string;
  playerIds: string[];
  assignedCourts: number[];
}

export interface TournamentConfig {
  id: string;
  title: string;
  mode: 'TOURNAMENT' | 'KDK';
  matchDiscipline?: 'DOUBLES' | 'SINGLES';
  useGroupQualifying?: boolean;
  qualifyingAdvanceCount?: number | 'ALL';
  qualifyingAssignMode?: 'SNAKE_AUTO' | 'MANUAL_GROUP';
  qualifyingGroupCount?: number;
  qualifyingTeamsPerGroup?: number;
  assignmentType: 'AUTO' | 'MANUAL';
  courtsCount: number;
  selectedCourts: number[];
  minGamesPerPlayer?: number;
  participants: ParticipantPlayer[];
  matches: AssignedMatch[];
  groups?: GroupCourtInfo[];
  groupCourtMap?: Record<string, number[]>;
  status: 'pending' | 'ongoing' | 'finished';
  createdAt: string;
}

interface AdminTournamentManagerProps {
  registeredUsers: any[];
  currentUser: any;
  activeTournament: TournamentConfig | null;
  onApplyTournament: (config: TournamentConfig) => void;
  onAddCustomUserToClub?: (newUser: ParticipantPlayer) => void;
  onClose?: () => void;
  isModal?: boolean;
  isEditMode?: boolean;
}

const GRADE_OPTIONS = ['금배', '은배', '국화', '동배', '개나리', '시니어', '테린이'];

export default function AdminTournamentManager({
  registeredUsers,
  currentUser,
  activeTournament,
  onApplyTournament,
  onAddCustomUserToClub,
  onClose,
  isModal = false,
  isEditMode = false,
}: AdminTournamentManagerProps) {
  // 1단계: 새 대회 개설 / 진행중 대회 수정 - 대회명 설정
  const [tournamentTitle, setTournamentTitle] = useState<string>(
    activeTournament?.title || '2026 썬 테니스 클럽 정기 대회'
  );
  const [isTitleConfirmed, setIsTitleConfirmed] = useState<boolean>(true);

  // 2단계: 대회방식 선택 ('TOURNAMENT' | 'KDK')
  const [tournamentMode, setTournamentMode] = useState<'TOURNAMENT' | 'KDK'>(
    activeTournament?.mode || 'KDK'
  );

  // 기본 미가입 회원 샘플 풀 (새 대회 개설 시 바로 선택하거나 추가 가능)
  const [guestPool, setGuestPool] = useState<ParticipantPlayer[]>([
    { id: 'guest_init_1', name: '김태희', grade: '개나리', gender: '여', birthDate: '1981-03-29', isGuest: true, isLoggedInUser: false },
    { id: 'guest_init_2', name: '정우성', grade: '은배', gender: '남', birthDate: '1973-03-20', isGuest: true, isLoggedInUser: false },
    { id: 'guest_init_3', name: '전지현', grade: '국화', gender: '여', birthDate: '1982-10-30', isGuest: true, isLoggedInUser: false },
    { id: 'guest_init_4', name: '현빈', grade: '동배', gender: '남', birthDate: '1983-09-25', isGuest: true, isLoggedInUser: false },
  ]);

  // 선수 필터 탭: 'ALL' | 'MEMBER' (가입회원) | 'GUEST' (미가입/임의선수)
  const [playerFilterTab, setPlayerFilterTab] = useState<'ALL' | 'MEMBER' | 'GUEST'>('ALL');
  const [draftTournamentId] = useState<string>(
    () => activeTournament?.id || `tour_draft_${Date.now()}`
  );
  const [announcements, setAnnouncements] = useState<TournamentAnnouncement[]>(() =>
    readLocalAnnouncements()
  );
  const [adminDeselectedIds, setAdminDeselectedIds] = useState<Set<string>>(() => new Set());
  const [announcementFeedback, setAnnouncementFeedback] = useState<string>('');

  // 3단계: 참여선수 선택 상태 (가입회원 + 미가입회원/임의선수 통합)
  const [selectedParticipants, setSelectedParticipants] = useState<ParticipantPlayer[]>(() => {
    if (activeTournament?.participants && activeTournament.participants.length > 0) {
      return activeTournament.participants;
    }
    const safeUsers = (Array.isArray(registeredUsers) ? registeredUsers : []).filter(Boolean);
    return safeUsers.slice(0, 8).map((u) => ({
      id: String(u.id),
      name: u.name,
      grade: u.grade || '은배',
      gender: u.gender === 'F' || u.gender === '여' ? '여' : '남',
      birthDate: u.birthDate,
      age: resolvePlayerAge({ birthDate: u.birthDate, age: u.age }, 46),
      experienceYears: u.experienceYears,
      isGuest: Boolean(u.isGuest),
      isLoggedInUser: !u.isGuest,
    }));
  });

  // 미가입 회원 / 임의 선수 이름 직접 등록 입력 상태 (초기 접힘 상태)
  const [isGuestFormOpen, setIsGuestFormOpen] = useState<boolean>(false);
  const [guestNameInput, setGuestNameInput] = useState<string>('');
  const [guestGradeInput, setGuestGradeInput] = useState<string>('은배');
  const [guestGenderInput, setGuestGenderInput] = useState<string>('남');

  // 4단계: 코트 배정 및 자동(실력차 제로 밸런싱)/수동 방식
  const [selectedCourts, setSelectedCourts] = useState<number[]>(
    activeTournament?.selectedCourts && activeTournament.selectedCourts.length > 0
      ? activeTournament.selectedCourts
      : [1, 2, 3]
  );
  const [totalCourtCount, setTotalCourtCount] = useState<number>(() => {
    const initCourts =
      activeTournament?.selectedCourts && activeTournament.selectedCourts.length > 0
        ? activeTournament.selectedCourts
        : [1, 2, 3];
    return Math.max(1, initCourts.length, ...initCourts);
  });
  // 인당 게임 수 (최소 2게임 ~ 최대 6게임, 기본 3~4게임)
  const [minGamesPerPlayer, setMinGamesPerPlayer] = useState<number>(
    activeTournament?.minGamesPerPlayer || 4
  );
  const [kdkRoundsCount, setKdkRoundsCount] = useState<number>(4);
  const [assignmentType, setAssignmentType] = useState<'AUTO' | 'MANUAL'>(
    activeTournament?.assignmentType || 'AUTO'
  );
  const [matchDiscipline, setMatchDiscipline] = useState<'DOUBLES' | 'SINGLES'>(
    activeTournament?.matchDiscipline || 'DOUBLES'
  );
  const [useGroupQualifying, setUseGroupQualifying] = useState<boolean>(
    activeTournament?.useGroupQualifying !== undefined ? activeTournament.useGroupQualifying : true
  );
  const [qualifyingAdvanceCount, setQualifyingAdvanceCount] = useState<number | 'ALL'>(
    activeTournament?.qualifyingAdvanceCount || 2
  );
  const [qualifyingAssignMode, setQualifyingAssignMode] = useState<'SNAKE_AUTO' | 'MANUAL_GROUP'>(
    activeTournament?.qualifyingAssignMode || 'SNAKE_AUTO'
  );
  const [qualifyingGroupCount, setQualifyingGroupCount] = useState<number>(
    activeTournament?.qualifyingGroupCount || 2
  );
  const [qualifyingTeamsPerGroup, setQualifyingTeamsPerGroup] = useState<number>(
    activeTournament?.qualifyingTeamsPerGroup || 4
  );
  const [autoBalanceOption, setAutoBalanceOption] = useState<'BALANCE' | 'RANDOM'>('BALANCE');

  // [그룹별 참여선수 등록 & 코트 매핑 상태] (기본 2개 그룹으로 시작, 필요 시 '+ 그룹 추가'로 확장)
  const [groups, setGroups] = useState<string[]>(() => {
    if (activeTournament?.groups && activeTournament.groups.length > 0) {
      return activeTournament.groups.map((g) => g.groupName);
    }
    return ['A그룹', 'B그룹'];
  });
  const [activeGroupTab, setActiveGroupTab] = useState<string>(() => {
    if (activeTournament?.groups && activeTournament.groups.length > 0) {
      return activeTournament.groups[0].groupName;
    }
    return 'A그룹';
  });
  // 그룹별 배정 선수 ID 목록: Record<groupName, playerId[]>
  const [groupPlayerMap, setGroupPlayerMap] = useState<Record<string, string[]>>(() => {
    if (activeTournament?.groups && activeTournament.groups.length > 0) {
      const map: Record<string, string[]> = {};
      activeTournament.groups.forEach((g) => {
        map[g.groupName] = g.playerIds || [];
      });
      return map;
    }
    return {
      'A그룹': [],
      'B그룹': [],
    };
  });
  // 그룹별 지정 코트 목록: Record<groupName, number[]> (예: A그룹 -> [1], B그룹 -> [2])
  const [groupCourtMap, setGroupCourtMap] = useState<Record<string, number[]>>(() => {
    if (activeTournament?.groupCourtMap && Object.keys(activeTournament.groupCourtMap).length > 0) {
      return activeTournament.groupCourtMap;
    }
    if (activeTournament?.groups && activeTournament.groups.length > 0) {
      const map: Record<string, number[]> = {};
      activeTournament.groups.forEach((g) => {
        map[g.groupName] = g.assignedCourts || [];
      });
      return map;
    }
    return {
      'A그룹': [1],
      'B그룹': [2],
    };
  });
  // 그룹별 수동 시드 지정 상태: Record<groupName, Record<playerId, string>> ('none' | 'seed1' ~ 'seed10')
  const [groupSeedMap, setGroupSeedMap] = useState<Record<string, Record<string, string>>>({
    'A그룹': {},
    'B그룹': {},
  });
  // 실력 균등 자동 분배 확정 상태 (확정 시 그룹/코트/선수 편집 잠금, '수정 / 되돌리기'로 해제)
  const [isDistributionConfirmed, setIsDistributionConfirmed] = useState<boolean>(false);

  // 현재 지정된(활성화된) 그룹 목록 판별: 코트가 지정된 그룹 우선, 없으면 선수가 배정된 그룹, 둘 다 없으면 전체 그룹
  const activeTargetGroups = useMemo(() => {
    const groupsWithCourts = groups.filter((g) =>
      (groupCourtMap[g] || []).some((c) => selectedCourts.includes(c))
    );
    if (groupsWithCourts.length > 0) return groupsWithCourts;
    const groupsWithPlayers = groups.filter((g) => (groupPlayerMap[g] || []).length > 0);
    if (groupsWithPlayers.length > 0) return groupsWithPlayers;
    return groups;
  }, [groups, groupCourtMap, selectedCourts, groupPlayerMap]);

  // [KDK 코트별 선수 우선 배정 & 시드 관리 상태]
  // 코트별 배정 선수 ID 목록: Record<courtNumber, playerId[]>
  const [courtPlayerMap, setCourtPlayerMap] = useState<Record<number, string[]>>({});
  // 코트별 수동 시드 지정 상태: Record<courtNumber, Record<playerId, string>> ('none' | 'seed1' ~ 'seed10')
  const [courtSeedMap, setCourtSeedMap] = useState<Record<number, Record<string, string>>>({});
  // 현재 탭에서 편집 중인 코트 번호
  const [activeEditingCourt, setActiveEditingCourt] = useState<number>(1);

  // 배정된 매치 리스트
  const [assignedMatches, setAssignedMatches] = useState<AssignedMatch[]>(
    activeTournament?.matches || []
  );

  // 선택된 코트 목록이 바뀔 때 courtPlayerMap 초기화/정리 (신규 코트 키 생성, 삭제된 코트 정리)
  useEffect(() => {
    setCourtPlayerMap((prev) => {
      const next: Record<number, string[]> = {};
      selectedCourts.forEach((cNum) => {
        next[cNum] = prev[cNum] || [];
      });
      return next;
    });

    setCourtSeedMap((prev) => {
      const next: Record<number, Record<string, string>> = {};
      selectedCourts.forEach((cNum) => {
        next[cNum] = prev[cNum] || {};
      });
      return next;
    });

    if (!selectedCourts.includes(activeEditingCourt) && selectedCourts.length > 0) {
      setActiveEditingCourt(selectedCourts[0]);
    }
  }, [selectedCourts]);

  // 참여 확정 선수(selectedParticipants) 변경 시, 코트 배정 명단 및 시드에서 제외된 선수 자동 정리
  useEffect(() => {
    const validIds = new Set(selectedParticipants.map((p) => p.id));

    setCourtPlayerMap((prev) => {
      let changed = false;
      const next: Record<number, string[]> = {};
      Object.entries(prev).forEach(([cStr, pIds]) => {
        const cNum = Number(cStr);
        const filtered = pIds.filter((id) => validIds.has(id));
        if (filtered.length !== pIds.length) changed = true;
        next[cNum] = filtered;
      });
      return changed ? next : prev;
    });

    setCourtSeedMap((prev) => {
      let changed = false;
      const next: Record<number, Record<string, string>> = {};
      Object.entries(prev).forEach(([cStr, sMap]) => {
        const cNum = Number(cStr);
        const nextSub: Record<string, string> = {};
        Object.entries(sMap).forEach(([id, seedVal]) => {
          if (validIds.has(id)) {
            nextSub[id] = seedVal;
          } else {
            changed = true;
          }
        });
        next[cNum] = nextSub;
      });
      return changed ? next : prev;
    });

    // 그룹별 배정 명단에서도 제외된 선수 자동 정리
    setGroupPlayerMap((prev) => {
      let changed = false;
      const next: Record<string, string[]> = {};
      Object.entries(prev).forEach(([gName, pIds]) => {
        const filtered = pIds.filter((id) => validIds.has(id));
        if (filtered.length !== pIds.length) changed = true;
        next[gName] = filtered;
      });
      return changed ? next : prev;
    });

    setGroupSeedMap((prev) => {
      let changed = false;
      const next: Record<string, Record<string, string>> = {};
      Object.entries(prev).forEach(([gName, sMap]) => {
        const nextSub: Record<string, string> = {};
        Object.entries(sMap).forEach(([id, sVal]) => {
          if (validIds.has(id)) {
            nextSub[id] = sVal;
          } else {
            changed = true;
          }
        });
        next[gName] = nextSub;
      });
      return changed ? next : prev;
    });
  }, [selectedParticipants]);

  // 그룹 추가 핸들러 (KDK 표준 알파벳 규칙: A그룹, B그룹, C그룹... 빈 틀 생성)
  const handleAddGroup = () => {
    const nextIdx = groups.length;
    if (nextIdx >= 26) {
      alert('최대 26개(Z그룹)까지 생성할 수 있습니다.');
      return;
    }
    const newGroupName = `${String.fromCharCode(65 + nextIdx)}그룹`;
    setGroups((prev) => [...prev, newGroupName]);
    setGroupPlayerMap((prev) => ({ ...prev, [newGroupName]: [] }));
    setGroupCourtMap((prev) => ({ ...prev, [newGroupName]: [] }));
    setGroupSeedMap((prev) => ({ ...prev, [newGroupName]: {} }));
    setActiveGroupTab(newGroupName);
  };

  // 그룹 삭제 핸들러 (제거된 그룹 선수는 미배정 대기 풀로 복귀 + 잔여 그룹 A, B, C... 순차 재정렬)
  const handleRemoveGroup = (groupNameToRemove: string) => {
    if (groups.length <= 1) {
      alert('최소 1개 이상의 그룹이 필요합니다.');
      return;
    }
    const confirmDelete = window.confirm(`[${groupNameToRemove}]을(를) 삭제하시겠습니까? 배정된 선수와 코트 정보가 해제되어 미배정 대기 풀로 돌아갑니다.`);
    if (!confirmDelete) return;

    const remainingOldNames = groups.filter((g) => g !== groupNameToRemove);
    const reindexedNames = remainingOldNames.map((_, idx) => `${String.fromCharCode(65 + idx)}그룹`);

    setGroups(reindexedNames);
    setGroupPlayerMap((prev) => {
      const next: Record<string, string[]> = {};
      remainingOldNames.forEach((oldName, idx) => {
        next[reindexedNames[idx]] = prev[oldName] || [];
      });
      return next;
    });
    setGroupCourtMap((prev) => {
      const next: Record<string, number[]> = {};
      remainingOldNames.forEach((oldName, idx) => {
        next[reindexedNames[idx]] = prev[oldName] || [];
      });
      return next;
    });
    setGroupSeedMap((prev) => {
      const next: Record<string, Record<string, string>> = {};
      remainingOldNames.forEach((oldName, idx) => {
        next[reindexedNames[idx]] = prev[oldName] || {};
      });
      return next;
    });

    if (activeGroupTab === groupNameToRemove || !reindexedNames.includes(activeGroupTab)) {
      setActiveGroupTab(reindexedNames[0]);
    }
  };

  // 특정 그룹의 사용 코트 번호 토글
  const toggleGroupCourt = (groupName: string, courtNum: number) => {
    setGroupCourtMap((prev) => {
      const currentList = prev[groupName] || [];
      const exists = currentList.includes(courtNum);
      const nextList = exists
        ? currentList.filter((c) => c !== courtNum)
        : [...currentList, courtNum].sort((a, b) => a - b);
      return { ...prev, [groupName]: nextList };
    });
  };

  // 특정 그룹에 선수 추가/제거 토글 (다른 그룹 배정 시 원천 차단)
  const togglePlayerInGroup = (groupName: string, playerId: string) => {
    const currentList = groupPlayerMap[groupName] || [];
    const isCurrentAssigned = currentList.includes(playerId);

    // 다른 그룹에 이미 배정되어 있는지 확인
    const otherGroup = Object.keys(groupPlayerMap).find(
      (g) => g !== groupName && groupPlayerMap[g]?.includes(playerId)
    );

    if (!isCurrentAssigned && otherGroup) {
      const p = selectedParticipants.find((item) => item.id === playerId);
      alert(`⚠️ [${p?.name || '선수'}] 님은 이미 [${otherGroup}]에 배정되어 있습니다.\n중복 배정을 방지하기 위해 해당 그룹에서 먼저 해제한 후 선택해 주세요.`);
      return;
    }

    setGroupPlayerMap((prev) => {
      const list = prev[groupName] || [];
      const exists = list.includes(playerId);
      const nextList = exists
        ? list.filter((id) => id !== playerId)
        : [...list, playerId];

      // 선수가 제거되면 시드도 초기화
      if (exists) {
        setGroupSeedMap((sPrev) => {
          const sub = { ...(sPrev[groupName] || {}) };
          delete sub[playerId];
          return { ...sPrev, [groupName]: sub };
        });
      }

      return { ...prev, [groupName]: nextList };
    });
  };

  // 그룹 내 특정 선수의 수동 시드 지정 ('none' | 'seed1' ~ 'seed10')
  const handleSetPlayerGroupSeed = (groupName: string, playerId: string, seedType: string) => {
    setGroupSeedMap((prev) => {
      const currentSub = { ...(prev[groupName] || {}) };
      if (seedType && seedType !== 'none') {
        Object.keys(currentSub).forEach((otherId) => {
          if (otherId !== playerId && currentSub[otherId] === seedType) {
            currentSub[otherId] = 'none';
          }
        });
      }
      currentSub[playerId] = seedType;
      return { ...prev, [groupName]: currentSub };
    });
  };

  // 전체 참여 선수를 지정된(활성) 그룹들에만 실력 균등(스네이크) 자동 분배
  // 미지정 선수만 선택된 활성 그룹들에 정원·실력 균형으로 자동 채우기 (기존 그룹 배정 및 시드 유지)
  const handleAutoFillUnassignedToGroups = () => {
    if (selectedParticipants.length < 4) {
      alert('참여선수를 최소 4명 이상 선택해 주세요.');
      return;
    }
    const targetGroups = activeTargetGroups.length > 0 ? activeTargetGroups : groups;
    if (targetGroups.length === 0) {
      alert('배치할 활성 그룹이 없습니다. 최소 1개 이상의 그룹을 지정해 주세요.');
      return;
    }

    const assignedSet = new Set<string>();
    groups.forEach((g) => {
      (groupPlayerMap[g] || []).forEach((id) => assignedSet.add(id));
    });

    const unassigned = selectedParticipants
      .filter((p) => !assignedSet.has(p.id))
      .sort((a, b) => getCompositeSkillScore(b) - getCompositeSkillScore(a));

    if (unassigned.length === 0) {
      alert('모든 참여선수가 이미 그룹에 배정되어 있습니다.');
      return;
    }

    const nextGroupMap: Record<string, string[]> = {};
    groups.forEach((g) => {
      nextGroupMap[g] = [...(groupPlayerMap[g] || [])];
    });

    // 현재 인원이 가장 적은 활성 그룹 우선으로 미지정 선수를 균등 채우기
    unassigned.forEach((p) => {
      let bestGroup = targetGroups[0];
      let minCount = (nextGroupMap[bestGroup] || []).length;
      for (const g of targetGroups) {
        const cnt = (nextGroupMap[g] || []).length;
        if (cnt < minCount) {
          minCount = cnt;
          bestGroup = g;
        }
      }
      nextGroupMap[bestGroup].push(p.id);
    });

    setGroupPlayerMap(nextGroupMap);
    if (!targetGroups.includes(activeGroupTab)) {
      setActiveGroupTab(targetGroups[0]);
    }
    const summary = targetGroups
      .map((g) => `${g}: ${(nextGroupMap[g] || []).length}명`)
      .join(' / ');
    alert(`✅ 미지정 선수 ${unassigned.length}명이 기존 시드·배정을 유지한 채 자동 배치되었습니다.\n(${summary})`);
  };

  const handleAutoDistributeParticipantsToGroups = () => {
    if (selectedParticipants.length < 4) {
      alert('참여선수를 최소 4명 이상 선택해 주세요.');
      return;
    }
    const targetGroups = activeTargetGroups.length > 0 ? activeTargetGroups : groups;
    if (targetGroups.length === 0) {
      alert('분배할 활성 그룹이 없습니다. 최소 1개 이상의 그룹을 지정해 주세요.');
      return;
    }

    const sorted = [...selectedParticipants].sort(
      (a, b) => getCompositeSkillScore(b) - getCompositeSkillScore(a)
    );

    const newGroupMap: Record<string, string[]> = {};
    // 모든 그룹 키를 빈 배열로 초기화하되, 지정되지 않은 그룹에는 인원을 배정하지 않음
    groups.forEach((g) => {
      newGroupMap[g] = [];
    });

    sorted.forEach((p, idx) => {
      const roundIdx = Math.floor(idx / targetGroups.length);
      const pos = idx % targetGroups.length;
      const gIdx = roundIdx % 2 === 0 ? pos : targetGroups.length - 1 - pos;
      const targetGroup = targetGroups[gIdx];
      newGroupMap[targetGroup].push(p.id);
    });

    setGroupPlayerMap(newGroupMap);
    // 시드 초기화
    const resetSeed: Record<string, Record<string, string>> = {};
    groups.forEach((g) => {
      resetSeed[g] = {};
    });
    setGroupSeedMap(resetSeed);
    setIsDistributionConfirmed(true);
    if (!targetGroups.includes(activeGroupTab)) {
      setActiveGroupTab(targetGroups[0]);
    }
    alert(
      `⚖️ 전체 ${selectedParticipants.length}명의 선수가 지정된 ${targetGroups.length}개 그룹(${targetGroups.join(', ')})에 실력 순위 스네이크 방식으로 균등 분배 및 확정되었습니다!`
    );
  };

  // 자동 분배 초기화 (수정 / 되돌리기)
  const resetDistribution = () => {
    const clearedMap: Record<string, string[]> = {};
    const clearedSeed: Record<string, Record<string, string>> = {};
    groups.forEach((g) => {
      clearedMap[g] = [];
      clearedSeed[g] = {};
    });
    setGroupPlayerMap(clearedMap);
    setGroupSeedMap(clearedSeed);
    setIsDistributionConfirmed(false);
  };

  // 특정 코트에 선수 추가/제거 토글
  const togglePlayerInCourt = (courtNum: number, playerId: string) => {
    const isCurrentAssigned = (courtPlayerMap[courtNum] || []).includes(playerId);
    const otherCourt = Object.keys(courtPlayerMap).find(
      (c) => Number(c) !== courtNum && courtPlayerMap[Number(c)]?.includes(playerId)
    );

    if (!isCurrentAssigned && otherCourt) {
      const p = selectedParticipants.find((item) => item.id === playerId);
      alert(`⚠️ [${p?.name || '선수'}] 님은 이미 ${otherCourt}번 코트에 배정되어 있습니다.\n해당 코트에서 배정을 먼저 해제한 후 선택해 주세요.`);
      return;
    }

    setCourtPlayerMap((prev) => {
      const currentList = prev[courtNum] || [];
      const exists = currentList.includes(playerId);
      const nextList = exists
        ? currentList.filter((id) => id !== playerId)
        : [...currentList, playerId];

      // 만약 선수가 제거되면 해당 코트의 시드도 초기화
      if (exists) {
        setCourtSeedMap((sPrev) => {
          const sub = { ...(sPrev[courtNum] || {}) };
          delete sub[playerId];
          return { ...sPrev, [courtNum]: sub };
        });
      }

      return {
        ...prev,
        [courtNum]: nextList,
      };
    });
  };

  // 특정 코트의 선수 시드 수동 지정 ('none' | 'seed1' ~ 'seed10')
  const handleSetPlayerSeed = (
    courtNum: number,
    playerId: string,
    seedType: string
  ) => {
    setCourtSeedMap((prev) => {
      const currentSub = { ...(prev[courtNum] || {}) };

      // 동일 코트 내에 이미 해당 시드(seed1 ~ seed10)를 가진 다른 선수가 있다면 그 선수는 'none'으로 자동 해제
      if (seedType && seedType !== 'none') {
        Object.keys(currentSub).forEach((otherId) => {
          if (otherId !== playerId && currentSub[otherId] === seedType) {
            currentSub[otherId] = 'none';
          }
        });
      }

      currentSub[playerId] = seedType;
      return {
        ...prev,
        [courtNum]: currentSub,
      };
    });
  };

  // =========================================================================
  // [토너먼트 수동배치 & 시드선정: 복식(2인 1팀) / 단식(1인 1선수) 예선 조별 박스]
  // =========================================================================
  interface ManualTourTeamSlot {
    slotId: string;
    player1Id: string;
    player2Id?: string;
    seed?: number;
  }
  interface ManualTourGroupBox {
    groupId: string;
    groupName: string;
    slots: ManualTourTeamSlot[];
  }

  const [manualTourGroups, setManualTourGroups] = useState<ManualTourGroupBox[]>([]);

  // 참여선수 및 복식/단식 기준에 맞춰 예선 조별 박스 자동 초기화
  const initManualTourGroups = (overrideGroupCount?: number) => {
    const isSingles = matchDiscipline === 'SINGLES';
    const sorted = [...selectedParticipants].sort(
      (a, b) => getCompositeSkillScore(b) - getCompositeSkillScore(a)
    );
    const entries: { p1: string; p2?: string }[] = [];
    if (isSingles) {
      sorted.forEach((p) => entries.push({ p1: p.id }));
    } else {
      for (let i = 0; i + 1 < sorted.length; i += 2) {
        entries.push({ p1: sorted[i].id, p2: sorted[i + 1].id });
      }
    }
    const totalEntries = Math.max(2, entries.length);
    const gCount = Math.max(
      1,
      overrideGroupCount ?? (qualifyingGroupCount || Math.max(1, Math.round(totalEntries / 4)))
    );

    const boxes: ManualTourGroupBox[] = Array.from({ length: gCount }, (_, idx) => ({
      groupId: `G${idx + 1}`,
      groupName: `${idx + 1}조`,
      slots: [],
    }));

    entries.forEach((entry, idx) => {
      const roundIdx = Math.floor(idx / gCount);
      const pos = idx % gCount;
      const gIdx = roundIdx % 2 === 0 ? pos : gCount - 1 - pos;
      boxes[gIdx].slots.push({
        slotId: `slot_${gIdx + 1}_${boxes[gIdx].slots.length + 1}_${Date.now()}`,
        player1Id: entry.p1,
        player2Id: entry.p2,
      });
    });

    // 참여선수가 0명이더라도 각 조 박스에 빈 대기 슬롯 틀을 먼저 생성해 둠
    boxes.forEach((b, gIdx) => {
      if (b.slots.length === 0) {
        const defaultSlots = Math.max(2, Math.min(4, qualifyingTeamsPerGroup || 2));
        for (let s = 0; s < defaultSlots; s++) {
          b.slots.push({
            slotId: `slot_${gIdx + 1}_empty_${s + 1}_${Date.now()}`,
            player1Id: '',
            player2Id: isSingles ? undefined : '',
          });
        }
      }
    });

    setManualTourGroups(boxes);
  };

  // 토너먼트 + 수동배치 모드 진입 시 조별 박스가 비어 있으면 자동 구성 (0명이어도 빈 조 틀 선 생성)
  useEffect(() => {
    if (
      tournamentMode === 'TOURNAMENT' &&
      assignmentType === 'MANUAL' &&
      manualTourGroups.length === 0
    ) {
      initManualTourGroups();
    }
  }, [tournamentMode, assignmentType, matchDiscipline, selectedParticipants.length]);

  // 예선 조별 수동배치 선수 선택 팝업 상태
  const [playerPickerTarget, setPlayerPickerTarget] = useState<{
    groupId: string;
    groupName: string;
    slotId: string;
    teamNum: number;
    field: 'player1Id' | 'player2Id';
    currentPlayerId: string;
  } | null>(null);

  // 현재 예선 조 전체(manualTourGroups)에서 이미 배정된 선수들의 소속 위치 맵
  const assignedTourPlayerLocMap = useMemo(() => {
    const map = new Map<
      string,
      { groupId: string; groupName: string; slotId: string; teamNum: number; field: 'player1Id' | 'player2Id'; label: string }
    >();
    manualTourGroups.forEach((g) => {
      g.slots.forEach((s, sIdx) => {
        const teamLabel = matchDiscipline === 'SINGLES' ? `선수${sIdx + 1}` : `팀${sIdx + 1}`;
        if (s.player1Id) {
          map.set(s.player1Id, {
            groupId: g.groupId,
            groupName: g.groupName,
            slotId: s.slotId,
            teamNum: sIdx + 1,
            field: 'player1Id',
            label: `${g.groupName}·${teamLabel}`,
          });
        }
        if (s.player2Id) {
          map.set(s.player2Id, {
            groupId: g.groupId,
            groupName: g.groupName,
            slotId: s.slotId,
            teamNum: sIdx + 1,
            field: 'player2Id',
            label: `${g.groupName}·${teamLabel}`,
          });
        }
      });
    });
    return map;
  }, [manualTourGroups, matchDiscipline]);

  // 조 박스 내 슬롯 선수 선택 (동일 선수 중복 방지 및 기존 팀에서 자동 제거/맞교환)
  const handleSelectManualTourPlayer = (
    targetGroupId: string,
    targetSlotId: string,
    field: 'player1Id' | 'player2Id',
    newPlayerId: string
  ) => {
    setManualTourGroups((prev) => {
      return prev.map((g) => ({
        ...g,
        slots: g.slots.map((s) => {
          let nextP1 = s.player1Id;
          let nextP2 = s.player2Id;

          // 다른 팀/조/슬롯에 이미 배정된 선수를 선택하면 기존 자리에서는 자동으로 비움(중복 원천 차단)
          if (newPlayerId) {
            if (!(g.groupId === targetGroupId && s.slotId === targetSlotId && field === 'player1Id')) {
              if (nextP1 === newPlayerId) nextP1 = '';
            }
            if (!(g.groupId === targetGroupId && s.slotId === targetSlotId && field === 'player2Id')) {
              if (nextP2 === newPlayerId) nextP2 = '';
            }
          }

          if (g.groupId === targetGroupId && s.slotId === targetSlotId) {
            if (field === 'player1Id') nextP1 = newPlayerId;
            else nextP2 = newPlayerId;
          }

          return { ...s, player1Id: nextP1, player2Id: nextP2 };
        }),
      }));
    });
  };

  // 팀/선수 카드 내 시드 직접 선택 ('일반' 또는 1시드~N시드, 중복 시드 자동 맞교환/정리)
  const handleChangeSlotSeed = (
    groupId: string,
    slotId: string,
    newSeed: number | undefined
  ) => {
    setManualTourGroups((prev) => {
      const targetSlot = prev
        .find((g) => g.groupId === groupId)
        ?.slots.find((s) => s.slotId === slotId);
      const oldSeed = targetSlot?.seed;

      return prev.map((g) => ({
        ...g,
        slots: g.slots.map((s) => {
          if (g.groupId === groupId && s.slotId === slotId) {
            return { ...s, seed: newSeed };
          }
          // 다른 팀/선수에 이미 배정된 시드 번호라면 기존 시드와 맞교환(또는 일반으로 정리)
          if (newSeed !== undefined && s.seed === newSeed) {
            return { ...s, seed: oldSeed };
          }
          return s;
        }),
      }));
    });
  };

  // 새 조 박스 추가 (토너먼트 표준 번호 규칙: 1조, 2조, 3조... 빈 틀 생성 + 조 수 동기화)
  const handleAddManualTourGroup = () => {
    setManualTourGroups((prev) => {
      const nextNum = prev.length + 1;
      const next: ManualTourGroupBox[] = [
        ...prev,
        {
          groupId: `G${nextNum}`,
          groupName: `${nextNum}조`,
          slots: [],
        },
      ];
      setQualifyingGroupCount(next.length);
      return next;
    });
  };

  // 조 박스 내 빈 팀/선수 슬롯 추가
  const handleAddSlotToManualTourGroup = (groupId: string) => {
    setManualTourGroups((prev) =>
      prev.map((g) =>
        g.groupId === groupId
          ? {
              ...g,
              slots: [
                ...g.slots,
                {
                  slotId: `slot_${groupId}_${g.slots.length + 1}_${Date.now()}`,
                  player1Id: '',
                  player2Id: matchDiscipline === 'DOUBLES' ? '' : undefined,
                },
              ],
            }
          : g
      )
    );
  };

  // 수동배치 & 시드선정 내용을 예선 크로스 매치표 및 대진표에 즉시 반영
  const handleApplyManualTourGroups = () => {
    const isSingles = matchDiscipline === 'SINGLES';
    const playerById = new Map(selectedParticipants.map((p) => [p.id, p]));
    const generatedMatches: AssignedMatch[] = [];
    const serializedGroups: any[] = [];
    let matchCounter = 1;

    manualTourGroups.forEach((g, gIdx) => {
      const validTeams: { id: string; p1: ParticipantPlayer; p2: ParticipantPlayer; seed?: number; label: string }[] = [];
      g.slots.forEach((s, sIdx) => {
        const p1 = playerById.get(s.player1Id);
        if (!p1) return;
        const p2 = isSingles ? p1 : playerById.get(s.player2Id || '');
        if (!isSingles && !p2) return;
        validTeams.push({
          id: `${g.groupId}_T${sIdx + 1}`,
          p1,
          p2: p2 || p1,
          seed: s.seed,
          label: isSingles ? p1.name : `${p1.name} / ${(p2 || p1).name}`,
        });
      });

      if (validTeams.length < 2) return;

      serializedGroups.push({
        groupId: g.groupId,
        groupName: g.groupName,
        teams: validTeams.map((t) => ({
          id: t.id,
          label: t.label,
          seed: t.seed,
          playerIds: isSingles ? [t.p1.id] : [t.p1.id, t.p2.id],
        })),
      });

      const courtNum = selectedCourts[gIdx % Math.max(1, selectedCourts.length)] || 1;
      // 조별 풀리그(또는 N-1) 매치 생성
      for (let i = 0; i < validTeams.length; i++) {
        for (let j = i + 1; j < validTeams.length; j++) {
          const tA = validTeams[i];
          const tB = validTeams[j];
          const teamA: [ParticipantPlayer, ParticipantPlayer] = [tA.p1, tA.p2];
          const teamB: [ParticipantPlayer, ParticipantPlayer] = [tB.p1, tB.p2];
          const weights = calcMatchWeights(teamA, teamB);
          generatedMatches.push({
            id: `tour_manual_${g.groupId}_${matchCounter}_${Date.now()}`,
            round: 1,
            roundName: `예선리그 · ${g.groupName} · 경기 ${matchCounter}`,
            courtNumber: courtNum,
            teamA,
            teamB,
            ...weights,
            scoreA: 0,
            scoreB: 0,
            status: 'waiting',
          });
          matchCounter++;
        }
      }
    });

    if (generatedMatches.length === 0) {
      alert('최소 1개 이상의 조에 2팀(또는 단식 2명) 이상 선수를 배정해 주세요.');
      return;
    }

    setAssignedMatches(generatedMatches);
    setQualifyingGroupCount(serializedGroups.length);
    setQualifyingAssignMode('MANUAL_GROUP');
    try {
      localStorage.setItem('sun_tennis_manual_tour_groups_v1', JSON.stringify(serializedGroups));
    } catch {}
    alert(
      `✅ 총 ${serializedGroups.length}개 조 수동배치 및 시드선정이 반영되었습니다!\n(총 ${generatedMatches.length}개 예선 경기 편성 완료 · 하단 '대회 개설/저장'을 눌러 확정하세요)`
    );
  };

  // 코트별 선수 자동 분배 (전체 참여자를 코트들에 골고루 배정해주는 편의 버튼)
  const handleAutoDistributeParticipantsToCourts = () => {
    if (selectedParticipants.length < 4) {
      alert('참여선수를 최소 4명 이상 선택해 주세요.');
      return;
    }
    const courts = selectedCourts.length > 0 ? selectedCourts : [1, 2];
    const sorted = [...selectedParticipants].sort(
      (a, b) => getCompositeSkillScore(b) - getCompositeSkillScore(a)
    );

    const newMap: Record<number, string[]> = {};
    courts.forEach((c) => {
      newMap[c] = [];
    });

    // 스네이크 방식으로 코트별 인원 및 실력 고루 분배
    sorted.forEach((p, idx) => {
      const roundIdx = Math.floor(idx / courts.length);
      const pos = idx % courts.length;
      const cIdx = roundIdx % 2 === 0 ? pos : courts.length - 1 - pos;
      const targetCourt = courts[cIdx];
      newMap[targetCourt].push(p.id);
    });

    setCourtPlayerMap(newMap);
  };

  // 수동 추가용 개별 매치 슬롯 상태
  const [manualCourt, setManualCourt] = useState<number>(1);
  const [manualRoundName, setManualRoundName] = useState<string>('제 1 라운드');
  const [manualTeamA1, setManualTeamA1] = useState<string>('');
  const [manualTeamA2, setManualTeamA2] = useState<string>('');
  const [manualTeamB1, setManualTeamB1] = useState<string>('');
  const [manualTeamB2, setManualTeamB2] = useState<string>('');

  // 공지 팝업 및 참석 응답 실시간 동기화 (Supabase Realtime / 포커스 / 주기 재조회)
  useEffect(() => {
    const syncAnn = () => setAnnouncements(readLocalAnnouncements());
    window.addEventListener(ANNOUNCEMENTS_SYNC_EVENT, syncAnn);
    window.addEventListener('storage', syncAnn);
    window.addEventListener('focus', syncAnn);
    const timer = window.setInterval(syncAnn, 5000);
    return () => {
      window.removeEventListener(ANNOUNCEMENTS_SYNC_EVENT, syncAnn);
      window.removeEventListener('storage', syncAnn);
      window.removeEventListener('focus', syncAnn);
      window.clearInterval(timer);
    };
  }, []);

  const activeAnnouncement = useMemo(() => {
    return (
      announcements.find(
        (a) =>
          a.tournamentId === draftTournamentId ||
          (activeTournament?.id && a.tournamentId === activeTournament.id)
      ) || null
    );
  }, [announcements, draftTournamentId, activeTournament?.id]);

  const handleSendTournamentPopup = async () => {
    if (!tourName.trim()) {
      alert('먼저 1번에서 새로운 대회명을 입력해 주세요.');
      setOpenSteps((prev) => ({ ...prev, step1: true }));
      return;
    }
    const now = new Date().toISOString();
    const ann: TournamentAnnouncement = {
      id: activeAnnouncement?.id || `ann_${draftTournamentId}`,
      tournamentId: draftTournamentId,
      name: tourName.trim(),
      date: tourDate || new Date().toISOString().split('T')[0],
      format: tourFormat,
      matchDiscipline: tourFormat === 'TOURNAMENT' ? matchDiscipline : 'DOUBLES',
      status: 'recruiting',
      createdAt: activeAnnouncement?.createdAt || now,
      updatedAt: now,
      attendances: activeAnnouncement?.attendances || {},
    };
    upsertLocalAnnouncement(ann);
    setAnnouncements(readLocalAnnouncements());
    setAnnouncementFeedback(
      `✅ [${ann.name}] 회원 공지 팝업이 발송되었습니다! 회원이 '참석 희망'을 누르면 3번 참여선수에 자동 반영됩니다.`
    );
    await pushCloudSnapshotNow().catch(() => {});
  };

  // 단계별 및 매치별 접기/펼치기 아코디언 상태 (기본값: 모두 접힌 상태 [수정 ▼] 로 시작)
  const [openSteps, setOpenSteps] = useState<Record<'step1' | 'step2' | 'step3' | 'step4', boolean>>({
    step1: false,
    step2: false,
    step3: false,
    step4: false,
  });
  const [expandedMatchIds, setExpandedMatchIds] = useState<Record<string, boolean>>({});

  // 모달이 새로 열릴 때마다 1~4단계를 모두 접힌 상태로 초기화
  useEffect(() => {
    if (isModal) {
      setOpenSteps({
        step1: false,
        step2: false,
        step3: false,
        step4: false,
      });
    }
  }, [isModal]);

  const toggleStep = (stepKey: 'step1' | 'step2' | 'step3' | 'step4') => {
    setOpenSteps((prev) => ({ ...prev, [stepKey]: !prev[stepKey] }));
  };

  const toggleAllSteps = (expand: boolean) => {
    setOpenSteps({ step1: expand, step2: expand, step3: expand, step4: expand });
  };

  const toggleMatchItem = (matchId: string) => {
    setExpandedMatchIds((prev) => ({ ...prev, [matchId]: !prev[matchId] }));
  };

  const safeRegisteredUsers = (Array.isArray(registeredUsers) ? registeredUsers : []).filter(Boolean);

  // 전체 선택 가능한 선수 풀 (가입회원 + 미가입회원/임의선수 · 생년월일 만 나이 자동 반영)
  const allAvailablePlayers: ParticipantPlayer[] = [
    ...safeRegisteredUsers.map((u) => ({
      id: String(u.id),
      name: u.name,
      grade: u.grade || '은배',
      gender: u.gender === 'F' || u.gender === '여' ? '여' : '남',
      birthDate: u.birthDate,
      age: resolvePlayerAge({ birthDate: u.birthDate, age: u.age }, 46),
      experienceYears: u.experienceYears,
      isGuest: Boolean(u.isGuest),
      isLoggedInUser: !u.isGuest,
    })),
    ...guestPool.filter((g) => !safeRegisteredUsers.some((u) => String(u.id) === g.id)),
  ];

  // 외부 회원정보(생년월일·만 나이·등급·이름) 수정 시 선택된 참가자 목록 실시간 동기화
  useEffect(() => {
    const byId = new Map(safeRegisteredUsers.map((u) => [String(u.id), u]));
    setSelectedParticipants((prev) => {
      let changed = false;
      const next = prev.map((p) => {
        const u = byId.get(p.id);
        if (!u) return p;
        const resolvedAge = resolvePlayerAge({ birthDate: u.birthDate, age: u.age }, p.age ?? 46);
        if (
          u.name !== p.name ||
          (u.grade || '은배') !== p.grade ||
          u.birthDate !== p.birthDate ||
          resolvedAge !== p.age
        ) {
          changed = true;
          return {
            ...p,
            name: u.name,
            grade: u.grade || '은배',
            gender: u.gender === 'F' || u.gender === '여' ? '여' : '남',
            birthDate: u.birthDate,
            age: resolvedAge,
            experienceYears: u.experienceYears ?? p.experienceYears,
          };
        }
        return p;
      });
      return changed ? next : prev;
    });
  }, [registeredUsers]);

  // 팝업에서 '참석 희망'을 누른 회원을 3번 참여선수 선택에 자동 반영 (관리자가 수동 해제한 경우는 존중)
  useEffect(() => {
    if (!activeAnnouncement?.attendances) return;
    const attendingIds = Object.values(activeAnnouncement.attendances)
      .filter((r) => r.status === 'attending')
      .map((r) => r.memberId);
    if (attendingIds.length === 0) return;

    setSelectedParticipants((prev) => {
      const prevIds = new Set(prev.map((p) => p.id));
      const toAdd = allAvailablePlayers.filter(
        (p) => attendingIds.includes(p.id) && !prevIds.has(p.id) && !adminDeselectedIds.has(p.id)
      );
      if (toAdd.length === 0) return prev;
      return [...prev, ...toAdd];
    });
  }, [activeAnnouncement, allAvailablePlayers, adminDeselectedIds]);

  const filteredPlayers = allAvailablePlayers.filter((p) => {
    if (playerFilterTab === 'MEMBER') return !p.isGuest;
    if (playerFilterTab === 'GUEST') return Boolean(p.isGuest);
    return true;
  });

  // 동명이인 자동 구분 표식 계산 (동명이인이 2명 이상일 때만 구분 정보 부착)
  const getDisambiguatedName = (player: ParticipantPlayer, playerList: ParticipantPlayer[]) => {
    const rawName = (player.name || '').trim();
    const duplicates = playerList.filter((p) => (p.name || '').trim() === rawName);
    if (duplicates.length <= 1) {
      return rawName;
    }

    // 동일 이름 내에서 구분 식별자 생성
    const idx = duplicates.findIndex((p) => p.id === player.id);
    const orderNum = idx >= 0 ? idx + 1 : 1;
    const typeLabel = player.isGuest ? '임의' : '회원';
    const ageOrGrade = player.age ? `${player.age}세` : player.grade || '';

    const suffix = ageOrGrade ? `${typeLabel}·${ageOrGrade}` : `${typeLabel}${orderNum}`;
    return `${rawName} (${suffix})`;
  };

  // 수동 슬롯 기본값 동기화
  useEffect(() => {
    if (selectedParticipants.length >= 4) {
      if (!manualTeamA1) setManualTeamA1(selectedParticipants[0]?.id || '');
      if (!manualTeamA2) setManualTeamA2(selectedParticipants[1]?.id || '');
      if (!manualTeamB1) setManualTeamB1(selectedParticipants[2]?.id || '');
      if (!manualTeamB2) setManualTeamB2(selectedParticipants[3]?.id || '');
    }
  }, [selectedParticipants]);

  // 등급 + 구력 + 만 나이 기반 종합 실력 지수 (실력 균등 자동 배정 반영)
  const getPlayerWeight = (p?: ParticipantPlayer) =>
    p ? getCompositeSkillScore(p) : 64;

  const calcMatchWeights = (teamA: [ParticipantPlayer, ParticipantPlayer], teamB: [ParticipantPlayer, ParticipantPlayer]) => {
    const wA = getPlayerWeight(teamA[0]) + getPlayerWeight(teamA[1]);
    const wB = getPlayerWeight(teamB[0]) + getPlayerWeight(teamB[1]);
    return { teamAWeight: wA, teamBWeight: wB, skillDiff: Math.abs(wA - wB) };
  };

  // 선수 참가 선택 토글
  const togglePlayerSelection = (player: ParticipantPlayer) => {
    setSelectedParticipants((prev) => {
      const exists = prev.some((p) => p.id === player.id);
      if (exists) {
        return prev.filter((p) => p.id !== player.id);
      } else {
        return [...prev, player];
      }
    });
  };

  // 전체 선수 선택 / 해제
  const handleSelectAllPlayers = () => {
    if (selectedParticipants.length === allAvailablePlayers.length) {
      setSelectedParticipants([]);
    } else {
      setSelectedParticipants([...allAvailablePlayers]);
    }
  };

  // 미가입 회원 또는 임의 선수 이름 직접 등록 핸들러
  const handleAddGuestPlayer = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const raw = guestNameInput.trim();
    if (!raw) {
      alert('등록할 미가입 회원 또는 임의 선수의 이름을 입력해 주세요.');
      return;
    }

    const names = raw
      .split(',')
      .map((n) => n.trim())
      .filter((n) => n.length > 0);

    const newGuests: ParticipantPlayer[] = names.map((name, idx) => ({
      id: `guest_${Date.now()}_${idx}`,
      name,
      grade: guestGradeInput,
      gender: guestGenderInput,
      isGuest: true,
      isLoggedInUser: false,
    }));

    setGuestPool((prev) => [...prev, ...newGuests]);
    setSelectedParticipants((prev) => [...prev, ...newGuests]);
    if (onAddCustomUserToClub) {
      newGuests.forEach((g) => onAddCustomUserToClub(g));
    }
    setGuestNameInput('');
  };

  // 코트 번호 토글
  const toggleCourtNumber = (courtNum: number) => {
    setSelectedCourts((prev) => {
      if (prev.includes(courtNum)) {
        if (prev.length <= 1) return prev;
        return prev.filter((c) => c !== courtNum).sort((a, b) => a - b);
      }
      return [...prev, courtNum].sort((a, b) => a - b);
    });
  };

  // ============================================================================
  // [🌟 그룹별(A~D그룹) KDK 대진표 자동 생성 엔진]
  // - 각 그룹에 배정된 선수를 기준으로 V2025 KDK 순환 대진표(인당 minGamesPerPlayer 게임) 생성
  // - 각 그룹에 지정된 사용 코트(예: A그룹 -> [1, 2], B그룹 -> [3])를 경기 번호에 우선 배분
  // - 지정 코트가 없는 그룹은 전체 selectedCourts에서 순환 배정
  // ============================================================================
  const handleGenerateKdkMatchesForGroups = () => {
    if (!tournamentTitle.trim()) {
      alert('먼저 1단계에서 대회명을 입력해 주세요.');
      return;
    }
    const activeGroupsWithPlayers = groups.filter(
      (g) => (groupPlayerMap[g] || []).length >= 4
    );

    if (activeGroupsWithPlayers.length === 0) {
      alert(
        '최소 1개 이상의 그룹에 4명 이상의 선수가 등록되어야 대진표를 생성할 수 있습니다.\n[전체 인원 그룹별 실력 균등 자동 분배]를 누르거나 각 그룹 탭에서 선수를 등록해 주세요.'
      );
      return;
    }

    const parseSeedRank = (s?: string) => {
      if (!s || s === 'none') return 999;
      const match = s.match(/seed(\d+)/);
      return match ? parseInt(match[1], 10) : 999;
    };

    const generated: AssignedMatch[] = [];
    const allCourts = selectedCourts.length > 0 ? selectedCourts : [1, 2];

    activeGroupsWithPlayers.forEach((gName) => {
      const pIds = groupPlayerMap[gName] || [];
      const gPlayers = pIds
        .map((id) => selectedParticipants.find((p) => p.id === id))
        .filter(Boolean) as ParticipantPlayer[];

      if (gPlayers.length < 4) return;

      const groupCourts = (groupCourtMap[gName] || []).filter((c) => allCourts.includes(c));
      const effectiveCourts = groupCourts.length > 0 ? groupCourts : allCourts;

      // 시드 파싱
      const seedMap = groupSeedMap[gName] || {};
      const manualSeedIds = Object.keys(seedMap)
        .filter((id) => seedMap[id] && seedMap[id] !== 'none' && gPlayers.some((p) => p.id === id))
        .sort((a, b) => parseSeedRank(seedMap[a]) - parseSeedRank(seedMap[b]));

      const mappedPlayers = gPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        grade: p.grade,
        birthDate: p.birthDate,
        age: p.age,
        experienceYears: p.experienceYears,
        gender: p.gender,
        isGuest: p.isGuest,
      }));

      // 대표 코트 번호 (그룹의 첫번째 코트 또는 1번)
      const baseCourt = effectiveCourts[0] || 1;

      const games = generateCourtKDKGames(baseCourt, mappedPlayers, minGamesPerPlayer, {
        minGamesPerPlayer,
        assignMode: manualSeedIds.length > 0 ? 'SEED_AUTO' : 'AUTO',
        seedPlayerIds: manualSeedIds,
        overrideTotalGames: Math.max(minGamesPerPlayer, Math.ceil((mappedPlayers.length * minGamesPerPlayer) / 4)),
      });

      games.forEach((g, gIdx) => {
        const pA1 = gPlayers.find((p) => p.id === g.teamA[0].id) || (g.teamA[0] as ParticipantPlayer);
        const pA2 = gPlayers.find((p) => p.id === g.teamA[1].id) || (g.teamA[1] as ParticipantPlayer);
        const pB1 = gPlayers.find((p) => p.id === g.teamB[0].id) || (g.teamB[0] as ParticipantPlayer);
        const pB2 = gPlayers.find((p) => p.id === g.teamB[1].id) || (g.teamB[1] as ParticipantPlayer);

        const weights = calcMatchWeights([pA1, pA2], [pB1, pB2]);
        const assignedCourt = effectiveCourts[gIdx % effectiveCourts.length];
        const seedNote = manualSeedIds.length > 0 ? ` · 시드(${manualSeedIds.length}명) 고정` : '';

        generated.push({
          id: `match_grp_${gName}_g${g.gameNumber}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          round: g.gameNumber,
          roundName: `[${gName}] 제 ${g.gameNumber}경기 (${assignedCourt}코트 배정${seedNote})`,
          courtNumber: assignedCourt,
          teamA: [pA1, pA2],
          teamB: [pB1, pB2],
          ...weights,
          scoreA: 0,
          scoreB: 0,
          status: gIdx === 0 ? 'playing' : 'waiting',
        });
      });
    });

    setAssignedMatches(generated);

    // KdkCourtOperations 호환용 courtPlayerMap 동기화
    const newCourtPlayerMap: Record<number, string[]> = {};
    allCourts.forEach((c) => {
      newCourtPlayerMap[c] = [];
    });
    // 그룹별 지정 코트에 선수들 분산 매핑
    groups.forEach((gName) => {
      const pIds = groupPlayerMap[gName] || [];
      const gCourts = (groupCourtMap[gName] || []).filter((c) => allCourts.includes(c));
      const targetCourts = gCourts.length > 0 ? gCourts : allCourts;
      pIds.forEach((pid, pIdx) => {
        const cTarget = targetCourts[pIdx % targetCourts.length];
        if (newCourtPlayerMap[cTarget] && !newCourtPlayerMap[cTarget].includes(pid)) {
          newCourtPlayerMap[cTarget].push(pid);
        }
      });
    });
    setCourtPlayerMap(newCourtPlayerMap);

    alert(
      `🎉 [그룹별 KDK 대진표 자동 편성 완료]\n\n` +
      `• 생성 그룹: ${activeGroupsWithPlayers.map((g) => `${g}(${(groupPlayerMap[g] || []).length}명)`).join(', ')}\n` +
      `• 인당 게임수: 최소 ${minGamesPerPlayer}게임 보장\n` +
      `• 생성 경기: 총 ${generated.length}경기\n\n` +
      `하단 대진표 미리보기에서 그룹별 매치 구성 및 배정 코트를 확인하세요!`
    );
  };

  // ============================================================================
  // [1. ⚡ 자동 방식: 스네이크 균등 분배 + KDK_V2025 순환 대진표 자동 생성 엔진]
  // ============================================================================
  const handleAutoAssignKdkSnakeAndGenerate = () => {
    if (!tournamentTitle.trim()) {
      alert('먼저 1단계에서 대회명을 입력해 주세요.');
      return;
    }
    if (selectedParticipants.length < 4) {
      alert('KDK 대회를 진행하려면 최소 4명 이상의 참여선수를 선택하거나 등록해 주세요.');
      return;
    }

    const courts = selectedCourts.length > 0 ? selectedCourts : [1, 2];
    if (selectedParticipants.length < courts.length * 4) {
      // 코트 수가 인원 대비 너무 많을 경우 알림 (최소 코트당 4명)
      const maxPossibleCourts = Math.max(1, Math.floor(selectedParticipants.length / 4));
      if (courts.length > maxPossibleCourts) {
        alert(
          `⚠️ 선택된 참여 인원(${selectedParticipants.length}명)으로는 최대 ${maxPossibleCourts}개 코트까지만 운영 가능합니다.\n사용할 코트 수를 ${maxPossibleCourts}개 이하로 조절하거나 참여 선수를 추가해 주세요.`
        );
        return;
      }
    }

    // 1) 전체 참여 선수를 부수(금배>은배>국화>동배>개나리>테린이) 및 보유 점수/실력 순으로 정렬
    const sorted = [...selectedParticipants].sort(
      (a, b) => getCompositeSkillScore(b) - getCompositeSkillScore(a)
    );

    // 2) 지정된 코트들에 스네이크(1→2→3→3→2→1) 방식으로 균등 배분 (중복 원천 차단)
    const newCourtMap: Record<number, string[]> = {};
    courts.forEach((c) => {
      newCourtMap[c] = [];
    });

    sorted.forEach((p, idx) => {
      const roundIdx = Math.floor(idx / courts.length);
      const pos = idx % courts.length;
      const cIdx = roundIdx % 2 === 0 ? pos : courts.length - 1 - pos;
      const targetCourt = courts[cIdx];
      newCourtMap[targetCourt].push(p.id);
    });

    setCourtPlayerMap(newCourtMap);
    // 자동 배정 시 수동 시드는 초기화
    const resetSeedMap: Record<number, Record<string, string>> = {};
    courts.forEach((c) => {
      resetSeedMap[c] = {};
    });
    setCourtSeedMap(resetSeedMap);

    // 3) 각 코트별로 KDK_V2025 고정 순환 대진표(인원별 최소 2~6게임) 자동 생성
    const generated: AssignedMatch[] = [];

    courts.forEach((cNum) => {
      const assignedIds = newCourtMap[cNum] || [];
      const courtPlayers = assignedIds
        .map((id) => selectedParticipants.find((p) => p.id === id))
        .filter(Boolean) as ParticipantPlayer[];

      if (courtPlayers.length < 4) return;

      const mappedPlayers = courtPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        grade: p.grade,
        birthDate: p.birthDate,
        age: p.age,
        experienceYears: p.experienceYears,
        gender: p.gender,
        isGuest: p.isGuest,
      }));

      const games = generateCourtKDKGames(cNum, mappedPlayers, minGamesPerPlayer, {
        minGamesPerPlayer,
        assignMode: 'AUTO',
        overrideTotalGames: Math.max(minGamesPerPlayer, Math.ceil((mappedPlayers.length * minGamesPerPlayer) / 4)),
      });

      games.forEach((g) => {
        const pA1 = courtPlayers.find((p) => p.id === g.teamA[0].id) || (g.teamA[0] as ParticipantPlayer);
        const pA2 = courtPlayers.find((p) => p.id === g.teamA[1].id) || (g.teamA[1] as ParticipantPlayer);
        const pB1 = courtPlayers.find((p) => p.id === g.teamB[0].id) || (g.teamB[0] as ParticipantPlayer);
        const pB2 = courtPlayers.find((p) => p.id === g.teamB[1].id) || (g.teamB[1] as ParticipantPlayer);

        const weights = calcMatchWeights([pA1, pA2], [pB1, pB2]);

        generated.push({
          id: `match_kdk_auto_c${cNum}_g${g.gameNumber}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          round: g.gameNumber,
          roundName: `${cNum}코트 제 ${g.gameNumber}경기 (KDK 자동 실력균등)`,
          courtNumber: cNum,
          teamA: [pA1, pA2],
          teamB: [pB1, pB2],
          ...weights,
          scoreA: 0,
          scoreB: 0,
          status: g.gameNumber === 1 ? 'playing' : 'waiting',
        });
      });
    });

    setAssignedMatches(generated);

    alert(
      `⚡ [자동 방식 KDK 대진표 생성 완료]\n\n` +
      `• 참여 선수: 총 ${selectedParticipants.length}명\n` +
      `• 운영 코트: ${courts.length}개 코트 (${courts.map((c) => `${c}코트(${newCourtMap[c]?.length || 0}명)`).join(', ')})\n` +
      `• 배분 방식: 부수/점수 기준 스네이크 균등 분배\n` +
      `• 생성 경기: 총 ${generated.length}경기 (1인 최소 ${minGamesPerPlayer}게임 보장)\n\n` +
      `하단 대진표 미리보기에서 게임 순서 및 선수별 배정을 확인하세요!`
    );
  };

  // ============================================================================
  // [2. ✋ 수동 방식: 시드 지정 유지 + 나머지 미배정 선수 자동 채우기 & KDK 대진표 생성]
  // ============================================================================
  const handleFillRemainingAndGenerateKdk = () => {
    if (!tournamentTitle.trim()) {
      alert('먼저 1단계에서 대회명을 입력해 주세요.');
      return;
    }
    if (selectedParticipants.length < 4) {
      alert('경기를 진행하려면 최소 4명 이상의 참여선수를 선택하거나 등록해 주세요.');
      return;
    }

    const courts = selectedCourts.length > 0 ? selectedCourts : [1, 2];

    // 현재 이미 특정 코트에 수동 배정된 선수 ID 집합 수집
    const alreadyAssignedIdSet = new Set<string>();
    courts.forEach((cNum) => {
      (courtPlayerMap[cNum] || []).forEach((id) => alreadyAssignedIdSet.add(id));
    });

    // 아직 어떤 코트에도 배정되지 않은 미배정 선수 목록 추출
    const unassignedPlayers = selectedParticipants.filter((p) => !alreadyAssignedIdSet.has(p.id));

    // 미배정 선수들을 실력 순으로 정렬
    const sortedUnassigned = [...unassignedPlayers].sort(
      (a, b) => getCompositeSkillScore(b) - getCompositeSkillScore(a)
    );

    // 각 코트의 현재 인원 수를 기준으로, 가장 인원이 적은 코트부터 균등하게 스네이크 배분
    const nextCourtMap: Record<number, string[]> = {};
    courts.forEach((cNum) => {
      nextCourtMap[cNum] = [...(courtPlayerMap[cNum] || [])];
    });

    // 미배정 선수들을 인원이 적은 코트 우선 + 스네이크 방식으로 채움
    sortedUnassigned.forEach((p) => {
      // 현재 인원이 가장 적은 코트 찾기 (인원이 같으면 코트 번호 순)
      let minCourt = courts[0];
      let minCount = nextCourtMap[minCourt].length;
      courts.forEach((cNum) => {
        if (nextCourtMap[cNum].length < minCount) {
          minCount = nextCourtMap[cNum].length;
          minCourt = cNum;
        }
      });
      nextCourtMap[minCourt].push(p.id);
    });

    // 배정 후 코트별 인원 최소 4명 검증
    for (const cNum of courts) {
      if ((nextCourtMap[cNum] || []).length < 4) {
        alert(
          `⚠️ ${cNum}번 코트의 배정 인원이 ${(nextCourtMap[cNum] || []).length}명입니다.\nKDK 경기를 진행하려면 각 코트마다 최소 4명 이상의 선수가 필요합니다. 참여 선수를 더 추가해 주세요.`
        );
        return;
      }
    }

    setCourtPlayerMap(nextCourtMap);

    // 수동 시드 지정 정보 파싱 및 KDK 대진표 자동 생성
    const parseSeedRank = (s?: string) => {
      if (!s || s === 'none') return 999;
      const match = s.match(/seed(\d+)/);
      return match ? parseInt(match[1], 10) : 999;
    };

    const generated: AssignedMatch[] = [];

    courts.forEach((cNum) => {
      const assignedIds = nextCourtMap[cNum] || [];
      const courtPlayers = assignedIds
        .map((id) => selectedParticipants.find((p) => p.id === id))
        .filter(Boolean) as ParticipantPlayer[];

      // 관리자가 수동 지정한 시드 정보 (1시드 ~ 10시드 순번 정렬)
      const seedMap = courtSeedMap[cNum] || {};
      const manualSeedIds = Object.keys(seedMap)
        .filter((id) => seedMap[id] && seedMap[id] !== 'none' && courtPlayers.some((p) => p.id === id))
        .sort((a, b) => parseSeedRank(seedMap[a]) - parseSeedRank(seedMap[b]));

      const mappedPlayers = courtPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        grade: p.grade,
        birthDate: p.birthDate,
        age: p.age,
        experienceYears: p.experienceYears,
        gender: p.gender,
        isGuest: p.isGuest,
      }));

      const games = generateCourtKDKGames(cNum, mappedPlayers, minGamesPerPlayer, {
        minGamesPerPlayer,
        assignMode: manualSeedIds.length > 0 ? 'SEED_AUTO' : 'AUTO',
        seedPlayerIds: manualSeedIds,
        overrideTotalGames: Math.max(minGamesPerPlayer, Math.ceil((mappedPlayers.length * minGamesPerPlayer) / 4)),
      });

      games.forEach((g) => {
        const pA1 = courtPlayers.find((p) => p.id === g.teamA[0].id) || (g.teamA[0] as ParticipantPlayer);
        const pA2 = courtPlayers.find((p) => p.id === g.teamA[1].id) || (g.teamA[1] as ParticipantPlayer);
        const pB1 = courtPlayers.find((p) => p.id === g.teamB[0].id) || (g.teamB[0] as ParticipantPlayer);
        const pB2 = courtPlayers.find((p) => p.id === g.teamB[1].id) || (g.teamB[1] as ParticipantPlayer);

        const weights = calcMatchWeights([pA1, pA2], [pB1, pB2]);
        const seedNote = manualSeedIds.length > 0 ? ` · 시드(${manualSeedIds.length}명) 고정` : '';

        generated.push({
          id: `match_kdk_seed_c${cNum}_g${g.gameNumber}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          round: g.gameNumber,
          roundName: `${cNum}코트 제 ${g.gameNumber}경기 (KDK 실력균등${seedNote})`,
          courtNumber: cNum,
          teamA: [pA1, pA2],
          teamB: [pB1, pB2],
          ...weights,
          scoreA: 0,
          scoreB: 0,
          status: g.gameNumber === 1 ? 'playing' : 'waiting',
        });
      });
    });

    setAssignedMatches(generated);

    alert(
      `🖐️ [시드 고정 및 나머지 선수 자동 채우기 완료]\n\n` +
      `• 지정된 수동 시드 자리는 그대로 유지되었습니다.\n` +
      `• 미배정 선수 ${sortedUnassigned.length}명이 실력 균등 기준으로 각 코트에 자동 분배되었습니다.\n` +
      `• 총 ${generated.length}경기 KDK 대진표가 즉시 편성되었습니다!`
    );
  };

  // ============================================================================
  // [3. 시드 고정 후 나머지 인원 실력균등 자동배치 실행 버튼 엔진]
  // ============================================================================
  const handleAssignKdkWithFixedSeeds = () => {
    handleFillRemainingAndGenerateKdk();
  };

  // ============================================================================
  // [기존 자동 배정 엔진]: KDK 일괄 실력 차이 최소화(Skill Gap 0) 및 토너먼트 밸런스 배정
  // ============================================================================
  const handleAutoAssign = () => {
    if (!tournamentTitle.trim()) {
      alert('먼저 대회명을 입력해 주세요.');
      return;
    }
    if (selectedParticipants.length < 4) {
      alert('경기를 진행하려면 최소 4명 이상의 참여선수를 선택하거나 임의 선수로 등록해 주세요.');
      return;
    }

    const courts = selectedCourts.length > 0 ? selectedCourts : [1, 2];
    const generated: AssignedMatch[] = [];

    if (tournamentMode === 'KDK') {
      if (autoBalanceOption === 'BALANCE') {
        // KDK 전용 경기 실력 차이 최소화(Skill Gap Zero) 알고리즘 모듈 호출
        const kdkSchedule = generateKDKSchedule(
          selectedParticipants,
          courts.length,
          minGamesPerPlayer
        );

        kdkSchedule.forEach((r) => {
          r.matches.forEach((m, mIdx) => {
            const pA1 = selectedParticipants.find((p) => p.id === m.teamA[0].id) || (m.teamA[0] as ParticipantPlayer);
            const pA2 = selectedParticipants.find((p) => p.id === m.teamA[1].id) || (m.teamA[1] as ParticipantPlayer);
            const pB1 = selectedParticipants.find((p) => p.id === m.teamB[0].id) || (m.teamB[0] as ParticipantPlayer);
            const pB2 = selectedParticipants.find((p) => p.id === m.teamB[1].id) || (m.teamB[1] as ParticipantPlayer);

            const assignedCourt = courts[mIdx % courts.length];
            const weights = calcMatchWeights([pA1, pA2], [pB1, pB2]);

            generated.push({
              id: `match_kdk_r${r.round}_c${assignedCourt}_${Date.now()}_${mIdx}`,
              round: r.round,
              roundName: `제 ${r.round} 라운드 (KDK 실력균형)`,
              courtNumber: assignedCourt,
              teamA: [pA1, pA2],
              teamB: [pB1, pB2],
              ...weights,
              scoreA: 0,
              scoreB: 0,
              status: r.round === 1 ? 'playing' : 'waiting',
            });
          });
        });
      } else {
        // 완전 랜덤 배정
        for (let r = 1; r <= kdkRoundsCount; r++) {
          const shuffled = [...selectedParticipants].sort(() => Math.random() - 0.5);
          const maxMatches = Math.min(courts.length, Math.floor(shuffled.length / 4));
          for (let mIdx = 0; mIdx < maxMatches; mIdx++) {
            const g = shuffled.slice(mIdx * 4, mIdx * 4 + 4);
            const assignedCourt = courts[mIdx % courts.length];
            const weights = calcMatchWeights([g[0], g[1]], [g[2], g[3]]);
            generated.push({
              id: `match_kdk_rand_r${r}_${Date.now()}_${mIdx}`,
              round: r,
              roundName: `제 ${r} 라운드 (KDK 랜덤)`,
              courtNumber: assignedCourt,
              teamA: [g[0], g[1]],
              teamB: [g[2], g[3]],
              ...weights,
              scoreA: 0,
              scoreB: 0,
              status: r === 1 ? 'playing' : 'waiting',
            });
          }
        }
      }
    } else {
      // TOURNAMENT 모드: 복식(2인 1팀 실력균등) / 단식(1인 1선수) 자동 편성 + 예선 그룹(조)별 박스 생성
      const isSingles = matchDiscipline === 'SINGLES';
      const pool = [...selectedParticipants];
      if (autoBalanceOption === 'BALANCE') {
        pool.sort((a, b) => getPlayerWeight(b) - getPlayerWeight(a));
      } else {
        pool.sort(() => Math.random() - 0.5);
      }

      const entries: { p1: ParticipantPlayer; p2?: ParticipantPlayer; combinedWeight: number }[] = [];
      if (isSingles) {
        pool.forEach((p) => {
          entries.push({ p1: p, combinedWeight: getPlayerWeight(p) });
        });
      } else {
        const usableCount = Math.floor(pool.length / 2) * 2;
        const half = usableCount / 2;
        if (autoBalanceOption === 'BALANCE' && usableCount >= 4) {
          // 고-저 스네이크 매칭으로 모든 복식팀의 전력 합산을 균등화
          for (let i = 0; i < half; i++) {
            const p1 = pool[i];
            const p2 = pool[usableCount - 1 - i];
            entries.push({ p1, p2, combinedWeight: getPlayerWeight(p1) + getPlayerWeight(p2) });
          }
        } else {
          for (let i = 0; i < usableCount; i += 2) {
            const p1 = pool[i];
            const p2 = pool[i + 1];
            entries.push({ p1, p2, combinedWeight: getPlayerWeight(p1) + getPlayerWeight(p2) });
          }
        }
      }

      // 전력순 정렬 후 스네이크 방식으로 예선 조(1조, 2조, 3조...)에 균등 배치 + 상위 시드 자동 부여
      const sortedEntries =
        autoBalanceOption === 'BALANCE'
          ? [...entries].sort((a, b) => b.combinedWeight - a.combinedWeight)
          : entries;

      const totalEntries = Math.max(2, sortedEntries.length);
      const gCount = Math.max(
        1,
        qualifyingGroupCount || Math.max(1, Math.round(totalEntries / 4))
      );

      const boxes: ManualTourGroupBox[] = Array.from({ length: gCount }, (_, idx) => ({
        groupId: `G${idx + 1}`,
        groupName: `${idx + 1}조`,
        slots: [],
      }));

      sortedEntries.forEach((entry, idx) => {
        const roundIdx = Math.floor(idx / gCount);
        const pos = idx % gCount;
        const gIdx = roundIdx % 2 === 0 ? pos : gCount - 1 - pos;
        boxes[gIdx].slots.push({
          slotId: `auto_slot_${Date.now()}_${idx}`,
          player1Id: entry.p1.id,
          player2Id: entry.p2?.id,
          seed: idx < gCount ? idx + 1 : undefined,
        });
      });

      setManualTourGroups(boxes);

      // 조별 예선 N-1 경기 생성 및 코트별 조 중복 방지 배정
      let matchOrder = 0;
      boxes.forEach((g, gIdx) => {
        const assignedCourt = courts[gIdx % courts.length];
        const validSlots = g.slots.filter((s) => s.player1Id);
        const targetMatches = Math.max(0, validSlots.length - 1);
        for (let mIdx = 0; mIdx < targetMatches; mIdx++) {
          const sA = validSlots[mIdx];
          const sB = validSlots[(mIdx + 1) % validSlots.length];
          const pA1 = selectedParticipants.find((p) => p.id === sA.player1Id);
          const pA2 = sA.player2Id ? selectedParticipants.find((p) => p.id === sA.player2Id) : pA1;
          const pB1 = selectedParticipants.find((p) => p.id === sB.player1Id);
          const pB2 = sB.player2Id ? selectedParticipants.find((p) => p.id === sB.player2Id) : pB1;
          if (!pA1 || !pB1) continue;
          const teamA: [ParticipantPlayer, ParticipantPlayer] = [pA1, pA2 || pA1];
          const teamB: [ParticipantPlayer, ParticipantPlayer] = [pB1, pB2 || pB1];
          const weights = calcMatchWeights(teamA, teamB);
          generated.push({
            id: `match_tour_${g.groupId}_${Date.now()}_${mIdx}`,
            round: 1,
            roundName: `예선 ${g.groupName} 제 ${mIdx + 1}경기`,
            courtNumber: assignedCourt,
            teamA,
            teamB,
            ...weights,
            scoreA: 0,
            scoreB: 0,
            status: mIdx === 0 ? 'playing' : 'waiting',
          });
          matchOrder++;
        }
      });
    }

    setAssignedMatches(generated);
  };

  // 수동 방식: 관리자가 직접 선택한 코트와 4명의 선수를 대진에 추가
  const handleAddManualMatch = () => {
    const pA1 = selectedParticipants.find((p) => p.id === manualTeamA1);
    const pA2 = selectedParticipants.find((p) => p.id === manualTeamA2);
    const pB1 = selectedParticipants.find((p) => p.id === manualTeamB1);
    const pB2 = selectedParticipants.find((p) => p.id === manualTeamB2);

    if (!pA1 || !pA2 || !pB1 || !pB2) {
      alert('Team A(2명)와 Team B(2명) 선수를 모두 선택해 주세요.');
      return;
    }

    const uniqueIds = new Set([pA1.id, pA2.id, pB1.id, pB2.id]);
    if (uniqueIds.size < 4) {
      alert('한 경기에 동일한 선수가 중복 배치되었습니다. 서로 다른 4명의 선수를 선택해 주세요.');
      return;
    }

    const weights = calcMatchWeights([pA1, pA2], [pB1, pB2]);
    const newMatch: AssignedMatch = {
      id: `match_manual_${Date.now()}`,
      round: assignedMatches.length + 1,
      roundName:
        manualRoundName.trim() ||
        (tournamentMode === 'TOURNAMENT' ? '토너먼트 본선' : `제 ${assignedMatches.length + 1} 라운드`),
      courtNumber: manualCourt,
      teamA: [pA1, pA2],
      teamB: [pB1, pB2],
      ...weights,
      scoreA: 0,
      scoreB: 0,
      status: 'playing',
    };

    setAssignedMatches((prev) => [...prev, newMatch]);
    if (!selectedCourts.includes(manualCourt)) {
      setSelectedCourts((prev) => [...prev, manualCourt].sort((a, b) => a - b));
    }
  };

  // 배정된 매치의 코트 번호 또는 선수 수동 변경 시 실력 밸런스 실시간 재계산
  const handleUpdateMatchCourt = (matchId: string, newCourt: number) => {
    setAssignedMatches((prev) =>
      prev.map((m) => (m.id === matchId ? { ...m, courtNumber: newCourt } : m))
    );
  };

  // 동일 코트 내 경기 순서 변경 (팀 구성·전력 점수·실력차 100% 보존, 게임 1..N 재정렬)
  const handleMoveAssignedMatchOrder = (matchId: string, direction: 'up' | 'down') => {
    setAssignedMatches((prev) => {
      const targetIdx = prev.findIndex((m) => m.id === matchId);
      if (targetIdx === -1) return prev;
      const targetCourt = prev[targetIdx].courtNumber;

      // 동일 코트에 속한 경기들의 원본 배열 인덱스 목록 추출
      const sameCourtIndices: number[] = [];
      prev.forEach((m, idx) => {
        if (m.courtNumber === targetCourt) sameCourtIndices.push(idx);
      });

      const posInCourt = sameCourtIndices.indexOf(targetIdx);
      const swapPosInCourt = direction === 'up' ? posInCourt - 1 : posInCourt + 1;
      if (swapPosInCourt < 0 || swapPosInCourt >= sameCourtIndices.length) return prev;

      const swapIdx = sameCourtIndices[swapPosInCourt];
      const next = [...prev];
      // 매치업 객체 통째로 자리 교환 (팀 구성/선수/전력 점수 불변)
      const temp = next[targetIdx];
      next[targetIdx] = next[swapIdx];
      next[swapIdx] = temp;

      // 해당 코트의 게임 번호(round: 1..N) 및 상태 재정렬
      let seq = 1;
      return next.map((m) => {
        if (m.courtNumber !== targetCourt) return m;
        const gameNum = seq++;
        const updatedRoundName = m.roundName
          ? m.roundName.replace(/제\s*\d+\s*경기/, `제 ${gameNum}경기`)
          : `제 ${gameNum}경기`;
        return {
          ...m,
          round: gameNum,
          roundName: updatedRoundName,
          status: m.status === 'completed' ? 'completed' : gameNum === 1 ? 'playing' : 'waiting',
        };
      });
    });
  };

  const handleUpdateMatchPlayer = (
    matchId: string,
    team: 'teamA' | 'teamB',
    slotIdx: 0 | 1,
    playerId: string
  ) => {
    const found = selectedParticipants.find((p) => p.id === playerId);
    if (!found) return;
    setAssignedMatches((prev) => {
      const targetMatch = prev.find((m) => m.id === matchId);
      if (!targetMatch) return prev;
      const prevPlayer = targetMatch[team][slotIdx];
      if (prevPlayer && prevPlayer.id === found.id) return prev;

      // 1) 전체 매치업(동일 경기 내 다른 슬롯 포함 + 다른 코트/경기)에서 대상 선수 Y가 이미 배정되어 있는지 탐색
      let existingLoc: { mId: string; tKey: 'teamA' | 'teamB'; sIdx: 0 | 1 } | null = null;
      // 동일 경기 내 다른 슬롯 우선 탐색
      (['teamA', 'teamB'] as const).forEach((tKey) => {
        ([0, 1] as const).forEach((sIdx) => {
          if (tKey === team && sIdx === slotIdx) return;
          if (!existingLoc && targetMatch[tKey][sIdx]?.id === found.id) {
            existingLoc = { mId: targetMatch.id, tKey, sIdx };
          }
        });
      });
      // 다른 경기/코트 슬롯 탐색
      if (!existingLoc) {
        for (const m of prev) {
          if (m.id === matchId) continue;
          for (const tKey of ['teamA', 'teamB'] as const) {
            for (const sIdx of [0, 1] as const) {
              if (m[tKey][sIdx]?.id === found.id) {
                existingLoc = { mId: m.id, tKey, sIdx };
                break;
              }
            }
            if (existingLoc) break;
          }
          if (existingLoc) break;
        }
      }

      // 2) 맞교환(스왑) 또는 미배정 선수 대체 적용 + 양쪽 경기 전력/실력차 즉시 재계산
      return prev.map((m) => {
        const isTarget = m.id === matchId;
        const isSwapPartner = existingLoc !== null && m.id === existingLoc.mId;
        if (!isTarget && !isSwapPartner) return m;

        const nextA: [ParticipantPlayer, ParticipantPlayer] = [m.teamA[0], m.teamA[1]];
        const nextB: [ParticipantPlayer, ParticipantPlayer] = [m.teamB[0], m.teamB[1]];

        if (isSwapPartner && existingLoc && prevPlayer) {
          if (existingLoc.tKey === 'teamA') nextA[existingLoc.sIdx] = prevPlayer;
          else nextB[existingLoc.sIdx] = prevPlayer;
        }
        if (isTarget) {
          if (team === 'teamA') nextA[slotIdx] = found;
          else nextB[slotIdx] = found;
        }

        const weights = calcMatchWeights(nextA, nextB);
        return { ...m, teamA: nextA, teamB: nextB, ...weights };
      });
    });
  };

  const handleRemoveMatch = (matchId: string) => {
    setAssignedMatches((prev) => prev.filter((m) => m.id !== matchId));
  };

  // 최종 대회 생성 / 수정 내용 저장 & 실시간 코트/대진표 앱 자동 연동 (빈 그룹/조 틀 선 생성 지원)
  const handleLaunchTournament = () => {
    if (!tournamentTitle.trim()) {
      alert('대회명을 입력해 주세요.');
      return;
    }

    if (isEditMode) {
      const confirmMsg =
        '이미 완료·진행 중인 경기는 유지되며, 대기 중인 대진표만 새 인원 기준으로 업데이트됩니다. 적용하시겠습니까?';
      if (!window.confirm(confirmMsg)) {
        return;
      }
    } else if (assignedMatches.length === 0) {
      const confirmEmpty = window.confirm(
        '아직 배정된 경기가 없습니다.\n지정한 그룹/조 수만큼 빈 그룹 틀(0명/대기 상태)을 먼저 생성하고, 나중에 인원·팀을 채워 넣으시겠습니까?'
      );
      if (!confirmEmpty) {
        return;
      }
    }

    // 대회 유형별 초기 빈 그룹/조 명명 규칙 적용:
    // - KDK 방식: A그룹, B그룹, C그룹... (String.fromCharCode(65 + i) + '그룹')
    // - 토너먼트 방식: 1조, 2조, 3조... (`${i + 1}조`)
    const finalGroups: string[] =
      tournamentMode === 'TOURNAMENT'
        ? Array.from(
            { length: Math.max(1, qualifyingGroupCount || 2) },
            (_, idx) => `${idx + 1}조`
          )
        : Array.from(
            { length: Math.max(1, groups.length || selectedCourts.length || 2) },
            (_, idx) => `${String.fromCharCode(65 + idx)}그룹`
          );

    const preservedGroupCourtMap: Record<string, number[]> = {};
    finalGroups.forEach((g, idx) => {
      const legacyKey = groups[idx];
      const rawAssigned = groupCourtMap[g] || (legacyKey ? groupCourtMap[legacyKey] : []) || [];
      const validCourts = rawAssigned.filter((c) => selectedCourts.includes(c));
      preservedGroupCourtMap[g] =
        validCourts.length > 0
          ? validCourts
          : selectedCourts[idx] !== undefined
          ? [selectedCourts[idx]]
          : [];
    });

    // 토너먼트 모드에서 경기가 아직 0건일 때 지정한 조 수만큼 '1조, 2조, 3조...' 빈 조 틀 선 생성 저장
    if (tournamentMode === 'TOURNAMENT' && useGroupQualifying && assignedMatches.length === 0) {
      const emptyBoxCount = Math.max(1, qualifyingGroupCount || 2);
      const emptyTourGroups = Array.from({ length: emptyBoxCount }, (_, idx) => ({
        groupId: `G${idx + 1}`,
        groupName: `${idx + 1}조`,
        teams: [],
      }));
      try {
        localStorage.setItem('sun_tennis_manual_tour_groups_v1', JSON.stringify(emptyTourGroups));
      } catch {}
    }

    const config: TournamentConfig = {
      id: activeTournament?.id || `tour_${Date.now()}`,
      title: tournamentTitle.trim(),
      mode: tournamentMode,
      matchDiscipline: tournamentMode === 'TOURNAMENT' ? matchDiscipline : 'DOUBLES',
      useGroupQualifying: tournamentMode === 'TOURNAMENT' ? useGroupQualifying : false,
      qualifyingAdvanceCount: tournamentMode === 'TOURNAMENT' ? qualifyingAdvanceCount : 2,
      qualifyingAssignMode: tournamentMode === 'TOURNAMENT' ? qualifyingAssignMode : 'SNAKE_AUTO',
      qualifyingGroupCount: tournamentMode === 'TOURNAMENT' ? qualifyingGroupCount : undefined,
      qualifyingTeamsPerGroup: tournamentMode === 'TOURNAMENT' ? qualifyingTeamsPerGroup : undefined,
      assignmentType,
      courtsCount: selectedCourts.length,
      selectedCourts,
      minGamesPerPlayer,
      participants: selectedParticipants,
      matches: assignedMatches,
      groups: finalGroups.map((g, idx) => {
        const legacyKey = groups[idx];
        return {
          groupId: tournamentMode === 'TOURNAMENT' ? `G${idx + 1}` : g,
          groupName: g,
          playerIds: groupPlayerMap[g] || (legacyKey ? groupPlayerMap[legacyKey] : []) || [],
          assignedCourts: preservedGroupCourtMap[g] || [],
        };
      }),
      groupCourtMap: preservedGroupCourtMap,
      status: activeTournament?.status || 'ongoing',
      createdAt: activeTournament?.createdAt || new Date().toISOString(),
    };

    onApplyTournament(config);
  };

  const allStepsOpen = openSteps.step1 && openSteps.step2 && openSteps.step3 && openSteps.step4;

  // [+ 새 대회 개설] 모달(isModal === true) 내부가 아닌 일반 화면에 인라인으로 호출되었을 경우 중복 렌더링 방지
  if (!isModal) {
    return null;
  }

  return (
    <div className="space-y-3">
      {/* 상단 안내 배너 & 전체 펼치기/접기 */}
      <div className="bg-gradient-to-r from-red-950/90 via-slate-900 to-amber-950/80 border border-amber-500/30 rounded-2xl p-3.5 shadow-xl">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${isEditMode ? 'bg-emerald-500 text-slate-950' : 'bg-red-500 text-white'}`}>
              {isEditMode ? 'EDIT TOURNAMENT' : 'NEW TOURNAMENT'}
            </span>
            <span className="text-xs font-extrabold text-amber-300">
              {isEditMode
                ? '진행중 대회 수정 · 선수 추가 · 그룹/코트 조정 콘솔'
                : '새 대회 개설 · 코트/선수 배정 콘솔'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => toggleAllSteps(!allStepsOpen)}
              className="text-[10px] font-black px-2.5 py-1 rounded-xl bg-slate-950/90 hover:bg-slate-800 text-amber-300 border border-amber-500/30 cursor-pointer transition"
            >
              {allStepsOpen ? '📁 단계 모두 접기 ▲' : '📂 단계 모두 펼치기 ▼'}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="w-7 h-7 rounded-full bg-slate-950 hover:bg-slate-800 text-slate-300 hover:text-white flex items-center justify-center font-bold text-xs border border-slate-700 cursor-pointer transition"
                title="닫기"
              >
                ✕
              </button>
            )}
          </div>
        </div>
        <p className="text-[11px] text-slate-300 mt-1.5 leading-relaxed">
          {isEditMode
            ? '중도 합류 선수를 추가하고 그룹 및 코트를 재조정할 수 있습니다. 이미 완료·진행 중인 경기는 안전하게 보존되며 대기 중인 대진표만 갱신됩니다.'
            : allStepsOpen
            ? '대회명 → 방식 → 참여선수 → 코트·선수 배정 4단계가 모두 펼쳐져 있습니다. 순서대로 설정 후 맨 아래 버튼을 누르면 새 대회가 즉시 개설됩니다.'
            : '각 단계의 [수정 ▼] 또는 상단 [단계 모두 펼치기]를 눌러 순서대로 설정 후 맨 아래 버튼을 누르면 새 대회가 개설됩니다.'}
        </p>
      </div>

      {/* ================================================================= */}
      {/* STEP 1. 대회명 생성 (접기/펼치기) */}
      {/* ================================================================= */}
      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-3.5 shadow-xl space-y-3">
        <button
          type="button"
          onClick={() => toggleStep('step1')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-full bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0">
              1
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">새 대회명 입력</h3>
              <p className="text-[10px] text-amber-300 truncate">{tournamentTitle || '미입력'}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isTitleConfirmed && (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/80 px-2 py-0.5 rounded-full border border-emerald-500/30">
                ✓ 설정됨
              </span>
            )}
            <span className="text-[10px] font-black px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-amber-300">
              {openSteps.step1 ? '접기 ▲' : '수정 ▼'}
            </span>
          </div>
        </button>

        {openSteps.step1 && (
          <div className="space-y-3 pt-2.5 border-t border-slate-800">
            <div className="flex flex-wrap gap-1.5">
              {[
                '2026년 11월 정기 월례회',
                '제5회 썬 테니스 클럽 챔피언십',
                '주말 번개 KDK 실력균형 대회',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setTournamentTitle(preset);
                    setIsTitleConfirmed(true);
                  }}
                  className="text-[10px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={tournamentTitle}
                onChange={(e) => setTournamentTitle(e.target.value)}
                placeholder="생성할 대회명을 입력하세요"
                className="flex-1 px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400 font-bold"
              />
              <button
                type="button"
                onClick={() => {
                  if (!tournamentTitle.trim()) {
                    alert('대회명을 입력해 주세요.');
                    return;
                  }
                  setIsTitleConfirmed(true);
                }}
                className="px-4 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl text-xs transition shadow-md cursor-pointer shrink-0"
              >
                대회명 확정
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* STEP 2. 대회방식 선택 (접기/펼치기) */}
      {/* ================================================================= */}
      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-3.5 shadow-xl space-y-3">
        <button
          type="button"
          onClick={() => toggleStep('step2')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0">
              2
            </span>
            <h3 className="text-sm font-black text-white">대회 방식 선택 (토너먼트 / KDK)</h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-black text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded-full border border-amber-400/30">
              {tournamentMode === 'TOURNAMENT' ? '🏆 토너먼트' : '🔄 KDK 리그'}
            </span>
            <span className="text-[10px] font-black px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-amber-300">
              {openSteps.step2 ? '접기 ▲' : '수정 ▼'}
            </span>
          </div>
        </button>

        {openSteps.step2 && (
          <>
          <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-800">
            <button
              type="button"
              onClick={() => {
                setTournamentMode('TOURNAMENT');
                setManualRoundName('토너먼트 본선');
              }}
              className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                tournamentMode === 'TOURNAMENT'
                  ? 'bg-gradient-to-br from-amber-500/20 via-slate-900 to-orange-500/10 border-amber-400 shadow-lg shadow-amber-500/15 scale-[1.01]'
                  : 'bg-slate-950/90 border-slate-800 hover:border-slate-700 text-slate-400'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-2xl">🏆</span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                    tournamentMode === 'TOURNAMENT'
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {tournamentMode === 'TOURNAMENT' ? '✓ 선택됨' : '선택하기'}
                </span>
              </div>
              <p className="text-sm font-black text-white">토너먼트 (Tournament)</p>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                고정 파트너 복식조 · 조별 예선 및 본선 4강/결승 브래킷
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setTournamentMode('KDK');
                setManualRoundName('제 1 라운드');
              }}
              className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                tournamentMode === 'KDK'
                  ? 'bg-gradient-to-br from-emerald-500/20 via-slate-900 to-teal-500/10 border-emerald-400 shadow-lg shadow-emerald-500/15 scale-[1.01]'
                  : 'bg-slate-950/90 border-slate-800 hover:border-slate-700 text-slate-400'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-2xl">🔄</span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                    tournamentMode === 'KDK'
                      ? 'bg-emerald-400 text-slate-950'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {tournamentMode === 'KDK' ? '✓ 선택됨' : '선택하기'}
                </span>
              </div>
              <p className="text-sm font-black text-white">KDK (실력균형 순환 리그)</p>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                팀 간 경기 실력 차이가 없도록 파트너/상대 자동 밸런싱 매칭
              </p>
            </button>
          </div>

          {/* 토너먼트 방식 선택 시: 경기 종목 선택 (복식 2vs2 기본 / 단식 1vs1) */}
          {tournamentMode === 'TOURNAMENT' && (
            <div className="mt-3.5 bg-slate-950/90 border border-amber-500/30 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                  <span>🎾</span> 토너먼트 경기 종목 선택
                </span>
                <span className="text-[10px] text-amber-200 font-bold bg-amber-400/10 px-2 py-0.5 rounded-full border border-amber-400/20">
                  선택: {matchDiscipline === 'SINGLES' ? '단식 (1인 vs 1인)' : '복식 (2인 1팀 vs 2인 1팀)'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMatchDiscipline('DOUBLES')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-black border transition-all cursor-pointer text-center ${
                    matchDiscipline === 'DOUBLES'
                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md'
                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-400/50'
                  }`}
                >
                  👥 복식 (2인 1팀 vs 2인 1팀)
                </button>
                <button
                  type="button"
                  onClick={() => setMatchDiscipline('SINGLES')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-black border transition-all cursor-pointer text-center ${
                    matchDiscipline === 'SINGLES'
                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md'
                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-400/50'
                  }`}
                >
                  👤 단식 (1인 vs 1인)
                </button>
              </div>
            </div>
          )}

          {/* KDK 방식 선택 시: 인당 게임 수 선택 (최소 2게임 ~ 최대 6게임) */}
          {tournamentMode === 'KDK' && (
            <div className="mt-3.5 bg-slate-950/90 border border-emerald-500/30 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                  <span>🎯</span> 참여선수 1인당 게임 수 선택 (최소 2게임 ~ 최대 6게임)
                </span>
                <span className="text-[10px] text-amber-300 font-bold bg-amber-400/10 px-2 py-0.5 rounded-full border border-amber-400/20">
                  선택: 인당 {minGamesPerPlayer}게임 (KDK 표준)
                </span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                각 선수의 출전 횟수가 <strong>{minGamesPerPlayer}게임</strong>으로 균등하게 배분되도록 대진표를 자동 생성합니다.
              </p>
              <div className="grid grid-cols-5 gap-2">
                {[2, 3, 4, 5, 6].map((gCount) => {
                  const isSelected = minGamesPerPlayer === gCount;
                  return (
                    <button
                      key={gCount}
                      type="button"
                      onClick={() => {
                        setMinGamesPerPlayer(gCount);
                        setKdkRoundsCount(gCount);
                      }}
                      className={`py-2 px-1 rounded-xl text-xs font-black border transition-all cursor-pointer text-center ${
                        isSelected
                          ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 border-emerald-400 shadow-md font-extrabold scale-[1.02]'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      <div className="text-sm font-black">{gCount}게임</div>
                      <div className="text-[9px] opacity-80 mt-0.5">
                        {gCount === 3 || gCount === 4 ? '추천' : `${gCount}R`}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* 홀수/잔여 매치 안내 배지 */}
              {selectedParticipants.length > 0 && (
                <div className="pt-1 flex items-center justify-between text-[10px] text-slate-400 flex-wrap gap-1">
                  <span>
                    총 {selectedParticipants.length}명 참여 시 총 경기 수: 약{' '}
                    <strong className="text-emerald-300">
                      {Math.ceil((selectedParticipants.length * minGamesPerPlayer) / 4)}경기
                    </strong>
                  </span>
                  {(selectedParticipants.length * minGamesPerPlayer) % 4 !== 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">
                      ℹ️ 인원/경기수 조합에 따라 일부 선수가 1게임 추가 출전할 수 있습니다.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          </>
        )}
      </div>

      {/* ================================================================= */}
      {/* 중간 액션: 회원 공지 팝업 발송 (참석 희망 / 불참 응답 받기) */}
      {/* ================================================================= */}
      <div className="bg-gradient-to-r from-indigo-950/90 via-slate-900 to-emerald-950/80 border border-indigo-500/40 rounded-2xl p-3.5 shadow-xl space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 text-[10px] font-black">
                중간 액션 · 공지 팝업
              </span>
              <h4 className="text-xs sm:text-sm font-black text-white truncate">
                전 회원 새 대회 개설 알림 팝업 발송
              </h4>
            </div>
            <p className="text-[11px] text-slate-300 mt-1">
              1번(대회명)·2번(방식) 입력 후 팝업을 발송하면, 회원이 누른 <strong className="text-emerald-300">참석 희망</strong>이 3번 참여선수에 자동 반영됩니다.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSendTournamentPopup}
            className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-500 to-emerald-500 hover:from-indigo-400 hover:to-emerald-400 text-white font-black text-xs shadow-lg cursor-pointer whitespace-nowrap shrink-0 transition"
          >
            {activeAnnouncement ? '🔄 공지 팝업 재발송' : '📢 회원 공지 팝업 발송'}
          </button>
        </div>

        {activeAnnouncement && (() => {
          const vals = Object.values(activeAnnouncement.attendances || {});
          const attCnt = vals.filter((v) => v.status === 'attending').length;
          const decCnt = vals.filter((v) => v.status === 'declined').length;
          return (
            <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1 border-t border-slate-800/80">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                ✓ 발송 완료 ({activeAnnouncement.name})
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-950/80 text-emerald-300 border border-emerald-500/30 font-bold">
                참석 희망 {attCnt}명
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 font-bold">
                불참 응답 {decCnt}명
              </span>
            </div>
          );
        })()}

        {announcementFeedback && (
          <p className="text-[11px] font-bold text-emerald-300 bg-emerald-950/60 border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
            {announcementFeedback}
          </p>
        )}
      </div>

      {/* ================================================================= */}
      {/* STEP 3. 참여선수 선택 (접기/펼치기) */}
      {/* ================================================================= */}
      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-3.5 shadow-xl space-y-3.5">
        <button
          type="button"
          onClick={() => toggleStep('step3')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0">
              3
            </span>
            <h3 className="text-sm font-black text-white">
              참여선수 선택 (가입 · 미가입 · 임의선수)
            </h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-black text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-full border border-amber-400/30">
              {selectedParticipants.length}명
            </span>
            <span className="text-[10px] font-black px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-amber-300">
              {openSteps.step3 ? '접기 ▲' : '수정 ▼'}
            </span>
          </div>
        </button>

        {openSteps.step3 && (
          <div className="space-y-3.5 pt-2.5 border-t border-slate-800">

        {/* 가입회원 / 미가입회원 필터 탭 & 전체 선택 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-[11px] font-bold gap-1">
            <button
              type="button"
              onClick={() => setPlayerFilterTab('ALL')}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                playerFilterTab === 'ALL'
                  ? 'bg-amber-400 text-slate-950 font-black'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              전체 ({allAvailablePlayers.length})
            </button>
            <button
              type="button"
              onClick={() => setPlayerFilterTab('MEMBER')}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                playerFilterTab === 'MEMBER'
                  ? 'bg-emerald-400 text-slate-950 font-black'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              🟢 가입회원 ({allAvailablePlayers.filter((p) => !p.isGuest).length})
            </button>
            <button
              type="button"
              onClick={() => setPlayerFilterTab('GUEST')}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                playerFilterTab === 'GUEST'
                  ? 'bg-amber-400 text-slate-950 font-black'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              🟠 미가입/임의선수 ({allAvailablePlayers.filter((p) => p.isGuest).length})
            </button>
          </div>

          <button
            type="button"
            onClick={handleSelectAllPlayers}
            className="text-[10px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold cursor-pointer"
          >
            {selectedParticipants.length === allAvailablePlayers.length ? '전체 선택 해제' : '전체 선수 선택'}
          </button>
        </div>

        {/* 선수 선택 그리드 (참석 희망 → 미응답 → 불참 응답 순 정렬) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-60 overflow-y-auto p-1">
          {[...filteredPlayers]
            .sort((a, b) => {
              const stA = activeAnnouncement?.attendances?.[a.id]?.status || 'pending';
              const stB = activeAnnouncement?.attendances?.[b.id]?.status || 'pending';
              const rank = (s: string) => (s === 'attending' ? 0 : s === 'pending' ? 1 : 2);
              return rank(stA) - rank(stB);
            })
            .map((player) => {
            const isSelected = selectedParticipants.some((p) => p.id === player.id);
            const attStatus = activeAnnouncement?.attendances?.[player.id]?.status || 'pending';
            const isDeclined = attStatus === 'declined';
            const isAttending = attStatus === 'attending';
            const displayName = getDisambiguatedName(player, allAvailablePlayers);
            return (
              <button
                key={player.id}
                type="button"
                onClick={() => {
                  if (isSelected) {
                    setAdminDeselectedIds((prev) => new Set(prev).add(player.id));
                  } else {
                    setAdminDeselectedIds((prev) => {
                      const next = new Set(prev);
                      next.delete(player.id);
                      return next;
                    });
                  }
                  togglePlayerSelection(player);
                }}
                className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between cursor-pointer ${
                  isSelected
                    ? player.isGuest
                      ? 'bg-amber-950/70 border-amber-400 text-white shadow-sm'
                      : 'bg-emerald-950/70 border-emerald-400 text-white shadow-sm'
                    : isDeclined
                    ? 'bg-slate-950/40 border-slate-800/70 text-slate-400 opacity-50 grayscale hover:opacity-80'
                    : player.isGuest
                    ? 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-amber-500/50'
                    : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-emerald-500/50'
                }`}
              >
                <div className="truncate pr-1">
                  <div className="flex items-center gap-1 truncate">
                    <span
                      className={`text-xs font-bold truncate ${
                        isDeclined && !isSelected
                          ? 'text-slate-400'
                          : player.isGuest
                          ? 'text-amber-200'
                          : 'text-emerald-200'
                      }`}
                    >
                      {displayName}
                    </span>
                    {isAttending && (
                      <span className="text-[9px] px-1 py-0.2 rounded bg-emerald-500/25 text-emerald-200 border border-emerald-400/50 font-black shrink-0">
                        팝업 참석 희망
                      </span>
                    )}
                    {isDeclined && !isSelected && (
                      <span className="text-[9px] px-1 py-0.2 rounded bg-slate-800 text-slate-400 border border-slate-700 font-bold shrink-0">
                        불참 응답
                      </span>
                    )}
                    {isDeclined && isSelected && (
                      <span className="text-[9px] px-1 py-0.2 rounded bg-amber-500/25 text-amber-200 border border-amber-400/50 font-black shrink-0">
                        불참 → 관리자 추가
                      </span>
                    )}
                    {!isAttending && !isDeclined && (
                      player.isGuest ? (
                        <span className="text-[9px] px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold shrink-0">
                          임의
                        </span>
                      ) : (
                        <span className="text-[9px] px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold shrink-0">
                          회원
                        </span>
                      )
                    )}
                  </div>
                </div>
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                    isSelected
                      ? player.isGuest
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-emerald-400 text-slate-950'
                      : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {isSelected ? '✓' : '+'}
                </span>
              </button>
            );
          })}
        </div>

        {/* 미가입 회원 및 임의 선수 이름 직접 등록 (접힘/펼침 토글 섹션) */}
        <div className="bg-slate-950/90 border border-amber-500/30 rounded-2xl overflow-hidden transition-all">
          <button
            type="button"
            onClick={() => setIsGuestFormOpen((prev) => !prev)}
            className="w-full flex items-center justify-between px-3.5 py-3 text-left hover:bg-slate-900/70 transition-colors cursor-pointer"
            aria-expanded={isGuestFormOpen}
          >
            <span className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
              <span>✍️</span> 임의 선수 등록 (가입·비가입)
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-300 bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-700/80 whitespace-nowrap shrink-0">
              <span>{isGuestFormOpen ? '접기' : '열기'}</span>
              <span className="text-[10px]">{isGuestFormOpen ? '▲' : '▼'}</span>
            </span>
          </button>

          {isGuestFormOpen && (
            <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-800/80 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-300 font-medium">
                  미가입 회원 또는 임의 선수 이름을 직접 등록합니다.
                </span>
                <span className="text-[10px] text-slate-400">쉼표(,)로 여러 명 동시 등록 가능</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={guestNameInput}
                  onChange={(e) => setGuestNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddGuestPlayer();
                    }
                  }}
                  placeholder="임의 선수 이름 입력 (예: 홍길동 또는 홍길동, 이순신)"
                  className="sm:col-span-6 px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
                <select
                  value={guestGradeInput}
                  onChange={(e) => setGuestGradeInput(e.target.value)}
                  className="sm:col-span-3 px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-amber-300 font-bold focus:outline-none"
                >
                  {GRADE_OPTIONS.map((g) => (
                    <option key={g} value={g}>
                      {g} (실력 {GRADE_WEIGHTS[g] || 6}점)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleAddGuestPlayer()}
                  className="sm:col-span-3 py-2 px-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-black rounded-xl text-xs transition shadow-md cursor-pointer"
                >
                  + 임의 선수 등록
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 현재 대회 참여 확정 선수 목록 */}
        {selectedParticipants.length > 0 && (
          <div className="bg-slate-950/90 border border-slate-800/80 rounded-2xl p-3.5">
            <div className="flex justify-between items-center mb-1.5">
              <p className="text-[10px] text-slate-400 font-bold">
                현재 대회 참여 확정 선수 ({selectedParticipants.length}명: 가입회원{' '}
                {selectedParticipants.filter((p) => !p.isGuest).length}명 / 미가입·임의선수{' '}
                {selectedParticipants.filter((p) => p.isGuest).length}명):
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedParticipants.map((p, idx) => {
                const displayName = getDisambiguatedName(p, selectedParticipants);
                return (
                  <span
                    key={p.id}
                    onClick={() => togglePlayerSelection(p)}
                    title="클릭 시 선택 해제"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition shadow-sm ${
                      p.isGuest
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-red-500/20 hover:border-red-500/50 hover:text-red-300'
                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-red-500/20 hover:border-red-500/50 hover:text-red-300'
                    }`}
                  >
                    <span>
                      {idx + 1}. {displayName}
                    </span>
                    <span className="text-[10px] opacity-75 font-normal">✕</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* STEP 4. 코트 배정 및 실력균형 자동배정 / 수동배정 (접기/펼치기) */}
      {/* ================================================================= */}
      <div className="bg-slate-900 border border-slate-750 rounded-2xl p-3.5 shadow-xl space-y-3.5">
        <button
          type="button"
          onClick={() => toggleStep('step4')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0">
              4
            </span>
            <h3 className="text-sm font-black text-white">
              코트 배정 및 선수 배치 (자동방식 / 수동방식)
            </h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-black text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-400/30">
              {selectedCourts.length}코트·{assignedMatches.length}경기
            </span>
            <span className="text-[10px] font-black px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-amber-300">
              {openSteps.step4 ? '접기 ▲' : '수정 ▼'}
            </span>
          </div>
        </button>

        {openSteps.step4 && (
          <div className="space-y-4 pt-2.5 border-t border-slate-800">
        {/* 가용 코트 번호 선택 및 코트 수 조절 (+/-) */}
        <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-2.5">
          <div className="flex justify-between items-center gap-2">
            <span className="text-xs font-bold text-slate-300">🎾 사용할 코트 지정</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-xs font-black text-amber-400 bg-slate-900 px-2 py-0.5 rounded-lg border border-slate-700 whitespace-nowrap">
                총 {totalCourtCount}개 코트
              </span>
              <button
                type="button"
                onClick={() => {
                  if (totalCourtCount <= 1) return;
                  const nextTotal = totalCourtCount - 1;
                  setTotalCourtCount(nextTotal);
                  setSelectedCourts((prev) => {
                    const filtered = prev.filter((c) => c <= nextTotal);
                    return filtered.length > 0 ? filtered : [1];
                  });
                }}
                disabled={totalCourtCount <= 1}
                title="코트 1개 줄이기 (-)"
                className="w-7 h-7 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-300 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center font-black text-sm cursor-pointer shrink-0"
              >
                －
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextTotal = Math.min(20, totalCourtCount + 1);
                  setTotalCourtCount(nextTotal);
                  setSelectedCourts((prev) =>
                    prev.includes(nextTotal) ? prev : [...prev, nextTotal].sort((a, b) => a - b)
                  );
                }}
                disabled={totalCourtCount >= 20}
                title="코트 1개 늘리기 (+)"
                className="w-7 h-7 rounded-lg bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/40 text-emerald-300 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center font-black text-sm cursor-pointer shrink-0"
              >
                ＋
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Array.from(
              { length: Math.max(1, totalCourtCount, selectedCourts.length > 0 ? Math.max(...selectedCourts) : 1) },
              (_, idx) => idx + 1
            ).map((cNum) => {
              const active = selectedCourts.includes(cNum);
              return (
                <button
                  key={cNum}
                  type="button"
                  onClick={() => toggleCourtNumber(cNum)}
                  className={`min-w-[54px] px-2.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md'
                      : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {cNum}코트
                </button>
              );
            })}
          </div>
        </div>

        {/* [토너먼트 전용 4단계] 예선전 운영방식 & 본선 진출 기준 (참여선수 수 기반 자동 균등 조 배정) */}
        {tournamentMode === 'TOURNAMENT' && (() => {
          const isSingles = matchDiscipline === 'SINGLES';
          const unit = isSingles ? '명' : '팀';
          const totalEntries = isSingles
            ? selectedParticipants.length
            : Math.floor(selectedParticipants.length / 2);
          const autoGroups = totalEntries <= 5 ? 1 : Math.max(2, Math.round(totalEntries / 4));
          const minPerGroup = autoGroups > 0 ? Math.floor(totalEntries / autoGroups) : 0;
          const maxPerGroup = autoGroups > 0 ? Math.ceil(totalEntries / autoGroups) : 0;
          const perGroupText =
            minPerGroup === maxPerGroup
              ? `조당 ${minPerGroup}${unit}`
              : `조당 ${minPerGroup}~${maxPerGroup}${unit}`;
          const totalAdvancing =
            !useGroupQualifying || qualifyingAdvanceCount === 'ALL'
              ? Math.max(4, totalEntries)
              : autoGroups * qualifyingAdvanceCount;
          let autoBracketSize = 4;
          while (autoBracketSize < Math.max(4, totalAdvancing) && autoBracketSize < 128) {
            autoBracketSize *= 2;
          }

          return (
            <div className="bg-slate-950/90 border border-emerald-500/30 rounded-2xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                  <span>📋</span> 예선전 운영방식 &amp; 본선 진출 기준
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setUseGroupQualifying(true)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition cursor-pointer ${
                      useGroupQualifying
                        ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                        : 'bg-slate-900 text-slate-400 border-slate-700'
                    }`}
                  >
                    예선전 진행
                  </button>
                  <button
                    type="button"
                    onClick={() => setUseGroupQualifying(false)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition cursor-pointer ${
                      !useGroupQualifying
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-slate-900 text-slate-400 border-slate-700'
                    }`}
                  >
                    바로 본선 시작
                  </button>
                </div>
              </div>

              {/* 참여선수 수 기반 자동 균등 조 계산 요약 */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 text-[11px] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-1 text-slate-300">
                  <span>
                    선택 참여선수: <strong className="text-white">{selectedParticipants.length}명</strong>{' '}
                    ({isSingles ? `단식 ${totalEntries}명` : `복식 ${totalEntries}팀`})
                  </span>
                  {useGroupQualifying && (
                    <span className="text-emerald-300 font-bold">
                      자동 균등 배정: {autoGroups}개 조 ({perGroupText})
                    </span>
                  )}
                </div>
                <div className="text-amber-300 font-black">
                  🏆 본선 토너먼트: 총 {totalAdvancing}{unit} 진출 ➔ {autoBracketSize}강 자동 세팅 (시드 이격 배치)
                </div>
              </div>

              {useGroupQualifying && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQualifyingAssignMode('SNAKE_AUTO')}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black border transition cursor-pointer ${
                        qualifyingAssignMode === 'SNAKE_AUTO'
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      ⚡ 시드별 균등 자동 조 배정 (스네이크)
                    </button>
                    <button
                      type="button"
                      onClick={() => setQualifyingAssignMode('MANUAL_GROUP')}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black border transition cursor-pointer ${
                        qualifyingAssignMode === 'MANUAL_GROUP'
                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      🖐️ 예선 화면에서 수동 조 교체
                    </button>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-slate-300 block">
                      본선 토너먼트 진출 기준 선택
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {([
                        { val: 1 as const, label: `조별 1위 (1${unit})` },
                        { val: 2 as const, label: `조별 1·2위 (2${unit})` },
                        { val: 3 as const, label: `조별 1~3위 (3${unit})` },
                        { val: 'ALL' as const, label: '전체 진출 (시드)' },
                      ]).map((opt) => (
                        <button
                          key={String(opt.val)}
                          type="button"
                          onClick={() => setQualifyingAdvanceCount(opt.val)}
                          className={`py-2 px-2 rounded-xl text-[11px] font-black border transition cursor-pointer ${
                            qualifyingAdvanceCount === opt.val
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400'
                              : 'bg-slate-900 text-slate-400 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* 토너먼트 전용: 자동 방식 vs 수동 방식 전환 탭 버튼 (KDK는 단일 통합 화면으로 제공) */}
        {tournamentMode === 'TOURNAMENT' && (
          <div className="grid grid-cols-2 gap-2 bg-slate-950 p-1.5 rounded-2xl border border-slate-800">
            <button
              type="button"
              onClick={() => setAssignmentType('AUTO')}
              className={`py-2.5 px-2 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                assignmentType === 'AUTO'
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>⚡</span>
              <span>실력균등 팀구성 자동배치</span>
            </button>

            <button
              type="button"
              onClick={() => setAssignmentType('MANUAL')}
              className={`py-2.5 px-2 rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                assignmentType === 'MANUAL'
                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>🏆</span>
              <span>수동배치 & 시드선정</span>
            </button>
          </div>
        )}

        {/* [A] KDK 단일 통합(그룹별 선수 배정 & KDK 대진 생성) 또는 토너먼트 자동배치 패널 */}
        {(tournamentMode === 'KDK' || assignmentType === 'AUTO') && (
          <div className="bg-slate-950/90 border border-emerald-500/30 rounded-2xl p-3.5 space-y-4">
            {tournamentMode === 'KDK' ? (
              <div className="space-y-4">
                {/* 상단 그룹 헤더 & 컨트롤 */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                  <div>
                    <span className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                      <span>🎾</span>
                      <span>그룹별 선수 배정 &amp; KDK 대진 생성</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded-full border border-amber-400/20 font-bold">
                      1인 최소 {minGamesPerPlayer}게임 KDK 순환
                    </span>
                    <button
                      type="button"
                      onClick={handleAddGroup}
                      disabled={isDistributionConfirmed}
                      className={`px-2.5 py-1 border rounded-xl text-[11px] font-black transition flex items-center gap-1 ${
                        isDistributionConfirmed
                          ? 'bg-slate-800 text-slate-500 border-slate-700 cursor-not-allowed opacity-50'
                          : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40 cursor-pointer'
                      }`}
                      title={isDistributionConfirmed ? '분배 확정 상태에서는 수정 / 되돌리기 후 그룹을 추가할 수 있습니다' : '새로운 그룹 추가 (E그룹 등)'}
                    >
                      <span>＋</span>
                      <span>그룹 추가</span>
                    </button>
                  </div>
                </div>

                {/* 그룹 탭 버튼 목록 (A그룹, B그룹, C그룹, D그룹...) */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {groups.map((gName) => {
                    const count = (groupPlayerMap[gName] || []).length;
                    const cList = groupCourtMap[gName] || [];
                    const isActive = activeGroupTab === gName;
                    return (
                      <div key={gName} className="flex items-center shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveGroupTab(gName)}
                          className={`px-3 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${
                            isActive
                              ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md shadow-emerald-500/20'
                              : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <span>{gName}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                              isActive ? 'bg-slate-950/20 text-slate-950' : 'bg-slate-800 text-emerald-300'
                            }`}
                          >
                            {count}명
                          </span>
                          {cList.length > 0 && (
                            <span
                              className={`text-[9px] px-1 rounded ${
                                isActive ? 'bg-slate-950/30 text-slate-950' : 'text-amber-400'
                              }`}
                            >
                              ({cList.join(',')}코트)
                            </span>
                          )}
                        </button>
                        {groups.length > 1 && !isDistributionConfirmed && (
                          <button
                            type="button"
                            onClick={() => handleRemoveGroup(gName)}
                            className="ml-1 w-5 h-5 rounded-md text-slate-500 hover:text-red-400 hover:bg-slate-800 text-[10px] font-bold flex items-center justify-center cursor-pointer transition"
                            title={`${gName} 삭제`}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* 현재 활성화된 그룹의 상세 설정 카드 */}
                <div className="bg-slate-900/95 border border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-lg">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-amber-300">
                        🏷️ [{activeGroupTab}] 참여 선수 (
                        {(groupPlayerMap[activeGroupTab] || []).length}명 등록됨)
                      </span>
                      {(groupPlayerMap[activeGroupTab] || []).length < 4 && (
                        <span className="text-[10px] text-rose-400 font-bold bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/20">
                          최소 4명 필요
                        </span>
                      )}
                    </div>

                    {/* 이 그룹이 사용할 코트 번호 지정 */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-bold text-slate-400 shrink-0">
                        🏟️ 사용 코트 지정:
                      </span>
                      {selectedCourts.map((cNum) => {
                        const isCourtAssigned = (groupCourtMap[activeGroupTab] || []).includes(cNum);
                        return (
                          <button
                            key={cNum}
                            type="button"
                            disabled={isDistributionConfirmed}
                            onClick={() => {
                              if (isDistributionConfirmed) return;
                              toggleGroupCourt(activeGroupTab, cNum);
                            }}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-black border transition ${
                              isDistributionConfirmed
                                ? isCourtAssigned
                                  ? 'bg-amber-400/60 text-slate-950 border-amber-300/50 cursor-not-allowed opacity-70'
                                  : 'bg-slate-950 text-slate-600 border-slate-800 cursor-not-allowed opacity-45'
                                : isCourtAssigned
                                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-xs cursor-pointer'
                                : 'bg-slate-950 text-slate-500 border-slate-800 hover:border-slate-700 cursor-pointer'
                            }`}
                          >
                            {cNum}코트 {isCourtAssigned ? '✓' : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 현재 그룹에 등록된 선수 명단 & 시드 지정 */}
                  {(groupPlayerMap[activeGroupTab] || []).length === 0 ? (
                    <div className="text-center py-5 text-xs text-slate-500 bg-slate-950/60 rounded-xl border border-dashed border-slate-800">
                      아직 {activeGroupTab}에 등록된 선수가 없습니다. 아래 선수 풀에서 클릭하여 추가하세요.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(groupPlayerMap[activeGroupTab] || []).map((pId) => {
                        const player = selectedParticipants.find((p) => p.id === pId);
                        if (!player) return null;
                        const currentSeed = (groupSeedMap[activeGroupTab] || {})[pId] || 'none';
                        return (
                          <div
                            key={pId}
                            className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="font-bold text-white truncate">{player.name}</span>
                              <span className="text-[10px] text-slate-400 shrink-0">
                                ({player.grade === '고령자부' ? '시니어' : player.grade}·{getPlayerWeight(player)}점)
                              </span>
                              {player.isGuest && (
                                <span className="text-[9px] bg-slate-800 text-slate-400 px-1 rounded shrink-0">
                                  미가입
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {/* 시드 선택 드롭다운 */}
                              <select
                                value={currentSeed}
                                disabled={isDistributionConfirmed}
                                onChange={(e) =>
                                  handleSetPlayerGroupSeed(activeGroupTab, pId, e.target.value)
                                }
                                className={`px-2 py-1 rounded-lg text-[10px] font-black border ${
                                  isDistributionConfirmed
                                    ? 'bg-slate-900 text-slate-500 border-slate-800 cursor-not-allowed opacity-60'
                                    : currentSeed !== 'none'
                                    ? 'bg-amber-400/20 text-amber-300 border-amber-400/40 cursor-pointer'
                                    : 'bg-slate-900 text-slate-400 border-slate-800 cursor-pointer'
                                }`}
                              >
                                <option value="none">시드 없음</option>
                                <option value="seed1">⭐ 1시드</option>
                                <option value="seed2">⭐ 2시드</option>
                                <option value="seed3">⭐ 3시드</option>
                                <option value="seed4">⭐ 4시드</option>
                                <option value="seed5">5시드</option>
                                <option value="seed6">6시드</option>
                                <option value="seed7">7시드</option>
                                <option value="seed8">8시드</option>
                                <option value="seed9">9시드</option>
                                <option value="seed10">10시드</option>
                              </select>

                              {/* 제거 버튼 */}
                              {!isDistributionConfirmed && (
                                <button
                                  type="button"
                                  onClick={() => togglePlayerInGroup(activeGroupTab, pId)}
                                  className="w-6 h-6 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs font-black flex items-center justify-center cursor-pointer transition"
                                  title="그룹 배정 해제"
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 전체 참여 선수 풀: 현재 그룹 선택 / 타 그룹 배정 disabled 차단 */}
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2 mt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-300">
                        ➕ [{activeGroupTab}] 선수 등록 / 해제 (클릭 시 토글)
                      </span>
                      <span className="text-[10px] text-slate-400">
                        미배정 인원:{' '}
                        <strong className="text-emerald-400">
                          {
                            selectedParticipants.filter(
                              (p) =>
                                !Object.values(groupPlayerMap).some((ids) => ids.includes(p.id))
                            ).length
                          }
                        </strong>
                        명 / 총 {selectedParticipants.length}명
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto pr-1">
                      {selectedParticipants.map((p) => {
                        const isAssignedToThisGroup = (
                          groupPlayerMap[activeGroupTab] || []
                        ).includes(p.id);

                        // 다른 그룹에 이미 배정된 경우 확인
                        const assignedOtherGroup = Object.keys(groupPlayerMap).find(
                          (g) => g !== activeGroupTab && groupPlayerMap[g]?.includes(p.id)
                        );

                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              if (isDistributionConfirmed) return;
                              if (assignedOtherGroup) {
                                alert(
                                  `⚠️ [${p.name}] 님은 이미 [${assignedOtherGroup}]에 배정되어 있습니다.\n중복 배정을 방지하기 위해 해당 그룹에서 먼저 해제한 후 선택해 주세요.`
                                );
                                return;
                              }
                              togglePlayerInGroup(activeGroupTab, p.id);
                            }}
                            disabled={isDistributionConfirmed || Boolean(assignedOtherGroup)}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all flex items-center gap-1.5 ${
                              isDistributionConfirmed
                                ? isAssignedToThisGroup
                                  ? 'bg-emerald-400/70 text-slate-950 border-emerald-300/60 font-black cursor-not-allowed opacity-75'
                                  : 'bg-slate-950/40 text-slate-600 border-slate-800/80 cursor-not-allowed opacity-45'
                                : isAssignedToThisGroup
                                ? 'bg-emerald-400 text-slate-950 border-emerald-300 font-black shadow-sm cursor-pointer'
                                : assignedOtherGroup
                                ? 'bg-slate-950/40 text-slate-600 border-slate-800/80 cursor-not-allowed opacity-45'
                                : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700 cursor-pointer'
                            }`}
                          >
                            <span>{p.name}</span>
                            <span className="text-[9px] opacity-75">
                              ({p.grade}·{getPlayerWeight(p)}점)
                            </span>
                            {isAssignedToThisGroup && (
                              <span className="text-[9px] bg-slate-950/20 px-1 rounded font-black">
                                ✓
                              </span>
                            )}
                            {assignedOtherGroup && (
                              <span className="text-[9px] bg-slate-900 text-amber-500 font-bold px-1 rounded border border-amber-500/20">
                                [{assignedOtherGroup} 배정됨]
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 자동 분배 & 미지정 선수 자동배치 & KDK 대진표 생성 컨트롤 액션 버튼 */}
                <div className="space-y-2 pt-1">
                  {!isDistributionConfirmed ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleAutoFillUnassignedToGroups}
                        className="w-full py-2.5 px-3 bg-slate-900 hover:bg-slate-800 border border-emerald-500/40 text-emerald-300 font-black rounded-xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                      >
                        <span>🧩</span>
                        <span>
                          미지정 선수 자동배치 (시드 유지)
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={handleAutoDistributeParticipantsToGroups}
                        className="w-full py-2.5 px-3 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 font-black rounded-xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                      >
                        <span>⚖️</span>
                        <span>
                          전체 실력 균등 자동 분배 ({selectedParticipants.length}명 ➔ {activeTargetGroups.length}개 그룹)
                        </span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <button
                        type="button"
                        disabled
                        className="sm:col-span-8 py-2.5 px-3 bg-emerald-600/90 border border-emerald-400/50 text-white font-black rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-default shadow-md"
                      >
                        <span>✓</span>
                        <span>실력 균등 자동 분배 확정 ({activeTargetGroups.join(', ')})</span>
                      </button>
                      <button
                        type="button"
                        onClick={resetDistribution}
                        className="sm:col-span-4 py-2.5 px-3 bg-slate-700 hover:bg-slate-600 border border-slate-600 text-slate-100 font-black rounded-xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                      >
                        <span>↩</span>
                        <span>수정 / 되돌리기</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleGenerateKdkMatchesForGroups}
                    className="w-full py-3.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black rounded-xl text-xs transition shadow-xl shadow-emerald-500/25 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>⚡</span>
                    <span>
                      그룹별 KDK 대진표 자동 생성 (지정된 {activeTargetGroups.length}개 그룹 · 1인 최소 {minGamesPerPlayer}게임 보장)
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              /* 토너먼트 모드 전용 (복식 2인 1팀 / 단식 1인 1선수 실력균등 자동배치 + 예선 조별 박스 미리보기) */
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <div>
                    <span className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                      <span>⚡</span>
                      <span>
                        {matchDiscipline === 'SINGLES'
                          ? '단식(1인 1선수) 실력균등 토너먼트 자동배치'
                          : '복식(2인 1팀) 실력균등 팀구성 자동배치'}
                      </span>
                    </span>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {matchDiscipline === 'SINGLES'
                        ? `참여선수(${selectedParticipants.length}명)를 실력순으로 예선 조별 스네이크 배치하고 상위 시드를 자동 부여합니다.`
                        : `참여선수(${selectedParticipants.length}명)를 부수·실력 편차가 최소화되도록 2인 1팀 복식 페어로 자동 편성하고 예선 조별 박스에 배치합니다.`}
                    </p>
                  </div>
                  <span className="text-[10px] text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded-full border border-emerald-400/30 font-bold whitespace-nowrap">
                    {matchDiscipline === 'SINGLES' ? '단식 1vs1 기준' : '복식 2vs2 기준'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleAutoAssign}
                  className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black rounded-xl text-xs transition shadow-lg cursor-pointer"
                >
                  {matchDiscipline === 'SINGLES'
                    ? '⚡ 실력균등 단식 · 토너먼트 자동 배정 실행'
                    : '⚡ 실력균등 복식 팀구성 · 토너먼트 자동 배정 실행'}
                </button>

                {/* 자동배치 실행 결과: 수동배치와 통일된 예선 그룹(조)별 박스 미리보기 및 즉시 조정 화면 */}
                {manualTourGroups.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-black text-amber-300">
                          📦 자동 편성된 예선 그룹(조)별 박스 미리보기
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold">
                          총 {manualTourGroups.length}개 조 · {manualTourGroups.reduce((acc, grp) => acc + grp.slots.length, 0)}
                          {matchDiscipline === 'SINGLES' ? '명' : '팀'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={handleAutoAssign}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer whitespace-nowrap transition"
                        >
                          🔄 다시 자동배치
                        </button>
                        <button
                          type="button"
                          onClick={() => setAssignmentType('MANUAL')}
                          className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/40 text-[11px] font-bold cursor-pointer whitespace-nowrap transition"
                        >
                          ✋ 수동배치에서 세부 조정
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {manualTourGroups.map((g, gIdx) => {
                        const courtsList = selectedCourts.length > 0 ? selectedCourts : [1, 2];
                        const linkedCourt = courtsList[gIdx % courtsList.length];
                        const qualMatchCount = Math.max(0, g.slots.length - 1);
                        const totalSlotsCount = Math.max(
                          4,
                          manualTourGroups.reduce((acc, grp) => acc + grp.slots.length, 0)
                        );

                        return (
                          <div
                            key={g.groupId}
                            className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3 space-y-2.5 shadow-md"
                          >
                            {/* 조 박스 헤더 */}
                            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded-lg bg-amber-400 text-slate-950 text-xs font-black whitespace-nowrap">
                                  {g.groupName}
                                </span>
                                <span className="text-[11px] font-bold text-slate-300 whitespace-nowrap">
                                  {g.slots.length}{matchDiscipline === 'SINGLES' ? '명' : '팀'} · 예선 {qualMatchCount}경기
                                </span>
                              </div>
                              <span className="text-[10px] font-bold text-emerald-300 bg-emerald-950/70 px-2 py-0.5 rounded-md border border-emerald-500/30 whitespace-nowrap shrink-0">
                                🏟️ {linkedCourt}번 코트 우선
                              </span>
                            </div>

                            {/* 조 내부 팀/선수 카드 목록 */}
                            <div className="space-y-2">
                              {g.slots.map((slot, sIdx) => {
                                const p1 = selectedParticipants.find((p) => p.id === slot.player1Id);
                                const p2 = slot.player2Id
                                  ? selectedParticipants.find((p) => p.id === slot.player2Id)
                                  : undefined;
                                const w1 = p1 ? getPlayerWeight(p1) : 0;
                                const w2 = p2 ? getPlayerWeight(p2) : 0;
                                const combinedScore = matchDiscipline === 'SINGLES' ? w1 : w1 + w2;

                                return (
                                  <div
                                    key={slot.slotId}
                                    className="bg-slate-950/90 border border-slate-800 rounded-xl p-2 space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-black text-slate-400">
                                          {matchDiscipline === 'SINGLES' ? `선수 ${sIdx + 1}` : `팀 ${sIdx + 1}`}
                                        </span>
                                        <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/25">
                                          전력 {combinedScore}점
                                        </span>
                                      </div>

                                      {/* 시드 선택 (일반 / 1시드~N시드, 중복 자동 스왑) */}
                                      <select
                                        value={slot.seed ? String(slot.seed) : ''}
                                        onChange={(e) => {
                                          const v = Number(e.target.value);
                                          handleChangeSlotSeed(
                                            g.groupId,
                                            slot.slotId,
                                            v > 0 ? v : undefined
                                          );
                                        }}
                                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black border focus:outline-none cursor-pointer ${
                                          slot.seed
                                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                                            : 'bg-slate-900 text-slate-300 border-slate-700'
                                        }`}
                                      >
                                        <option value="">일반 (시드 없음)</option>
                                        {Array.from({ length: totalSlotsCount }, (_, i) => i + 1).map((num) => (
                                          <option key={num} value={String(num)}>
                                            {num}시드
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    {/* 선수 1 / 선수 2 선택 (중복 시 자동 맞교환) */}
                                    <div className={`grid gap-1.5 ${matchDiscipline === 'SINGLES' ? 'grid-cols-1' : 'grid-cols-2'}`}>
                                      <select
                                        value={slot.player1Id || ''}
                                        onChange={(e) =>
                                          handleSelectManualTourPlayer(
                                            g.groupId,
                                            slot.slotId,
                                            'player1Id',
                                            e.target.value
                                          )
                                        }
                                        className="w-full min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-white focus:outline-none focus:border-emerald-400 truncate"
                                      >
                                        <option value="">선수 선택</option>
                                        {selectedParticipants.map((p) => (
                                          <option key={p.id} value={p.id}>
                                            {p.name} ({p.grade}·{getPlayerWeight(p)}점)
                                          </option>
                                        ))}
                                      </select>

                                      {matchDiscipline !== 'SINGLES' && (
                                        <select
                                          value={slot.player2Id || ''}
                                          onChange={(e) =>
                                            handleSelectManualTourPlayer(
                                              g.groupId,
                                              slot.slotId,
                                              'player2Id',
                                              e.target.value
                                            )
                                          }
                                          className="w-full min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-white focus:outline-none focus:border-emerald-400 truncate"
                                        >
                                          <option value="">파트너 선택</option>
                                          {selectedParticipants.map((p) => (
                                            <option key={p.id} value={p.id}>
                                              {p.name} ({p.grade}·{getPlayerWeight(p)}점)
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                    </div>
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
            )}
          </div>
        )}

        {/* [B] 토너먼트 수동 방식 설정 패널 (KDK는 상단 단일 통합 패널 사용) */}
        {tournamentMode === 'TOURNAMENT' && assignmentType === 'MANUAL' && (
          <div className="bg-slate-950/90 border border-amber-500/30 rounded-2xl p-3.5 space-y-3.5">
            {tournamentMode === 'KDK' ? (
              /* KDK 수동 모드: 코트별 선수 지정 + 상위 시드 지정 + [나머지 미배정 선수 자동 채우기 & KDK 대진표 생성] */
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                    <span>✋</span>
                    <span>코트별 참여 선수 및 시드(Seed) 수동 지정</span>
                  </span>
                  <span className="text-[10px] text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded-full border border-amber-400/20 font-bold">
                    1인 최소 {minGamesPerPlayer}게임 보장
                  </span>
                </div>

                {/* 코트 탭 전환 버튼 */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <span className="text-[11px] font-bold text-slate-400 shrink-0">선택 코트:</span>
                  {(selectedCourts.length > 0 ? selectedCourts : [1, 2]).map((cNum) => {
                    const assignedCount = (courtPlayerMap[cNum] || []).length;
                    const isActive = activeEditingCourt === cNum;
                    return (
                      <button
                        key={cNum}
                        type="button"
                        onClick={() => setActiveEditingCourt(cNum)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
                          isActive
                            ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-500/20'
                            : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <span>{cNum}번 코트</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                            isActive ? 'bg-slate-950/20 text-slate-950' : 'bg-slate-800 text-amber-300'
                          }`}
                        >
                          {assignedCount}명
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 현재 활성화된 코트의 배정 명단 및 시드 지정 */}
                <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black text-amber-300">
                      🏟️ {activeEditingCourt}번 코트 배정 명단 및 시드 설정 (
                      {(courtPlayerMap[activeEditingCourt] || []).length}명 배정됨)
                    </span>
                  </div>

                  {(courtPlayerMap[activeEditingCourt] || []).length === 0 ? (
                    <div className="text-center py-4 text-xs text-slate-500 bg-slate-950/50 rounded-xl border border-dashed border-slate-800">
                      아직 {activeEditingCourt}번 코트에 배정된 선수가 없습니다. 아래 선수 풀에서 클릭하여 배정하세요.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(courtPlayerMap[activeEditingCourt] || []).map((pId) => {
                        const player = selectedParticipants.find((p) => p.id === pId);
                        if (!player) return null;
                        const currentSeed = (courtSeedMap[activeEditingCourt] || {})[pId] || 'none';
                        return (
                          <div
                            key={pId}
                            className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="font-bold text-white truncate">{player.name}</span>
                              <span className="text-[10px] text-slate-400 shrink-0">
                                ({player.grade === '고령자부' ? '시니어' : player.grade}·{getPlayerWeight(player)}점)
                              </span>
                              {player.isGuest && (
                                <span className="text-[9px] bg-slate-800 text-slate-400 px-1 rounded shrink-0">
                                  미가입
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {/* 시드 선택 드롭다운 */}
                              <select
                                value={currentSeed}
                                onChange={(e) =>
                                  handleSetPlayerSeed(activeEditingCourt, pId, e.target.value)
                                }
                                className={`px-2 py-1 rounded-lg text-[11px] font-black border cursor-pointer ${
                                  currentSeed !== 'none'
                                    ? 'bg-amber-400/20 text-amber-300 border-amber-400/40'
                                    : 'bg-slate-900 text-slate-400 border-slate-800'
                                }`}
                              >
                                <option value="none">시드 없음</option>
                                <option value="seed1">⭐ 1시드</option>
                                <option value="seed2">⭐ 2시드</option>
                                <option value="seed3">⭐ 3시드</option>
                                <option value="seed4">⭐ 4시드</option>
                                <option value="seed5">5시드</option>
                                <option value="seed6">6시드</option>
                                <option value="seed7">7시드</option>
                                <option value="seed8">8시드</option>
                                <option value="seed9">9시드</option>
                                <option value="seed10">10시드</option>
                              </select>

                              {/* 제거 버튼 */}
                              <button
                                type="button"
                                onClick={() => togglePlayerInCourt(activeEditingCourt, pId)}
                                className="w-6 h-6 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs font-black flex items-center justify-center cursor-pointer transition"
                                title="코트 배정 해제"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 미배정 및 전체 참여 선수 선택 풀 */}
                <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-300">
                      ➕ {activeEditingCourt}번 코트에 선수 추가 / 해제 (클릭 시 토글)
                    </span>
                    <span className="text-[10px] text-slate-400">
                      총 {selectedParticipants.length}명 중 미배정{' '}
                      <strong className="text-emerald-400">
                        {
                          selectedParticipants.filter(
                            (p) =>
                              !Object.values(courtPlayerMap).some((ids) => ids.includes(p.id))
                          ).length
                        }
                      </strong>
                      명
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5 max-h-44 overflow-y-auto pr-1">
                    {selectedParticipants.map((p) => {
                      const isAssignedToThisCourt = (
                        courtPlayerMap[activeEditingCourt] || []
                      ).includes(p.id);
                      const otherCourt = Object.keys(courtPlayerMap).find(
                        (c) =>
                          Number(c) !== activeEditingCourt &&
                          courtPlayerMap[Number(c)]?.includes(p.id)
                      );

                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => togglePlayerInCourt(activeEditingCourt, p.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all flex items-center gap-1 cursor-pointer ${
                            isAssignedToThisCourt
                              ? 'bg-amber-400 text-slate-950 border-amber-300 font-black shadow-sm'
                              : otherCourt
                              ? 'bg-slate-950/40 text-slate-600 border-slate-800 cursor-not-allowed opacity-50'
                              : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <span>{p.name}</span>
                          <span className="text-[9px] opacity-75">
                            ({p.grade})
                          </span>
                          {otherCourt && (
                            <span className="text-[9px] text-amber-500 font-normal">
                              ({otherCourt}코트)
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 🌟 핵심 실행 버튼: 수동 시드 고정 + 나머지 미배정 선수 자동 채우기 & KDK 대진표 생성 */}
                <div className="space-y-1.5 pt-1">
                  <button
                    type="button"
                    onClick={handleFillRemainingAndGenerateKdk}
                    className="w-full py-3.5 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black rounded-xl text-xs transition shadow-xl shadow-amber-500/25 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>⚡</span>
                    <span>
                      나머지 미배정 선수 자동 채우기 & KDK 대진표 생성 (시드 고정 유지)
                    </span>
                  </button>
                  <p className="text-[10px] text-center text-slate-400">
                    💡 관리자가 지정한 시드와 코트 배정 선수는 그대로 고정되고, 남은 선수들만 실력 균등 스네이크 방식으로 자동 분배되어 1인 최소 {minGamesPerPlayer}게임 순환 대진표가 완성됩니다.
                  </p>
                </div>
              </div>
            ) : (
              /* 토너먼트 모드 예선 그룹(조)별 수동배치 & 클릭 시드선정 패널 (복식/단식 공용) */
              <div className="space-y-3">
                {/* 상단 헤더 & 조 박스 제어 */}
                <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-800 pb-2">
                  <div>
                    <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                      <span>🏆</span>
                      <span>
                        {matchDiscipline === 'SINGLES'
                          ? '단식(1인 1선수) 예선 조별 수동배치 & 시드선정'
                          : '복식(2인 1팀) 예선 조별 수동배치 & 시드선정'}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => initManualTourGroups()}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                      title="참여선수를 조별로 다시 균등 초기화"
                    >
                      ↺ 조 초기화
                    </button>
                    <button
                      type="button"
                      onClick={handleAddManualTourGroup}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[10px] font-black cursor-pointer whitespace-nowrap"
                    >
                      ＋ 조 추가
                    </button>
                  </div>
                </div>

                {/* 예선 그룹(조)별 박스 목록 */}
                <div className="space-y-2.5">
                  {manualTourGroups.map((g, gIdx) => {
                    const validSlotCount = g.slots.filter((s) =>
                      matchDiscipline === 'SINGLES'
                        ? Boolean(s.player1Id)
                        : Boolean(s.player1Id && s.player2Id)
                    ).length;
                    const expectedMatches = Math.max(0, validSlotCount - 1);

                    return (
                      <div
                        key={g.groupId}
                        className="bg-slate-900/95 border border-slate-800 rounded-2xl p-3 space-y-2.5 shadow-md"
                      >
                        {/* 조 박스 헤더 */}
                        <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs font-black">
                              {g.groupName} 박스
                            </span>
                            <span className="text-[10px] font-bold text-slate-300 bg-slate-800 px-2 py-0.5 rounded-md">
                              {validSlotCount}
                              {matchDiscipline === 'SINGLES' ? '명' : '팀'} 배정
                            </span>
                            <span className="text-[10px] font-bold text-amber-300 bg-amber-400/10 px-2 py-0.5 rounded-md border border-amber-400/20">
                              조별 예선 {expectedMatches}경기 기준 (N-1)
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleAddSlotToManualTourGroup(g.groupId)}
                              className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 text-[10px] font-bold border border-slate-700 cursor-pointer whitespace-nowrap"
                            >
                              + {matchDiscipline === 'SINGLES' ? '선수' : '팀'} 추가
                            </button>
                            {manualTourGroups.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setManualTourGroups((prev) => {
                                    const remaining = prev
                                      .filter((item) => item.groupId !== g.groupId)
                                      .map((item, idx) => ({
                                        ...item,
                                        groupId: `G${idx + 1}`,
                                        groupName: `${idx + 1}조`,
                                      }));
                                    setQualifyingGroupCount(remaining.length);
                                    return remaining;
                                  })
                                }
                                className="w-6 h-6 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-300 text-[10px] font-black border border-rose-500/40 flex items-center justify-center cursor-pointer"
                                title={`${g.groupName} 삭제`}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 조 박스 내 팀/선수 슬롯 카드 */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {g.slots.map((slot, sIdx) => (
                            <div
                              key={slot.slotId}
                              className={`bg-slate-950/90 rounded-xl border p-2.5 space-y-2 transition ${
                                slot.seed
                                  ? 'border-amber-400/60 ring-1 ring-amber-400/20'
                                  : 'border-slate-800'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-[11px] font-black text-slate-200">
                                  {matchDiscipline === 'SINGLES' ? `선수 ${sIdx + 1}` : `팀 ${sIdx + 1}`}
                                </span>
                                <div className="flex items-center gap-1">
                                  <select
                                    value={slot.seed ? String(slot.seed) : ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      handleChangeSlotSeed(
                                        g.groupId,
                                        slot.slotId,
                                        val ? Number(val) : undefined
                                      );
                                    }}
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-black border transition cursor-pointer focus:outline-none ${
                                      slot.seed
                                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                                    }`}
                                    title="시드 지정 (1시드 ~ 일반)"
                                  >
                                    <option value="" className="bg-slate-900 text-slate-200">
                                      일반 (시드 없음)
                                    </option>
                                    {Array.from(
                                      {
                                        length: Math.max(
                                          8,
                                          manualTourGroups.reduce((acc, grp) => acc + grp.slots.length, 0)
                                        ),
                                      },
                                      (_, idx) => idx + 1
                                    ).map((seedNum) => (
                                      <option
                                        key={seedNum}
                                        value={String(seedNum)}
                                        className="bg-slate-900 text-amber-300"
                                      >
                                        ⭐ {seedNum}시드
                                      </option>
                                    ))}
                                  </select>
                                  {g.slots.length > 2 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setManualTourGroups((prev) =>
                                          prev.map((grp) =>
                                            grp.groupId === g.groupId
                                              ? {
                                                  ...grp,
                                                  slots: grp.slots.filter((sl) => sl.slotId !== slot.slotId),
                                                }
                                              : grp
                                          )
                                        )
                                      }
                                      className="w-5 h-5 rounded bg-slate-900 hover:bg-rose-900 text-slate-400 hover:text-rose-200 text-[10px] flex items-center justify-center cursor-pointer"
                                      title="슬롯 제거"
                                    >
                                      ✕
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* 선수 1 선택 버튼 (클릭 시 배정 상태 색상 구분 모달 오픈) */}
                              {(() => {
                                const p1 = selectedParticipants.find((p) => p.id === slot.player1Id);
                                const p2 = selectedParticipants.find((p) => p.id === slot.player2Id);
                                return (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPlayerPickerTarget({
                                          groupId: g.groupId,
                                          groupName: g.groupName,
                                          slotId: slot.slotId,
                                          teamNum: sIdx + 1,
                                          field: 'player1Id',
                                          currentPlayerId: slot.player1Id || '',
                                        })
                                      }
                                      className={`w-full px-2.5 py-1.5 rounded-lg text-xs font-bold border text-left flex items-center justify-between gap-1.5 cursor-pointer transition ${
                                        p1
                                          ? 'bg-slate-900 border-amber-500/40 text-white hover:border-amber-400'
                                          : 'bg-slate-900/60 border-dashed border-slate-700 text-slate-400 hover:border-amber-400/60'
                                      }`}
                                    >
                                      <span className="truncate">
                                        {p1
                                          ? `${p1.name} (${p1.grade === '고령자부' ? '시니어' : p1.grade}·${getPlayerWeight(p1)}점)`
                                          : matchDiscipline === 'SINGLES'
                                          ? '-- 선수 선택 --'
                                          : '-- 선수 1 선택 --'}
                                      </span>
                                      <span className="text-[10px] text-amber-300 shrink-0">▼</span>
                                    </button>

                                    {matchDiscipline === 'DOUBLES' && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPlayerPickerTarget({
                                            groupId: g.groupId,
                                            groupName: g.groupName,
                                            slotId: slot.slotId,
                                            teamNum: sIdx + 1,
                                            field: 'player2Id',
                                            currentPlayerId: slot.player2Id || '',
                                          })
                                        }
                                        className={`w-full px-2.5 py-1.5 rounded-lg text-xs font-bold border text-left flex items-center justify-between gap-1.5 cursor-pointer transition ${
                                          p2
                                            ? 'bg-slate-900 border-emerald-500/40 text-white hover:border-emerald-400'
                                            : 'bg-slate-900/60 border-dashed border-slate-700 text-slate-400 hover:border-emerald-400/60'
                                        }`}
                                      >
                                        <span className="truncate">
                                          {p2
                                            ? `${p2.name} (${p2.grade === '고령자부' ? '시니어' : p2.grade}·${getPlayerWeight(p2)}점)`
                                            : '-- 선수 2 선택 --'}
                                        </span>
                                        <span className="text-[10px] text-emerald-300 shrink-0">▼</span>
                                      </button>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 수동배치 & 시드선정 저장·대진 반영 버튼 */}
                <button
                  type="button"
                  onClick={handleApplyManualTourGroups}
                  className="w-full py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black rounded-xl text-xs transition shadow-md cursor-pointer"
                >
                  ✅ 조별 수동배치 & 시드선정 대진표에 반영하기
                </button>
              </div>
            )}
          </div>
        )}

        {/* 배정된 코트 & 선수 매치업 미리보기 및 실력 균형 지표 + 수동 미세조정 */}
        {assignedMatches.length > 0 && (
          <div className="space-y-3 pt-2.5 border-t border-slate-800">
            <div className="flex justify-between items-center">
              <span className="text-xs font-black text-white flex items-center gap-1.5">
                <span>📋</span> 배정된 코트 & 실력균형 매치업 ({assignedMatches.length}경기)
              </span>
              <button
                type="button"
                onClick={() => setAssignedMatches([])}
                className="text-[10px] text-red-400 hover:text-red-300 font-bold cursor-pointer"
              >
                전체 초기화
              </button>
            </div>

            {/* 선수별 배정 경기 수 집계 요약 뱃지 */}
            {tournamentMode === 'KDK' && (
              <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold">
                  <span className="text-amber-300">👥 선수별 출전 경기 수 요약 (목표: {minGamesPerPlayer}게임)</span>
                  <span className="text-[10px] text-slate-400">모든 선수 공평 배정 확인</span>
                </div>
                <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pr-1">
                  {(() => {
                    const assignedGroupIds = new Set<string>(
                      groups.flatMap((gName) => groupPlayerMap[gName] || [])
                    );
                    const summaryPlayers =
                      assignedGroupIds.size > 0
                        ? selectedParticipants.filter((p) => assignedGroupIds.has(p.id))
                        : selectedParticipants;
                    return summaryPlayers.map((p) => {
                      const count = assignedMatches.filter(
                        (m) =>
                          m.teamA.some((a) => a.id === p.id) || m.teamB.some((b) => b.id === p.id)
                      ).length;
                      const isMinMet = count >= minGamesPerPlayer;
                      return (
                        <span
                          key={p.id}
                          className={`text-[10px] px-2 py-0.5 rounded-md font-bold flex items-center gap-1 ${
                            isMinMet
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : count > 0
                              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                              : 'bg-red-500/15 text-red-400 border border-red-500/30'
                          }`}
                        >
                          <span>{p.name}</span>
                          <span className="font-black">({count}경기)</span>
                        </span>
                      );
                    });
                  })()}
                </div>
              </div>
            )}

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {assignedMatches.map((m, mIdx) => {
                const wA = m.teamAWeight ?? getPlayerWeight(m.teamA[0]) + getPlayerWeight(m.teamA[1]);
                const wB = m.teamBWeight ?? getPlayerWeight(m.teamB[0]) + getPlayerWeight(m.teamB[1]);
                const diff = Math.abs(wA - wB);
                const isMatchExpanded = Boolean(expandedMatchIds[m.id]);
                const sameCourtList = assignedMatches.filter((item) => item.courtNumber === m.courtNumber);
                const courtOrderIdx = sameCourtList.findIndex((item) => item.id === m.id);
                const displayGameNum = courtOrderIdx >= 0 ? courtOrderIdx + 1 : m.round || mIdx + 1;
                const canMoveUp = courtOrderIdx > 0;
                const canMoveDown = courtOrderIdx >= 0 && courtOrderIdx < sameCourtList.length - 1;

                return (
                  <div
                    key={m.id}
                    className="bg-slate-950 p-2.5 rounded-xl border border-slate-800 space-y-2 text-xs"
                  >
                    {/* 접힌 요약 헤더: 게임 순서 변경(▲/▼) + 항목 클릭 시 코트/선수 수정 */}
                    <div className="w-full flex justify-between items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleMatchItem(m.id)}
                        className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap text-left cursor-pointer"
                      >
                        <span className="bg-amber-400 text-slate-950 font-black text-[10px] px-2 py-0.5 rounded-lg shrink-0 whitespace-nowrap">
                          {m.courtNumber}코트 [게임 {displayGameNum}]
                        </span>
                        <span className="font-bold text-emerald-300 truncate">
                          {m.teamA[0]?.name}/{m.teamA[1]?.name}
                        </span>
                        <span className="text-[10px] text-slate-500 font-black">VS</span>
                        <span className="font-bold text-amber-300 truncate">
                          {m.teamB[0]?.name}/{m.teamB[1]?.name}
                        </span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={!canMoveUp}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveAssignedMatchOrder(m.id, 'up');
                          }}
                          title="게임 순서 위로 이동 (팀 구성 유지)"
                          className="w-6 h-6 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed border border-slate-700 text-slate-200 font-black text-[10px] flex items-center justify-center cursor-pointer transition"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          disabled={!canMoveDown}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveAssignedMatchOrder(m.id, 'down');
                          }}
                          title="게임 순서 아래로 이동 (팀 구성 유지)"
                          className="w-6 h-6 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed border border-slate-700 text-slate-200 font-black text-[10px] flex items-center justify-center cursor-pointer transition"
                        >
                          ▼
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleMatchItem(m.id)}
                          className="text-[10px] font-black px-2 py-1 rounded bg-slate-900 border border-slate-700 text-amber-300 shrink-0 cursor-pointer whitespace-nowrap"
                        >
                          {isMatchExpanded ? '접기 ▲' : '수정 ▼'}
                        </button>
                      </div>
                    </div>

                    {isMatchExpanded && (
                      <div className="space-y-2 pt-2 border-t border-slate-800">
                        <div className="flex justify-between items-center">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <select
                              value={m.courtNumber}
                              onChange={(e) => handleUpdateMatchCourt(m.id, Number(e.target.value))}
                              className="bg-amber-400 text-slate-950 font-black text-[11px] px-2 py-0.5 rounded-lg cursor-pointer"
                            >
                              {Array.from(
                                { length: Math.max(6, selectedCourts.length > 0 ? Math.max(...selectedCourts) : 6) },
                                (_, idx) => idx + 1
                              ).map((c) => (
                                <option key={c} value={c}>
                                  {c}번 코트
                                </option>
                              ))}
                            </select>
                            <span className="font-bold text-slate-300 text-[11px]">{m.roundName}</span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-extrabold border ${
                                diff <= 2
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              }`}
                            >
                              ⚖️ 전력 {wA}점 vs {wB}점 (실력차 {diff}점)
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveMatch(m.id)}
                            className="text-[10px] text-slate-500 hover:text-red-400 font-bold cursor-pointer"
                          >
                            삭제 ✕
                          </button>
                        </div>

                        {/* 각 팀 선수 확인 및 클릭 시 수동 변경 가능한 드롭다운 */}
                        <div className="grid grid-cols-11 gap-1.5 items-center">
                          <div className="col-span-5 space-y-1">
                            {[0, 1].map((slot) => (
                              <select
                                key={slot}
                                value={m.teamA[slot as 0 | 1]?.id || ''}
                                onChange={(e) =>
                                  handleUpdateMatchPlayer(m.id, 'teamA', slot as 0 | 1, e.target.value)
                                }
                                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-emerald-300 font-bold truncate"
                              >
                                {selectedParticipants.map((p) => {
                                  const assignedOther = assignedMatches.find(
                                    (om) =>
                                      om.id !== m.id &&
                                      (om.teamA.some((a) => a?.id === p.id) || om.teamB.some((b) => b?.id === p.id))
                                  );
                                  const courtTag = assignedOther ? ` [${assignedOther.courtNumber}코트 배정중]` : '';
                                  return (
                                    <option key={p.id} value={p.id}>
                                      {p.name} ({p.grade}·{getPlayerWeight(p)}점){p.isGuest ? ' [미가입]' : ''}{courtTag}
                                    </option>
                                  );
                                })}
                              </select>
                            ))}
                          </div>

                          <div className="col-span-1 text-center font-black text-slate-500 text-[10px]">
                            VS
                          </div>

                          <div className="col-span-5 space-y-1">
                            {[0, 1].map((slot) => (
                              <select
                                key={slot}
                                value={m.teamB[slot as 0 | 1]?.id || ''}
                                onChange={(e) =>
                                  handleUpdateMatchPlayer(m.id, 'teamB', slot as 0 | 1, e.target.value)
                                }
                                className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-amber-300 font-bold truncate"
                              >
                                {selectedParticipants.map((p) => {
                                  const assignedOther = assignedMatches.find(
                                    (om) =>
                                      om.id !== m.id &&
                                      (om.teamA.some((a) => a?.id === p.id) || om.teamB.some((b) => b?.id === p.id))
                                  );
                                  const courtTag = assignedOther ? ` [${assignedOther.courtNumber}코트 배정중]` : '';
                                  return (
                                    <option key={p.id} value={p.id}>
                                      {p.name} ({p.grade}·{getPlayerWeight(p)}점){p.isGuest ? ' [미가입]' : ''}{courtTag}
                                    </option>
                                  );
                                })}
                              </select>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
          </div>
        )}

        {/* 최종 앱 자동 연동 및 경기 시작 / 수정 내용 저장 버튼 */}
        <button
          type="button"
          onClick={handleLaunchTournament}
          className={`w-full py-3.5 bg-gradient-to-r ${isEditMode ? "from-emerald-500 via-teal-500 to-cyan-500 hover:from-emerald-600 hover:to-teal-600 shadow-emerald-500/25" : "from-amber-500 via-orange-500 to-red-500 hover:from-amber-600 hover:to-red-600 shadow-amber-500/25"} text-slate-950 font-black rounded-2xl text-sm transition-all shadow-xl flex items-center justify-center gap-2 cursor-pointer`}
        >
          <span>{isEditMode ? '💾' : '🚀'}</span>
          <span>
            {isEditMode
              ? '진행중 대회 수정 내용 저장 및 대진표 반영'
              : '새 대회 개설 확정 및 실시간 코트·대진표 자동 연동 시작!'}
          </span>
        </button>
      </div>

      {/* 예선 조별 수동배치 선수 선택 모달 (이미 배정된 선수 색상 구분 + 선택 시 기존 팀에서 자동 제거) */}
      {playerPickerTarget && (
        <div
          className="fixed inset-0 z-[130] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setPlayerPickerTarget(null)}
        >
          <div
            className="w-full max-w-md bg-slate-900 border border-amber-500/40 rounded-2xl p-4 shadow-2xl space-y-3 text-xs max-h-[82vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5 shrink-0">
              <div>
                <h4 className="text-sm font-black text-amber-300">
                  🎾 {playerPickerTarget.groupName} · {matchDiscipline === 'SINGLES' ? `선수 ${playerPickerTarget.teamNum}` : `팀 ${playerPickerTarget.teamNum}`} ({playerPickerTarget.field === 'player1Id' ? '선수 1' : '선수 2'}) 선택
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPlayerPickerTarget(null)}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-black cursor-pointer flex items-center justify-center shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 text-[10px]">
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700 border border-slate-500 inline-block" /> 미배정
                </span>
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500/40 border border-amber-400 inline-block" /> 배정됨
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/40 border border-emerald-400 inline-block" /> 현재 선택
                </span>
              </div>
              {playerPickerTarget.currentPlayerId && (
                <button
                  type="button"
                  onClick={() => {
                    handleSelectManualTourPlayer(
                      playerPickerTarget.groupId,
                      playerPickerTarget.slotId,
                      playerPickerTarget.field,
                      ''
                    );
                    setPlayerPickerTarget(null);
                  }}
                  className="px-2 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-500/40 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                >
                  선택 해제(비우기)
                </button>
              )}
            </div>

            <div className="overflow-y-auto space-y-1.5 pr-1 flex-1">
              {selectedParticipants.map((p) => {
                const loc = assignedTourPlayerLocMap.get(p.id);
                const isCurrentSlot =
                  loc &&
                  loc.groupId === playerPickerTarget.groupId &&
                  loc.slotId === playerPickerTarget.slotId &&
                  loc.field === playerPickerTarget.field;
                const isAssignedElsewhere = Boolean(loc && !isCurrentSlot);
                const gradeLabel = p.grade === '고령자부' ? '시니어' : p.grade || '은배';

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      handleSelectManualTourPlayer(
                        playerPickerTarget.groupId,
                        playerPickerTarget.slotId,
                        playerPickerTarget.field,
                        p.id
                      );
                      setPlayerPickerTarget(null);
                    }}
                    className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                      isCurrentSlot
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-100 shadow-xs'
                        : isAssignedElsewhere
                        ? 'bg-amber-950/35 border-amber-500/40 text-amber-100 hover:border-amber-400'
                        : 'bg-slate-950/90 border-slate-800 text-white hover:border-emerald-400/70'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          isCurrentSlot
                            ? 'bg-emerald-400'
                            : isAssignedElsewhere
                            ? 'bg-amber-400'
                            : 'bg-slate-600'
                        }`}
                      />
                      <span className="font-black truncate">{p.name}</span>
                      <span className="text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                        ({gradeLabel}·{getPlayerWeight(p)}점){p.isGuest ? ' [미가입]' : ''}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 border ${
                        isCurrentSlot
                          ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                          : isAssignedElsewhere
                          ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {isCurrentSlot
                        ? '✓ 현재 선택됨'
                        : isAssignedElsewhere
                        ? `배정됨 (${loc?.label})`
                        : '미배정'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
