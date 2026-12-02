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

export function getWinRateTierInfo(winRate: number, totalMatches: number) {
  if (!totalMatches || totalMatches <= 0) {
    return {
      tier: 'rookie' as const,
      comment: '0전 0패 무패신화 유지 중! 코트 입장료 내고 첫 승 줍줍 가자',
      badgeBg: 'bg-slate-950/85 text-emerald-300 border-emerald-400/40',
    };
  }
  if (winRate >= 70) {
    return {
      tier: 'ace' as const,
      comment: '코트 찢고 상대 멘탈까지 스매시! 오늘 밤 주인공은 나야 나',
      badgeBg: 'bg-slate-950/90 text-amber-300 border-amber-400/50',
    };
  }
  if (winRate >= 50) {
    return {
      tier: 'rising' as const,
      comment: '감 제대로 꽂혔다! 공이 내 라켓에 자석처럼 붙는 중',
      badgeBg: 'bg-slate-950/85 text-sky-300 border-sky-400/40',
    };
  }
  if (winRate >= 30) {
    return {
      tier: 'fighter' as const,
      comment: '아직 한 게임 남았지? 벼랑 끝에서 솟구치는 역전 샷 장전 완료',
      badgeBg: 'bg-slate-950/85 text-orange-300 border-orange-400/40',
    };
  }
  return {
    tier: 'cheer' as const,
    comment: '오늘은 라인 밖 잔디 밟기 장인! 내일은 에이스로 복수혈전',
    badgeBg: 'bg-slate-950/85 text-pink-300 border-pink-400/40',
  };
}

