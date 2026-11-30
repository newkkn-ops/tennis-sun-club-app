import React from 'react';
import { Player, resolvePlayerAge } from './kdk';

/**
 * 선수의 이름을 정제하여:
 * 1) '테스트_' 접두사 제거
 * 2) 끝자리 숫자(예: 나지환01 -> 나지환) 제거
 * 3) 5글자 이내로 자르고 말줄임표 처리
 */
export function formatPlayerCleanName(rawNameOrPlayer: string | { name?: string } | null | undefined): string {
  if (!rawNameOrPlayer) return '';
  let str = typeof rawNameOrPlayer === 'string' ? rawNameOrPlayer : rawNameOrPlayer.name || '';
  str = str.trim();
  // 괄호 및 부수 텍스트가 섞여있는 경우 제거 (예: '나지환 (은배·만 40세)' -> '나지환')
  if (str.includes('(')) {
    str = str.split('(')[0].trim();
  }
  // '테스트_' 접두사 제거
  str = str.replace(/^테스트_/, '');
  // 끝자리 숫자 제거
  str = str.replace(/\d+$/, '').trim();
  if (!str) {
    str = typeof rawNameOrPlayer === 'string' ? rawNameOrPlayer : rawNameOrPlayer.name || '';
  }
  // 5글자 이내
  return str.length > 5 ? `${str.slice(0, 5)}…` : str;
}

/**
 * 부수 텍스트(금배, 은배, 동배, 국화, 개나리, 시니어, 테린이 등)에서 핵심 단어 추출
 */
export function normalizeGradeKey(grade?: string): string {
  const g = (grade || '').trim();
  if (g.includes('금')) return '금배';
  if (g.includes('은')) return '은배';
  if (g.includes('동')) return '동배';
  if (g.includes('국화')) return '국화';
  if (g.includes('개나리')) return '개나리';
  if (g.includes('시니어') || g.includes('고령') || g.includes('실버')) return '시니어';
  if (g.includes('테린이') || g.includes('신인')) return '테린이';
  return g || '일반';
}

/**
 * 부수별 1글자 마크 및 테마 색상 반환
 */
export function getGradeMarkConfig(grade?: string): { mark: string; label: string; className: string } {
  const norm = normalizeGradeKey(grade);
  switch (norm) {
    case '금배':
      return {
        mark: '금',
        label: '금배',
        className: 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm font-black',
      };
    case '은배':
      return {
        mark: '은',
        label: '은배',
        className: 'bg-slate-300 text-slate-900 border-slate-200 shadow-sm font-black',
      };
    case '동배':
      return {
        mark: '동',
        label: '동배',
        className: 'bg-amber-700/80 text-amber-100 border-amber-600/70 shadow-sm font-black',
      };
    case '국화':
      return {
        mark: '국',
        label: '국화',
        className: 'bg-purple-500 text-white border-purple-400 shadow-sm font-black',
      };
    case '개나리':
      return {
        mark: '개',
        label: '개나리',
        className: 'bg-yellow-400 text-slate-950 border-yellow-300 shadow-sm font-black',
      };
    case '시니어':
      return {
        mark: '시',
        label: '시니어',
        className: 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-sm font-black',
      };
    case '테린이':
      return {
        mark: '테',
        label: '테린이',
        className: 'bg-teal-400/90 text-slate-950 border-teal-300 shadow-sm font-black',
      };
    default:
      return {
        mark: norm ? norm.slice(0, 1) : '•',
        label: norm || '일반',
        className: 'bg-slate-800 text-slate-300 border-slate-700 font-bold',
      };
  }
}

/**
 * 부수별 미니 원형 배지 마크 컴포넌트
 */
export function GradeBadge({ grade, size = 'md' }: { grade?: string; size?: 'sm' | 'md' }) {
  const { mark, label, className } = getGradeMarkConfig(grade);
  const sizeClass = size === 'sm' ? 'w-4 h-4 text-[9px]' : 'w-5 h-5 text-[10px]';
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full border shrink-0 whitespace-nowrap leading-none select-none ${sizeClass} ${className}`}
      title={label}
    >
      {mark}
    </span>
  );
}

/**
 * '5글자 이내 이름 + 만 나이' 텍스트 헬퍼
 * - 예: '나지환 39세' 또는 '나지환 만 39세'
 */
export function formatPlayerNameWithAge(
  player: Player | { name: string; age?: number; birthDate?: string } | string,
  options?: { prefixMan?: boolean }
): string {
  if (!player) return '';
  if (typeof player === 'string') {
    // 문자열에서 이름과 나이 추출 시도 (예: '나지환 (은배·만 40세)' 또는 '나지환 39세')
    const cleanName = formatPlayerCleanName(player);
    const ageMatch = player.match(/(?:만\s*)?(\d{1,2})\s*세/);
    if (ageMatch) {
      const ageNum = ageMatch[1];
      return options?.prefixMan ? `${cleanName} 만 ${ageNum}세` : `${cleanName} ${ageNum}세`;
    }
    return cleanName;
  }
  const cleanName = formatPlayerCleanName(player.name);
  const age = resolvePlayerAge(player, 40);
  return options?.prefixMan ? `${cleanName} 만 ${age}세` : `${cleanName} ${age}세`;
}

/**
 * 통합 선수 표시 렌더러 컴포넌트
 * [부수 배지 마크] + [5글자 이내 이름 + 나이]
 */
export function PlayerDisplayTag({
  player,
  grade,
  name,
  age,
  showGrade = true,
  className = '',
}: {
  player?: Player | { name: string; grade?: string; age?: number; birthDate?: string };
  grade?: string;
  name?: string;
  age?: number;
  showGrade?: boolean;
  className?: string;
}) {
  const resolvedGrade = grade || (player as any)?.grade || '일반';
  const resolvedName = name || (player ? formatPlayerCleanName(player.name) : '');
  const resolvedAge =
    typeof age === 'number'
      ? age
      : player
      ? resolvePlayerAge(player, 40)
      : undefined;

  return (
    <span className={`inline-flex items-center gap-1 min-w-0 max-w-full ${className}`}>
      {showGrade && <GradeBadge grade={resolvedGrade} size="sm" />}
      <span className="truncate whitespace-nowrap font-bold">
        {resolvedName}
        {typeof resolvedAge === 'number' && (
          <span className="text-slate-400 font-normal ml-1 text-[11px] whitespace-nowrap">
            만 {resolvedAge}세
          </span>
        )}
      </span>
    </span>
  );
}
