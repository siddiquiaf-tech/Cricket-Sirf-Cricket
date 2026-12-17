export type TournamentFormat = 'T20' | 'ODI' | 'Test' | 'Other';
export type TournamentStatus = 'Active' | 'Upcoming' | 'Closed';
export type PlayerRole = 'Batsman' | 'Bowler' | 'All-rounder' | 'Wicketkeeper';
export type BattingStyle = 'Right' | 'Left' | 'Other';
export type BowlingStyle = 'Fast' | 'Spin' | 'Other';
export type PlayerStatus = 'Active' | 'Inactive';
export type MatchStatus = 'Upcoming' | 'Live' | 'Completed' | 'Abandoned' | 'No Result';
export type StatEntryStatus = 'Played' | 'Did Not Play' | 'Pending';
export type AdminRole = 'MainAdmin' | 'TournamentOrganizer' | 'Scorer';
export type SignInPortal = AdminRole | 'Participant';

export interface ParticipantSession {
  participantId: string;
  participantName: string;
  teamName: string;
  groupName: string;
  tournamentId: string;
}

// Blueprint validation constants (Validation Synchronicity)
export const FIELD_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX: 128,
  NAME_MAX: 120,
  SHORT_MAX: 80,
  MOBILE_MAX: 40,
  VENUE_MAX: 140,
  RESULT_MAX: 200,
  SUMMARY_MAX: 400,
  MAX_PLAYERS_PER_TEAM: 20,
  MAX_TEAMS_PER_TOURNAMENT: 32,
};

