import React, { useMemo, useState } from 'react';
import { ArrowDownUp, ArrowRight, Search } from 'lucide-react';
import {
  CricketMatch,
  LeaderboardEntry,
  Participant,
  ParticipantMatchPoint,
  Player,
  Tournament,
} from '../types/fantasy';
import { EmptyState, KpiCard } from './UiPrimitives';
import { PerformanceAnalyticsCharts } from './Charts';
import {
  collectAvailableGroups,
  computeGroupRankMaps,
  getEffectiveKnownGroups,
  matchesGroupFilter,
  resolveParticipantGroups,
} from '../lib/groupUtils';

type PerformerFilter =
  | 'all'
  | 'top10'
  | 'top20'
  | 'bottom10'
  | 'bottom20'
  | 'top3EachGroup'
  | 'lowest'
  | 'custom';

type SortField = 'position' | 'points' | 'name';

interface AdminDashboardProps {
  tournament: Tournament | null;
  participants: Participant[];
  players: Player[];
  matches: CricketMatch[];
  leaderboard: LeaderboardEntry[];
  participantMatchPoints: ParticipantMatchPoint[];
  onOpenParticipantProfile: (participantId: string) => void;
  onOpenScorecard: (matchId: string) => void;
  onNavigateTab: (tab: string) => void;
  onLoadSampleWorkflow: () => void;
  seedingSample: boolean;
  isGuest?: boolean;
  isReadOnly?: boolean;
  canManageParticipants?: boolean;
  canOpenScorecards?: boolean;
  highlightedTeamName?: string | null;
}

