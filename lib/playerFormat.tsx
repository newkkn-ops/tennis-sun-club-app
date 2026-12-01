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
 * 부수별 심볼 테마 및 라벨 설정 반환
 */
export function getGradeMarkConfig(grade?: string): { mark: string; label: string; className: string; norm: string } {
  const norm = normalizeGradeKey(grade);
  switch (norm) {
    case '금배':
      return {
        mark: '금',
        label: '금배',
        norm,
        className: 'bg-amber-500/20 border-amber-400/60 shadow-sm',
      };
    case '은배':
      return {
        mark: '은',
        label: '은배',
        norm,
        className: 'bg-slate-400/20 border-slate-300/60 shadow-sm',
      };
    case '동배':
      return {
        mark: '동',
        label: '동배',
        norm,
        className: 'bg-amber-700/25 border-amber-600/60 shadow-sm',
      };
    case '국화':
      return {
        mark: '국',
        label: '국화',
        norm,
        className: 'bg-fuchsia-500/20 border-fuchsia-400/60 shadow-sm',
      };
    case '개나리':
      return {
        mark: '개',
        label: '개나리',
        norm,
        className: 'bg-yellow-400/20 border-yellow-300/60 shadow-sm',
      };
    case '시니어':
      return {
        mark: '시',
        label: '시니어',
        norm,
        className: 'bg-emerald-500/20 border-emerald-400/60 shadow-sm',
      };
    case '테린이':
      return {
        mark: '테',
        label: '테린이',
        norm,
        className: 'bg-lime-500/20 border-lime-400/60 shadow-sm',
      };
    default:
      return {
        mark: norm ? norm.slice(0, 1) : '•',
        label: norm || '일반',
        norm: '일반',
        className: 'bg-slate-800/80 border-slate-600/60',
      };
  }
}

/**
 * 부수별 직관적 벡터 SVG 심볼 렌더러
 */