export interface Tournament {
  id: string;
  name: string;
  year: number;
  format: TournamentFormat;
  teams: string[];
  groups: string[];
  startDate: string;
  endDate: string;
  status: TournamentStatus;
  manOfSeriesPlayerId?: string;
  manOfSeriesPlayerName?: string;
  finalWinningTeam?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GroupRecord {
  id: string;
  tournamentId: string;
  name: string;
  description?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Player {
  id: string; // Firestore doc id: `${tournamentId}_${playerId}`
  tournamentId: string;
  playerId: string;
  name: string;
  country: string;
  role: PlayerRole;
  battingStyle: BattingStyle;
  bowlingStyle: BowlingStyle;
  imageUrl?: string;
  status: PlayerStatus;
  selectionCount: number;
  totalPoints: number;
  matchesPlayed: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Participant {
  id: string;
  tournamentId: string;
  sn: number;
  name: string;
  teamName: string;
  mobile: string;
  winnerPrediction: string;
  groupName: string;
  selectedPlayerIds: string[];
  importKey: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FantasyTeam {
  id: string;
  tournamentId: string;
  participantId: string;
  participantName: string;
  teamName: string;
  groupName: string;
  winnerPrediction: string;
  selectedPlayerIds: string[];
  totalPoints: number;
  matchesPlayed: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CricketMatch {
  id: string;
  tournamentId: string;
  matchNumber: number;
  team1: string;
  team2: string;
  matchDate: string;
  startTime: string;
  venue: string;
  format: TournamentFormat;
  status: MatchStatus;
  winningTeam?: string;
  matchResult?: string;
  playerOfTheMatchId?: string;
  playerOfTheMatchName?: string;
  isLocked: boolean;
  hasDraft: boolean;
  team1Extras?: number;
  team2Extras?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MatchScorecard {
  id: string;
  tournamentId: string;
  matchId: string;
  status: 'Draft' | 'Published';
  isLocked: boolean;
  winningTeam?: string;
  matchResult?: string;
  playerOfTheMatchId?: string;
  team1Extras?: number;
  team2Extras?: number;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlayerMatchStat {
  id: string; // `${matchId}_${playerId}`
  tournamentId: string;
  matchId: string;
  playerId: string;
  playerName: string;
  country: string;
  role: string;
  entryStatus: StatEntryStatus;
  playingXI: boolean;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  wickets: number;
  overs: number;
  runsConceded: number;
  maidens: number;
  catches: number;
  runOuts: number;
  stumpings: number;
  isPlayerOfMatch: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ScoringRules {
  // Participation
  playingXIBonus: number;
  // Batting
  runPoints: number;
  fourBonus: number;
  sixBonus: number;
  thirtyRunBonus: number;
  halfCenturyBonus: number;
  centuryBonus: number;
  stackMilestoneBonuses: boolean;
  duckPenalty: number;
  minBallsForStrikeRate: number;
  srAbove170Bonus: number;
  sr150To170Bonus: number;
  sr130To150Bonus: number;
  srBelow70Penalty: number;
  srBelow60Penalty: number;
  srBelow50Penalty: number;
  // Bowling
  wicketPoints: number;
  maidenOverBonus: number;
  threeWicketBonus: number;
  fourWicketBonus: number;
  fiveWicketBonus: number;
  minOversForEconomy: number;
  econBelow5Bonus: number;
  econ5To6Bonus: number;
  econ6To7Bonus: number;
  econ10To11Penalty: number;
  econ11To12Penalty: number;
  econAbove12Penalty: number;
  // Fielding
  catchPoints: number;
  threeCatchBonus: number;
  runOutPoints: number;
  stumpingPoints: number;
  // Match & Tournament Awards
  playerOfMatchBonus: number;
  winningTeamBonus: number;
  manOfSeriesBonus: number;
  finalWinningTeamBonus: number;
}

export interface ScoringRuleConfig {
  id: string; // `${tournamentId}_${format}`
  tournamentId: string;
  format: TournamentFormat;
  rules: ScoringRules;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlayerPointsBreakdown {
  playingXI: number;
  runs: number;
  fours: number;
  sixes: number;
  milestone: number;
  duck: number;
  strikeRate: number;
  wickets: number;
  maidens: number;
  wicketHaul: number;
  economyRate: number;
  catches: number;
  threeCatchBonus: number;
  runOuts: number;
  stumpings: number;
  playerOfMatch: number;
  winningTeam: number;
}

export interface PlayerFantasyPoint {
  id: string; // `${matchId}_${playerId}`
  tournamentId: string;
  matchId: string;
  matchNumber: number;
  playerId: string;
  playerName: string;
  country: string;
  role: string;
  playingXI: boolean;
  battingPoints: number;
  bowlingPoints: number;
  fieldingPoints: number;
  bonusPoints: number;
  totalPoints: number;
  breakdown: PlayerPointsBreakdown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ParticipantPlayerMatchBreakdown {
  playerId: string;
  playerName: string;
  country: string;
  role: string;
  runs: number;
  wickets: number;
  fielding: number;
  bonus: number;
  totalPoints: number;
}

export interface ParticipantMatchPoint {
  id: string; // `${matchId}_${participantId}`
  tournamentId: string;
  matchId: string;
  matchNumber: number;
  participantId: string;
  participantName: string;
  teamName: string;
  groupName: string;
  totalPoints: number;
  playerBreakdown: ParticipantPlayerMatchBreakdown[];
  rankAfterMatch: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MatchHistoryPoint {
  matchId: string;
  matchNumber: number;
  points: number;
  cumulativePoints: number;
  rankAfterMatch: number;
}

export interface LeaderboardEntry {
  id: string; // `${tournamentId}_${participantId}`
  tournamentId: string;
  participantId: string;
  sn: number;
  participantName: string;
  teamName: string;
  groupName: string;
  winnerPrediction: string;
  totalPoints: number;
  latestMatchPoints: number;
  matchesPlayed: number;
  currentPosition: number;
  previousPosition: number;
  groupPosition: number;
  previousGroupPosition: number;
  selectedPlayerIds: string[];
  matchPointsHistory: MatchHistoryPoint[];
  tournamentBonusPoints?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdministratorRecord {
  id: string;
  email: string;
  adminId?: string;
  authHandle?: string;
  authType?: 'google' | 'credentials';
  uid?: string;
  credentialVersion?: number;
  displayName: string;
  role: 'MainAdmin' | 'TournamentOrganizer' | 'Scorer' | 'SuperAdmin' | 'Admin';
  addedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  tournamentId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorEmail: string;
  actorUid: string;
  createdAt?: unknown;
}
