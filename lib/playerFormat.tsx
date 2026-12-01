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
        className: 'bg-amber-950/90 border-amber-400 shadow-[0_0_6px_rgba(250,204,21,0.35)]',
      };
    case '은배':
      return {
        mark: '은',
        label: '은배',
        norm,
        className: 'bg-slate-800/95 border-slate-300 shadow-[0_0_6px_rgba(226,232,240,0.3)]',
      };
    case '동배':
      return {
        mark: '동',
        label: '동배',
        norm,
        className: 'bg-amber-950/90 border-amber-500 shadow-[0_0_6px_rgba(217,119,6,0.35)]',
      };
    case '국화':
      return {
        mark: '국',
        label: '국화',
        norm,
        className: 'bg-fuchsia-950/90 border-fuchsia-400 shadow-[0_0_6px_rgba(232,121,249,0.35)]',
      };
    case '개나리':
      return {
        mark: '개',
        label: '개나리',
        norm,
        className: 'bg-yellow-950/90 border-yellow-300 shadow-[0_0_6px_rgba(253,224,71,0.35)]',
      };
    case '시니어':
      return {
        mark: '시',
        label: '시니어',
        norm,
        className: 'bg-emerald-950/90 border-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.35)]',
      };
    case '테린이':
      return {
        mark: '테',
        label: '테린이',
        norm,
        className: 'bg-lime-950/90 border-lime-400 shadow-[0_0_6px_rgba(163,230,53,0.35)]',
      };
    default:
      return {
        mark: norm ? norm.slice(0, 1) : '•',
        label: norm || '일반',
        norm: '일반',
        className: 'bg-slate-800 border-slate-500',
      };
  }
}

/**
 * 부수별 직관적·고대비 벡터 SVG 심볼 렌더러 (20px~24px 배지 안에서 꽉 차고 선명하게 표시)
 */