export function AdminDashboard({
  tournament,
  participants,
  players,
  matches,
  leaderboard,
  participantMatchPoints,
  onOpenParticipantProfile,
  onOpenScorecard,
  onNavigateTab,
  onLoadSampleWorkflow,
  seedingSample,
  isGuest = false,
  isReadOnly = false,
  canManageParticipants = true,
  canOpenScorecards = true,
  highlightedTeamName = null,
}: AdminDashboardProps) {
  const readOnlyMode = isGuest || isReadOnly;
  const allowImportParticipants = !readOnlyMode && canManageParticipants;
  const allowScorecards = !readOnlyMode && canOpenScorecards;
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<string>('All Groups');
  const [performerFilter, setPerformerFilter] = useState<PerformerFilter>('all');
  const [customRangeFrom, setCustomRangeFrom] = useState<number>(1);
  const [customRangeTo, setCustomRangeTo] = useState<number>(15);
  const [sortField, setSortField] = useState<SortField>('position');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const effectiveKnownGroups = useMemo(
    () =>
      getEffectiveKnownGroups(
        tournament?.groups || [],
        leaderboard.map((l) => l.groupName)
      ),
    [tournament, leaderboard]
  );

  const availableGroups = useMemo(
    () =>
      collectAvailableGroups(
        tournament?.groups || [],
        leaderboard.map((l) => l.groupName)
      ),
    [tournament, leaderboard]
  );

  const groupRanks = useMemo(
    () =>
      groupFilter === 'All Groups'
        ? null
        : computeGroupRankMaps(leaderboard, groupFilter, effectiveKnownGroups),
    [leaderboard, groupFilter, effectiveKnownGroups]
  );

  const getDisplayPos = (e: LeaderboardEntry) =>
    groupFilter === 'All Groups'
      ? e.currentPosition
      : groupRanks?.currentRankMap.get(e.participantId) ?? e.groupPosition;

  // Match summary metrics
  const completedMatches = useMemo(() => matches.filter((m) => m.status === 'Completed'), [matches]);
  const liveMatches = useMemo(() => matches.filter((m) => m.status === 'Live'), [matches]);
  const upcomingMatches = useMemo(() => matches.filter((m) => m.status === 'Upcoming'), [matches]);
  const remainingMatchesCount = matches.filter((m) => m.status === 'Upcoming' || m.status === 'Live').length;

  const nextUpcoming = upcomingMatches[0] || null;
  const activeLive = liveMatches[0] || null;
  const recentCompleted = completedMatches[completedMatches.length - 1] || null;

  const leaderEntry = useMemo(() => {
    if (leaderboard.length === 0) return null;
    const sorted = [...leaderboard].sort((a, b) => a.currentPosition - b.currentPosition || a.sn - b.sn);
    return sorted[0];
  }, [leaderboard]);

  const highestPoints = leaderEntry ? leaderEntry.totalPoints : 0;

  // Compute tied positions lookup
  const positionCounts = useMemo(() => {
    const counts = new Map<number, number>();
    const scoped =
      groupFilter === 'All Groups'
        ? leaderboard
        : leaderboard.filter((e) => matchesGroupFilter(e.groupName, groupFilter, effectiveKnownGroups));
    scoped.forEach((e) => {
      const pos = getDisplayPos(e);
      counts.set(pos, (counts.get(pos) || 0) + 1);
    });
    return counts;
  }, [leaderboard, groupFilter, groupRanks, effectiveKnownGroups]);

  const filteredLeaderboard = useMemo(() => {
    let rows = [...leaderboard];

    if (groupFilter !== 'All Groups') {
      rows = rows.filter((r) => matchesGroupFilter(r.groupName, groupFilter, effectiveKnownGroups));
    }

    // Apply Performer quick filter before search & final sort
    rows.sort((a, b) => getDisplayPos(a) - getDisplayPos(b) || a.sn - b.sn);
    if (performerFilter === 'top10') {
      rows = rows.slice(0, 10);
    } else if (performerFilter === 'top20') {
      rows = rows.slice(0, 20);
    } else if (performerFilter === 'bottom10') {
      rows = rows.slice(-10).reverse();
    } else if (performerFilter === 'bottom20') {
      rows = rows.slice(-20).reverse();
    } else if (performerFilter === 'lowest') {
      rows = [...rows].sort((a, b) => a.totalPoints - b.totalPoints).slice(0, 10);
    } else if (performerFilter === 'top3EachGroup') {
      const grouped = new Map<string, LeaderboardEntry[]>();
      rows.forEach((r) => {
        const resolved = resolveParticipantGroups(r.groupName, effectiveKnownGroups);
        const targetGroups =
          groupFilter !== 'All Groups'
            ? [groupFilter]
            : resolved.length > 0
            ? resolved
            : ['Unassigned'];
        targetGroups.forEach((g) => {
          if (!grouped.has(g)) grouped.set(g, []);
          grouped.get(g)!.push(r);
        });
      });
      const seenIds = new Set<string>();
      const top3List: LeaderboardEntry[] = [];
      Array.from(grouped.keys())
        .sort()
        .forEach((g) => {
          const list = grouped
            .get(g)!
            .sort((a, b) => b.totalPoints - a.totalPoints || a.sn - b.sn);
          list.slice(0, 3).forEach((entry) => {
            if (!seenIds.has(entry.id)) {
              seenIds.add(entry.id);
              top3List.push(entry);
            }
          });
        });
      rows = top3List;
    } else if (performerFilter === 'custom') {
      const lo = Math.min(customRangeFrom, customRangeTo);
      const hi = Math.max(customRangeFrom, customRangeTo);
      rows = rows.filter((r) => {
        const pos = getDisplayPos(r);
        return pos >= lo && pos <= hi;
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.participantName.toLowerCase().includes(q) ||
          r.teamName.toLowerCase().includes(q) ||
          r.winnerPrediction.toLowerCase().includes(q)
      );
    }

    rows.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'position') {
        cmp = getDisplayPos(a) - getDisplayPos(b) || a.sn - b.sn;
      } else if (sortField === 'points') {
        cmp = a.totalPoints - b.totalPoints;
      } else {
        cmp = a.participantName.localeCompare(b.participantName);
      }
      return sortAsc ? cmp : -cmp;
    });

    return rows;
  }, [leaderboard, groupFilter, groupRanks, effectiveKnownGroups, performerFilter, customRangeFrom, customRangeTo, searchQuery, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(field === 'points' ? false : true);
    }
  };

  if (!tournament) {
    return (
      <div className="space-y-6">
        <EmptyState
          title="No Tournament Available"
          description={
            readOnlyMode
              ? 'No cricket fantasy tournaments have been published yet. Please check back soon.'
              : 'Create your first cricket fantasy tournament or load a complete sample tournament workflow to test scorecards, points calculation, and live rankings.'
          }
          actionLabel={
            readOnlyMode || !allowImportParticipants
              ? undefined
              : seedingSample
              ? 'Provisioning Sample Tournament...'
              : 'Load Sample Tournament Workflow'
          }
          onAction={readOnlyMode || !allowImportParticipants ? undefined : onLoadSampleWorkflow}
        />
        {!readOnlyMode && allowImportParticipants && (
          <div className="text-center">
            <button
              onClick={() => onNavigateTab('tournaments')}
              className="text-sm font-medium text-emerald-700 hover:text-emerald-800 underline"
            >
              Or create a custom tournament manually
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            {readOnlyMode ? 'Tournament Dashboard' : 'Front Desk Control Centre'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {tournament.name} · {tournament.year} · {tournament.format} · Status: {tournament.status}
          </p>
        </div>
        {(allowImportParticipants || allowScorecards) && (
          <div className="flex flex-wrap items-center gap-2.5">
            {allowImportParticipants && (
              <button
                onClick={() => onNavigateTab('participants')}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Import Participants
              </button>
            )}
            {allowScorecards && (
              <button
                onClick={() => onNavigateTab('scorecard')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Enter Match Scorecard
              </button>
            )}
          </div>
        )}
      </div>

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <KpiCard
          label="Registered Participants"
          value={readOnlyMode || !canManageParticipants ? leaderboard.length : participants.length}
          subtext={readOnlyMode || !canManageParticipants ? 'Active entries' : 'Imported entries'}
        />
        <KpiCard label="Fantasy Teams" value={leaderboard.length} subtext="Active squads (15 players)" />
        <KpiCard label="Total Matches" value={matches.length} subtext={`${tournament.format} schedule`} />
        <KpiCard label="Matches Completed" value={completedMatches.length} subtext="Published scorecards" />
        <KpiCard label="Matches Remaining" value={remainingMatchesCount} subtext={`${liveMatches.length} live · ${upcomingMatches.length} upcoming`} />
        <KpiCard label="Tournament Players" value={players.length} subtext={`${players.filter((p) => p.status === 'Active').length} active`} />
        <KpiCard label="Highest Fantasy Points" value={highestPoints} subtext="Tournament high score" highlight />
        <KpiCard
          label="Current Leader"
          value={leaderEntry ? leaderEntry.teamName : '—'}
          subtext={leaderEntry ? `${leaderEntry.participantName} · ${leaderEntry.totalPoints} pts` : 'No scores yet'}
          highlight
        />
      </div>

      {/* Match Spotlight Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-emerald-700 mb-0.5">Live Match</div>
            {activeLive ? (
              <>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  M{activeLive.matchNumber}: {activeLive.team1} vs {activeLive.team2}
                </div>
                <div className="text-xs text-slate-500 truncate">{activeLive.venue}</div>
              </>
            ) : (
              <div className="text-sm text-slate-400">No match currently live</div>
            )}
          </div>
          {activeLive && allowScorecards && (
            <button
              onClick={() => onOpenScorecard(activeLive.id)}
              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
            >
              Score Entry
            </button>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-sky-700 mb-0.5">Next Upcoming Match</div>
            {nextUpcoming ? (
              <>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  M{nextUpcoming.matchNumber}: {nextUpcoming.team1} vs {nextUpcoming.team2}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {nextUpcoming.matchDate} {nextUpcoming.startTime} · {nextUpcoming.venue}
                </div>
              </>
            ) : (
              <div className="text-sm text-slate-400">No upcoming matches scheduled</div>
            )}
          </div>
          {nextUpcoming && allowScorecards && (
            <button
              onClick={() => onOpenScorecard(nextUpcoming.id)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              Prepare XI
            </button>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500 mb-0.5">Recently Completed</div>
            {recentCompleted ? (
              <>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  M{recentCompleted.matchNumber}: {recentCompleted.team1} vs {recentCompleted.team2}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {recentCompleted.matchResult || 'Published'}
                </div>
              </>
            ) : (
              <div className="text-sm text-slate-400">No completed matches yet</div>
            )}
          </div>
          {recentCompleted && allowScorecards && (
            <button
              onClick={() => onOpenScorecard(recentCompleted.id)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              View / Edit
            </button>
          )}
        </div>
      </div>

      {/* Leaderboard Controls: Group Filter + Top/Bottom Quick Filters + Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {groupFilter === 'All Groups' ? 'Overall Live Standings' : `${groupFilter} Standings`}
            </h2>
            <p className="text-xs text-slate-500">
              Showing {filteredLeaderboard.length} of {leaderboard.length} fantasy teams · Click any row for full 15-player breakdown
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search participant or team..."
                className="pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 w-56"
              />
            </div>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              aria-label="Filter by group"
            >
              {availableGroups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Top & Bottom Performers Quick Filters */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
          {(
            [
              ['all', 'All Teams'],
              ['top10', 'Top 10'],
              ['top20', 'Top 20'],
              ['bottom10', 'Bottom 10'],
              ['bottom20', 'Bottom 20'],
              ['top3EachGroup', 'Top 3 in Each Group'],
              ['lowest', 'Lowest Scoring'],
              ['custom', 'Custom Range'],
            ] as Array<[PerformerFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setPerformerFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                performerFilter === key
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}

          {performerFilter === 'custom' && (
            <div className="flex items-center gap-2 ml-2 text-xs text-slate-600">
              <span>Rank</span>
              <input
                type="number"
                min={1}
                value={customRangeFrom}
                onChange={(e) => setCustomRangeFrom(Number(e.target.value) || 1)}
                className="w-16 px-2 py-1 border border-slate-200 rounded bg-white tabular-nums"
              />
              <span>to</span>
              <input
                type="number"
                min={1}
                value={customRangeTo}
                onChange={(e) => setCustomRangeTo(Number(e.target.value) || 10)}
                className="w-16 px-2 py-1 border border-slate-200 rounded bg-white tabular-nums"
              />
            </div>
          )}
        </div>

        {/* Standings Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                <th className="py-2.5 px-3">
                  <button
                    onClick={() => toggleSort('position')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    Pos
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap"
                  >
                    Participant Name
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3">Fantasy Team</th>
                <th className="py-2.5 px-3">Group</th>
                <th className="py-2.5 px-3">Winner Prediction</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    onClick={() => toggleSort('points')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 whitespace-nowrap ml-auto"
                  >
                    Total Points
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Matches Played</th>
                <th className="py-2.5 px-3 text-right">Profile</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLeaderboard.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-sm text-slate-400">
                    No participants match the current filters.
                  </td>
                </tr>
              ) : (
                filteredLeaderboard.map((row) => {
                  const pos = getDisplayPos(row);
                  const isTied = (positionCounts.get(pos) || 0) > 1;
                  const rowBg =
                    pos === 1
                      ? 'bg-emerald-50/60 hover:bg-emerald-50'
                      : pos === 2
                      ? 'bg-slate-50/90 hover:bg-slate-100/80'
                      : pos === 3
                      ? 'bg-amber-50/40 hover:bg-amber-50/70'
                      : 'hover:bg-slate-50';

                  return (
                    <tr
                      key={row.id}
                      onClick={() => onOpenParticipantProfile(row.participantId)}
                      className={`cursor-pointer transition-colors ${rowBg}`}
                    >
                      <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {isTied ? `=${pos}` : pos}
                        {pos <= 3 && (
                          <span className="ml-1.5 text-[11px] font-sans font-semibold text-emerald-700">
                            {pos === 1 ? '1st' : pos === 2 ? '2nd' : '3rd'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {row.participantName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        <span>{row.teamName}</span>
                        {highlightedTeamName &&
                          row.teamName.trim().toLowerCase() === highlightedTeamName.trim().toLowerCase() && (
                            <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                              Your Team
                            </span>
                          )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{row.groupName}</td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{row.winnerPrediction || '—'}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                        {row.totalPoints}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {row.matchesPlayed}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                          Inspect
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Performance Analytics Charts */}
      <div className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-bold text-slate-900">Performance Analytics</h2>
          <span className="text-xs text-slate-500">Auto-updates on every published or corrected scorecard</span>
        </div>
        <PerformanceAnalyticsCharts
          leaderboard={leaderboard}
          matches={matches}
          participantMatchPoints={participantMatchPoints}
          tournamentGroups={tournament.groups}
        />
      </div>
    </div>
  );
}
