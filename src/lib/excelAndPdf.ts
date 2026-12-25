import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  BattingStyle,
  BowlingStyle,
  CricketMatch,
  LeaderboardEntry,
  Participant,
  ParticipantMatchPoint,
  Player,
  PlayerFantasyPoint,
  PlayerMatchStat,
  PlayerRole,
  Tournament,
  TournamentFormat,
} from '../types/fantasy';
import {
  computeGroupRankMaps,
  getEffectiveKnownGroups,
  matchesGroupFilter,
  resolveParticipantGroups,
} from './groupUtils';

// ==================== EXCEL / CSV IMPORT PARSERS ====================

export function readSpreadsheetRows(file: File): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
        const headerSet = new Set<string>();
        rawRows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));
        resolve({ headers: Array.from(headerSet), rows: rawRows });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsArrayBuffer(file);
  });
}

export interface ParticipantColumnMapping {
  sn: string;
  name: string;
  teamName: string;
  mobile: string;
  winnerPrediction: string;
  groupName: string;
  playerSlots: string[]; // 1..15
}

export function autoDetectParticipantMapping(headers: string[]): ParticipantColumnMapping {
  const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const findCol = (candidates: string[]) => {
    for (const c of candidates) {
      const match = headers.find((h) => norm(h) === c);
      if (match) return match;
    }
    for (const c of candidates) {
      const match = headers.find((h) => norm(h).includes(c));
      if (match) return match;
    }
    return '';
  };

  const playerSlots: string[] = [];
  for (let i = 1; i <= 15; i++) {
    const slotMatch =
      headers.find((h) => h.trim() === String(i)) ||
      headers.find((h) => norm(h) === `player${i}`) ||
      headers.find((h) => norm(h) === `p${i}`) ||
      headers.find((h) => norm(h) === `playerid${i}`) ||
      '';
    playerSlots.push(slotMatch);
  }

  return {
    sn: findCol(['sn', 'serialno', 'serialnumber', 'sno', 'id']),
    name: findCol(['yourname', 'participantname', 'name', 'fullname']),
    teamName: findCol(['teamname', 'fantasyteam', 'fantasyteamname', 'team']),
    mobile: findCol(['mobile', 'mobileno', 'mobilenumber', 'phone', 'contact', 'contactnumber']),
    winnerPrediction: findCol(['winnerteam', 'winnerprediction', 'predictedwinner', 'winner']),
    groupName: findCol(['group', 'groupname', 'division']),
    playerSlots,
  };
}

export interface ParsedParticipantPreviewRow {
  rowIndex: number;
  sn: number;
  name: string;
  teamName: string;
  mobile: string;
  winnerPrediction: string;
  groupName: string;
  selectedPlayerIds: string[];
  invalidPlayerIds: string[];
  duplicateInFile: boolean;
  alreadyInDb: boolean;
  importKey: string;
  errors: string[];
  isValid: boolean;
}

