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
 * 부수별 직관적 벡터 SVG 심볼 렌더러 (불필요한 외곽 테두리 없이 20px 크기에 꽉 차고 선명하게 표시)
 */
function GradeSymbolSvg({ norm, iconClass }: { norm: string; iconClass: string }) {
  switch (norm) {
    case '금배':
      // 골드/노랑 계열 리본 메달 (숫자 없음: #FACC15 / #EAB308)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path d="M7.5 2H11L12.5 8H9L7.5 2Z" fill="#CA8A04" />
          <path d="M16.5 2H13L11.5 8H15L16.5 2Z" fill="#EAB308" />
          <circle cx="12" cy="14.5" r="7.2" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.4" />
          <circle cx="12" cy="14.5" r="4.8" fill="#EAB308" stroke="#FEF08A" strokeWidth="1" />
          <path d="M9.8 12.2C10.5 11.4 11.5 11 12.6 11.1" stroke="#FEF9C3" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case '은배':
      // 실버/회백색 계열 리본 메달 (숫자 없음: #E2E8F0 / #94A3B8)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path d="M7.5 2H11L12.5 8H9L7.5 2Z" fill="#64748B" />
          <path d="M16.5 2H13L11.5 8H15L16.5 2Z" fill="#94A3B8" />
          <circle cx="12" cy="14.5" r="7.2" fill="#E2E8F0" stroke="#94A3B8" strokeWidth="1.4" />
          <circle cx="12" cy="14.5" r="4.8" fill="#CBD5E1" stroke="#F8FAFC" strokeWidth="1" />
          <path d="M9.8 12.2C10.5 11.4 11.5 11 12.6 11.1" stroke="#FFFFFF" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case '동배':
      // 브론즈/구리빛 계열 리본 메달 (숫자 없음: #D97706 / #B45309)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path d="M7.5 2H11L12.5 8H9L7.5 2Z" fill="#92400E" />
          <path d="M16.5 2H13L11.5 8H15L16.5 2Z" fill="#B45309" />
          <circle cx="12" cy="14.5" r="7.2" fill="#D97706" stroke="#92400E" strokeWidth="1.4" />
          <circle cx="12" cy="14.5" r="4.8" fill="#B45309" stroke="#FCD34D" strokeWidth="1" />
          <path d="M9.8 12.2C10.5 11.4 11.5 11 12.6 11.1" stroke="#FDE68A" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case '국화':
      // 겹꽃잎이 촘촘히 둘러싼 국화꽃 심볼 (보라/자주 + 골드 중심)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <g fill="#A855F7" stroke="#E9D5FF" strokeWidth="0.45">
            <ellipse cx="12" cy="4.4" rx="1.7" ry="4.1" />
            <ellipse cx="12" cy="19.6" rx="1.7" ry="4.1" />
            <ellipse cx="4.4" cy="12" rx="4.1" ry="1.7" />
            <ellipse cx="19.6" cy="12" rx="4.1" ry="1.7" />
            <ellipse cx="6.6" cy="6.6" rx="1.7" ry="4.1" transform="rotate(-45 6.6 6.6)" />
            <ellipse cx="17.4" cy="17.4" rx="1.7" ry="4.1" transform="rotate(-45 17.4 17.4)" />
            <ellipse cx="17.4" cy="6.6" rx="1.7" ry="4.1" transform="rotate(45 17.4 6.6)" />
            <ellipse cx="6.6" cy="17.4" rx="1.7" ry="4.1" transform="rotate(45 6.6 17.4)" />
          </g>
          <g fill="#E879F9" stroke="#F5D0FE" strokeWidth="0.4">
            <ellipse cx="12" cy="6.2" rx="1.35" ry="3.2" transform="rotate(22.5 12 12)" />
            <ellipse cx="12" cy="17.8" rx="1.35" ry="3.2" transform="rotate(22.5 12 12)" />
            <ellipse cx="6.2" cy="12" rx="3.2" ry="1.35" transform="rotate(22.5 12 12)" />
            <ellipse cx="17.8" cy="12" rx="3.2" ry="1.35" transform="rotate(22.5 12 12)" />
            <ellipse cx="12" cy="6.2" rx="1.35" ry="3.2" transform="rotate(-22.5 12 12)" />
            <ellipse cx="12" cy="17.8" rx="1.35" ry="3.2" transform="rotate(-22.5 12 12)" />
            <ellipse cx="6.2" cy="12" rx="3.2" ry="1.35" transform="rotate(-22.5 12 12)" />
            <ellipse cx="17.8" cy="12" rx="3.2" ry="1.35" transform="rotate(-22.5 12 12)" />
          </g>
          <circle cx="12" cy="12" r="3" fill="#FACC15" stroke="#CA8A04" strokeWidth="0.9" />
          <circle cx="12" cy="12" r="1.2" fill="#FEF08A" />
        </svg>
      );
    case '개나리':
      // 화사하고 예쁜 4잎 노란 개나리꽃 심볼 (둥근 꽃잎 + 연두 꽃받침 포인트 + 중앙 수술)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          {/* 꽃잎 사이 은은한 연두 꽃받침/잎 포인트 */}
          <g fill="#4ADE80" opacity="0.9">
            <ellipse cx="12" cy="5.5" rx="1.2" ry="2.6" />
            <ellipse cx="12" cy="18.5" rx="1.2" ry="2.6" />
            <ellipse cx="5.5" cy="12" rx="2.6" ry="1.2" />
            <ellipse cx="18.5" cy="12" rx="2.6" ry="1.2" />
          </g>
          {/* 4개의 도톰하고 둥근 노란 개나리 꽃잎 */}
          <g transform="rotate(45 12 12)">
            <ellipse cx="12" cy="6.1" rx="3.1" ry="5.1" fill="#FDE047" stroke="#EAB308" strokeWidth="0.9" />
            <ellipse cx="12" cy="17.9" rx="3.1" ry="5.1" fill="#FDE047" stroke="#EAB308" strokeWidth="0.9" />
            <ellipse cx="6.1" cy="12" rx="5.1" ry="3.1" fill="#FACC15" stroke="#EAB308" strokeWidth="0.9" />
            <ellipse cx="17.9" cy="12" rx="5.1" ry="3.1" fill="#FACC15" stroke="#EAB308" strokeWidth="0.9" />
            {/* 꽃잎 안쪽 밝은 하이라이트 */}
            <ellipse cx="12" cy="7.2" rx="1.4" ry="2.7" fill="#FEF9C3" opacity="0.75" />
            <ellipse cx="12" cy="16.8" rx="1.4" ry="2.7" fill="#FEF9C3" opacity="0.75" />
            <ellipse cx="7.2" cy="12" rx="2.7" ry="1.4" fill="#FEF08A" opacity="0.75" />
            <ellipse cx="16.8" cy="12" rx="2.7" ry="1.4" fill="#FEF08A" opacity="0.75" />
          </g>
          {/* 중앙 따뜻한 오렌지·골드 수술 */}
          <circle cx="12" cy="12" r="2.8" fill="#F59E0B" stroke="#FEF08A" strokeWidth="0.9" />
          <circle cx="12" cy="12" r="1.2" fill="#FEF9C3" />
        </svg>
      );
    case '시니어':
      // 에메랄드/청록 월계수 + 별 훈장 심볼 (#34D399 / #059669)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <path d="M7 19.5C3.5 17.2 2.5 12.5 4.2 8C4.9 6.2 6.1 4.8 7.5 3.8" stroke="#34D399" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M17 19.5C20.5 17.2 21.5 12.5 19.8 8C19.1 6.2 17.9 4.8 16.5 3.8" stroke="#34D399" strokeWidth="2.3" strokeLinecap="round" />
          <path
            d="M12 6.5L13.7 10L17.5 10.6L14.7 13.3L15.4 17.1L12 15.3L8.6 17.1L9.3 13.3L6.5 10.6L10.3 10L12 6.5Z"
            fill="#34D399"
            stroke="#059669"
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <path d="M8.5 20.5H15.5" stroke="#059669" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case '테린이':
      // 연두/라임 테니스공 + 새싹 심볼 (#A3E635 / #65A30D)
      return (
        <svg viewBox="0 0 24 24" className={iconClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="15.5" r="6" fill="#A3E635" stroke="#65A30D" strokeWidth="1.2" />
          <path d="M7.5 12.5C9.5 14 9.5 17 7.5 18.5" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M16.5 12.5C14.5 14 14.5 17 16.5 18.5" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M12 10V6.5" stroke="#65A30D" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M12 7.5C12 4.5 9 2.5 6 3C6 6 8.5 8 12 7.5Z" fill="#BEF264" stroke="#65A30D" strokeWidth="1" />
          <path d="M12 7C12 4 15 2 18 2.5C18 5.5 15.5 7.5 12 7Z" fill="#A3E635" stroke="#65A30D" strokeWidth="1" />
        </svg>
      );
    default:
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
 * 부수별 직관적 SVG 심볼 마크 컴포넌트 (xs: 16px, sm/md: 20px)
 */
export function GradeBadge({ grade, size = 'md' }: { grade?: string; size?: 'xs' | 'sm' | 'md' }) {
  const { label, norm } = getGradeMarkConfig(grade);
  const sizeClass = size === 'xs' ? 'w-4 h-4' : 'w-5 h-5';
  const iconClass = size === 'xs' ? 'w-4 h-4' : 'w-5 h-5';
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center shrink-0 align-middle whitespace-nowrap leading-none select-none ${sizeClass}`}
    >
      <GradeSymbolSvg norm={norm} iconClass={iconClass} />
    </span>
  );
}

/**
 * 클라이언트 측 프로필 사진 정사각형(160x160) 중앙 크롭 및 JPEG 압축 유틸
 */
export async function compressAvatarImageFile(file: File, targetSize = 160): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof FileReader === 'undefined') {
    throw new Error('현재 브라우저 환경에서는 이미지 업로드를 지원하지 않습니다.');
  }
  return new Promise((resolve, reject) => {
    try {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('이미지 파일을 읽을 수 없습니다.'));
      reader.onload = () => {
        try {
          const img = new Image();
          img.onerror = () => reject(new Error('지원하지 않는 이미지 형식입니다.'));
          img.onload = () => {
            try {
              const canvas = document.createElement('canvas');
              canvas.width = targetSize;
              canvas.height = targetSize;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                reject(new Error('이미지 캔버스를 초기화할 수 없습니다.'));
                return;
              }
              const w = img.naturalWidth || img.width || targetSize;
              const h = img.naturalHeight || img.height || targetSize;
              const side = Math.max(1, Math.min(w, h));
              const sx = Math.floor((w - side) / 2);
              const sy = Math.floor((h - side) / 2);
              ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);
              const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
              resolve(dataUrl);
            } catch (canvasErr) {
              console.error('[compressAvatarImageFile] canvas error:', canvasErr);
              reject(new Error('이미지 리사이징 중 오류가 발생했습니다.'));
            }
          };
          img.src = String(reader.result || '');
        } catch (imgErr) {
          console.error('[compressAvatarImageFile] image load error:', imgErr);
          reject(new Error('이미지를 불러오는 중 오류가 발생했습니다.'));
        }
      };
      reader.readAsDataURL(file);
    } catch (outerErr) {
      console.error('[compressAvatarImageFile] outer error:', outerErr);
      reject(new Error('이미지 파일 처리 중 오류가 발생했습니다.'));
    }
  });
}

/**
 * 컴팩트 프로필 아바타 (업로드된 사진이 있으면 원형 썸네일, 없으면 이니셜 원형 배지)
 */
export function PlayerAvatar({
  avatarUrl,
  name,
  size = 'sm',
  className = '',
}: {
  avatarUrl?: string | null;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const dim =
    size === 'xs'
      ? 'w-4 h-4 text-[9px]'
      : size === 'sm'
      ? 'w-5 h-5 text-[10px]'
      : size === 'md'
      ? 'w-8 h-8 text-xs'
      : 'w-14 h-14 text-lg';

  const clean = formatPlayerCleanName(name || '');
  const initial = clean ? clean.slice(0, 1) : '🎾';

  if (avatarUrl && typeof avatarUrl === 'string' && avatarUrl.trim().length > 10) {
    return (
      <img
        src={avatarUrl}
        alt={clean || '프로필'}
        className={`${dim} rounded-full object-cover shrink-0 border border-slate-600/80 bg-slate-800 ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${dim} rounded-full shrink-0 inline-flex items-center justify-center font-black bg-slate-800 text-amber-300 border border-slate-700 select-none ${className}`}
    >
      {initial}
    </span>
  );
}

/**
 * 5글자 이내 정제된 선수 이름 헬퍼 (만나이 표기 제거)
 */
export function formatPlayerNameWithAge(
  player: Player | { name: string; age?: number; birthDate?: string } | string,
  _options?: { prefixMan?: boolean }
): string {
  if (!player) return '';
  return formatPlayerCleanName(player);
}

/**
 * 통합 선수 표시 렌더러 컴포넌트
 * [부수 배지 마크] + [프로필 사진(선택)] + [5글자 이내 이름]
 */
export function PlayerDisplayTag({
  player,
  grade,
  name,
  avatarUrl,
  showGrade = true,
  showAvatar = false,
  className = '',
}: {
  player?: Player | { name: string; grade?: string; age?: number; birthDate?: string; avatarUrl?: string };
  grade?: string;
  name?: string;
  age?: number;
  avatarUrl?: string;
  showGrade?: boolean;
  showAvatar?: boolean;
  className?: string;
}) {
  const resolvedGrade = grade || (player as any)?.grade || '일반';
  const resolvedName = name || (player ? formatPlayerCleanName(player.name) : '');
  const resolvedAvatar = avatarUrl || (player as any)?.avatarUrl;

  return (
    <span className={`inline-flex items-center gap-1 min-w-0 max-w-full ${className}`}>
      {showGrade && <GradeBadge grade={resolvedGrade} size="sm" />}
      {(showAvatar || resolvedAvatar) && (
        <PlayerAvatar avatarUrl={resolvedAvatar} name={resolvedName} size="sm" />
      )}
      <span className="truncate whitespace-nowrap font-bold">{resolvedName}</span>
    </span>
  );
}
