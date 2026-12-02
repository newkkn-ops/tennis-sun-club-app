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

  const shirtColor =
    g === 'male' ? '#2563eb' : g === 'female' ? '#ec4899' : '#10b981';
  const accentColor =
    g === 'male' ? '#ef4444' : g === 'female' ? '#f43f5e' : '#f59e0b';
  const shortsColor =
    g === 'male' ? '#1e293b' : g === 'female' ? '#ffffff' : '#334155';

  return (
    <div className="flex items-center gap-2.5 min-w-0 w-full">
      {/* 성별 + 승률 구간별 사람 모양 테니스 캐릭터 SVG (w-12 h-12 ~ w-14 h-14) */}
      <div
        className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-slate-950/20 border border-slate-950/25 flex items-center justify-center shrink-0 shadow-inner overflow-hidden"
        title={comment}
      >
        <svg
          viewBox="0 0 64 64"
          className="w-12 h-12 sm:w-13 sm:h-13"
          aria-label={`${g === 'male' ? '남성' : g === 'female' ? '여성' : '테니스'} 플레이어 캐릭터`}
        >
          {/* 승률 구간별 배경 이펙트 */}
          {tier === 'ace' && (
            <path
              d="M8 54 C4 36, 12 18, 22 14 C20 22, 26 18, 32 6 C38 18, 44 22, 42 14 C52 18, 60 36, 56 54 Z"
              fill="#f97316"
              opacity="0.28"
            />
          )}
          {tier === 'fighter' && (
            <path d="M52 14 L55 7 L58 14 L55 19 Z" fill="#f97316" />
          )}
          {tier === 'cheer' && (
            <>
              <path d="M9 14 L11 10 L13 14 L17 15 L13 17 L11 21 L9 17 L5 15 Z" fill="#facc15" />
              <path d="M51 11 L52.5 8 L54 11 L57 12 L54 13.5 L52.5 16.5 L51 13.5 L48 12 Z" fill="#fde047" />
            </>
          )}
          {tier === 'rookie' && (
            <path d="M10 17 C10 11, 16 10, 17 14 C14 15, 12 16, 10 17 Z" fill="#4ade80" stroke="#14532d" strokeWidth="1" />
          )}

          {/* 여성 캐릭터 뒤쪽 포니테일 */}
          {g === 'female' && (
            <path
              d="M39 16 C49 14, 53 23, 47 30 C44 26, 43 22, 39 21 Z"
              fill="#451a03"
              stroke="#1c1917"
              strokeWidth="1.2"
            />
          )}

          {/* 다리 & 운동화 */}
          <line x1="27" y1="50" x2="25" y2="58" stroke="#fed7aa" strokeWidth="4" strokeLinecap="round" />
          <line x1="37" y1="50" x2="39" y2="58" stroke="#fed7aa" strokeWidth="4" strokeLinecap="round" />
          <ellipse cx="24" cy="59.5" rx="4" ry="2.2" fill="#ffffff" stroke="#0f172a" strokeWidth="1.2" />
          <ellipse cx="40" cy="59.5" rx="4" ry="2.2" fill="#ffffff" stroke="#0f172a" strokeWidth="1.2" />

          {/* 하의 (남성: 반바지 / 여성: 테니스 스커트 / 중성: 스포츠 쇼츠) */}
          {g === 'female' ? (
            <path d="M23 43 L41 43 L44 51 L20 51 Z" fill={shortsColor} stroke="#0f172a" strokeWidth="1.4" strokeLinejoin="round" />
          ) : (
            <rect x="23" y="43" width="18" height="8.5" rx="2.5" fill={shortsColor} stroke="#0f172a" strokeWidth="1.4" />
          )}

          {/* 상의 (테니스 저지) */}
          <path
            d="M22 33 C22 30, 42 30, 42 33 L41 44 L23 44 Z"
            fill={shirtColor}
            stroke="#0f172a"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          {/* 칼라 라인 */}
          <path d="M28 31 L32 35 L36 31" fill="none" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />

          {/* 왼팔 (포즈: 남성은 엄지척/스매시, 여성은 생기발랄 웨이브, 중성은 파이팅) */}
          {g === 'male' ? (
            <>
              <path d="M22 35 L14 39 L12 33" fill="none" stroke="#fed7aa" strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="12" cy="31.5" r="2.6" fill="#fed7aa" stroke="#9a3412" strokeWidth="1" />
            </>
          ) : (
            <>
              <path d="M22 35 L14 31" fill="none" stroke="#fed7aa" strokeWidth="3.6" strokeLinecap="round" />
              <circle cx="13" cy="30.5" r="2.3" fill="#fed7aa" stroke="#9a3412" strokeWidth="1" />
            </>
          )}

          {/* 오른팔 + 테니스 라켓 */}
          <path d="M42 35 L50 37" fill="none" stroke="#fed7aa" strokeWidth="3.6" strokeLinecap="round" />
          {/* 라켓 손잡이 & 프레임 */}
          <line x1="49" y1="38" x2="52" y2="31" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
          <ellipse
            cx="54.5"
            cy="24.5"
            rx="5.5"
            ry="7.5"
            transform="rotate(20 54.5 24.5)"
            fill="#ffffff"
            fillOpacity="0.35"
            stroke={accentColor}
            strokeWidth="2.1"
          />
          <line x1="51.5" y1="22" x2="57.5" y2="27" stroke="#0f172a" strokeWidth="0.7" opacity="0.55" />
          <line x1="56.5" y1="20" x2="52.5" y2="29" stroke="#0f172a" strokeWidth="0.7" opacity="0.55" />

          {/* 미니 테니스공 (상승세/루키 구간 포인트) */}
          {(tier === 'rising' || tier === 'rookie') && (
            <circle cx="57" cy="44" r="3.4" fill="#bef264" stroke="#365314" strokeWidth="1.2" />
          )}

          {/* 머리 (얼굴) */}
          <circle cx="32" cy="21" r="10.5" fill="#fed7aa" stroke="#7c2d12" strokeWidth="1.5" />

          {/* 성별별 헤어스타일 */}
          {g === 'male' && (
            <>
              {/* 짧은 스포츠 스파이키 헤어 */}
              <path
                d="M21.5 18 C21 10, 28 7, 32 8 C37 7, 43 10, 42.5 18 C40 14, 36 13, 32 13 C28 13, 24 14, 21.5 18 Z"
                fill="#1e293b"
              />
              {/* 남성 스포츠 헤드밴드 */}
              <path d="M21.5 16.5 Q32 13.5 42.5 16.5 L42 19 Q32 16 22 19 Z" fill={accentColor} />
            </>
          )}
          {g === 'female' && (
            <>
              {/* 단발/포니테일 앞머리 */}
              <path
                d="M21 20 C21 10, 27 8, 32 8.5 C38 8, 43 11, 43 20 C40 15, 36 14, 32 14.5 C28 14, 24 15, 21 20 Z"
                fill="#451a03"
              />
              {/* 여성 헤어밴드 */}
              <path d="M22 15.5 Q32 12.5 42 15.5" fill="none" stroke="#f43f5e" strokeWidth="2.4" strokeLinecap="round" />
            </>
          )}
          {g === 'neutral' && (
            <>
              {/* 발랄한 스포츠 캡/헤어 */}
              <path d="M21.5 17 C22 10, 28 8, 32 8.5 C36 8, 42 10, 42.5 17 Z" fill="#0f766e" />
              <path d="M20 16.5 Q32 13.5 44 16.5" fill="none" stroke="#f59e0b" strokeWidth="2.2" strokeLinecap="round" />
            </>
          )}

          {/* 에이스 구간: 왕관 */}
          {tier === 'ace' && (
            <path d="M26 10 L28 4.5 L32 8 L36 4.5 L38 10 Z" fill="#facc15" stroke="#854d0e" strokeWidth="1.2" strokeLinejoin="round" />
          )}

          {/* 승률 구간별 표정 */}
          {tier === 'ace' ? (
            <>
              {/* 에이스 선글라스 */}
              <rect x="23.5" y="18.5" width="7.5" height="4.8" rx="1.6" fill="#0f172a" />
              <rect x="33" y="18.5" width="7.5" height="4.8" rx="1.6" fill="#0f172a" />
              <line x1="31" y1="20.5" x2="33" y2="20.5" stroke="#0f172a" strokeWidth="1.5" />
              <line x1="25" y1="20" x2="28" y2="20" stroke="#38bdf8" strokeWidth="1" strokeLinecap="round" />
              <line x1="34.5" y1="20" x2="37.5" y2="20" stroke="#38bdf8" strokeWidth="1" strokeLinecap="round" />
              <path d="M28 26 Q32 29 36.5 25.5" fill="none" stroke="#0f172a" strokeWidth="1.7" strokeLinecap="round" />
            </>
          ) : tier === 'fighter' ? (
            <>
              {/* 투지 눈썹 & 악문 입 */}
              <line x1="25" y1="18" x2="30" y2="20" stroke="#0f172a" strokeWidth="1.7" strokeLinecap="round" />
              <line x1="39" y1="18" x2="34" y2="20" stroke="#0f172a" strokeWidth="1.7" strokeLinecap="round" />
              <circle cx="28" cy="21.5" r="1.4" fill="#ea580c" />
              <circle cx="36" cy="21.5" r="1.4" fill="#ea580c" />
              <rect x="28.5" y="25" width="7" height="2.8" rx="1.2" fill="#ffffff" stroke="#0f172a" strokeWidth="1.2" />
            </>
          ) : tier === 'cheer' ? (
            <>
              {/* 유쾌한 >< 표정 + 반창고 */}
              <path d="M25.5 20 L28.5 21.5 L25.5 23" fill="none" stroke="#0f172a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M38.5 20 L35.5 21.5 L38.5 23" fill="none" stroke="#0f172a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="35" y="23.5" width="5.5" height="2.6" rx="1" transform="rotate(-15 37.5 24.8)" fill="#fef3c7" stroke="#b45309" strokeWidth="0.9" />
              <path d="M28.5 26.5 Q32 28.8 35.5 26" fill="none" stroke="#0f172a" strokeWidth="1.5" strokeLinecap="round" />
            </>
          ) : g === 'female' ? (
            <>
              {/* 여성 캐릭터: 생기발랄 윙크 & 홍조 */}
              <circle cx="28" cy="21" r="1.5" fill="#0f172a" />
              <path d="M34.5 21 Q36.5 19.5 38.5 21" fill="none" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="25.5" cy="23.5" r="1.5" fill="#fb7185" opacity="0.55" />
              <circle cx="38.5" cy="23.5" r="1.5" fill="#fb7185" opacity="0.55" />
              <path d="M28.5 25.5 Q32 28.5 35.5 25.5" fill="none" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" />
            </>
          ) : (
            <>
              {/* 남성/중성: 호쾌한 눈썹 & 환한 미소 */}
              <line x1="25.5" y1="18.8" x2="30" y2="18.8" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" />
              <line x1="34" y1="18.8" x2="38.5" y2="18.8" stroke="#0f172a" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="28" cy="21.5" r="1.5" fill="#0f172a" />
              <circle cx="36" cy="21.5" r="1.5" fill="#0f172a" />
              <path d="M28 25.2 Q32 28.8 36 25.2" fill="#0f172a" />
            </>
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