export function validateParticipantImportRows(
  rows: Record<string, unknown>[],
  mapping: ParticipantColumnMapping,
  officialPlayers: Player[],
  existingParticipants: Participant[]
): ParsedParticipantPreviewRow[] {
  const validPlayerIds = new Set(officialPlayers.map((p) => p.playerId.trim()));
  const existingKeys = new Set(existingParticipants.map((p) => p.importKey));
  const seenKeysInFile = new Set<string>();

  return rows.map((row, idx) => {
    const snRaw = mapping.sn ? Number(row[mapping.sn]) : idx + 1;
    const sn = Number.isFinite(snRaw) && snRaw > 0 ? snRaw : idx + 1;
    const name = String(mapping.name ? row[mapping.name] ?? '' : '').trim();
    const teamName = String(mapping.teamName ? row[mapping.teamName] ?? '' : '').trim();
    const mobile = String(mapping.mobile ? row[mapping.mobile] ?? '' : '').trim();
    const winnerPrediction = String(
      mapping.winnerPrediction ? row[mapping.winnerPrediction] ?? '' : ''
    ).trim();
    const groupName = String(mapping.groupName ? row[mapping.groupName] ?? '' : '').trim();

    const selectedPlayerIds: string[] = [];
    const invalidPlayerIds: string[] = [];
    for (const col of mapping.playerSlots) {
      if (!col) continue;
      const val = String(row[col] ?? '').trim();
      if (!val) continue;
      selectedPlayerIds.push(val);
      if (!validPlayerIds.has(val)) {
        invalidPlayerIds.push(val);
      }
    }

    const importKey = `${sn}_${(mobile || teamName || name).toLowerCase().replace(/[^a-z0-9]/g, '')}`.slice(0, 180);
    const duplicateInFile = seenKeysInFile.has(importKey);
    seenKeysInFile.add(importKey);
    const alreadyInDb = existingKeys.has(importKey);

    const errors: string[] = [];
    if (!name) errors.push('Missing participant name');
    if (!teamName) errors.push('Missing fantasy team name');
    if (selectedPlayerIds.length === 0) errors.push('No Player IDs mapped');
    if (invalidPlayerIds.length > 0) {
      errors.push(`Unknown Player IDs: ${invalidPlayerIds.join(', ')}`);
    }
    const uniqueSelected = new Set(selectedPlayerIds);
    if (uniqueSelected.size !== selectedPlayerIds.length) {
      errors.push('Duplicate Player IDs inside team selection');
    }
    if (duplicateInFile) {
      errors.push('Duplicate participant row in file');
    }

    return {
      rowIndex: idx + 1,
      sn,
      name,
      teamName,
      mobile,
      winnerPrediction,
      groupName,
      selectedPlayerIds,
      invalidPlayerIds,
      duplicateInFile,
      alreadyInDb,
      importKey,
      errors,
      isValid: errors.length === 0,
    };
  });
}

export function parsePlayersFromRows(rows: Record<string, unknown>[]): Array<{
  playerId: string;
  name: string;
  country: string;
  role: PlayerRole;
  battingStyle: BattingStyle;
  bowlingStyle: BowlingStyle;
  imageUrl: string;
  status: 'Active' | 'Inactive';
}> {
  const getVal = (row: Record<string, unknown>, keys: string[]) => {
    for (const k of Object.keys(row)) {
      const nk = k.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (keys.includes(nk)) return String(row[k] ?? '').trim();
    }
    return '';
  };

  const normalizeRole = (raw: string): PlayerRole => {
    const r = raw.toLowerCase();
    if (r.includes('wk') || r.includes('keeper')) return 'Wicketkeeper';
    if (r.includes('all')) return 'All-rounder';
    if (r.includes('bowl')) return 'Bowler';
    return 'Batsman';
  };

  const normalizeBat = (raw: string): BattingStyle => {
    const r = raw.toLowerCase();
    if (r.includes('left') || r === 'l') return 'Left';
    if (r.includes('right') || r === 'r') return 'Right';
    return 'Right';
  };

  const normalizeBowl = (raw: string): BowlingStyle => {
    const r = raw.toLowerCase();
    if (r.includes('spin') || r.includes('slow') || r.includes('orthodox') || r.includes('leg')) return 'Spin';
    if (r.includes('fast') || r.includes('pace') || r.includes('medium') || r.includes('seam')) return 'Fast';
    return 'Other';
  };

  return rows
    .map((r, idx) => {
      const playerId = getVal(r, ['playerid', 'id', 'code', 'sn']) || String(idx + 1);
      const name = getVal(r, ['playername', 'name', 'fullname']);
      const country = getVal(r, ['country', 'team', 'nation']) || 'TBD';
      const role = normalizeRole(getVal(r, ['role', 'playingrole', 'type', 'category', 'cat']));
      const battingStyle = normalizeBat(getVal(r, ['battingstyle', 'batting', 'bat']));
      const bowlingStyle = normalizeBowl(getVal(r, ['bowlingstyle', 'bowling', 'bowl']));
      const imageUrl = getVal(r, ['playerimage', 'imageurl', 'image', 'photo']);
      const statusRaw = getVal(r, ['status']).toLowerCase();
      return {
        playerId,
        name,
        country,
        role,
        battingStyle,
        bowlingStyle,
        imageUrl,
        status: (statusRaw === 'inactive' ? 'Inactive' : 'Active') as 'Active' | 'Inactive',
      };
    })
    .filter((p) => p.name.length > 0);
}

