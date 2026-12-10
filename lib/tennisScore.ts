/**
 * 썬 테니스 클럽 테니스 스코어 룰 (6점 선승제 & 5:5 타이브레이크 → 6:5 확정)
 */
export const TENNIS_WIN_SCORE = 6;

/**
 * 6점 선승제(5:5 타이브레이크 시 승자 6:5 확정) 유효 완료 스코어 검증
 * - 유효 완료: 6:0, 6:1, 6:2, 6:3, 6:4, 6:5 (또는 반대)
 * - 미완료/무효: 양쪽 모두 6점 미만(예: 0:5, 3:5, 4:5, 5:5) 또는 6:6 / 6점 초과
 */
export function isValidTennisCompletedScore(scoreA: number, scoreB: number): boolean {
  const a = Number(scoreA);
  const b = Number(scoreB);
  if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
  if (a < 0 || b < 0 || a > TENNIS_WIN_SCORE || b > TENNIS_WIN_SCORE) return false;
  if (a === TENNIS_WIN_SCORE && b < TENNIS_WIN_SCORE) return true;
  if (b === TENNIS_WIN_SCORE && a < TENNIS_WIN_SCORE) return true;
  return false;
}

/**
 * 5:5 타이브레이크 진입 여부
 */
export function isTiebreakDeuce(scoreA: number, scoreB: number): boolean {
  return Number(scoreA) === 5 && Number(scoreB) === 5;
}

/**
 * 스코어 증감(+/-) 시 6점 선승제 및 5:5 타이브레이크(6:5) 범위 클램핑
 * - 0 ~ 6 범위 유지
 * - 상대방이 이미 6점이면 내 점수는 최대 5점까지만 허용 (6:6 원천 방지)
 */
export function clampTennisScoreAdjust(
  scoreA: number,
  scoreB: number,
  side: 'A' | 'B',
  delta: number
): { scoreA: number; scoreB: number } {
  const curA = Math.max(0, Math.min(TENNIS_WIN_SCORE, Number(scoreA) || 0));
  const curB = Math.max(0, Math.min(TENNIS_WIN_SCORE, Number(scoreB) || 0));

  if (side === 'A') {
    const maxA = curB >= TENNIS_WIN_SCORE ? TENNIS_WIN_SCORE - 1 : TENNIS_WIN_SCORE;
    return {
      scoreA: Math.max(0, Math.min(maxA, curA + delta)),
      scoreB: curB,
    };
  }
  const maxB = curA >= TENNIS_WIN_SCORE ? TENNIS_WIN_SCORE - 1 : TENNIS_WIN_SCORE;
  return {
    scoreA: curA,
    scoreB: Math.max(0, Math.min(maxB, curB + delta)),
  };
}

/**
 * 경기 종료/확정 시 6점 선승제 미충족 안내 메시지 반환 (유효하면 null)
 */
export function getTennisScoreValidationMessage(scoreA: number, scoreB: number): string | null {
  if (isValidTennisCompletedScore(scoreA, scoreB)) return null;
  if (isTiebreakDeuce(scoreA, scoreB)) {
    return '현재 5:5 타이브레이크 상황입니다. 타이브레이크 승자의 점수를 6점(6:5)으로 맞춘 뒤 경기를 종료해 주세요.';
  }
  return `테니스 6점 선승제 규칙에 따라 한쪽이 6점에 도달해야 경기를 종료·승자 확정할 수 있습니다. (현재 ${scoreA} : ${scoreB})`;
}
