'use client';
import React from 'react';

interface WinRateMascotProps {
  winRate: number;
  totalMatches: number;
}

export function getWinRateTierInfo(winRate: number, totalMatches: number) {
  if (!totalMatches || totalMatches <= 0) {
    return {
      tier: 'rookie' as const,
      comment: '코트 입성 준비 완료! 첫 승을 향해',
      badgeBg: 'bg-slate-950/80 text-emerald-300 border-emerald-400/40',
    };
  }
  if (winRate >= 70) {
    return {
      tier: 'ace' as const,
      comment: '코트 위의 폭격기! 상대 멘탈 붕괴 중',
      badgeBg: 'bg-slate-950/90 text-amber-300 border-amber-400/50',
    };
  }
  if (winRate >= 50) {
    return {
      tier: 'rising' as const,
      comment: '감 잡았어! 다음 게임 연승 가자',
      badgeBg: 'bg-slate-950/85 text-sky-300 border-sky-400/40',
    };
  }
  if (winRate >= 30) {
    return {
      tier: 'fighter' as const,
      comment: '한 끝 차이! 역전 드라마 시동 중',
      badgeBg: 'bg-slate-950/85 text-orange-300 border-orange-400/40',
    };
  }
  return {
    tier: 'cheer' as const,
    comment: '오늘은 경험치 파밍! 내일은 내가 에이스',
    badgeBg: 'bg-slate-950/85 text-pink-300 border-pink-400/40',
  };
}