function GradeSymbolSvg({ norm, iconClass }: { norm: string; iconClass: string }) {
  switch (norm) {
    case '금배':
      // 골드 왕관 심볼 (#FACC15 / #F59E0B)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M2.5 18L1.5 7L7.5 11.5L12 3.5L16.5 11.5L22.5 7L21.5 18H2.5Z"
            fill="#FACC15"
            stroke="#FEF08A"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <rect x="3" y="19" width="18" height="2.6" rx="1.2" fill="#F59E0B" />
          <circle cx="12" cy="13.5" r="1.6" fill="#FFFFFF" />
        </svg>
      );
    case '은배':
      // 실버 다이아몬드/메달 심볼 (#E2E8F0 / #94A3B8)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M6 3.5H18L22.5 9.5L12 21.5L1.5 9.5L6 3.5Z"
            fill="#F1F5F9"
            stroke="#94A3B8"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M1.5 9.5H22.5" stroke="#64748B" strokeWidth="1.3" />
          <path d="M8.5 3.5L7 9.5L12 21.5L17 9.5L15.5 3.5" stroke="#94A3B8" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      );
    case '동배':
      // 브론즈 방패/엠블럼 심볼 (#D97706 / #B45309)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M12 2L3.5 5.5V11.8C3.5 17 7.1 20.9 12 22.5C16.9 20.9 20.5 17 20.5 11.8V5.5L12 2Z"
            fill="#EA580C"
            stroke="#FDBA74"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M12 6.8L13.6 10L17.1 10.5L14.5 13L15.1 16.5L12 14.8L8.9 16.5L9.5 13L6.9 10.5L10.4 10L12 6.8Z"
            fill="#FEF3C7"
          />
        </svg>
      );
    case '국화':
      // 선명한 국화꽃(다중 꽃잎) 심볼 (#E879F9 / #C084FC)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <g fill="#E879F9" stroke="#F5D0FE" strokeWidth="0.6">
            <ellipse cx="12" cy="5" rx="2.4" ry="4.4" />
            <ellipse cx="12" cy="19" rx="2.4" ry="4.4" />
            <ellipse cx="5" cy="12" rx="4.4" ry="2.4" />
            <ellipse cx="19" cy="12" rx="4.4" ry="2.4" />
            <ellipse cx="7" cy="7" rx="2.3" ry="4.2" transform="rotate(-45 7 7)" />
            <ellipse cx="17" cy="17" rx="2.3" ry="4.2" transform="rotate(-45 17 17)" />
            <ellipse cx="17" cy="7" rx="2.3" ry="4.2" transform="rotate(45 17 7)" />
            <ellipse cx="7" cy="17" rx="2.3" ry="4.2" transform="rotate(45 7 17)" />
          </g>
          <circle cx="12" cy="12" r="3.4" fill="#FDE047" stroke="#CA8A04" strokeWidth="1" />
        </svg>
      );
    case '개나리':
      // 노란 개나리꽃(4잎 꽃) 심볼 (#FDE047 / #EAB308)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M12 11C9.5 7.8 9.8 3.2 12 2C14.2 3.2 14.5 7.8 12 11Z"
            fill="#FEF08A"
            stroke="#EAB308"
            strokeWidth="1.1"
          />
          <path
            d="M12 13C9.5 16.2 9.8 20.8 12 22C14.2 20.8 14.5 16.2 12 13Z"
            fill="#FEF08A"
            stroke="#EAB308"
            strokeWidth="1.1"
          />
          <path
            d="M11 12C7.8 9.5 3.2 9.8 2 12C3.2 14.2 7.8 14.5 11 12Z"
            fill="#FDE047"
            stroke="#EAB308"
            strokeWidth="1.1"
          />
          <path
            d="M13 12C16.2 9.5 20.8 9.8 22 12C20.8 14.2 16.2 14.5 13 12Z"
            fill="#FDE047"
            stroke="#EAB308"
            strokeWidth="1.1"
          />
          <circle cx="12" cy="12" r="2.8" fill="#CA8A04" />
        </svg>
      );
    case '시니어':
      // 월계관 + 별 훈장 심볼 (#34D399 / #10B981)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path
            d="M7 19.5C3.5 17.2 2.5 12.5 4.2 8C4.9 6.2 6.1 4.8 7.5 3.8"
            stroke="#34D399"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M17 19.5C20.5 17.2 21.5 12.5 19.8 8C19.1 6.2 17.9 4.8 16.5 3.8"
            stroke="#34D399"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path
            d="M12 6.5L13.7 10L17.5 10.6L14.7 13.3L15.4 17.1L12 15.3L8.6 17.1L9.3 13.3L6.5 10.6L10.3 10L12 6.5Z"
            fill="#6EE7B7"
            stroke="#10B981"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path d="M8.5 20.5H15.5" stroke="#10B981" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case '테린이':
      // 테니스공 + 새싹 심볼 (#A3E635 / #65A30D)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="15.5" r="6" fill="#A3E635" stroke="#ECFCCB" strokeWidth="1.2" />
          <path d="M7.5 12.5C9.5 14 9.5 17 7.5 18.5" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M16.5 12.5C14.5 14 14.5 17 16.5 18.5" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M12 10V6.5" stroke="#4D7C0F" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M12 7.5C12 4.5 9 2.5 6 3C6 6 8.5 8 12 7.5Z" fill="#BEF264" stroke="#4D7C0F" strokeWidth="1" />
          <path d="M12 7C12 4 15 2 18 2.5C18 5.5 15.5 7.5 12 7Z" fill="#84CC16" stroke="#4D7C0F" strokeWidth="1" />
        </svg>
      );
    default:
      // 일반 테니스공 심볼
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="#94A3B8" stroke="#E2E8F0" strokeWidth="1.3" />
          <path d="M6.5 6.5C10 9.5 10 14.5 6.5 17.5" stroke="#F8FAFC" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M17.5 6.5C14 9.5 14 14.5 17.5 17.5" stroke="#F8FAFC" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
  }
}

/**
 * 부수별 선명한 원형 SVG 심볼 마크 컴포넌트 (이름 글씨 크기 수준: 20px~24px)
 */
export function GradeBadge({ grade, size = 'md' }: { grade?: string; size?: 'sm' | 'md' }) {
  const { label, className, norm } = getGradeMarkConfig(grade);
  const sizeClass = size === 'sm' ? 'w-5 h-5' : 'w-6 h-6';
  const iconClass = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center rounded-full border shrink-0 align-middle whitespace-nowrap leading-none select-none ${sizeClass} ${className}`}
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