export function parseMatchesFromRows(
  rows: Record<string, unknown>[],
  defaultFormat: TournamentFormat
): Array<Omit<CricketMatch, 'id' | 'tournamentId' | 'createdAt' | 'updatedAt'>> {
  const getVal = (row: Record<string, unknown>, keys: string[]) => {
    for (const k of Object.keys(row)) {
      const nk = k.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      if (keys.includes(nk)) return String(row[k] ?? '').trim();
    }
    return '';
  };

  return rows
    .map((r, idx) => {
      const matchNumber = Number(getVal(r, ['matchnumber', 'matchno', 'no', 'match'])) || idx + 1;
      const team1 = getVal(r, ['team1', 'teama', 'home']);
      const team2 = getVal(r, ['team2', 'teamb', 'away']);
      const matchDate = getVal(r, ['matchdate', 'date']);
      const startTime = getVal(r, ['starttime', 'time']) || '19:30';
      const venue = getVal(r, ['venue', 'stadium', 'ground']) || 'TBD';
      const fmtRaw = getVal(r, ['format', 'matchformat']).toUpperCase();
      const format: TournamentFormat =
        fmtRaw === 'ODI' ? 'ODI' : fmtRaw === 'TEST' ? 'Test' : fmtRaw === 'T20' ? 'T20' : defaultFormat;

      return {
        matchNumber,
        team1,
        team2,
        matchDate,
        startTime,
        venue,
        format,
        status: 'Upcoming' as const,
        isLocked: false,
        hasDraft: false,
      };
    })
    .filter((m) => m.team1 && m.team2);
}

// ==================== SAMPLE IMPORT TEMPLATES ====================

export function downloadSampleExcelTemplate(type: 'players' | 'participants' | 'matches'): void {
  let rows: Record<string, unknown>[] = [];
  let filename = '';
  if (type === 'players') {
    filename = 'sample_players_import.xlsx';
    rows = [
      { SN: '1', Name: 'Virat Kohli', Country: 'India', Category: 'Batters', 'Batting Style': 'Right', 'Bowling Style': 'Other', Status: 'Active' },
      { SN: '2', Name: 'Jasprit Bumrah', Country: 'India', Category: 'Bowlers', 'Batting Style': 'Right', 'Bowling Style': 'Fast', Status: 'Active' },
      { SN: '3', Name: 'Pat Cummins', Country: 'Australia', Category: 'Bowlers', 'Batting Style': 'Right', 'Bowling Style': 'Fast', Status: 'Active' },
    ];
  } else if (type === 'participants') {
    filename = 'sample_participants_import.xlsx';
    rows = [
      {
        SN: 1,
        'Your Name': 'Sample Participant',
        'Team Name': 'Sample Strikers XI',
        'Mobile #': '+1-555-0100',
        'Winner Team': 'India',
        Group: 'A',
        '1': '1', '2': '2', '3': '3', '4': '4', '5': '5',
        '6': '6', '7': '7', '8': '8', '9': '9', '10': '10',
        '11': '11', '12': '12', '13': '13', '14': '14', '15': '15',
      },
    ];
  } else {
    filename = 'sample_matches_schedule.xlsx';
    rows = [
      { 'Match Number': 1, 'Team 1': 'India', 'Team 2': 'Australia', 'Match Date': '2026-04-01', 'Start Time': '19:30', Venue: 'Mumbai', Format: 'T20' },
      { 'Match Number': 2, 'Team 1': 'England', 'Team 2': 'Pakistan', 'Match Date': '2026-04-02', 'Start Time': '19:30', Venue: 'London', Format: 'T20' },
    ];
  }
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template');
  XLSX.writeFile(wb, filename);
}