function GradeSymbolSvg({ norm, iconClass }: { norm: string; iconClass: string }) {
  switch (norm) {
    case '금배':
      // 골드 왕관 심볼 (#FACC15 / #F59E0B)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M3.5 17.5L2.5 8.5L7.5 11.5L12 5L16.5 11.5L21.5 8.5L20.5 17.5H3.5Z"
            fill="#FACC15"
            stroke="#F59E0B"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <rect x="4" y="18.5" width="16" height="2" rx="1" fill="#F59E0B" />
          <circle cx="12" cy="13.5" r="1.2" fill="#FEF08A" />
        </svg>
      );
    case '은배':
      // 실버 다이아몬드/메달 심볼 (#E2E8F0 / #94A3B8)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M6.5 4.5H17.5L21.5 10L12 20.5L2.5 10L6.5 4.5Z"
            fill="#E2E8F0"
            stroke="#94A3B8"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="M2.5 10H21.5" stroke="#94A3B8" strokeWidth="1.2" />
          <path d="M8.5 4.5L7 10L12 20.5L17 10L15.5 4.5" stroke="#94A3B8" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      );
    case '동배':
      // 브론즈 방패/엠블럼 심볼 (#D97706 / #B45309)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M12 3L4.5 6.2V11.8C4.5 16.4 7.7 20.1 12 21.5C16.3 20.1 19.5 16.4 19.5 11.8V6.2L12 3Z"
            fill="#D97706"
            stroke="#B45309"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M12 7.5L13.3 10.2L16.2 10.6L14.1 12.6L14.6 15.5L12 14.1L9.4 15.5L9.9 12.6L7.8 10.6L10.7 10.2L12 7.5Z"
            fill="#FDE68A"
          />
        </svg>
      );
    case '국화':
      // 국화꽃(다중 꽃잎) 심볼 (#E879F9 / #C084FC)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <g fill="#E879F9" stroke="#C084FC" strokeWidth="0.6">
            <ellipse cx="12" cy="5.5" rx="2.1" ry="4" />
            <ellipse cx="12" cy="18.5" rx="2.1" ry="4" />
            <ellipse cx="5.5" cy="12" rx="4" ry="2.1" />
            <ellipse cx="18.5" cy="12" rx="4" ry="2.1" />
            <ellipse cx="7.4" cy="7.4" rx="2.1" ry="3.8" transform="rotate(-45 7.4 7.4)" />
            <ellipse cx="16.6" cy="16.6" rx="2.1" ry="3.8" transform="rotate(-45 16.6 16.6)" />
            <ellipse cx="16.6" cy="7.4" rx="2.1" ry="3.8" transform="rotate(45 16.6 7.4)" />
            <ellipse cx="7.4" cy="16.6" rx="2.1" ry="3.8" transform="rotate(45 7.4 16.6)" />
          </g>
          <circle cx="12" cy="12" r="2.8" fill="#FDE047" stroke="#EAB308" strokeWidth="0.8" />
        </svg>
      );
    case '개나리':
      // 개나리꽃(4잎 꽃) 심볼 (#FDE047 / #EAB308)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M12 11C10.2 8.2 10.2 4.2 12 3C13.8 4.2 13.8 8.2 12 11Z"
            fill="#FDE047"
            stroke="#EAB308"
            strokeWidth="1"
          />
          <path
            d="M12 13C10.2 15.8 10.2 19.8 12 21C13.8 19.8 13.8 15.8 12 13Z"
            fill="#FDE047"
            stroke="#EAB308"
            strokeWidth="1"
          />
          <path
            d="M11 12C8.2 10.2 4.2 10.2 3 12C4.2 13.8 8.2 13.8 11 12Z"
            fill="#FDE047"
            stroke="#EAB308"
            strokeWidth="1"
          />
          <path
            d="M13 12C15.8 10.2 19.8 10.2 21 12C19.8 13.8 15.8 13.8 13 12Z"
            fill="#FDE047"
            stroke="#EAB308"
            strokeWidth="1"
          />
          <circle cx="12" cy="12" r="2.2" fill="#EAB308" />
        </svg>
      );
    case '시니어':
      // 월계관 + 별 훈장 심볼 (#34D399 / #10B981)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M7.5 18.5C4.5 16.5 3.5 12.5 5 8.5C5.6 7 6.6 5.8 7.8 5"
            stroke="#34D399"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M16.5 18.5C19.5 16.5 20.5 12.5 19 8.5C18.4 7 17.4 5.8 16.2 5"
            stroke="#34D399"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M12 7.5L13.4 10.3L16.5 10.8L14.2 13L14.8 16.1L12 14.6L9.2 16.1L9.8 13L7.5 10.8L10.6 10.3L12 7.5Z"
            fill="#34D399"
            stroke="#10B981"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path d="M9 19.5H15" stroke="#10B981" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case '테린이':
      // 새싹/테니스공 심볼 (#A3E635 / #65A30D)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M12 19V11"
            stroke="#65A30D"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M12 12C12 8 8.5 5.5 4.5 6C4.5 10 7.5 13 12 12Z"
            fill="#A3E635"
            stroke="#65A30D"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M12 11C12 7 15.5 4.5 19.5 5C19.5 9 16.5 12 12 11Z"
            fill="#BEF264"
            stroke="#65A30D"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <ellipse cx="12" cy="19.5" rx="4.5" ry="1.5" fill="#65A30D" opacity="0.6" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="5" fill="#94A3B8" />
        </svg>
      );
  }
}

/**
 * 부수별 미니 원형 SVG 심볼 마크 컴포넌트
 */
export function GradeBadge({ grade, size = 'md' }: { grade?: string; size?: 'sm' | 'md' }) {
  const { label, className, norm } = getGradeMarkConfig(grade);
  const sizeClass = size === 'sm' ? 'w-[18px] h-[18px]' : 'w-5 h-5';
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center rounded-full border shrink-0 whitespace-nowrap leading-none select-none ${sizeClass} ${className}`}
    >
      <GradeSymbolSvg norm={norm} iconClass={iconClass} />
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