export default function WinRateMascot({ winRate, totalMatches, gender }: WinRateMascotProps) {
  const { tier, comment, badgeBg } = getWinRateTierInfo(winRate, totalMatches);
  const g = normalizeMascotGender(gender);
  const uid = `pop-${g}-${tier}`;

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
  const bandColor = g === 'male' ? '#EF4444' : g === 'female' ? '#FACC15' : '#F59E0B';

  return (
    <div className="flex items-center gap-2.5 min-w-0 w-full">
      {/* 레트로 코믹스(팝아트 만화) 패널 얼굴 클로즈업 SVG 아바타 */}
      <div
        className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border-2 border-[#111111] shadow-[2px_2px_0_#111111] flex items-center justify-center shrink-0 overflow-hidden bg-white"
        title={comment}
      >
        <svg
          viewBox="0 0 120 120"
          className="w-full h-full"
          role="img"
          aria-label={`${g === 'male' ? '남성' : g === 'female' ? '여성' : '중성'} 레트로 코믹스 캐릭터`}
        >
          <defs>
            {/* 벤데이 하프톤 도트 패턴 (배경) */}
            <pattern id={`dots-${uid}`} x="0" y="0" width="8" height="8" patternUnits="userSpaceOnUse">
              <circle cx="4" cy="4" r="1.7" fill={dotColor} opacity="0.32" />
            </pattern>
            {/* 볼 홍조용 미세 하프톤 도트 */}
            <pattern id={`blush-${uid}`} x="0" y="0" width="4" height="4" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#F43F5E" opacity="0.65" />
            </pattern>
          </defs>

          {/* 1. 팝아트 컬러 배경 + 하프톤 도트 */}
          <rect x="0" y="0" width="120" height="120" fill={panelBg} />
          <rect x="0" y="0" width="120" height="120" fill={`url(#dots-${uid})`} />

          {/* 2. 승률 구간별 만화 집중선 / 효과 배경 */}
          {tier === 'ace' && (
            <g>
              {/* 방사형 집중선 & 불꽃 버스트 */}
              <path
                d="M0 0 L34 32 M120 0 L86 32 M0 60 L22 60 M120 60 L98 60 M0 112 L28 88 M120 112 L92 88"
                stroke="#FFFFFF"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              <path
                d="M8 106 L22 72 L12 58 L32 42 L26 20 L52 28 L60 4 L68 28 L94 20 L88 42 L108 58 L98 72 L112 106 Z"
                fill="#EF4444"
                stroke="#111111"
                strokeWidth="2.5"
                opacity="0.28"
              />
            </g>
          )}
          {tier === 'rising' && (
            <path
              d="M4 26 L26 36 M4 42 L22 46 M116 26 L94 36 M116 42 L98 46"
              stroke="#FFFFFF"
              strokeWidth="3"
              strokeLinecap="round"
              opacity="0.85"
            />
          )}
          {tier === 'fighter' && (
            <g>
              {/* 강렬한 대각선 집중선 */}
              <path
                d="M0 14 L30 34 M0 38 L24 48 M120 14 L90 34 M120 38 L96 48"
                stroke="#111111"
                strokeWidth="2.8"
                strokeLinecap="round"
                opacity="0.45"
              />
            </g>
          )}
          {tier === 'rookie' && (
            <g>
              {/* 팝아트 반짝임 별 */}
              <path d="M16 18 L19 10 L22 18 L30 21 L22 24 L19 32 L16 24 L8 21 Z" fill="#FEF08A" stroke="#111111" strokeWidth="2" strokeLinejoin="round" />
              <path d="M101 16 L103 10 L105 16 L111 18 L105 20 L103 26 L101 20 L95 18 Z" fill="#FFFFFF" stroke="#111111" strokeWidth="1.8" strokeLinejoin="round" />
            </g>
          )}

          {/* 3. 여성 뒷머리 (볼륨 단발 + 사이드 포니테일) */}
          {g === 'female' && (
            <g>
              <path
                d="M17 58 C15 26, 34 11, 60 11 C86 11, 105 26, 103 58 C103 82, 97 102, 88 112 L32 112 C23 102, 17 82, 17 58 Z"
                fill="#4A1D1F"
                stroke="#111111"
                strokeWidth="3.6"
                strokeLinejoin="round"
              />
              {/* 사이드 포니테일 */}
              <path
                d="M93 34 C110 30, 116 48, 106 66 C100 58, 98 49, 92 45 Z"
                fill="#4A1D1F"
                stroke="#111111"
                strokeWidth="3.2"
                strokeLinejoin="round"
              />
              <ellipse cx="95" cy="39" rx="4.5" ry="6.2" transform="rotate(-18 95 39)" fill={bandColor} stroke="#111111" strokeWidth="2.5" />
            </g>
          )}

          {/* 4. 목선 & 어깨 상단/셔츠 카라 (코믹 잉크 명암) */}
          <path d="M46 93 H74 V118 H46 Z" fill="#FFE0BD" stroke="#111111" strokeWidth="3.4" />
          {/* 턱 아래 하드 셀 쉐이딩 */}
          <path d="M47 95 Q60 105 73 95 L73 103 Q60 110 47 103 Z" fill="#111111" opacity="0.22" />
          {/* 어깨 & 카라 */}
          <path
            d="M16 120 C22 103, 38 100, 48 102 L60 112 L72 102 C82 100, 98 103, 104 120 Z"
            fill={shirtColor}
            stroke="#111111"
            strokeWidth="3.6"
            strokeLinejoin="round"
          />
          <path d="M44 102 L60 115 L76 102" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M44 102 L60 115 L76 102" fill="none" stroke="#111111" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />

          {/* 5. 귀 (좌/우) */}
          <circle cx="25" cy="64" r="7.5" fill="#FFE0BD" stroke="#111111" strokeWidth="3.2" />
          <path d="M23 62 Q26.5 64 24 68" fill="none" stroke="#111111" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="95" cy="64" r="7.5" fill="#FFE0BD" stroke="#111111" strokeWidth="3.2" />
          <path d="M97 62 Q93.5 64 96 68" fill="none" stroke="#111111" strokeWidth="1.8" strokeLinecap="round" />

          {/* 6. 얼굴 윤곽 + 만화 셀 쉐이딩 */}
          {g === 'male' ? (
            <g>
              <path
                d="M27 55 C27 26, 93 26, 93 55 C93 74, 86 89, 71 96 C65 99, 55 99, 49 96 C34 89, 27 74, 27 55 Z"
                fill="#FFE0BD"
                stroke="#111111"
                strokeWidth="3.8"
                strokeLinejoin="round"
              />
              {/* 우측 볼·턱선 하드 셀 음영 */}
              <path
                d="M84 56 C84 74, 78 86, 65 94 C77 91, 90 77, 90 56 Z"
                fill="#F3B37E"
                opacity="0.7"
              />
            </g>
          ) : (
            <g>
              <path
                d="M28 56 C28 28, 92 28, 92 56 C92 79, 78 96, 60 96 C42 96, 28 79, 28 56 Z"
                fill="#FFE0BD"
                stroke="#111111"
                strokeWidth="3.8"
                strokeLinejoin="round"
              />
              <path
                d="M84 56 C84 75, 74 89, 60 93 C75 92, 89 77, 89 56 Z"
                fill="#F3B37E"
                opacity="0.55"
              />
            </g>
          )}

          {/* 볼 하프톤 홍조 */}
          <ellipse cx="40" cy="73" rx="7.5" ry="4.2" fill={`url(#blush-${uid})`} opacity={g === 'female' ? 0.95 : 0.45} />
          <ellipse cx="80" cy="73" rx="7.5" ry="4.2" fill={`url(#blush-${uid})`} opacity={g === 'female' ? 0.95 : 0.45} />

          {/* 만화 코 라인 */}
          {g === 'male' ? (
            <path d="M59 59 L57 69 L63 70" fill="none" stroke="#111111" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <path d="M59 65 L61.5 68.5 L59 69.5" fill="none" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          )}

          {/* 7. 성별별 레트로 코믹스 헤어 & 헤드밴드 */}
          {g === 'male' && (
            <g>
              {/* 레트로 빗어넘긴 스파이키 코믹스 헤어 */}
              <path
                d="M23 56 C20 34, 28 14, 48 15 L55 8 L63 15 L76 11 L82 19 C94 21, 100 36, 97 56 C92 45, 86 38, 78 36 L73 43 L68 34 C58 33, 49 36, 42 42 L40 35 C32 37, 27 46, 23 56 Z"
                fill="#1E293B"
                stroke="#111111"
                strokeWidth="3.4"
                strokeLinejoin="round"
              />
              {/* 팝아트 헤어 하이라이트 */}
              <path d="M40 23 Q58 15 77 23" fill="none" stroke="#38BDF8" strokeWidth="3.2" strokeLinecap="round" opacity="0.85" />
              {/* 남성 헤드밴드 */}
              <path d="M25 40 Q60 31 95 40 L94 46 Q60 37 26 46 Z" fill={bandColor} stroke="#111111" strokeWidth="2.6" strokeLinejoin="round" />
            </g>
          )}
          {g === 'female' && (
            <g>
              {/* 볼륨감 있는 앞머리 */}
              <path
                d="M25 58 C24 32, 38 16, 60 16 C82 16, 96 32, 95 58 C89 45, 80 38, 70 39 L65 30 L58 40 C47 38, 34 45, 25 58 Z"
                fill="#4A1D1F"
                stroke="#111111"
                strokeWidth="3.4"
                strokeLinejoin="round"
              />
              {/* 팝아트 광택 아치 */}
              <path d="M38 28 Q60 19 82 28" fill="none" stroke="#F472B6" strokeWidth="3" strokeLinecap="round" opacity="0.8" />
              {/* 여성 헤드밴드 */}
              <path d="M27 36 Q60 26 93 36" fill="none" stroke={bandColor} strokeWidth="5.2" strokeLinecap="round" />
              <path d="M27 36 Q60 26 93 36" fill="none" stroke="#111111" strokeWidth="1.6" strokeLinecap="round" />
            </g>
          )}
          {g === 'neutral' && (
            <g>
              <path
                d="M24 56 C23 30, 38 15, 60 15 C82 15, 97 30, 96 56 C89 44, 78 38, 66 39 L60 32 L54 39 C42 38, 31 44, 24 56 Z"
                fill="#1E293B"
                stroke="#111111"
                strokeWidth="3.4"
                strokeLinejoin="round"
              />
              <path d="M26 39 Q60 30 94 39 L93 44 Q60 35 27 44 Z" fill={bandColor} stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
            </g>
          )}

          {/* 8. 승률 구간별 레트로 코믹스 표정 & 효과 텍스트 */}
          {tier === 'ace' ? (
            /* 70% 이상: 썬글라스 + 자신만만 미소 + 승부욕 반짝임 */
            <g>
              <path d="M34 48 Q44 43 54 48" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 4 : 3} strokeLinecap="round" />
              <path d="M66 48 Q76 42 86 46" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 4 : 3} strokeLinecap="round" />
              <path d="M31 52 H56 L54 67 H34 Z" fill="#111111" stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
              <path d="M64 52 H89 L86 67 H66 Z" fill="#111111" stroke="#111111" strokeWidth="2.4" strokeLinejoin="round" />
              <line x1="56" y1="56" x2="64" y2="56" stroke="#111111" strokeWidth="3.4" />
              <path d="M36 55 L46 63 M43 55 L50 61" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M68 55 L78 63 M75 55 L82 61" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
              {/* 자신만만 코믹 미소 */}
              <path d="M46 77 Q61 88 76 75" fill="#FFFFFF" stroke="#111111" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ) : tier === 'rising' ? (
            /* 50% ~ 69.9%: 여유 있고 씩 웃는 표정 + 날아가는 땀/기세 */
            <g>
              <path d="M36 49 Q45 45 53 49" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3.8 : 2.8} strokeLinecap="round" />
              <path d="M67 49 Q75 45 84 49" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3.8 : 2.8} strokeLinecap="round" />
              {/* 왼쪽 만화 눈 */}
              <ellipse cx="45" cy="59" rx="6" ry="6.2" fill="#FFFFFF" stroke="#111111" strokeWidth="2.6" />
              <circle cx="46" cy="59.5" r="3.4" fill="#111111" />
              <circle cx="44.5" cy="57.5" r="1.4" fill="#FFFFFF" />
              {g === 'female' && <path d="M38 55 L35 52 M41 53 L39 50" stroke="#111111" strokeWidth="2" strokeLinecap="round" />}
              {/* 오른쪽 눈 (여성 윙크 / 남성 여유 눈매) */}
              {g === 'female' ? (
                <path d="M68 59 Q75 53 82 59" fill="none" stroke="#111111" strokeWidth="3.4" strokeLinecap="round" />
              ) : (
                <>
                  <ellipse cx="75" cy="59" rx="6" ry="6.2" fill="#FFFFFF" stroke="#111111" strokeWidth="2.6" />
                  <circle cx="74" cy="59.5" r="3.4" fill="#111111" />
                  <circle cx="72.5" cy="57.5" r="1.4" fill="#FFFFFF" />
                </>
              )}
              <path d="M47 76 Q61 88 75 75 Z" fill="#FFFFFF" stroke="#111111" strokeWidth="2.8" strokeLinejoin="round" />
              {/* 팝아트 땀방울 */}
              <path d="M104 38 C99 47, 99 53, 104 53 C109 53, 109 47, 104 38 Z" fill="#E0F2FE" stroke="#111111" strokeWidth="2.4" />
            </g>
          ) : tier === 'fighter' ? (
            /* 30% ~ 49.9%: 눈썹 찌푸리고 입술 꽉 다문 비장한 추격 표정 */
            <g>
              <path d="M33 47 L54 54" stroke="#111111" strokeWidth={g === 'male' ? 4.2 : 3.2} strokeLinecap="round" />
              <path d="M87 47 L66 54" stroke="#111111" strokeWidth={g === 'male' ? 4.2 : 3.2} strokeLinecap="round" />
              <ellipse cx="45" cy="60" rx="5.8" ry="5" fill="#FFFFFF" stroke="#111111" strokeWidth="2.6" />
              <circle cx="46" cy="60" r="3" fill="#111111" />
              <ellipse cx="75" cy="60" rx="5.8" ry="5" fill="#FFFFFF" stroke="#111111" strokeWidth="2.6" />
              <circle cx="74" cy="60" r="3" fill="#111111" />
              {/* 꽉 다문 비장 입술 */}
              <path d="M47 79 Q60 75 73 79" fill="none" stroke="#111111" strokeWidth="3.6" strokeLinecap="round" />
              {/* 코믹 긴장감 마크 */}
              <path d="M98 20 L103 25 M103 20 L98 25" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
            </g>
          ) : tier === 'cheer' ? (
            /* 30% 미만: 이마 반창고 + 한숨/어지러움 + 레트로 코믹 "앗!" 효과 */
            <g>
              {/* 이마 반창고 */}
              <g transform="rotate(-14 75 45)">
                <rect x="65" y="40" width="20" height="8.5" rx="2.5" fill="#FEF3C7" stroke="#111111" strokeWidth="2.2" />
                <line x1="72" y1="41" x2="72" y2="48" stroke="#D97706" strokeWidth="1.5" />
                <line x1="78" y1="41" x2="78" y2="48" stroke="#D97706" strokeWidth="1.5" />
              </g>
              {/* 찡그린 >< 눈 */}
              <path d="M37 55 L50 60 L37 65" fill="none" stroke="#111111" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M83 55 L70 60 L83 65" fill="none" stroke="#111111" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              {/* 익살스러운 혀 빼꼼 입 */}
              <path d="M47 77 Q60 83 73 77" fill="none" stroke="#111111" strokeWidth="3" strokeLinecap="round" />
              <path d="M55 79.5 C55 89, 67 89, 67 79.5 Z" fill="#FB7185" stroke="#111111" strokeWidth="2.4" />
              {/* 레트로 코믹 효과 말풍선 "앗!" */}
              <g transform="translate(2, 4)">
                <path
                  d="M4 14 L11 4 L23 6 L28 16 L20 24 L9 23 Z"
                  fill="#FEF08A"
                  stroke="#111111"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <text
                  x="16"
                  y="19"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="900"
                  fill="#111111"
                  fontFamily="sans-serif"
                >
                  앗!
                </text>
              </g>
            </g>
          ) : (
            /* 무전 (0승 0패): 눈 크게 뜬 설렘·기대 코믹 표정 */
            <g>
              <path d="M36 47 Q45 43 53 47" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3.4 : 2.6} strokeLinecap="round" />
              <path d="M67 47 Q75 43 84 47" fill="none" stroke="#111111" strokeWidth={g === 'male' ? 3.4 : 2.6} strokeLinecap="round" />
              <ellipse cx="45" cy="59" rx="6.5" ry="6.8" fill="#FFFFFF" stroke="#111111" strokeWidth="2.8" />
              <circle cx="45" cy="59.5" r="4.2" fill="#111111" />
              <circle cx="43.2" cy="57.5" r="1.8" fill="#FFFFFF" />
              <ellipse cx="75" cy="59" rx="6.5" ry="6.8" fill="#FFFFFF" stroke="#111111" strokeWidth="2.8" />
              <circle cx="75" cy="59.5" r="4.2" fill="#111111" />
              <circle cx="73.2" cy="57.5" r="1.8" fill="#FFFFFF" />
              {g === 'female' && (
                <>
                  <path d="M38 55 L35 52 M82 55 L85 52" stroke="#111111" strokeWidth="2.2" strokeLinecap="round" />
                </>
              )}
              {/* 기대 반 설렘 반 미소 */}
              <path d="M51 77 Q60 87 69 77 Z" fill="#FB7185" stroke="#111111" strokeWidth="2.8" strokeLinejoin="round" />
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
