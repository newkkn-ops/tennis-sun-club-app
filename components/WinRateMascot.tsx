'use client';
import React from 'react';

export type MascotGender = 'male' | 'female' | 'neutral';

interface WinRateMascotProps {
  winRate: number;
  totalMatches: number;
  gender?: string | null;
}

export function normalizeMascotGender(gender?: string | null): MascotGender {
  const g = String(gender || '').trim().toUpperCase();
  if (g === 'M' || g === 'MALE' || g === '남' || g === '남성') return 'male';
  if (g === 'F' || g === 'FEMALE' || g === '여' || g === '여성') return 'female';
  return 'neutral';
}

export type WinRateTier = 'rookie' | 'ace' | 'rising' | 'fighter' | 'cheer';

export function getWinRateTierInfo(winRate: number, totalMatches: number) {
  if (!totalMatches || totalMatches <= 0) {
    return {
      tier: 'rookie' as WinRateTier,
      titleBadge: '첫 승 도전',
      titleBadgeClass: 'bg-slate-950/90 text-emerald-300 border-emerald-400/60',
      comment: '0전 0패 무패신화 유지 중! 코트 입장료 내고 첫 승 줍줍 가자',
      badgeBg: 'bg-slate-950/85 text-emerald-300 border-emerald-400/40',
    };
  }
  if (winRate >= 70) {
    return {
      tier: 'ace' as WinRateTier,
      titleBadge: '코트 지배자',
      titleBadgeClass: 'bg-slate-950/95 text-amber-300 border-amber-400/80 shadow-[0_0_8px_rgba(250,204,21,0.4)]',
      comment: '코트 찢고 상대 멘탈까지 스매시! 오늘 밤 주인공은 나야 나',
      badgeBg: 'bg-slate-950/90 text-amber-300 border-amber-400/50',
    };
  }
  if (winRate >= 50) {
    return {
      tier: 'rising' as WinRateTier,
      titleBadge: '상승세',
      titleBadgeClass: 'bg-slate-950/90 text-sky-300 border-sky-400/60',
      comment: '감 제대로 꽂혔다! 공이 내 라켓에 자석처럼 붙는 중',
      badgeBg: 'bg-slate-950/85 text-sky-300 border-sky-400/40',
    };
  }
  if (winRate >= 30) {
    return {
      tier: 'fighter' as WinRateTier,
      titleBadge: '추격 본능',
      titleBadgeClass: 'bg-slate-950/90 text-orange-300 border-orange-400/60',
      comment: '아직 한 게임 남았지? 벼랑 끝에서 솟구치는 역전 샷 장전 완료',
      badgeBg: 'bg-slate-950/85 text-orange-300 border-orange-400/40',
    };
  }
  return {
    tier: 'cheer' as WinRateTier,
    titleBadge: '재정비 중',
    titleBadgeClass: 'bg-slate-950/90 text-rose-300 border-rose-400/60',
    comment: '오늘은 라인 밖 잔디 밟기 장인! 내일은 에이스로 복수혈전',
    badgeBg: 'bg-slate-950/85 text-pink-300 border-pink-400/40',
  };
}

/**
 * 승률 구간별 콤팩트 팝아트 성적 엠블럼 SVG (w-5 h-5)
 */