export default function WinRateMascot({ winRate, totalMatches }: WinRateMascotProps) {
  const { tier, comment, badgeBg } = getWinRateTierInfo(winRate, totalMatches);

  return (
    <div className="flex items-center gap-2 min-w-0">
      {/* 승률 구간별 테니스 마스코트 SVG (w-11 h-11 ~ w-12 h-12) */}
      <div
        className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-slate-950/20 border border-slate-950/25 flex items-center justify-center shrink-0 shadow-inner"
        title={comment}
      >
        {tier === 'rookie' && (
          <svg viewBox="0 0 64 64" className="w-10 h-10 sm:w-11 sm:h-11" aria-label="새싹 테니스공 마스코트">
            {/* 새싹 */}
            <path d="M32 15 C32 8, 22 6, 20 12 C24 14, 29 14, 32 15 Z" fill="#22c55e" stroke="#14532d" strokeWidth="1.5" />
            <path d="M32 15 C32 8, 42 6, 44 12 C40 14, 35 14, 32 15 Z" fill="#4ade80" stroke="#14532d" strokeWidth="1.5" />
            {/* 테니스공 몸통 */}
            <circle cx="32" cy="36" r="19" fill="#bef264" stroke="#365314" strokeWidth="2.2" />
            <path d="M17 24 C23 30, 23 42, 17 48" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M47 24 C41 30, 41 42, 47 48" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            {/* 반짝이는 눈 & 설레는 미소 */}
            <circle cx="25.5" cy="34" r="2.6" fill="#0f172a" />
            <circle cx="24.8" cy="33.2" r="0.9" fill="#ffffff" />
            <circle cx="38.5" cy="34" r="2.6" fill="#0f172a" />
            <circle cx="37.8" cy="33.2" r="0.9" fill="#ffffff" />
            <path d="M27.5 41 Q32 45.5 36.5 41" fill="none" stroke="#0f172a" strokeWidth="2" strokeLinecap="round" />
            {/* 미니 라켓 */}
            <ellipse cx="52" cy="45" rx="5.5" ry="7" transform="rotate(22 52 45)" fill="none" stroke="#f97316" strokeWidth="2" />
            <line x1="48" y1="51" x2="45" y2="57" stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        )}

        {tier === 'ace' && (
          <svg viewBox="0 0 64 64" className="w-10 h-10 sm:w-11 sm:h-11" aria-label="에이스 테니스공 마스코트">
            {/* 불꽃 오라 */}
            <path d="M12 46 C7 34, 13 20, 21 16 C18 24, 24 22, 32 10 C40 22, 46 24, 43 16 C51 20, 57 34, 52 46 Z" fill="#f97316" opacity="0.35" />
            {/* 왕관 */}
            <path d="M21 18 L24 9 L32 14 L40 9 L43 18 Z" fill="#facc15" stroke="#854d0e" strokeWidth="1.8" strokeLinejoin="round" />
            {/* 테니스공 몸통 */}
            <circle cx="32" cy="37" r="19" fill="#a3e635" stroke="#365314" strokeWidth="2.2" />
            <path d="M17 25 C23 31, 23 43, 17 49" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M47 25 C41 31, 41 43, 47 49" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            {/* 선글라스 */}
            <rect x="19" y="30" width="11" height="7" rx="2.5" fill="#0f172a" />
            <rect x="34" y="30" width="11" height="7" rx="2.5" fill="#0f172a" />
            <line x1="30" y1="33" x2="34" y2="33" stroke="#0f172a" strokeWidth="2.2" />
            <line x1="21" y1="32" x2="25" y2="32" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" />
            <line x1="36" y1="32" x2="40" y2="32" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" />
            {/* 자신감 미소 */}
            <path d="M26 43 Q32 47 39 41.5" fill="none" stroke="#0f172a" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        )}

        {tier === 'rising' && (
          <svg viewBox="0 0 64 64" className="w-10 h-10 sm:w-11 sm:h-11" aria-label="상승세 테니스공 마스코트">
            {/* 테니스공 몸통 */}
            <circle cx="31" cy="35" r="19" fill="#bef264" stroke="#365314" strokeWidth="2.2" />
            <path d="M16 23 C22 29, 22 41, 16 47" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M46 23 C40 29, 40 41, 46 47" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            {/* 헤드밴드 */}
            <path d="M13 27 Q31 22 49 27 L48 31 Q31 26 14 31 Z" fill="#ef4444" stroke="#7f1d1d" strokeWidth="1.4" />
            <line x1="18" y1="28.5" x2="44" y2="28.5" stroke="#ffffff" strokeWidth="1.3" strokeDasharray="4 3" />
            {/* 활기찬 눈 & 미소 */}
            <circle cx="24.5" cy="36" r="2.5" fill="#0f172a" />
            <circle cx="37.5" cy="36" r="2.5" fill="#0f172a" />
            <path d="M25 42 Q31 47.5 37 42" fill="#0f172a" />
            {/* 엄지척 */}
            <circle cx="52" cy="44" r="6" fill="#fde047" stroke="#854d0e" strokeWidth="1.6" />
            <path d="M51 46 L51 41 L54 41 L54 46 Z" fill="#854d0e" />
          </svg>
        )}

        {tier === 'fighter' && (
          <svg viewBox="0 0 64 64" className="w-10 h-10 sm:w-11 sm:h-11" aria-label="투지 테니스공 마스코트">
            {/* 테니스공 몸통 */}
            <circle cx="31" cy="36" r="19" fill="#bef264" stroke="#365314" strokeWidth="2.2" />
            <path d="M16 24 C22 30, 22 42, 16 48" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M46 24 C40 30, 40 42, 46 48" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            {/* 투지 눈썹 & 빛나는 눈 */}
            <line x1="20" y1="29" x2="28" y2="32.5" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="42" y1="29" x2="34" y2="32.5" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="24.5" cy="35.5" r="2.4" fill="#ea580c" />
            <circle cx="37.5" cy="35.5" r="2.4" fill="#ea580c" />
            {/* 악문 입 */}
            <rect x="25" y="42" width="12" height="4" rx="2" fill="#ffffff" stroke="#0f172a" strokeWidth="1.6" />
            {/* 불꽃 스파크 */}
            <path d="M51 18 L53 12 L56 18 L53 22 Z" fill="#f97316" />
          </svg>
        )}

        {tier === 'cheer' && (
          <svg viewBox="0 0 64 64" className="w-10 h-10 sm:w-11 sm:h-11" aria-label="유쾌한 위로 테니스공 마스코트">
            {/* 어지러운 별 */}
            <path d="M16 14 L18 10 L20 14 L24 15 L20 17 L18 21 L16 17 L12 15 Z" fill="#facc15" />
            <path d="M47 12 L48.5 9 L50 12 L53 13 L50 14.5 L48.5 17.5 L47 14.5 L44 13 Z" fill="#fde047" />
            {/* 테니스공 몸통 */}
            <circle cx="32" cy="37" r="19" fill="#bef264" stroke="#365314" strokeWidth="2.2" />
            <path d="M17 25 C23 31, 23 43, 17 49" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M47 25 C41 31, 41 43, 47 49" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
            {/* 반창고 */}
            <rect x="34" y="22" width="11" height="5" rx="2" transform="rotate(20 39 24.5)" fill="#fed7aa" stroke="#9a3412" strokeWidth="1.3" />
            {/* 씩 웃는 표정 */}
            <path d="M22 34 L27 36 L22 38" fill="none" stroke="#0f172a" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M42 34 L37 36 L42 38" fill="none" stroke="#0f172a" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M26 44 Q32 48 38 43" fill="none" stroke="#0f172a" strokeWidth="2.1" strokeLinecap="round" />
          </svg>
        )}
      </div>

      {/* 짧은 칭호·멘트 배지 */}
      <span
        className={`px-2 py-1 rounded-xl text-[10px] sm:text-[11px] font-black border leading-tight shadow-xs ${badgeBg}`}
      >
        {comment}
      </span>
    </div>
  );
}
