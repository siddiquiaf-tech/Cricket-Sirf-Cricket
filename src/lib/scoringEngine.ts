import {
  PlayerMatchStat,
  PlayerPointsBreakdown,
  ScoringRules,
  Tournament,
  TournamentFormat,
} from '../types/fantasy';

export function getDefaultScoringRules(format: TournamentFormat): ScoringRules {
  if (format === 'ODI') {
    return {
      playingXIBonus: 4,
      runPoints: 1,
      fourBonus: 1,
      sixBonus: 2,
      thirtyRunBonus: 0,
      halfCenturyBonus: 4,
      centuryBonus: 8,
      stackMilestoneBonuses: false,
      duckPenalty: -3,
      minBallsForStrikeRate: 20,
      srAbove170Bonus: 6,
      sr150To170Bonus: 4,
      sr130To150Bonus: 2,
      srBelow70Penalty: 0,
      srBelow60Penalty: -2,
      srBelow50Penalty: -4,
      wicketPoints: 25,
      maidenOverBonus: 4,
      threeWicketBonus: 0,
      fourWicketBonus: 4,
      fiveWicketBonus: 8,
      minOversForEconomy: 5,
      econBelow5Bonus: 6,
      econ5To6Bonus: 4,
      econ6To7Bonus: 2,
      econ10To11Penalty: -2,
      econ11To12Penalty: -4,
      econAbove12Penalty: -6,
      catchPoints: 8,
      threeCatchBonus: 4,
      runOutPoints: 8,
      stumpingPoints: 12,
      playerOfMatchBonus: 25,
      winningTeamBonus: 0,
      manOfSeriesBonus: 0,
      finalWinningTeamBonus: 0,
    };
  }

  if (format === 'Test') {
    return {
      playingXIBonus: 4,
      runPoints: 1,
      fourBonus: 1,
      sixBonus: 2,
      thirtyRunBonus: 0,
      halfCenturyBonus: 4,
      centuryBonus: 8,
      stackMilestoneBonuses: false,
      duckPenalty: -4,
      minBallsForStrikeRate: 0,
      srAbove170Bonus: 0,
      sr150To170Bonus: 0,
      sr130To150Bonus: 0,
      srBelow70Penalty: 0,
      srBelow60Penalty: 0,
      srBelow50Penalty: 0,
      wicketPoints: 16,
      maidenOverBonus: 0,
      threeWicketBonus: 0,
      fourWicketBonus: 4,
      fiveWicketBonus: 8,
      minOversForEconomy: 0,
      econBelow5Bonus: 0,
      econ5To6Bonus: 0,
      econ6To7Bonus: 0,
      econ10To11Penalty: 0,
      econ11To12Penalty: 0,
      econAbove12Penalty: 0,
      catchPoints: 8,
      threeCatchBonus: 0,
      runOutPoints: 8,
      stumpingPoints: 12,
      playerOfMatchBonus: 25,
      winningTeamBonus: 0,
      manOfSeriesBonus: 0,
      finalWinningTeamBonus: 0,
    };
  }

  // Default T20 / Other
  return {
    playingXIBonus: 4,
    runPoints: 1,
    fourBonus: 1,
    sixBonus: 2,
    thirtyRunBonus: 4,
    halfCenturyBonus: 8,
    centuryBonus: 16,
    stackMilestoneBonuses: false,
    duckPenalty: -2,
    minBallsForStrikeRate: 10,
    srAbove170Bonus: 6,
    sr150To170Bonus: 4,
    sr130To150Bonus: 2,
    srBelow70Penalty: -2,
    srBelow60Penalty: -4,
    srBelow50Penalty: -6,
    wicketPoints: 25,
    maidenOverBonus: 12,
    threeWicketBonus: 4,
    fourWicketBonus: 8,
    fiveWicketBonus: 16,
    minOversForEconomy: 2,
    econBelow5Bonus: 6,
    econ5To6Bonus: 4,
    econ6To7Bonus: 2,
    econ10To11Penalty: -2,
    econ11To12Penalty: -4,
    econAbove12Penalty: -6,
    catchPoints: 8,
    threeCatchBonus: 4,
    runOutPoints: 8,
    stumpingPoints: 12,
    playerOfMatchBonus: 25,
    winningTeamBonus: 0,
    manOfSeriesBonus: 0,
    finalWinningTeamBonus: 0,
  };
}

export function mergeScoringRulesWithDefaults(
  format: TournamentFormat,
  partial?: Partial<ScoringRules> | null
): ScoringRules {
  return {
    ...getDefaultScoringRules(format),
    ...(partial || {}),
  };
}

