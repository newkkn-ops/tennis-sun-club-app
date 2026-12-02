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
  const uid = `face-${g}-${tier}`;

  const collarColor = g === 'male' ? '#2563EB' : g === 'female' ? '#EC4899' : '#10B981';

  return (
    <div className="flex items-center gap-2.5 min-w-0 w-full">
      {/* 둥근 얼굴 클로즈업 코믹스 아바타 (w-14 h-14 ~ w-16 h-16) */}
      <div
        className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-slate-950/25 border-2 border-slate-950/40 flex items-center justify-center shrink-0 shadow-md overflow-hidden"
        title={comment}
      >
        <svg
          viewBox="0 0 120 120"
          className="w-full h-full"
          role="img"
          aria-label={`${g === 'male' ? '남성' : g === 'female' ? '여성' : '중성'} 얼굴 표정 캐릭터`}
        >
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="45%" r="55%">
              <stop
                offset="0%"
                stopColor={
                  tier === 'ace'
                    ? '#FEF08A'
                    : tier === 'rising'
                    ? '#BAE6FD'
                    : tier === 'fighter'
                    ? '#FED7AA'
                    : tier === 'cheer'
                    ? '#FBCFE8'
                    : '#BBF7D0'
                }
              />
              <stop
                offset="100%"
                stopColor={
                  tier === 'ace'
                    ? '#F59E0B'
                    : tier === 'rising'
                    ? '#38BDF8'
                    : tier === 'fighter'
                    ? '#F97316'
                    : tier === 'cheer'
                    ? '#F472B6'
                    : '#34D399'
                }
                stopOpacity="0.45"
              />
            </radialGradient>
            <linearGradient id={`skin-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FFE6CE" />
              <stop offset="100%" stopColor="#F9BF92" />
            </linearGradient>
            <linearGradient id={`hair-m-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#0F172A" />
            </linearGradient>
            <linearGradient id={`hair-f-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#7C2D12" />
              <stop offset="100%" stopColor="#3B1508" />
            </linearGradient>
            <linearGradient id={`hair-n-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#1E293B" />
            </linearGradient>
          </defs>

          {/* 아바타 배경 */}
          <rect x="0" y="0" width="120" height="120" fill={`url(#bg-${uid})`} />

          {/* 여성 뒷머리/단발·포니테일 실루엣 (얼굴 뒤) */}
          {g === 'female' && (
            <g>
              {/* 풍성한 단발/사이드 웨이브 볼륨 */}
              <path
                d="M18 58 C16 28, 34 12, 60 12 C86 12, 104 28, 102 58 C102 84, 96 104, 88 112 L32 112 C24 104, 18 84, 18 58 Z"
                fill={`url(#hair-f-${uid})`}
                stroke="#111827"
                strokeWidth="3.2"
                strokeLinejoin="round"
              />
              {/* 우측 상단 포인트 포니테일 묶음 */}
              <path
                d="M93 34 C108 32, 114 48, 106 64 C101 58, 99 50, 93 46 Z"
                fill={`url(#hair-f-${uid})`}
                stroke="#111827"
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              <ellipse cx="95" cy="39" rx="4.5" ry="6" transform="rotate(-18 95 39)" fill="#FB7185" stroke="#111827" strokeWidth="2.2" />
            </g>
          )}

          {/* 목선 & 상의 칼라 암시 (헤드샷 하단 마감) */}
          <path
            d="M46 95 H74 V118 H46 Z"
            fill={`url(#skin-${uid})`}
            stroke="#111827"
            strokeWidth="3"
          />
          {/* 턱 아래 목 그림자 */}
          <path d="M48 97 Q60 105 72 97 L72 103 Q60 109 48 103 Z" fill="#D97742" opacity="0.32" />
          {/* 깔끔한 넥라인 */}
          <path
            d="M28 120 C32 106, 44 104, 50 105 L60 113 L70 105 C76 104, 88 106, 92 120 Z"
            fill={collarColor}
            stroke="#111827"
            strokeWidth="3"
            strokeLinejoin="round"
          />

          {/* 귀 (좌/우) */}
          <circle cx="25" cy="65" r="7.5" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="3" />
          <path d="M23 63 Q26 65 24 68" fill="none" stroke="#B45309" strokeWidth="1.8" strokeLinecap="round" opacity="0.6" />
          <circle cx="95" cy="65" r="7.5" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="3" />
          <path d="M97 63 Q94 65 96 68" fill="none" stroke="#B45309" strokeWidth="1.8" strokeLinecap="round" opacity="0.6" />

          {/* 얼굴 윤곽 (남성: 또렷한 턱선 / 여성·중성: 부드러운 둥근 턱선) */}
          {g === 'male' ? (
            <path
              d="M27 56 C27 26, 93 26, 93 56 C93 74, 86 89, 72 96 C66 99, 54 99, 48 96 C34 89, 27 74, 27 56 Z"
              fill={`url(#skin-${uid})`}
              stroke="#111827"
              strokeWidth="3.2"
              strokeLinejoin="round"
            />
          ) : (
            <path
              d="M28 57 C28 28, 92 28, 92 57 C92 80, 78 97, 60 97 C42 97, 28 80, 28 57 Z"
              fill={`url(#skin-${uid})`}
              stroke="#111827"
              strokeWidth="3.2"
              strokeLinejoin="round"
            />
          )}

          {/* 볼 홍조 (여성은 더 선명하게, 남성/중성은 은은하게) */}
          <ellipse cx="40" cy="74" rx="6.5" ry="3.6" fill="#FB7185" opacity={g === 'female' ? 0.52 : 0.25} />
          <ellipse cx="80" cy="74" rx="6.5" ry="3.6" fill="#FB7185" opacity={g === 'female' ? 0.52 : 0.25} />

          {/* 코 라인 (남성은 살짝 또렷하게, 여성/중성은 앙증맞게) */}
          {g === 'male' ? (
            <path d="M59 61 L57.5 69.5 L62.5 70.5" fill="none" stroke="#9A3412" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" opacity="0.65" />
          ) : (
            <path d="M59 66 Q60.5 69 62 67" fill="none" stroke="#9A3412" strokeWidth="2" strokeLinecap="round" opacity="0.55" />
          )}

          {/* 성별별 앞머리 & 헤어스타일 */}
          {g === 'male' && (
            <g>
              {/* 단정한 스포츠 투블록 숏컷 */}
              <path
                d="M24 58 C21 36, 30 16, 48 16 L54 11 L62 16 L74 13 L80 20 C93 22, 99 37, 96 58 C92 48, 88 41, 82 39 L76 46 L72 37 C63 36, 54 38, 46 44 L44 37 C36 39, 30 47, 24 58 Z"
                fill={`url(#hair-m-${uid})`}
                stroke="#111827"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              {/* 헤어 광택 하이라이트 */}
              <path d="M40 26 Q58 19 78 26" fill="none" stroke="#94A3B8" strokeWidth="2.8" strokeLinecap="round" opacity="0.65" />
            </g>
          )}
          {g === 'female' && (
            <g>
              {/* 부드러운 시스루/사이드 앞머리 */}
              <path
                d="M25 60 C24 34, 38 18, 60 18 C82 18, 96 34, 95 60 C90 48, 82 40, 72 41 L66 33 L59 42 C48 40, 35 46, 25 60 Z"
                fill={`url(#hair-f-${uid})`}
                stroke="#111827"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              {/* 웹툰 광택 아치 */}
              <path d="M39 30 Q60 22 81 30" fill="none" stroke="#D97706" strokeWidth="2.8" strokeLinecap="round" opacity="0.72" />
            </g>
          )}
          {g === 'neutral' && (
            <g>
              {/* 깔끔하고 발랄한 중성 미디엄 숏 헤어 */}
              <path
                d="M25 58 C24 32, 38 17, 60 17 C82 17, 96 32, 95 58 C88 46, 78 40, 66 41 L60 35 L54 41 C42 40, 32 46, 25 58 Z"
                fill={`url(#hair-n-${uid})`}
                stroke="#111827"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <path d="M42 28 Q60 22 78 28" fill="none" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" opacity="0.6" />
            </g>
          )}

          {/* 승률 구간별 얼굴 표정 (선명한 클로즈업 디테일) */}
          {tier === 'ace' ? (
            /* 70% 이상: 쿨한 선글라스 + 치켜뜬 눈썹 + 자신만만 씩 미소 + 반짝임 */
            <g>
              <path d="M36 47 Q45 43 54 48" fill="none" stroke="#111827" strokeWidth={g === 'male' ? 3.4 : 2.6} strokeLinecap="round" />
              <path d="M66 48 Q75 42 84 46" fill="none" stroke="#111827" strokeWidth={g === 'male' ? 3.4 : 2.6} strokeLinecap="round" />
              {/* 선글라스 */}
              <path d="M32 52 H56 L54 66 H35 Z" fill="#0F172A" stroke="#111827" strokeWidth="2.6" strokeLinejoin="round" />
              <path d="M64 52 H88 L85 66 H66 Z" fill="#0F172A" stroke="#111827" strokeWidth="2.6" strokeLinejoin="round" />
              <line x1="56" y1="56" x2="64" y2="56" stroke="#111827" strokeWidth="3" />
              <line x1="37" y1="56" x2="47" y2="62" stroke="#38BDF8" strokeWidth="2.8" strokeLinecap="round" />
              <line x1="69" y1="56" x2="79" y2="62" stroke="#38BDF8" strokeWidth="2.8" strokeLinecap="round" />
              {/* 자신감 씩 미소 */}
              <path d="M47 78 Q60 87 76 75" fill="none" stroke="#111827" strokeWidth="3.2" strokeLinecap="round" />
              {/* 에이스 반짝임 별 */}
              <path d="M98 16 L100.5 9 L103 16 L110 18.5 L103 21 L100.5 28 L98 21 L91 18.5 Z" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.5" />
            </g>
          ) : tier === 'rising' ? (
            /* 50% ~ 69.9%: 여유롭고 능청스러운 미소 + 기분 좋은 땀방울 */
            <g>
              <path d="M37 49 Q45 45 53 49" fill="none" stroke="#111827" strokeWidth={g === 'male' ? 3.4 : 2.5} strokeLinecap="round" />
              <path d="M67 49 Q75 45 83 49" fill="none" stroke="#111827" strokeWidth={g === 'male' ? 3.4 : 2.5} strokeLinecap="round" />
              {/* 왼쪽 눈 */}
              <circle cx="45" cy="60" r={g === 'female' ? 6 : 5.2} fill="#111827" />
              <circle cx="43.2" cy="58" r="2.2" fill="#FFFFFF" />
              {/* 오른쪽 눈 (여성은 상큼한 윙크, 남성/중성은 여유로운 눈) */}
              {g === 'female' ? (
                <path d="M68 60 Q75 54 82 60" fill="none" stroke="#111827" strokeWidth="3.2" strokeLinecap="round" />
              ) : (
                <>
                  <circle cx="75" cy="60" r="5.2" fill="#111827" />
                  <circle cx="73.2" cy="58" r="2.2" fill="#FFFFFF" />
                </>
              )}
              {/* 살짝 올라간 능청 미소 */}
              <path d="M47 77 Q61 88 74 76 Z" fill="#FFFFFF" stroke="#111827" strokeWidth="2.8" strokeLinejoin="round" />
              {/* 코믹 땀방울 */}
              <path d="M96 42 C92 50, 92 55, 96 55 C100 55, 100 50, 96 42 Z" fill="#38BDF8" stroke="#111827" strokeWidth="2" />
            </g>
          ) : tier === 'fighter' ? (
            /* 30% ~ 49.9%: 눈썹을 찌푸리고 입술을 다문 집중·투지 표정 */
            <g>
              <path d="M35 48 L54 54" stroke="#111827" strokeWidth={g === 'male' ? 3.8 : 3} strokeLinecap="round" />
              <path d="M85 48 L66 54" stroke="#111827" strokeWidth={g === 'male' ? 3.8 : 3} strokeLinecap="round" />
              <circle cx="45" cy="61" r="5.2" fill="#111827" />
              <circle cx="75" cy="61" r="5.2" fill="#111827" />
              <circle cx="46.5" cy="59.5" r="1.8" fill="#FFFFFF" />
              <circle cx="76.5" cy="59.5" r="1.8" fill="#FFFFFF" />
              {/* 꽉 다문 투지 입술 */}
              <path d="M48 79 Q60 76 72 79" fill="none" stroke="#111827" strokeWidth="3.4" strokeLinecap="round" />
              {/* 이마 긴장/투지 마크 */}
              <path d="M82 39 L86 43 M86 39 L82 43" stroke="#EA580C" strokeWidth="2.4" strokeLinecap="round" />
            </g>
          ) : tier === 'cheer' ? (
            /* 30% 미만: 이마 반창고 + 땀방울 + >< 눈 + 혀 빼꼼 익살 미소 */
            <g>
              {/* 이마 반창고 */}
              <g transform="rotate(-14 75 43)">
                <rect x="65" y="38" width="20" height="8.5" rx="2.8" fill="#FEF3C7" stroke="#B45309" strokeWidth="2" />
                <line x1="72" y1="39" x2="72" y2="46" stroke="#D97706" strokeWidth="1.4" />
                <line x1="78" y1="39" x2="78" y2="46" stroke="#D97706" strokeWidth="1.4" />
              </g>
              {/* 찡그린 >< 눈 */}
              <path d="M38 56 L50 61 L38 66" fill="none" stroke="#111827" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M82 56 L70 61 L82 66" fill="none" stroke="#111827" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
              {/* 혀 빼꼼 개구쟁이 미소 */}
              <path d="M47 77 Q60 83 73 77" fill="none" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
              <path d="M55 79.5 C55 89, 67 89, 67 79.5 Z" fill="#FB7185" stroke="#111827" strokeWidth="2.4" />
              {/* 관자놀이 땀방울 */}
              <path d="M22 44 C18 51, 18 56, 22 56 C26 56, 26 51, 22 44 Z" fill="#38BDF8" stroke="#111827" strokeWidth="2" />
            </g>
          ) : (
            /* 무전 (0승 0패): 눈을 동그랗게 뜨고 호기심·설렘 가득한 표정 */
            <g>
              <path d="M37 47 Q45 43 53 47" fill="none" stroke="#111827" strokeWidth={g === 'male' ? 3.2 : 2.4} strokeLinecap="round" />
              <path d="M67 47 Q75 43 83 47" fill="none" stroke="#111827" strokeWidth={g === 'male' ? 3.2 : 2.4} strokeLinecap="round" />
              {/* 동그랗게 반짝이는 큰 눈 */}
              <circle cx="45" cy="60" r="6.4" fill="#111827" />
              <circle cx="75" cy="60" r="6.4" fill="#111827" />
              <circle cx="43" cy="57.8" r="2.4" fill="#FFFFFF" />
              <circle cx="73" cy="57.8" r="2.4" fill="#FFFFFF" />
              <circle cx="47.2" cy="62.2" r="1.2" fill="#FEF08A" />
              <circle cx="77.2" cy="62.2" r="1.2" fill="#FEF08A" />
              {/* 기대 반 설렘 반 살짝 벌린 입 */}
              <path d="M52 77 Q60 86 68 77 Z" fill="#FB7185" stroke="#111827" strokeWidth="2.6" strokeLinejoin="round" />
              {/* 반짝임 포인트 */}
              <path d="M98 20 L100 14 L102 20 L108 22 L102 24 L100 30 L98 24 L92 22 Z" fill="#FEF08A" stroke="#16A34A" strokeWidth="1.4" />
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