// ==================== 13 REPORTS (EXCEL & PDF EXPORT) ====================

export type ReportId =
  | 'overall_leaderboard'
  | 'group_leaderboard'
  | 'top_bottom_10'
  | 'match_wise_participant_points'
  | 'player_wise_points'
  | 'participant_team_selections'
  | 'most_selected_players'
  | 'least_selected_players'
  | 'highest_scoring_players'
  | 'match_scorecards'
  | 'individual_participant_performance'
  | 'ranking_movement'
  | 'daily_report';

export interface ReportContextData {
  tournament: Tournament;
  groupFilter: string;
  selectedParticipantId?: string;
  selectedMatchId?: string;
  dailyReportDate?: string;
  dailyReportLabel?: string;
  leaderboard: LeaderboardEntry[];
  participants: Participant[];
  players: Player[];
  matches: CricketMatch[];
  playerPoints: PlayerFantasyPoint[];
  participantMatchPoints: ParticipantMatchPoint[];
  matchStats: PlayerMatchStat[];
}

export function buildReportDataset(
  reportId: ReportId,
  ctx: ReportContextData
): { title: string; subtitle: string; columns: string[]; rows: Array<Array<string | number>> } {
  const { tournament, groupFilter, leaderboard, participants, players, matches, playerPoints, participantMatchPoints } = ctx;
  const effectiveGroups = getEffectiveKnownGroups(
    tournament.groups,
    leaderboard.map((l) => l.groupName)
  );
  const filterByGroup = <T extends { groupName: string }>(arr: T[]) =>
    groupFilter === 'All Groups'
      ? arr
      : arr.filter((x) => matchesGroupFilter(x.groupName, groupFilter, effectiveGroups));

  const groupRanks =
    groupFilter === 'All Groups'
      ? null
      : computeGroupRankMaps(leaderboard, groupFilter, effectiveGroups);

  const lbFiltered = filterByGroup(leaderboard).sort((a, b) => {
    if (groupRanks) {
      const ra = groupRanks.currentRankMap.get(a.participantId) ?? a.groupPosition;
      const rb = groupRanks.currentRankMap.get(b.participantId) ?? b.groupPosition;
      return ra - rb || a.sn - b.sn;
    }
    return a.currentPosition - b.currentPosition || a.sn - b.sn;
  });
  const pMap = new Map(players.map((p) => [p.playerId, p]));
  const partMap = new Map(participants.map((p) => [p.id, p]));

  switch (reportId) {
    case 'overall_leaderboard':
      return {
        title: 'Overall Tournament Leaderboard',
        subtitle: `${tournament.name} (${tournament.year}) · Filter: ${groupFilter}`,
        columns: ['Pos', 'SN', 'Participant', 'Fantasy Team', 'Group', 'Predicted Winner', 'Total Points', 'Latest Match', 'Matches'],
        rows: lbFiltered.map((e) => [
          groupFilter === 'All Groups'
            ? e.currentPosition
            : groupRanks?.currentRankMap.get(e.participantId) ?? e.groupPosition,
          e.sn,
          e.participantName,
          e.teamName,
          e.groupName,
          e.winnerPrediction,
          e.totalPoints,
          e.latestMatchPoints,
          e.matchesPlayed,
        ]),
      };

    case 'group_leaderboard': {
      const bucketed = new Map<string, LeaderboardEntry[]>();
      lbFiltered.forEach((e) => {
        const resolved = resolveParticipantGroups(e.groupName, effectiveGroups);
        const groupsForEntry =
          groupFilter !== 'All Groups'
            ? [groupFilter]
            : resolved.length > 0
            ? resolved
            : ['Unassigned'];
        groupsForEntry.forEach((g) => {
          if (!bucketed.has(g)) bucketed.set(g, []);
          bucketed.get(g)!.push(e);
        });
      });
      const rows: Array<Array<string | number>> = [];
      Array.from(bucketed.keys())
        .sort()
        .forEach((groupLabel) => {
          const list = bucketed
            .get(groupLabel)!
            .sort((a, b) => b.totalPoints - a.totalPoints || a.sn - b.sn);
          let prevScore: number | null = null;
          let prevRank = 0;
          list.forEach((e, idx) => {
            const rank = prevScore !== null && e.totalPoints === prevScore ? prevRank : idx + 1;
            prevScore = e.totalPoints;
            prevRank = rank;
            rows.push([
              groupLabel,
              rank,
              e.currentPosition,
              e.participantName,
              e.teamName,
              e.totalPoints,
              e.latestMatchPoints,
            ]);
          });
        });
      return {
        title: 'Group-wise Leaderboard',
        subtitle: `${tournament.name} (${tournament.year}) · Group: ${groupFilter}`,
        columns: ['Group', 'Group Pos', 'Overall Pos', 'Participant', 'Fantasy Team', 'Total Points', 'Latest Match'],
        rows,
      };
    }

    case 'top_bottom_10': {
      const top10 = lbFiltered.slice(0, 10).map((e) => ['Top 10', e.currentPosition, e.participantName, e.teamName, e.groupName, e.totalPoints]);
      const bottom10 = [...lbFiltered].reverse().slice(0, 10).map((e) => ['Bottom 10', e.currentPosition, e.participantName, e.teamName, e.groupName, e.totalPoints]);
      return {
        title: 'Top 10 & Bottom 10 Performers',
        subtitle: `${tournament.name} (${tournament.year}) · Filter: ${groupFilter}`,
        columns: ['Tier', 'Pos', 'Participant', 'Fantasy Team', 'Group', 'Total Points'],
        rows: [...top10, ...bottom10],
      };
    }

    case 'match_wise_participant_points': {
      const completed = matches.filter((m) => m.status === 'Completed').sort((a, b) => a.matchNumber - b.matchNumber);
      const pmpMap = new Map(participantMatchPoints.map((x) => [`${x.participantId}_${x.matchId}`, x.totalPoints]));
      return {
        title: 'Match-wise Participant Points Matrix',
        subtitle: `${tournament.name} (${tournament.year}) · Filter: ${groupFilter}`,
        columns: ['Pos', 'Participant', 'Fantasy Team', 'Group', ...completed.map((m) => `M${m.matchNumber}`), 'Total'],
        rows: lbFiltered.map((e) => [
          e.currentPosition,
          e.participantName,
          e.teamName,
          e.groupName,
          ...completed.map((m) => pmpMap.get(`${e.participantId}_${m.id}`) ?? 0),
          e.totalPoints,
        ]),
      };
    }

    case 'player_wise_points':
      return {
        title: 'Player-wise Fantasy Points',
        subtitle: `${tournament.name} (${tournament.year})`,
        columns: ['Player ID', 'Player Name', 'Country', 'Role', 'Selected By', 'Matches', 'Total Points'],
        rows: [...players]
          .sort((a, b) => b.totalPoints - a.totalPoints)
          .map((p) => [p.playerId, p.name, p.country, p.role, p.selectionCount, p.matchesPlayed, p.totalPoints]),
      };

    case 'participant_team_selections':
      return {
        title: 'Participant Team Selections (15 Players)',
        subtitle: `${tournament.name} (${tournament.year}) · Filter: ${groupFilter}`,
        columns: ['SN', 'Participant', 'Fantasy Team', 'Group', 'Winner Pick', 'Selected Player IDs & Names'],
        rows: lbFiltered.map((e) => {
          const part = partMap.get(e.participantId);
          const ids = part?.selectedPlayerIds || e.selectedPlayerIds;
          const labeled = ids.map((id) => `${id}:${pMap.get(id)?.name || 'Unknown'}`).join(', ');
          return [e.sn, e.participantName, e.teamName, e.groupName, e.winnerPrediction, labeled];
        }),
      };

    case 'most_selected_players':
      return {
        title: 'Most Selected Players',
        subtitle: `${tournament.name} (${tournament.year})`,
        columns: ['Rank', 'Player ID', 'Player Name', 'Country', 'Role', 'Selections', 'Total Fantasy Pts'],
        rows: [...players]
          .sort((a, b) => b.selectionCount - a.selectionCount || b.totalPoints - a.totalPoints)
          .slice(0, 30)
          .map((p, idx) => [idx + 1, p.playerId, p.name, p.country, p.role, p.selectionCount, p.totalPoints]),
      };

    case 'least_selected_players':
      return {
        title: 'Least Selected Players',
        subtitle: `${tournament.name} (${tournament.year})`,
        columns: ['Rank', 'Player ID', 'Player Name', 'Country', 'Role', 'Selections', 'Total Fantasy Pts'],
        rows: [...players]
          .sort((a, b) => a.selectionCount - b.selectionCount || b.totalPoints - a.totalPoints)
          .slice(0, 30)
          .map((p, idx) => [idx + 1, p.playerId, p.name, p.country, p.role, p.selectionCount, p.totalPoints]),
      };

    case 'highest_scoring_players':
      return {
        title: 'Highest Scoring Players',
        subtitle: `${tournament.name} (${tournament.year})`,
        columns: ['Rank', 'Player ID', 'Player Name', 'Country', 'Role', 'Matches', 'Total Points', 'Selected By'],
        rows: [...players]
          .sort((a, b) => b.totalPoints - a.totalPoints)
          .slice(0, 30)
          .map((p, idx) => [idx + 1, p.playerId, p.name, p.country, p.role, p.matchesPlayed, p.totalPoints, p.selectionCount]),
      };

    case 'match_scorecards': {
      const targetMatch = matches.find((m) => m.id === ctx.selectedMatchId) || matches.find((m) => m.status === 'Completed') || matches[0];
      const matchPfps = targetMatch ? playerPoints.filter((p) => p.matchId === targetMatch.id) : [];
      return {
        title: targetMatch ? `Match #${targetMatch.matchNumber} Scorecard: ${targetMatch.team1} vs ${targetMatch.team2}` : 'Match Scorecards',
        subtitle: targetMatch ? `${targetMatch.matchDate} · ${targetMatch.venue} · ${targetMatch.matchResult || targetMatch.status}` : tournament.name,
        columns: ['Player ID', 'Player Name', 'Country', 'Role', 'Batting Pts', 'Bowling Pts', 'Fielding Pts', 'Bonus Pts', 'Total Pts'],
        rows: [...matchPfps]
          .sort((a, b) => b.totalPoints - a.totalPoints)
          .map((p) => [p.playerId, p.playerName, p.country, p.role, p.battingPoints, p.bowlingPoints, p.fieldingPoints, p.bonusPoints, p.totalPoints]),
      };
    }

    case 'individual_participant_performance': {
      const target = lbFiltered.find((e) => e.participantId === ctx.selectedParticipantId) || lbFiltered[0];
      const rows = target
        ? participantMatchPoints
            .filter((pmp) => pmp.participantId === target.participantId)
            .sort((a, b) => a.matchNumber - b.matchNumber)
            .flatMap((pmp) =>
              pmp.playerBreakdown.map((pb) => [
                `Match #${pmp.matchNumber}`,
                pb.playerId,
                pb.playerName,
                pb.runs,
                pb.wickets,
                pb.fielding,
                pb.bonus,
                pb.totalPoints,
              ])
            )
        : [];
      return {
        title: target ? `Participant Breakdown: ${target.participantName} (${target.teamName})` : 'Individual Participant Performance',
        subtitle: target ? `Group: ${target.groupName} · Overall Pos: #${target.currentPosition} · Total: ${target.totalPoints} pts` : tournament.name,
        columns: ['Match', 'Player ID', 'Player Name', 'Runs', 'Wickets', 'Fielding Pts', 'Bonus Pts', 'Total Pts'],
        rows,
      };
    }

    case 'ranking_movement':
      return {
        title: 'Ranking Movement Report',
        subtitle: `${tournament.name} (${tournament.year}) · Filter: ${groupFilter}`,
        columns: ['Current Pos', 'Previous Pos', 'Movement', 'Participant', 'Fantasy Team', 'Group', 'Latest Match Pts', 'Total Pts'],
        rows: lbFiltered.map((e) => {
          const diff = e.previousPosition - e.currentPosition;
          const mv = diff > 0 ? `+${diff} (Up)` : diff < 0 ? `${diff} (Down)` : '0 (Same)';
          return [e.currentPosition, e.previousPosition, mv, e.participantName, e.teamName, e.groupName, e.latestMatchPoints, e.totalPoints];
        }),
      };

    case 'daily_report': {
      const parseUtcMs = (raw?: string): number | null => {
        const s = (raw || '').trim();
        if (!s) return null;
        const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
        if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
        const slash = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
        if (slash) {
          const p1 = Number(slash[1]);
          const p2 = Number(slash[2]);
          const y = Number(slash[3]);
          const d = p1 > 12 ? p1 : p2;
          const m = p1 > 12 ? p2 : p1;
          return Date.UTC(y, m - 1, d);
        }
        const parsed = Date.parse(s);
        return Number.isNaN(parsed) ? null : parsed;
      };

      const formatDDMMYYYY = (raw: string): string => {
        const ms = parseUtcMs(raw);
        if (ms === null) return raw;
        const dt = new Date(ms);
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const yyyy = dt.getUTCFullYear();
        return `${dd}/${mm}/${yyyy}`;
      };

      const overallRanks = computeGroupRankMaps(leaderboard, 'All Groups', effectiveGroups);
      const completedMatches = matches
        .filter((m) => m.status === 'Completed')
        .sort((a, b) => a.matchNumber - b.matchNumber);
      const lastCompleted = completedMatches[completedMatches.length - 1];

      const effectiveDateRaw =
        (ctx.dailyReportDate || '').trim() ||
        lastCompleted?.matchDate ||
        new Date().toISOString().slice(0, 10);
      const formattedDate = formatDDMMYYYY(effectiveDateRaw);

      const startMs = parseUtcMs(tournament.startDate);
      const resultMs = parseUtcMs(effectiveDateRaw);
      const dayNumber =
        startMs !== null && resultMs !== null
          ? Math.max(1, Math.round((resultMs - startMs) / 86400000) + 1)
          : Math.max(1, completedMatches.length || 1);

      const defaultResultLabel =
        matches.length > 0 && completedMatches.length === matches.length
          ? 'Final'
          : lastCompleted
          ? `Match #${lastCompleted.matchNumber}`
          : 'Standings';
      const resultLabel = (ctx.dailyReportLabel || '').trim() || defaultResultLabel;

      const sameDayMatchIds = new Set(
        completedMatches.filter((m) => m.matchDate === effectiveDateRaw).map((m) => m.id)
      );
      const dayPointsMap = new Map<string, number>();
      if (sameDayMatchIds.size > 0 && participantMatchPoints.length > 0) {
        for (const pmp of participantMatchPoints) {
          if (sameDayMatchIds.has(pmp.matchId)) {
            dayPointsMap.set(pmp.participantId, (dayPointsMap.get(pmp.participantId) || 0) + pmp.totalPoints);
          }
        }
      }

      const groupHeading =
        groupFilter === 'All Groups'
          ? 'ALL GROUPS'
          : /^group\s+/i.test(groupFilter.trim())
          ? groupFilter.trim().toUpperCase()
          : `GROUP ${groupFilter.trim().toUpperCase()}`;

      const rankLegendLabel = groupFilter === 'All Groups' ? 'OVERALL' : groupHeading;
      const totalTeamsCount = leaderboard.length;

      const tournamentDisplay = tournament.name.includes(String(tournament.year))
        ? tournament.name
        : `${tournament.name} ${tournament.year}`;

      const formattedRows = lbFiltered.map((entry, idx) => {
        const groupRank =
          groupFilter === 'All Groups'
            ? overallRanks.currentRankMap.get(entry.participantId) ?? entry.currentPosition
            : groupRanks?.currentRankMap.get(entry.participantId) ?? entry.groupPosition;
        const overallRank =
          overallRanks.currentRankMap.get(entry.participantId) ?? entry.currentPosition;
        const lastPos =
          groupFilter === 'All Groups'
            ? overallRanks.prevRankMap.get(entry.participantId) ?? entry.previousPosition
            : groupRanks?.prevRankMap.get(entry.participantId) ?? entry.previousGroupPosition;
        const nextEntry = lbFiltered[idx + 1];
        const leadDiff = nextEntry ? entry.totalPoints - nextEntry.totalPoints : 0;
        const todayPts = dayPointsMap.has(entry.participantId)
          ? dayPointsMap.get(entry.participantId)!
          : entry.latestMatchPoints;

        return `[ ${groupRank}] (${overallRank}) ${entry.participantName} {LD=${leadDiff}, TP=${todayPts}, LP=${lastPos}} = ${entry.totalPoints}`;
      });

      const lines: string[] = [
        groupHeading,
        `*<:> ${tournamentDisplay} <:>*`,
        '',
        '*Details*',
        ...(formattedRows.length > 0 ? [formattedRows[0]] : ['No participants available']),
        '',
        `[Rank ${rankLegendLabel}]`,
        `(Rank Out of all ${totalTeamsCount} TEAMS)`,
        '{LD=LEAD FROM BELOW TEAM}',
        '{LP=LAST POSITION}',
        "{TP=Today's Score}",
        '= TOTAL Score',
        '',
        `*Day-${dayNumber}: ${formattedDate}*`,
        `*Result -${resultLabel}*`,
        '',
        '*Results*',
        ...formattedRows,
      ];

      return {
        title: 'Daily Report',
        subtitle: `${tournamentDisplay} · ${groupHeading} · Day-${dayNumber} (${formattedDate})`,
        columns: ['Daily Report'],
        rows: lines.map((line) => [line]),
      };
    }
  }
}