export function calculateTournamentAwardBonuses(
  participant: { selectedPlayerIds: string[]; winnerPrediction?: string },
  tournament: Pick<Tournament, 'manOfSeriesPlayerId' | 'finalWinningTeam'> | null | undefined,
  rules: Pick<ScoringRules, 'manOfSeriesBonus' | 'finalWinningTeamBonus'>
): { mosPoints: number; finalWinningTeamPoints: number; totalBonusPoints: number } {
  if (!tournament) {
    return { mosPoints: 0, finalWinningTeamPoints: 0, totalBonusPoints: 0 };
  }
  const mosId = (tournament.manOfSeriesPlayerId || '').trim();
  const mosEligible = Boolean(mosId) && participant.selectedPlayerIds.includes(mosId);
  const mosPoints = mosEligible ? Number(rules.manOfSeriesBonus) || 0 : 0;

  const finalWinner = (tournament.finalWinningTeam || '').trim().toLowerCase();
  const predictedWinner = (participant.winnerPrediction || '').trim().toLowerCase();
  const winnerEligible = Boolean(finalWinner) && Boolean(predictedWinner) && finalWinner === predictedWinner;
  const finalWinningTeamPoints = winnerEligible ? Number(rules.finalWinningTeamBonus) || 0 : 0;

  return {
    mosPoints,
    finalWinningTeamPoints,
    totalBonusPoints: mosPoints + finalWinningTeamPoints,
  };
}

export interface CalculatedPlayerPointsResult {
  battingPoints: number;
  bowlingPoints: number;
  fieldingPoints: number;
  bonusPoints: number;
  totalPoints: number;
  breakdown: PlayerPointsBreakdown;
}

/**
 * Convert cricket overs notation (e.g. 3.4 means 3 overs and 4 balls) to decimal overs (3.6667)
 */
export function cricketOversToDecimal(overs: number): number {
  const whole = Math.floor(overs);
  const balls = Math.round((overs - whole) * 10);
  if (balls >= 6) {
    return overs; // fallback if caller passed decimal
  }
  return whole + balls / 6;
}

/**
 * Sum cricket overs in base-6 overs.balls notation (e.g. 3.4 + 2.3 = 6.1)
 */
export function sumCricketOvers(oversList: number[]): string {
  const totalBalls = oversList.reduce((acc, o) => {
    const safe = Math.max(0, Number(o) || 0);
    const whole = Math.floor(safe);
    const balls = Math.round((safe - whole) * 10);
    return acc + whole * 6 + balls;
  }, 0);
  const completedOvers = Math.floor(totalBalls / 6);
  const remBalls = totalBalls % 6;
  return remBalls === 0 ? `${completedOvers}` : `${completedOvers}.${remBalls}`;
}

