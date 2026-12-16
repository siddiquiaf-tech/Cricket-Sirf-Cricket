import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import {
  CricketMatch,
  LeaderboardEntry,
  Participant,
  ParticipantMatchPoint,
  Player,
  PlayerFantasyPoint,
  Tournament,
} from '../types/fantasy';
import {
  buildReportDataset,
  exportReportToExcel,
  exportReportToPdf,
  ReportId,
} from '../lib/excelAndPdf';
import { EmptyState } from './UiPrimitives';

interface ReportsCenterProps {
  tournament: Tournament | null;
  leaderboard: LeaderboardEntry[];
  participants: Participant[];
  players: Player[];
  matches: CricketMatch[];
  playerPoints: PlayerFantasyPoint[];
  participantMatchPoints: ParticipantMatchPoint[];
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

const REPORT_LIST: Array<{ id: ReportId; label: string; desc: string }> = [
  { id: 'overall_leaderboard', label: '01. Overall Tournament Leaderboard', desc: 'Complete standings with rank, team, winner prediction, and total points.' },
  { id: 'group_leaderboard', label: '02. Group-wise Leaderboard', desc: 'Standings segmented and ranked within each group.' },
  { id: 'top_bottom_10', label: '03. Top 10 & Bottom 10', desc: 'Highest and lowest ranking fantasy participants.' },
  { id: 'match_wise_participant_points', label: '04. Match-wise Participant Points', desc: 'Cross-tab matrix of points earned by each participant per match.' },
  { id: 'player_wise_points', label: '05. Player-wise Fantasy Points', desc: 'All official tournament players with selections and cumulative points.' },
  { id: 'participant_team_selections', label: '06. Participant Team Selections', desc: 'Full 15-player rosters mapped to official player names.' },
  { id: 'most_selected_players', label: '07. Most Selected Players', desc: 'Players ranked by popularity across participant teams.' },
  { id: 'least_selected_players', label: '08. Least Selected Players', desc: 'Differential and least-selected players in the tournament.' },
  { id: 'highest_scoring_players', label: '09. Highest Scoring Players', desc: 'Top tournament MVPs ranked by total fantasy points.' },
  { id: 'match_scorecards', label: '10. Match Scorecards', desc: 'Itemized batting, bowling, fielding, and bonus points for a match.' },
  { id: 'individual_participant_performance', label: '11. Individual Participant Performance', desc: 'Match-by-match, player-by-player contribution breakdown.' },
  { id: 'ranking_movement', label: '12. Ranking Movement Report', desc: 'Current vs previous position gains and drops.' },
];

export function ReportsCenter({
  tournament,
  leaderboard,
  participants,
  players,
  matches,
  playerPoints,
  participantMatchPoints,
  onToast,
}: ReportsCenterProps) {
  const [selectedReport, setSelectedReport] = useState<ReportId>('overall_leaderboard');
  const [groupFilter, setGroupFilter] = useState<string>('All Groups');
  const [selectedMatchId, setSelectedMatchId] = useState<string>('');
  const [selectedParticipantId, setSelectedParticipantId] = useState<string>('');

  const groups = useMemo(() => {
    const s = new Set<string>(tournament?.groups || []);
    leaderboard.forEach((l) => {
      if (l.groupName) s.add(l.groupName);
    });
    return ['All Groups', ...Array.from(s).sort()];
  }, [tournament, leaderboard]);

  const previewData = useMemo(() => {
    if (!tournament) return null;
    return buildReportDataset(selectedReport, {
      tournament,
      groupFilter,
      selectedMatchId: selectedMatchId || matches[0]?.id,
      selectedParticipantId: selectedParticipantId || leaderboard[0]?.participantId,
      leaderboard,
      participants,
      players,
      matches,
      playerPoints,
      participantMatchPoints,
      matchStats: [],
    });
  }, [
    tournament,
    selectedReport,
    groupFilter,
    selectedMatchId,
    selectedParticipantId,
    leaderboard,
    participants,
    players,
    matches,
    playerPoints,
    participantMatchPoints,
  ]);

  if (!tournament || !previewData) {
    return (
      <EmptyState
        title="Select a Tournament"
        description="Select a tournament to preview and export Excel and PDF reports."
      />
    );
  }

  const reportCtx = {
    tournament,
    groupFilter,
    selectedMatchId: selectedMatchId || matches[0]?.id,
    selectedParticipantId: selectedParticipantId || leaderboard[0]?.participantId,
    leaderboard,
    participants,
    players,
    matches,
    playerPoints,
    participantMatchPoints,
    matchStats: [],
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Reports & Analytics Export</h1>
          <p className="text-sm text-slate-500">
            12 tournament & group-filtered reports ready for instant Excel (.xlsx) and PDF download.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => {
              exportReportToExcel(selectedReport, reportCtx);
              onToast('success', 'Downloaded Excel report.');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Download Excel
          </button>
          <button
            onClick={() => {
              exportReportToPdf(selectedReport, reportCtx);
              onToast('success', 'Downloaded PDF report.');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <FileText className="w-4 h-4" />
            Download PDF
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Report Catalog */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-3 space-y-1">
          {REPORT_LIST.map((r) => (
            <button
              key={r.id}
              onClick={() => setSelectedReport(r.id)}
              className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors ${
                selectedReport === r.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="text-xs font-semibold">{r.label}</div>
              <div className={`text-[11px] mt-0.5 ${selectedReport === r.id ? 'text-slate-300' : 'text-slate-500'}`}>
                {r.desc}
              </div>
            </button>
          ))}
        </div>

        {/* Report Filters & Live Preview */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">{previewData.title}</h2>
              <p className="text-xs text-slate-500">{previewData.subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                {groups.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>

              {selectedReport === 'match_scorecards' && matches.length > 0 && (
                <select
                  value={selectedMatchId || matches[0].id}
                  onChange={(e) => setSelectedMatchId(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {matches.map((m) => (
                    <option key={m.id} value={m.id}>
                      M{m.matchNumber}: {m.team1} vs {m.team2}
                    </option>
                  ))}
                </select>
              )}

              {selectedReport === 'individual_participant_performance' && leaderboard.length > 0 && (
                <select
                  value={selectedParticipantId || leaderboard[0].participantId}
                  onChange={(e) => setSelectedParticipantId(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {leaderboard.map((l) => (
                    <option key={l.participantId} value={l.participantId}>
                      {l.participantName} ({l.teamName})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-500 sticky top-0">
                    {previewData.columns.map((c) => (
                      <th key={c} className="py-2.5 px-3 whitespace-nowrap">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={previewData.columns.length} className="py-10 text-center text-slate-400">
                        No data available for this report yet.
                      </td>
                    </tr>
                  ) : (
                    previewData.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`py-2 px-3 ${
                              typeof cell === 'number' ? 'font-mono tabular-nums font-medium text-slate-900' : 'text-slate-700'
                            }`}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