export function exportReportToExcel(reportId: ReportId, ctx: ReportContextData): void {
  const ds = buildReportDataset(reportId, ctx);
  const aoa = reportId === 'daily_report' ? ds.rows : [ds.columns, ...ds.rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (reportId === 'daily_report') {
    ws['!cols'] = [{ wch: 68 }];
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, reportId === 'daily_report' ? 'Daily Report' : 'Report');
  XLSX.writeFile(wb, `${reportId}_${ctx.tournament.year}.xlsx`);
}

export function exportReportToPdf(reportId: ReportId, ctx: ReportContextData): void {
  const ds = buildReportDataset(reportId, ctx);
  const doc = new jsPDF({ orientation: ds.columns.length > 7 ? 'landscape' : 'portrait' });
  if (reportId === 'daily_report') {
    autoTable(doc, {
      startY: 14,
      body: ds.rows,
      theme: 'plain',
      styles: { font: 'courier', fontSize: 9, cellPadding: 1.5, textColor: [15, 23, 42] },
    });
  } else {
    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text(ds.title, 14, 16);
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(ds.subtitle, 14, 22);

    autoTable(doc, {
      startY: 27,
      head: [ds.columns],
      body: ds.rows,
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
  }

  doc.save(`${reportId}_${ctx.tournament.year}.pdf`);
}