export function calculatePlayerMatchFantasyPoints(
  stat: Pick<
    PlayerMatchStat,
    | 'entryStatus'
    | 'playingXI'
    | 'runs'
    | 'ballsFaced'
    | 'fours'
    | 'sixes'
    | 'wickets'
    | 'overs'
    | 'runsConceded'
    | 'maidens'
    | 'catches'
    | 'runOuts'
    | 'stumpings'
    | 'isPlayerOfMatch'
    | 'country'
    | 'role'
  >,
  rules: ScoringRules,
  winningTeam?: string
): CalculatedPlayerPointsResult {
  const zeroBreakdown: PlayerPointsBreakdown = {
    playingXI: 0,
    runs: 0,
    fours: 0,
    sixes: 0,
    milestone: 0,
    duck: 0,
    strikeRate: 0,
    wickets: 0,
    maidens: 0,
    wicketHaul: 0,
    economyRate: 0,
    catches: 0,
    threeCatchBonus: 0,
    runOuts: 0,
    stumpings: 0,
    playerOfMatch: 0,
    winningTeam: 0,
  };

  if (stat.entryStatus !== 'Played') {
    return {
      battingPoints: 0,
      bowlingPoints: 0,
      fieldingPoints: 0,
      bonusPoints: 0,
      totalPoints: 0,
      breakdown: zeroBreakdown,
    };
  }

  // Playing XI
  const playingXIPts = stat.playingXI ? rules.playingXIBonus : 0;

  // Batting
  const runsPts = stat.runs * rules.runPoints;
  const foursPts = stat.fours * rules.fourBonus;
  const sixesPts = stat.sixes * rules.sixBonus;

  let milestonePts = 0;
  if (rules.stackMilestoneBonuses) {
    if (stat.runs >= 30) milestonePts += rules.thirtyRunBonus;
    if (stat.runs >= 50) milestonePts += rules.halfCenturyBonus;
    if (stat.runs >= 100) milestonePts += rules.centuryBonus;
  } else {
    if (stat.runs >= 100) milestonePts = rules.centuryBonus;
    else if (stat.runs >= 50) milestonePts = rules.halfCenturyBonus;
    else if (stat.runs >= 30) milestonePts = rules.thirtyRunBonus;
  }

  // Duck penalty applies when batsman faced balls and scored 0 (non-bowler or any batted out)
  const duckPts = stat.runs === 0 && stat.ballsFaced > 0 ? rules.duckPenalty : 0;

  // Strike rate bonus/penalty (only when minBallsForStrikeRate > 0 and ballsFaced >= minBalls)
  let strikeRatePts = 0;
  if (rules.minBallsForStrikeRate > 0 && stat.ballsFaced >= rules.minBallsForStrikeRate) {
    const sr = (stat.runs / stat.ballsFaced) * 100;
    if (sr > 170) strikeRatePts = rules.srAbove170Bonus;
    else if (sr >= 150) strikeRatePts = rules.sr150To170Bonus;
    else if (sr >= 130) strikeRatePts = rules.sr130To150Bonus;
    else if (sr < 50) strikeRatePts = rules.srBelow50Penalty;
    else if (sr < 60) strikeRatePts = rules.srBelow60Penalty;
    else if (sr < 70) strikeRatePts = rules.srBelow70Penalty;
  }

  // Bowling
  const wicketsPts = stat.wickets * rules.wicketPoints;
  const maidensPts = stat.maidens * rules.maidenOverBonus;

  let wicketHaulPts = 0;
  if (stat.wickets >= 5) wicketHaulPts = rules.fiveWicketBonus;
  else if (stat.wickets >= 4) wicketHaulPts = rules.fourWicketBonus;
  else if (stat.wickets >= 3) wicketHaulPts = rules.threeWicketBonus;

  let economyRatePts = 0;
  const decOvers = cricketOversToDecimal(stat.overs);
  if (rules.minOversForEconomy > 0 && decOvers >= rules.minOversForEconomy) {
    const econ = stat.runsConceded / decOvers;
    if (econ < 5) economyRatePts = rules.econBelow5Bonus;
    else if (econ < 6) economyRatePts = rules.econ5To6Bonus;
    else if (econ <= 7) economyRatePts = rules.econ6To7Bonus;
    else if (econ > 12) economyRatePts = rules.econAbove12Penalty;
    else if (econ >= 11) economyRatePts = rules.econ11To12Penalty;
    else if (econ >= 10) economyRatePts = rules.econ10To11Penalty;
  }

  // Fielding
  const catchesPts = stat.catches * rules.catchPoints;
  const threeCatchPts = stat.catches >= 3 ? rules.threeCatchBonus : 0;
  const runOutsPts = stat.runOuts * rules.runOutPoints;
  const stumpingsPts = stat.stumpings * rules.stumpingPoints;

  // Match bonuses
  const pomPts = stat.isPlayerOfMatch ? rules.playerOfMatchBonus : 0;
  const winPts =
    winningTeam &&
    stat.country.trim().toLowerCase() === winningTeam.trim().toLowerCase()
      ? rules.winningTeamBonus
      : 0;

  const battingPoints = runsPts + foursPts + sixesPts + milestonePts + duckPts + strikeRatePts;
  const bowlingPoints = wicketsPts + maidensPts + wicketHaulPts + economyRatePts;
  const fieldingPoints = catchesPts + threeCatchPts + runOutsPts + stumpingsPts;
  const bonusPoints = playingXIPts + pomPts + winPts;
  const totalPoints = battingPoints + bowlingPoints + fieldingPoints + bonusPoints;

  return {
    battingPoints,
    bowlingPoints,
    fieldingPoints,
    bonusPoints,
    totalPoints,
    breakdown: {
      playingXI: playingXIPts,
      runs: runsPts,
      fours: foursPts,
      sixes: sixesPts,
      milestone: milestonePts,
      duck: duckPts,
      strikeRate: strikeRatePts,
      wickets: wicketsPts,
      maidens: maidensPts,
      wicketHaul: wicketHaulPts,
      economyRate: economyRatePts,
      catches: catchesPts,
      threeCatchBonus: threeCatchPts,
      runOuts: runOutsPts,
      stumpings: stumpingsPts,
      playerOfMatch: pomPts,
      winningTeam: winPts,
    },
  };
}