export function WinRateTierEmblem({ tier, className = 'w-5 h-5' }: { tier: WinRateTier; className?: string }) {
  switch (tier) {
    case 'ace':
      // 불꽃 + 왕관 팝아트 엠블럼
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#FACC15" stroke="#111111" strokeWidth="1.8" />
          <path
            d="M5.5 16L4.5 9.5L8.5 12L12 7L15.5 12L19.5 9.5L18.5 16H5.5Z"
            fill="#EF4444"
            stroke="#111111"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <rect x="6" y="17" width="12" height="2" rx="1" fill="#111111" />
        </svg>
      );
    case 'rising':
      // 번개/상승 팝아트 엠블럼
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#38BDF8" stroke="#111111" strokeWidth="1.8" />
          <path
            d="M13.5 4.5L7 13H11.5L10.5 19.5L17 11H12.5L13.5 4.5Z"
            fill="#FEF08A"
            stroke="#111111"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'fighter':
      // 방패/스파크 팝아트 엠블럼
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#FB923C" stroke="#111111" strokeWidth="1.8" />
          <path
            d="M12 5.5L6.5 7.8V12.2C6.5 15.6 8.9 18.2 12 19.2C15.1 18.2 17.5 15.6 17.5 12.2V7.8L12 5.5Z"
            fill="#FEF3C7"
            stroke="#111111"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M12 9V15M9.5 12H14.5" stroke="#EA580C" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'cheer':
      // 반창고 팝아트 엠블럼
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#F472B6" stroke="#111111" strokeWidth="1.8" />
          <g transform="rotate(-30 12 12)">
            <rect x="5.5" y="9" width="13" height="6" rx="3" fill="#FEF3C7" stroke="#111111" strokeWidth="1.4" />
            <line x1="10" y1="9.5" x2="10" y2="14.5" stroke="#D97706" strokeWidth="1.2" />
            <line x1="14" y1="9.5" x2="14" y2="14.5" stroke="#D97706" strokeWidth="1.2" />
          </g>
        </svg>
      );
    default:
      // 무전: 새싹 팝아트 엠블럼
      return (
        <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="10.5" fill="#4ADE80" stroke="#111111" strokeWidth="1.8" />
          <path d="M12 18V11.5" stroke="#111111" strokeWidth="1.8" strokeLinecap="round" />
          <path
            d="M12 12.5C12 8.8 9.2 6.8 6 7.2C6 10.6 8.6 13 12 12.5Z"
            fill="#FEF08A"
            stroke="#111111"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M12 11.5C12 7.8 14.8 5.8 18 6.2C18 9.6 15.4 12 12 11.5Z"
            fill="#BEF264"
            stroke="#111111"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export default function WinRateMascot({ winRate, totalMatches, gender }: WinRateMascotProps) {
  const { tier, comment, badgeBg } = getWinRateTierInfo(winRate, totalMatches);
  const g = normalizeMascotGender(gender);
  const uid = `bust-${g}-${tier}`;

  // 레트로 팝아트 배경 & 하프톤 도트 색상
  const panelBg =
    tier === 'ace'
      ? '#FACC15'
      : tier === 'rising'
      ? '#38BDF8'
      : tier === 'fighter'
      ? '#FB923C'
      : tier === 'cheer'
      ? '#F472B6'
      : '#4ADE80';
  const dotColor =
    tier === 'ace'
      ? '#EA580C'
      : tier === 'rising'
      ? '#0369A1'
      : tier === 'fighter'
      ? '#9A3412'
      : tier === 'cheer'
      ? '#9D174D'
      : '#15803D';

  const shirtColor = g === 'male' ? '#2563EB' : g === 'female' ? '#F43F5E' : '#0D9488';
  const shirtShade = g === 'male' ? '#1E40AF' : g === 'female' ? '#BE123C' : '#0F766E';
  const accentColor = g === 'male' ? '#EF4444' : g === 'female' ? '#FACC15' : '#F59E0B';

  // 구간별 상반신 포즈 변환 (기울임/축 처짐/긴장 전진)
  const bustTransform =
    tier === 'rookie'
      ? 'rotate(-3 60 95)'
      : tier === 'rising'
      ? 'rotate(3 60 95)'
      : tier === 'fighter'
      ? 'translate(0, 2)'
      : tier === 'cheer'
      ? 'translate(0, 5)'
      : '';

  return (
    <div className="flex items-center gap-2.5 min-w-0 w-full">
      {/* 레트로 팝아트 코믹스 테니스 복장 상반신(버스트 샷) SVG 아바타 */}
      <div
        className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl border-2 border-[#111111] shadow-[2px_2px_0_#111111] flex items-center justify-center shrink-0 overflow-hidden bg-white"
        title={comment}
      >
        <svg
          viewBox="0 0 120 120"
          className="w-full h-full"
          role="img"
          aria-label={`${g === 'male' ? '남성' : g === 'female' ? '여성' : '중성'} 레트로 팝아트 상반신 캐릭터`}
        >
          <defs>
            <pattern id={`dots-${uid}`} x="0" y="0" width="8" height="8" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="1.65" fill={dotColor} opacity="0.32" />
            </pattern>
            <pattern id={`blush-${uid}`} x="0" y="0" width="4" height="4" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.95" fill="#F43F5E" opacity="0.65" />
            </pattern>
          </defs>

          {/* 1. 팝아트 배경 + 하프톤 도트 */}
          <rect x="0" y="0" width="120" height="120" fill={panelBg} />
          <rect x="0" y="0" width="120" height="120" fill={`url(#dots-${uid})`} />

          {/* 2. 승률 구간별 배경 집중선/효과선 */}
          {tier === 'ace' && (
            <path
              d="M0 0 L34 32 M120 0 L86 32 M0 54 L26 56 M120 54 L94 56 M0 100 L22 84 M120 100 L98 84"
              stroke="#FFFFFF"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
          )}
          {tier === 'rising' && (
            <path
              d="M4 30 L24 38 M4 44 L20 48 M116 30 L96 38 M116 44 L100 48"
              stroke="#FFFFFF"
              strokeWidth="2.8"
              strokeLinecap="round"
              opacity="0.85"
            />
          )}
          {tier === 'fighter' && (
            <path
              d="M0 16 L28 34 M0 38 L22 48 M120 16 L92 34 M120 38 L98 48"
              stroke="#111111"
              strokeWidth="2.6"
              strokeLinecap="round"
              opacity="0.4"
            />
          )}

          {/* 3. 상반신 + 얼굴 그룹 */}
          <g transform={bustTransform}>
            {/* 여성 풍성한 뒷머리/포니테일 */}
            {g === 'female' && (
              <g>
                <path
                  d="M28 48 C27 22, 41 12, 60 12 C79 12, 93 22, 92 48 C92 67, 87 80, 80 86 L40 86 C33 80, 28 67, 28 48 Z"
                  fill="#4A1D1F"
                  stroke="#111111"
                  strokeWidth="3.2"
                  strokeLinejoin="round"
                />
                <path
                  d="M86 32 C102 28, 108 44, 99 60 C94 53, 92 46, 86 42 Z"
                  fill="#4A1D1F"
                  stroke="#111111"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
                <ellipse cx="88" cy="36" rx="3.8" ry="5" transform="rotate(-18 88 36)" fill={accentColor} stroke="#111111" strokeWidth="2.2" />
              </g>
            )}

            {/* 상반신 (테니스 복장: 폴로/저지 상의 + 스포티 배색 라인) */}
            {g === 'male' ? (
              <g>
                {/* 남성 스포티 테니스 반팔 폴로/저지 */}
                <path
                  d="M14 120 C16 94, 30 82, 46 80 H74 C90 82, 104 94, 106 120 Z"
                  fill={shirtColor}
                  stroke="#111111"
                  strokeWidth="3.4"
                  strokeLinejoin="round"
                />
                {/* 우측 어깨 셀 쉐이딩 */}
                <path d="M84 84 C96 90, 102 103, 104 118 H88 C88 104, 86 92, 84 84 Z" fill={shirtShade} opacity="0.7" />
                {/* 테니스 폴로 칼라 & 지퍼/플래킷 */}
                <path d="M46 80 L60 94 L74 80 L78 90 L60 98 L42 90 Z" fill="#FFFFFF" stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
                <line x1="60" y1="94" x2="60" y2="107" stroke="#111111" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="60" cy="100" r="1.4" fill="#FFFFFF" />
                {/* 테니스 웨어 가슴 배색 스트라이프 */}
                <path d="M22 106 H98" stroke="#FFFFFF" strokeWidth="3.6" />
                <path d="M20 111 H100" stroke={accentColor} strokeWidth="2.6" />
              </g>
            ) : g === 'female' ? (
              <g>
                {/* 여성 스포티 테니스 저지/원피스 상반신 */}
                <path
                  d="M20 120 C22 96, 34 83, 48 81 H72 C86 83, 98 96, 100 120 Z"
                  fill={shirtColor}
                  stroke="#111111"
                  strokeWidth="3.4"
                  strokeLinejoin="round"
                />
                <path d="M80 85 C90 91, 96 104, 98 118 H84 C84 105, 82 93, 80 85 Z" fill={shirtShade} opacity="0.65" />
                {/* 스포티 V넥 카라 & 가슴 스트라이프 */}
                <path d="M47 81 L60 97 L73 81" fill="#FFFFFF" stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
                <path d="M27 105 H93" stroke="#FFFFFF" strokeWidth="3.2" />
                <path d="M27 105 H93" stroke="#111111" strokeWidth="1" opacity="0.4" />
              </g>
            ) : (
              <g>
                {/* 중성 레트로 스포츠 저지 상반신 */}
                <path
                  d="M17 120 C19 95, 32 82, 47 80 H73 C88 82, 101 95, 103 120 Z"
                  fill={shirtColor}
                  stroke="#111111"
                  strokeWidth="3.4"
                  strokeLinejoin="round"
                />
                <path d="M46 80 L60 96 L74 80" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M26 104 H94" stroke={accentColor} strokeWidth="3.5" />
              </g>
            )}

            {/* 목 & 턱 아래 하드 셀 쉐이딩 */}
            <path d="M50 70 H70 V84 H50 Z" fill="#FFE0BD" stroke="#111111" strokeWidth="3" />
            <path d="M51 72 Q60 79 69 72 L69 78 Q60 83 51 78 Z" fill="#111111" opacity="0.22" />

            {/* 귀 (좌/우) */}
            <circle cx="34" cy="49" r="5.5" fill="#FFE0BD" stroke="#111111" strokeWidth="2.8" />
            <circle cx="86" cy="49" r="5.5" fill="#FFE0BD" stroke="#111111" strokeWidth="2.8" />

            {/* 얼굴 윤곽 */}
            {g === 'male' ? (
              <g>
                <path
                  d="M36 44 C36 22, 84 22, 84 44 C84 58, 78 69, 68 74 C63 76, 57 76, 52 74 C42 69, 36 58, 36 44 Z"
                  fill="#FFE0BD"
                  stroke="#111111"
                  strokeWidth="3.4"
                  strokeLinejoin="round"
                />
                <path d="M77 45 C77 58, 72 67, 63 72 C73 70, 82 59, 82 45 Z" fill="#F3B37E" opacity="0.65" />
              </g>
            ) : (
              <g>
                <path
                  d="M37 45 C37 24, 83 24, 83 45 C83 62, 73 74, 60 74 C47 74, 37 62, 37 45 Z"
                  fill="#FFE0BD"
                  stroke="#111111"
                  strokeWidth="3.4"
                  strokeLinejoin="round"
                />
                <path d="M77 46 C77 60, 69 69, 60 72 C71 71, 81 60, 81 46 Z" fill="#F3B37E" opacity="0.5" />
              </g>
            )}

            {/* 볼 하프톤 홍조 */}
            <ellipse cx="45" cy="56" rx="5.5" ry="3.2" fill={`url(#blush-${uid})`} opacity={g === 'female' ? 0.95 : 0.45} />
            <ellipse cx="75" cy="56" rx="5.5" ry="3.2" fill={`url(#blush-${uid})`} opacity={g === 'female' ? 0.95 : 0.45} />

            {/* 코 라인 */}
            <path d="M59 47 L58 53 L62 54" fill="none" stroke="#111111" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

            {/* 성별별 레트로 코믹스 헤어 */}
            {g === 'male' && (
              <g>
                {/* 레트로 가르마/짧은 웨이브 헤어 + 테니스 헤드밴드 */}
                <path
                  d="M33 44 C31 27, 38 14, 52 15 L57 10 L64 15 L73 12 L78 19 C86 21, 90 32, 87 44 C83 36, 78 31, 71 30 L67 35 L63 29 C55 28, 48 31, 43 36 L41 30 C36 32, 35 38, 33 44 Z"
                  fill="#1E293B"
                  stroke="#111111"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <path d="M44 21 Q58 15 73 21" fill="none" stroke="#38BDF8" strokeWidth="2.6" strokeLinecap="round" opacity="0.85" />
                <path d="M35 33 Q60 26 85 33 L84 37.5 Q60 30.5 36 37.5 Z" fill={accentColor} stroke="#111111" strokeWidth="2" strokeLinejoin="round" />
              </g>
            )}
            {g === 'female' && (
              <g>
                <path
                  d="M34 46 C34 26, 44 15, 60 15 C76 15, 86 26, 86 46 C81 36, 74 31, 66 32 L62 25 L57 32 C49 31, 40 36, 34 46 Z"
                  fill="#4A1D1F"
                  stroke="#111111"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <path d="M44 24 Q60 18 76 24" fill="none" stroke="#F472B6" strokeWidth="2.4" strokeLinecap="round" opacity="0.8" />
                <path d="M36 30 Q60 22 84 30" fill="none" stroke={accentColor} strokeWidth="4" strokeLinecap="round" />
                <path d="M36 30 Q60 22 84 30" fill="none" stroke="#111111" strokeWidth="1.2" strokeLinecap="round" />
              </g>
            )}
            {g === 'neutral' && (
              <g>
                <path
                  d="M34 45 C33 25, 44 15, 60 15 C76 15, 87 25, 86 45 C80 35, 72 30, 63 31 L60 26 L56 31 C47 30, 40 35, 34 45 Z"
                  fill="#1E293B"
                  stroke="#111111"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />
                <path d="M36 32 Q60 25 84 32 L83 36 Q60 29 37 36 Z" fill={accentColor} stroke="#111111" strokeWidth="2" />
              </g>
            )}

            {/* 승률 구간별 표정 */}
            {tier === 'ace' ? (
              <g>
                <path d="M41 39 Q48 35 55 39" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3.2 : 2.5} strokeLinecap="round" />
                <path d="M65 39 Q72 34 79 38" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3.2 : 2.5} strokeLinecap="round" />
                <path d="M39 42 H57 L55 53 H41 Z" fill="#111111" />
                <path d="M63 42 H81 L79 53 H65 Z" fill="#111111" />
                <line x1="57" y1="45" x2="63" y2="45" stroke="#111111" strokeWidth="2.8" />
                <line x1="43" y1="45" x2="50" y2="50" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
                <line x1="67" y1="45" x2="74" y2="50" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
                <path d="M50 61 Q61 69 72 59" fill="#FFFFFF" stroke="#111111" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            ) : tier === 'rising' ? (
              <g>
                <path d="M42 40 Q48 37 54 40" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3 : 2.2} strokeLinecap="round" />
                <path d="M66 40 Q72 37 78 40" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3 : 2.2} strokeLinecap="round" />
                <ellipse cx="48" cy="47" rx="4.5" ry="4.8" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" />
                <circle cx="48.5" cy="47.5" r="2.6" fill="#111111" />
                <circle cx="47.5" cy="46" r="1" fill="#FFFFFF" />
                {g === 'female' ? (
                  <path d="M67 47 Q72 42 77 47" fill="none" stroke="#111111" strokeWidth="2.8" strokeLinecap="round" />
                ) : (
                  <>
                    <ellipse cx="72" cy="47" rx="4.5" ry="4.8" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" />
                    <circle cx="71.5" cy="47.5" r="2.6" fill="#111111" />
                    <circle cx="70.5" cy="46" r="1" fill="#FFFFFF" />
                  </>
                )}
                <path d="M51 60 Q61 69 71 59 Z" fill="#FFFFFF" stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
              </g>
            ) : tier === 'fighter' ? (
              <g>
                <path d="M40 38 L55 44" stroke="#111111" strokeWidth={g === 'male' ? 3.4 : 2.6} strokeLinecap="round" />
                <path d="M80 38 L65 44" stroke="#111111" strokeWidth={g === 'male' ? 3.4 : 2.6} strokeLinecap="round" />
                <ellipse cx="48" cy="48" rx="4.5" ry="4" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" />
                <circle cx="48.5" cy="48" r="2.3" fill="#111111" />
                <ellipse cx="72" cy="48" rx="4.5" ry="4" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" />
                <circle cx="71.5" cy="48" r="2.3" fill="#111111" />
                <path d="M51 62 Q60 59 69 62" fill="none" stroke="#111111" strokeWidth="3" strokeLinecap="round" />
              </g>
            ) : tier === 'cheer' ? (
              <g>
                {/* 찡그린 눈 + 한숨 입 + 이마를 짚은 손 */}
                <path d="M42 44 L51 48 L42 52" fill="none" stroke="#111111" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M78 44 L69 48 L78 52" fill="none" stroke="#111111" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M52 61 Q60 66 68 61" fill="none" stroke="#111111" strokeWidth="2.6" strokeLinecap="round" />
                <path d="M57 63 C57 70, 65 70, 65 63 Z" fill="#FB7185" stroke="#111111" strokeWidth="2" />
                {/* 이마 짚은 손 (상반신에서 올라오는 팔/손) */}
                <path
                  d="M24 114 C24 92, 32 62, 42 40 C45 34, 52 35, 52 40 C52 46, 46 52, 42 56 L36 114 Z"
                  fill="#FFE0BD"
                  stroke="#111111"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
              </g>
            ) : (
              <g>
                <path d="M42 38 Q48 35 54 38" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 2.8 : 2.2} strokeLinecap="round" />
                <path d="M66 38 Q72 35 78 38" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 2.8 : 2.2} strokeLinecap="round" />
                <ellipse cx="48" cy="47" rx="5" ry="5.3" fill="#FFFFFF" stroke="#111111" strokeWidth="2.4" />
                <circle cx="48" cy="47.5" r="3.2" fill="#111111" />
                <circle cx="46.8" cy="46" r="1.4" fill="#FFFFFF" />
                <ellipse cx="72" cy="47" rx="5" ry="5.3" fill="#FFFFFF" stroke="#111111" strokeWidth="2.4" />
                <circle cx="72" cy="47.5" r="3.2" fill="#111111" />
                <circle cx="70.8" cy="46" r="1.4" fill="#FFFFFF" />
                <path d="M54 60 Q60 68 66 60 Z" fill="#FB7185" stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
              </g>
            )}
          </g>

          {/* 4. 레트로 팝아트 코믹 말풍선/효과 텍스트 */}
          {tier === 'cheer' && (
            <g transform="translate(76, 4)">
              <path d="M4 14 L12 4 L34 6 L40 16 L30 24 L10 23 Z" fill="#FEF08A" stroke="#111111" strokeWidth="2.2" strokeLinejoin="round" />
              <text x="21" y="18" textAnchor="middle" fontSize="10" fontWeight="900" fill="#111111" fontFamily="sans-serif">
                Ugh!
              </text>
            </g>
          )}
          {tier === 'ace' && (
            <g transform="translate(2, 3)">
              <path d="M4 14 L12 3 L38 6 L42 16 L32 24 L10 23 Z" fill="#EF4444" stroke="#111111" strokeWidth="2.2" strokeLinejoin="round" />
              <text x="22" y="18" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#FEF08A" fontFamily="sans-serif">
                POW!
              </text>
            </g>
          )}
          {tier === 'rising' && (
            <g transform="translate(74, 4)">
              <path d="M4 14 L10 4 L36 6 L42 16 L32 24 L10 23 Z" fill="#FEF08A" stroke="#111111" strokeWidth="2.2" strokeLinejoin="round" />
              <text x="22" y="18" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#111111" fontFamily="sans-serif">
                NICE!
              </text>
            </g>
          )}
          {tier === 'rookie' && (
            <g transform="translate(76, 4)">
              <path d="M4 14 L11 4 L35 6 L40 16 L30 24 L10 23 Z" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" strokeLinejoin="round" />
              <text x="21" y="18" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#15803D" fontFamily="sans-serif">
                NEW!
              </text>
            </g>
          )}
          {tier === 'fighter' && (
            <g transform="translate(78, 4)">
              <path d="M4 14 L11 4 L33 6 L38 16 L28 24 L10 23 Z" fill="#FEF08A" stroke="#111111" strokeWidth="2.2" strokeLinejoin="round" />
              <text x="20" y="18" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#EA580C" fontFamily="sans-serif">
                GO!
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* 승률 구간별 익살 문구 배지 */}
      <span
        className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-black border leading-snug shadow-xs break-keep ${badgeBg}`}
      >
        {comment}
      </span>
    </div>
  );
}
