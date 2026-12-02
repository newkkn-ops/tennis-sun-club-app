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
  const uid = `${g}-${tier}`;

  // 성별별 의상/포인트 컬러 팔레트
  const jerseyTop = g === 'male' ? '#3B82F6' : g === 'female' ? '#F472B6' : '#10B981';
  const jerseyBot = g === 'male' ? '#1D4ED8' : g === 'female' ? '#DB2777' : '#047857';
  const bandColor = g === 'male' ? '#EF4444' : g === 'female' ? '#FB7185' : '#F59E0B';
  const bottomColor = g === 'male' ? '#1E293B' : g === 'female' ? '#F8FAFC' : '#334155';
  const racketColor = tier === 'ace' ? '#F59E0B' : g === 'female' ? '#EC4899' : '#EF4444';

  // 반격(fighter) 구간은 살짝 낮춘 역동 포즈
  const bodyShiftY = tier === 'fighter' ? 3 : 0;

  return (
    <div className="flex items-center gap-2.5 min-w-0 w-full">
      {/* 고퀄리티 코믹스/웹툰 스타일 테니스 캐릭터 SVG (w-14 h-14 ~ w-16 h-16) */}
      <div
        className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-slate-950/25 border-2 border-slate-950/35 flex items-center justify-center shrink-0 shadow-md overflow-hidden"
        title={comment}
      >
        <svg
          viewBox="0 0 120 120"
          className="w-full h-full"
          role="img"
          aria-label={`${g === 'male' ? '남성' : g === 'female' ? '여성' : '중성'} 코믹스 테니스 캐릭터`}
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
                stopOpacity="0.95"
              />
              <stop
                offset="100%"
                stopColor={
                  tier === 'ace'
                    ? '#F97316'
                    : tier === 'rising'
                    ? '#0284C7'
                    : tier === 'fighter'
                    ? '#EA580C'
                    : tier === 'cheer'
                    ? '#EC4899'
                    : '#16A34A'
                }
                stopOpacity="0.35"
              />
            </radialGradient>
            <linearGradient id={`skin-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FFE4C8" />
              <stop offset="100%" stopColor="#F8BC8C" />
            </linearGradient>
            <linearGradient id={`jersey-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={jerseyTop} />
              <stop offset="100%" stopColor={jerseyBot} />
            </linearGradient>
            <linearGradient id={`hair-m-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#0F172A" />
            </linearGradient>
            <linearGradient id={`hair-f-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#7C2D12" />
              <stop offset="100%" stopColor="#3B1508" />
            </linearGradient>
          </defs>

          {/* 코믹스 배경 원형/스피드라인 */}
          <rect x="0" y="0" width="120" height="120" fill={`url(#bg-${uid})`} />

          {/* 승률 구간별 코믹 배경 이펙트 */}
          {tier === 'ace' && (
            <g>
              {/* 만화 스피드라인 & 불꽃 오라 */}
              <path d="M12 108 L36 80 M108 108 L84 80 M8 60 L26 60 M112 60 L94 60 M18 22 L34 36 M102 22 L86 36" stroke="#FEF08A" strokeWidth="2.5" strokeLinecap="round" opacity="0.8" />
              <path
                d="M16 108 C8 74, 24 44, 38 34 C34 48, 46 42, 60 14 C74 42, 86 48, 82 34 C96 44, 112 74, 104 108 Z"
                fill="#F97316"
                opacity="0.32"
              />
            </g>
          )}
          {tier === 'rising' && (
            <g opacity="0.75">
              <circle cx="60" cy="62" r="46" fill="none" stroke="#E0F2FE" strokeWidth="2.2" strokeDasharray="8 6" />
              {/* 코믹 땀방울/반짝임 */}
              <path d="M20 34 C17 40, 17 44, 20 44 C23 44, 23 40, 20 34 Z" fill="#38BDF8" stroke="#0F172A" strokeWidth="1.8" />
            </g>
          )}
          {tier === 'fighter' && (
            <g>
              {/* 긴장감 번개/충격 이펙트 */}
              <path d="M12 28 L26 36 L18 46 L30 52" fill="none" stroke="#FACC15" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M108 26 L94 34 L102 44 L90 50" fill="none" stroke="#FACC15" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          )}
          {tier === 'rookie' && (
            <g>
              {/* 반짝임 별 이펙트 */}
              <path d="M18 24 L20.5 17 L23 24 L30 26.5 L23 29 L20.5 36 L18 29 L11 26.5 Z" fill="#FEF08A" stroke="#CA8A04" strokeWidth="1.4" />
              <path d="M98 20 L99.8 15 L101.6 20 L106.6 21.8 L101.6 23.6 L99.8 28.6 L98 23.6 L93 21.8 Z" fill="#FFFFFF" stroke="#16A34A" strokeWidth="1.2" />
            </g>
          )}
          {tier === 'cheer' && (
            <g>
              {/* 어지러운 빙글빙글 별 코믹 이펙트 */}
              <ellipse cx="60" cy="18" rx="28" ry="6.5" fill="none" stroke="#FDE047" strokeWidth="2.2" strokeDasharray="6 4" />
              <path d="M24 18 L26 13 L28 18 L33 20 L28 22 L26 27 L24 22 L19 20 Z" fill="#FACC15" stroke="#854D0E" strokeWidth="1.3" />
              <path d="M92 16 L93.5 12 L95 16 L99 17.5 L95 19 L93.5 23 L92 19 L88 17.5 Z" fill="#FEF08A" stroke="#854D0E" strokeWidth="1.2" />
            </g>
          )}

          {/* 바닥 그림자 */}
          <ellipse cx="60" cy="111" rx="30" ry="5.5" fill="#0F172A" opacity="0.28" />

          <g transform={`translate(0, ${bodyShiftY})`}>
            {/* 여성 캐릭터 풍성한 포니테일 (머리 뒤) */}
            {g === 'female' && (
              <g>
                <path
                  d="M75 36 C96 28, 108 48, 96 68 C89 62, 86 52, 76 48 Z"
                  fill={`url(#hair-f-${uid})`}
                  stroke="#111827"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
                {/* 포니테일 광택 하이라이트 */}
                <path d="M84 40 C93 40, 96 48, 92 56" fill="none" stroke="#B45309" strokeWidth="2.5" strokeLinecap="round" opacity="0.7" />
                {/* 머리끈 */}
                <ellipse cx="77" cy="40" rx="4" ry="5.5" transform="rotate(-18 77 40)" fill={bandColor} stroke="#111827" strokeWidth="2" />
              </g>
            )}

            {/* 다리 & 스포티 운동화 */}
            <path d="M50 88 L46 104" stroke={`url(#skin-${uid})`} strokeWidth="9" strokeLinecap="round" />
            <path d="M50 88 L46 104" stroke="#111827" strokeWidth="2.6" strokeLinecap="round" opacity="0.18" />
            <path d="M70 88 L74 104" stroke={`url(#skin-${uid})`} strokeWidth="9" strokeLinecap="round" />
            {/* 왼발 운동화 */}
            <path
              d="M36 106 C36 101, 44 100, 50 102 L52 108 L36 108 Z"
              fill="#FFFFFF"
              stroke="#111827"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
            <line x1="37" y1="108" x2="51" y2="108" stroke={bandColor} strokeWidth="2.4" strokeLinecap="round" />
            {/* 오른발 운동화 */}
            <path
              d="M68 102 C74 100, 84 101, 84 106 L84 108 L68 108 Z"
              fill="#FFFFFF"
              stroke="#111827"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
            <line x1="69" y1="108" x2="83" y2="108" stroke={bandColor} strokeWidth="2.4" strokeLinecap="round" />

            {/* 하의 (여성: 플리츠 테니스 스커트 / 남성·중성: 스포츠 쇼츠) */}
            {g === 'female' ? (
              <g>
                <path
                  d="M44 79 L76 79 L83 94 C71 96, 49 96, 37 94 Z"
                  fill={bottomColor}
                  stroke="#111827"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
                {/* 플리츠 주름 디테일 */}
                <path d="M52 80 L49 94 M60 80 L60 95 M68 80 L71 94" stroke="#94A3B8" strokeWidth="1.6" strokeLinecap="round" />
              </g>
            ) : (
              <g>
                <path
                  d="M43 79 H77 L79 94 H63 L60 88 L57 94 H41 Z"
                  fill={bottomColor}
                  stroke="#111827"
                  strokeWidth="2.8"
                  strokeLinejoin="round"
                />
                <line x1="44" y1="81" x2="43" y2="92" stroke="#FFFFFF" strokeWidth="2" opacity="0.65" />
                <line x1="76" y1="81" x2="77" y2="92" stroke="#FFFFFF" strokeWidth="2" opacity="0.65" />
              </g>
            )}

            {/* 상의 (테니스 저지/원피스 상단) */}
            <path
              d="M42 62 C42 56, 78 56, 78 62 L76 81 H44 Z"
              fill={`url(#jersey-${uid})`}
              stroke="#111827"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            {/* 저지 V넥 칼라 & 스포티 스트라이프 */}
            <path d="M51 58 L60 67 L69 58" fill="none" stroke="#FFFFFF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M45 73 H75" stroke="#FFFFFF" strokeWidth="2.2" opacity="0.35" />

            {/* 목 & 턱 그림자 */}
            <rect x="55" y="51" width="10" height="8" rx="3" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="2.4" />

            {/* 왼팔 포즈 (구간별 개성 표현) */}
            {tier === 'rising' ? (
              /* 엄지척 포즈 */
              <g>
                <path d="M43 64 L26 68 L24 55" fill="none" stroke={`url(#skin-${uid})`} strokeWidth="8.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M43 64 L26 68 L24 55" fill="none" stroke="#111827" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                {/* 주먹 & 엄지 */}
                <circle cx="23" cy="54" r="5.5" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="2.4" />
                <path d="M23 49 L24 43" stroke={`url(#skin-${uid})`} strokeWidth="4.2" strokeLinecap="round" />
                <path d="M23 49 L24 43" stroke="#111827" strokeWidth="2.2" strokeLinecap="round" />
              </g>
            ) : tier === 'ace' ? (
              /* 에이스 자신감 허리손 포즈 */
              <g>
                <path d="M43 64 L30 72 L42 79" fill="none" stroke={`url(#skin-${uid})`} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M43 64 L30 72 L42 79" fill="none" stroke="#111827" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            ) : (
              /* 역동적인 파이팅/밸런스 팔 */
              <g>
                <path d="M43 64 L25 57" fill="none" stroke={`url(#skin-${uid})`} strokeWidth="8" strokeLinecap="round" />
                <path d="M43 64 L25 57" fill="none" stroke="#111827" strokeWidth="2.5" strokeLinecap="round" />
                <circle cx="23" cy="56" r="4.8" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="2.4" />
              </g>
            )}

            {/* 오른팔 + 디테일 테니스 라켓 (거트 패턴 포함) */}
            <g transform={tier === 'rookie' ? 'rotate(-16 80 65)' : tier === 'ace' ? 'rotate(12 80 65)' : 'rotate(0 80 65)'}>
              <path d="M77 64 L93 68" fill="none" stroke={`url(#skin-${uid})`} strokeWidth="8" strokeLinecap="round" />
              <path d="M77 64 L93 68" fill="none" stroke="#111827" strokeWidth="2.5" strokeLinecap="round" />
              {/* 라켓 그립 & 샤프트 */}
              <line x1="91" y1="72" x2="97" y2="56" stroke="#111827" strokeWidth="4.8" strokeLinecap="round" />
              <line x1="91" y1="72" x2="94" y2="64" stroke="#F8FAFC" strokeWidth="2" strokeLinecap="round" />
              {/* 라켓 헤드 + 거트 격자 */}
              <g transform="rotate(20 101 44)">
                <ellipse cx="101" cy="44" rx="10.5" ry="14" fill="#FFFFFF" fillOpacity="0.45" stroke={racketColor} strokeWidth="3.6" />
                <ellipse cx="101" cy="44" rx="10.5" ry="14" fill="none" stroke="#111827" strokeWidth="1.2" />
                {/* 가로/세로 거트 패턴 */}
                <path
                  d="M95 34 V54 M101 31 V57 M107 34 V54 M92 39 H110 M91 44 H111 M92 49 H110"
                  stroke="#1E293B"
                  strokeWidth="1"
                  opacity="0.65"
                />
              </g>
              {/* 라켓 쥔 손 */}
              <circle cx="93" cy="68" r="5" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="2.4" />
            </g>

            {/* 날아오는 테니스공 소품 (루키/상승세) */}
            {(tier === 'rookie' || tier === 'rising') && (
              <g>
                <circle cx="104" cy="84" r="6.5" fill="#BEF264" stroke="#111827" strokeWidth="2.2" />
                <path d="M100 80 C103 82, 103 86, 100 88" fill="none" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
                <path d="M108 80 C105 82, 105 86, 108 88" fill="none" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
              </g>
            )}

            {/* 귀 (좌/우) */}
            <circle cx="38" cy="40" r="4.8" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="2.5" />
            <circle cx="82" cy="40" r="4.8" fill={`url(#skin-${uid})`} stroke="#111827" strokeWidth="2.5" />

            {/* 얼굴 (코믹스 둥근 턱선) */}
            <path
              d="M39 36 C39 20, 81 20, 81 36 C81 50, 71 58, 60 58 C49 58, 39 50, 39 36 Z"
              fill={`url(#skin-${uid})`}
              stroke="#111827"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />

            {/* 볼 홍조 (생기 있는 코믹스 터치) */}
            <ellipse cx="47" cy="44" rx="4.2" ry="2.4" fill="#FB7185" opacity={g === 'female' ? 0.55 : 0.3} />
            <ellipse cx="73" cy="44" rx="4.2" ry="2.4" fill="#FB7185" opacity={g === 'female' ? 0.55 : 0.3} />

            {/* 성별별 코믹스 헤어스타일 + 쉐이딩 하이라이트 */}
            {g === 'male' && (
              <g>
                {/* 볼륨감 있는 스파이키 숏컷 */}
                <path
                  d="M37 36 C35 24, 42 15, 51 17 L55 11 L62 17 L71 12 L74 19 C82 19, 85 27, 83 36 C78 29, 71 26, 60 27 C49 26, 42 29, 37 36 Z"
                  fill={`url(#hair-m-${uid})`}
                  stroke="#111827"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                {/* 헤어 하이라이트 */}
                <path d="M47 21 Q58 17 69 21" fill="none" stroke="#94A3B8" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
                {/* 스포츠 헤드밴드 */}
                <path d="M38 30 Q60 24 82 30 L81 35 Q60 29 39 35 Z" fill={bandColor} stroke="#111827" strokeWidth="2.2" strokeLinejoin="round" />
              </g>
            )}
            {g === 'female' && (
              <g>
                {/* 풍성한 앞머리 & 옆머리 */}
                <path
                  d="M36 42 C35 23, 45 15, 60 15 C75 15, 85 23, 84 42 C80 34, 74 28, 66 29 L62 24 L57 29 C48 28, 41 34, 36 42 Z"
                  fill={`url(#hair-f-${uid})`}
                  stroke="#111827"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                {/* 웹툰 스타일 광택 아치 */}
                <path d="M46 23 Q60 18 74 23" fill="none" stroke="#D97706" strokeWidth="2.4" strokeLinecap="round" opacity="0.75" />
                {/* 여성 헤어밴드 */}
                <path d="M39 27 Q60 20 81 27" fill="none" stroke={bandColor} strokeWidth="4" strokeLinecap="round" />
                <path d="M39 27 Q60 20 81 27" fill="none" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
              </g>
            )}
            {g === 'neutral' && (
              <g>
                {/* 발랄한 스포츠 캡 & 앞머리 */}
                <path
                  d="M38 34 C38 18, 82 18, 82 34 Z"
                  fill="#0F766E"
                  stroke="#111827"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                <path d="M34 33 Q60 26 86 33 L83 37 Q60 31 37 37 Z" fill="#F59E0B" stroke="#111827" strokeWidth="2.2" strokeLinejoin="round" />
                <circle cx="60" cy="24" r="3" fill="#FEF08A" />
              </g>
            )}

            {/* 에이스 구간: 골드 왕관 */}
            {tier === 'ace' && (
              <path
                d="M47 18 L51 7 L60 14 L69 7 L73 18 Z"
                fill="#FACC15"
                stroke="#111827"
                strokeWidth="2.4"
                strokeLinejoin="round"
              />
            )}

            {/* 승률 구간별 코믹스 표정 */}
            {tier === 'ace' ? (
              <g>
                {/* 쿨한 만화 선글라스 */}
                <path d="M43 36 H57 L56 44 H45 Z" fill="#0F172A" stroke="#111827" strokeWidth="2" strokeLinejoin="round" />
                <path d="M63 36 H77 L75 44 H64 Z" fill="#0F172A" stroke="#111827" strokeWidth="2" strokeLinejoin="round" />
                <line x1="57" y1="38.5" x2="63" y2="38.5" stroke="#111827" strokeWidth="2.4" />
                <line x1="46" y1="38.5" x2="52" y2="41.5" stroke="#38BDF8" strokeWidth="2" strokeLinecap="round" />
                <line x1="66" y1="38.5" x2="72" y2="41.5" stroke="#38BDF8" strokeWidth="2" strokeLinecap="round" />
                {/* 자신만만 씨익 미소 */}
                <path d="M52 49 Q60 54 70 47" fill="none" stroke="#111827" strokeWidth="2.6" strokeLinecap="round" />
              </g>
            ) : tier === 'fighter' ? (
              <g>
                {/* 치켜세운 투지 눈썹 & 강렬한 눈빛 */}
                <path d="M44 34 L56 38" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
                <path d="M76 34 L64 38" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
                <circle cx="51" cy="41" r="3" fill="#111827" />
                <circle cx="69" cy="41" r="3" fill="#111827" />
                <circle cx="52" cy="40" r="1.1" fill="#FFFFFF" />
                <circle cx="70" cy="40" r="1.1" fill="#FFFFFF" />
                {/* 악문 치아 미소 */}
                <rect x="52" y="47.5" width="16" height="5.5" rx="2.2" fill="#FFFFFF" stroke="#111827" strokeWidth="2.2" />
                <line x1="52" y1="50.2" x2="68" y2="50.2" stroke="#111827" strokeWidth="1.3" />
              </g>
            ) : tier === 'cheer' ? (
              <g>
                {/* 반창고 & 유쾌한 >< 눈 + 혀 빼꼼 개구쟁이 미소 */}
                <g transform="rotate(-14 71 33)">
                  <rect x="65" y="30" width="12" height="5.5" rx="2" fill="#FEF3C7" stroke="#B45309" strokeWidth="1.6" />
                  <line x1="69" y1="30.5" x2="69" y2="35" stroke="#D97706" strokeWidth="1" />
                  <line x1="73" y1="30.5" x2="73" y2="35" stroke="#D97706" strokeWidth="1" />
                </g>
                <path d="M46 38 L53 41 L46 44" fill="none" stroke="#111827" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M74 38 L67 41 L74 44" fill="none" stroke="#111827" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                {/* 혀 빼꼼 입 */}
                <path d="M52 48 Q60 52 68 48" fill="none" stroke="#111827" strokeWidth="2.4" strokeLinecap="round" />
                <path d="M57 49.5 C57 55, 65 55, 65 49.5 Z" fill="#FB7185" stroke="#111827" strokeWidth="1.8" />
              </g>
            ) : tier === 'rookie' ? (
              <g>
                {/* 호기심 가득 반짝이는 큰 눈 */}
                <circle cx="50" cy="40" r="4.2" fill="#111827" />
                <circle cx="70" cy="40" r="4.2" fill="#111827" />
                <circle cx="48.5" cy="38.5" r="1.6" fill="#FFFFFF" />
                <circle cx="68.5" cy="38.5" r="1.6" fill="#FFFFFF" />
                <circle cx="51.5" cy="41.8" r="0.9" fill="#FEF08A" />
                <circle cx="71.5" cy="41.8" r="0.9" fill="#FEF08A" />
                <path d="M54 48.5 Q60 54.5 66 48.5 Z" fill="#FB7185" stroke="#111827" strokeWidth="2.2" strokeLinejoin="round" />
              </g>
            ) : (
              <g>
                {/* 상승세(rising): 능청스러운 미소 & 생동감 있는 눈 */}
                <path d="M45 35 Q50 32.5 55 35" fill="none" stroke="#111827" strokeWidth="2.4" strokeLinecap="round" />
                <path d="M65 35 Q70 32.5 75 35" fill="none" stroke="#111827" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="50" cy="40.5" r="3.6" fill="#111827" />
                <circle cx="48.8" cy="39.2" r="1.4" fill="#FFFFFF" />
                {g === 'female' ? (
                  <path d="M65.5 40.5 Q70 37 74.5 40.5" fill="none" stroke="#111827" strokeWidth="2.6" strokeLinecap="round" />
                ) : (
                  <>
                    <circle cx="70" cy="40.5" r="3.6" fill="#111827" />
                    <circle cx="68.8" cy="39.2" r="1.4" fill="#FFFFFF" />
                  </>
                )}
                <path d="M52 48 Q60 54.5 68 48 Z" fill="#FFFFFF" stroke="#111827" strokeWidth="2.2" strokeLinejoin="round" />
              </g>
            )}
          </g>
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
