import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, LogOut, Maximize2, Minimize2, Minus, Search, Trophy, X } from 'lucide-react';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { CricketMatch, LeaderboardEntry, Player, Tournament } from '../types/fantasy';
import {
  collectAvailableGroups,
  computeGroupRankMaps,
  getEffectiveKnownGroups,
  matchesGroupFilter,
} from '../lib/groupUtils';

type LeaderboardFilter = 'overall' | 'top10' | 'top20' | 'bottom10' | 'bottom20';

interface LiveLeaderboardViewProps {
  tournaments: Tournament[];
  activeTournamentId: string | null;
  onSelectTournament: (id: string) => void;
  isPublicStandalone?: boolean;
  isParticipantView?: boolean;
  hideMatchScheduleTab?: boolean;
  highlightedTeamName?: string | null;
  userEmail?: string | null;
  canSwitchToAdmin?: boolean;
  onSwitchToAdmin?: () => void;
  onSignOut?: () => void;
  onExitPublicView?: () => void;
}

export function LiveLeaderboardView({
  tournaments,
  activeTournamentId,
  onSelectTournament,
  isPublicStandalone = false,
  isParticipantView = false,
  hideMatchScheduleTab = false,
  highlightedTeamName = null,
  userEmail,
  canSwitchToAdmin = false,
  onSwitchToAdmin,
  onSignOut,
  onExitPublicView,
}: LiveLeaderboardViewProps) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [matches, setMatches] = useState<CricketMatch[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [groupFilter, setGroupFilter] = useState<string>('All Groups');
  const [tierFilter, setTierFilter] = useState<LeaderboardFilter>('overall');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [participantTab, setParticipantTab] = useState<'standings' | 'matches'>('standings');
  const [selectedTeam, setSelectedTeam] = useState<LeaderboardEntry | null>(null);
  const [tvMode, setTvMode] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  const tournament = useMemo(
    () => tournaments.find((t) => t.id === activeTournamentId) || tournaments[0] || null,
    [tournaments, activeTournamentId]
  );

  // Real-time onSnapshot subscription on public read-only leaderboards & matches (zero PII!)
  useEffect(() => {
    if (!tournament) {
      setEntries([]);
      setMatches([]);
      return;
    }

    setLoading(true);
    const lbQuery = query(
      collection(db, 'leaderboards'),
      where('tournamentId', '==', tournament.id),
      limit(1000)
    );
    const unsubLb = onSnapshot(
      lbQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaderboardEntry, 'id'>) }))
          .sort((a, b) => a.currentPosition - b.currentPosition || a.sn - b.sn);
        setEntries(list);
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.LIST, 'leaderboards');
      }
    );

    const mQuery = query(
      collection(db, 'matches'),
      where('tournamentId', '==', tournament.id),
      limit(200)
    );
    const unsubMatches = onSnapshot(
      mQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CricketMatch, 'id'>) }))
          .sort((a, b) => a.matchNumber - b.matchNumber);
        setMatches(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'matches');
      }
    );

    return () => {
      unsubLb();
      unsubMatches();
    };
  }, [tournament?.id]);

  // Load non-PII tournament player catalog when signed in as a Tournament Participant
  useEffect(() => {
    if (!tournament || !isParticipantView) {
      setPlayers([]);
      return;
    }
    let cancelled = false;
    getDocs(query(collection(db, 'players'), where('tournamentId', '==', tournament.id), limit(500)))
      .then((snap) => {
        if (cancelled) return;
        setPlayers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Player, 'id'>) })));
      })
      .catch(() => {
        // Non-blocking: squad IDs still display if player catalog unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [tournament?.id, isParticipantView]);

  const playerMap = useMemo(() => new Map(players.map((p) => [p.playerId, p])), [players]);

  const effectiveKnownGroups = useMemo(
    () =>
      getEffectiveKnownGroups(
        tournament?.groups || [],
        entries.map((e) => e.groupName)
      ),
    [tournament, entries]
  );

  const groups = useMemo(
    () =>
      collectAvailableGroups(
        tournament?.groups || [],
        entries.map((e) => e.groupName)
      ),
    [tournament, entries]
  );

  const groupRanks = useMemo(
    () =>
      groupFilter === 'All Groups'
        ? null
        : computeGroupRankMaps(entries, groupFilter, effectiveKnownGroups),
    [entries, groupFilter, effectiveKnownGroups]
  );

  const getCurrPos = (r: LeaderboardEntry) =>
    groupFilter === 'All Groups'
      ? r.currentPosition
      : groupRanks?.currentRankMap.get(r.participantId) ?? r.groupPosition;

  const getPrevPos = (r: LeaderboardEntry) =>
    groupFilter === 'All Groups'
      ? r.previousPosition
      : groupRanks?.prevRankMap.get(r.participantId) ?? r.previousGroupPosition;

  const filteredEntries = useMemo(() => {
    let rows = [...entries];
    if (groupFilter !== 'All Groups') {
      rows = rows.filter((r) => matchesGroupFilter(r.groupName, groupFilter, effectiveKnownGroups));
    }
    rows.sort((a, b) => getCurrPos(a) - getCurrPos(b) || a.sn - b.sn);

    if (tierFilter === 'top10') rows = rows.slice(0, 10);
    else if (tierFilter === 'top20') rows = rows.slice(0, 20);
    else if (tierFilter === 'bottom10') rows = rows.slice(-10).reverse();
    else if (tierFilter === 'bottom20') rows = rows.slice(-20).reverse();

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.teamName.toLowerCase().includes(q) ||
          r.participantName.toLowerCase().includes(q)
      );
    }
    return rows;
  }, [entries, groupFilter, groupRanks, effectiveKnownGroups, tierFilter, searchQuery]);

  const completedCount = matches.filter((m) => m.status === 'Completed').length;
  const latestMatch = matches.filter((m) => m.status === 'Completed').slice(-1)[0] || null;
  const topThree = filteredEntries.slice(0, 3);

  return (
    <div
      className={
        tvMode
          ? 'fixed inset-0 z-50 bg-slate-950 text-white overflow-y-auto p-6 lg:p-10'
          : 'space-y-6'
      }
    >
      {/* Stadium Hero Banner */}
      <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 text-white">
        <img
          src={`${import.meta.env.BASE_URL}src/assets/images/cricket_stadium_twilight_1797360710268.jpg`}
          alt="Cricket stadium floodlights"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="relative bg-gradient-to-r from-slate-950/95 via-slate-900/85 to-slate-950/75 p-6 lg:p-8 flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <img
              src={`${import.meta.env.BASE_URL}src/assets/images/cricket_championship_crest_1797360708453.jpg`}
              alt="Championship trophy crest"
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-xl object-cover border border-slate-700 shrink-0"
            />
            <div>
              <div className="text-xs font-medium text-emerald-400">
                Live Public Standings · {completedCount} of {matches.length} Matches Completed
              </div>
              <h1 className="text-2xl lg:text-3xl font-bold tracking-tight mt-0.5">
                {tournament ? `${tournament.name} (${tournament.year})` : 'Live Fantasy Leaderboard'}
              </h1>
              {latestMatch && (
                <div className="text-xs text-slate-300 mt-1">
                  Latest Result: Match #{latestMatch.matchNumber} ({latestMatch.team1} vs {latestMatch.team2}) —{' '}
                  {latestMatch.matchResult || 'Published'}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {tournaments.length > 1 && (
              <select
                value={tournament?.id || ''}
                onChange={(e) => onSelectTournament(e.target.value)}
                className="px-3 py-2 text-xs font-medium bg-slate-800 text-white border border-slate-700 rounded-lg"
              >
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.year})
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => setTvMode(!tvMode)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {tvMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              {tvMode ? 'Exit TV Display' : 'TV Display Mode'}
            </button>
            {isParticipantView && !tvMode && (
              <>
                {canSwitchToAdmin && onSwitchToAdmin && (
                  <button
                    onClick={onSwitchToAdmin}
                    className="px-4 py-2 text-xs font-semibold bg-white text-slate-900 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Admin Console
                  </button>
                )}
                {onSignOut && (
                  <button
                    onClick={onSignOut}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700 rounded-lg whitespace-nowrap shrink-0"
                    title={userEmail || 'Sign Out'}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                )}
              </>
            )}
            {isPublicStandalone && !isParticipantView && onExitPublicView && !tvMode && (
              <button
                onClick={onExitPublicView}
                className="px-4 py-2 text-xs font-medium bg-white text-slate-900 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Top 3 Podium Showcase */}
      {topThree.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {topThree.map((leader, idx) => {
            const pos = getCurrPos(leader);
            const prev = getPrevPos(leader);
            const move = prev - pos;
            return (
              <div
                key={leader.id}
                className={`rounded-xl border p-5 flex items-center justify-between gap-4 ${
                  idx === 0
                    ? tvMode
                      ? 'bg-emerald-950/70 border-emerald-500/60'
                      : 'bg-slate-900 text-white border-slate-800'
                    : tvMode
                    ? 'bg-slate-900 border-slate-800'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="min-w-0">
                  <div className={`inline-flex items-center gap-1.5 text-xs font-bold mb-1 ${idx === 0 ? 'text-emerald-400' : tvMode ? 'text-slate-400' : 'text-slate-500'}`}>
                    <Trophy className="w-3.5 h-3.5" />
                    #{pos} · {groupFilter === 'All Groups' ? leader.groupName : groupFilter}
                  </div>
                  <div className={`text-lg font-bold truncate ${idx === 0 || tvMode ? 'text-white' : 'text-slate-900'}`}>
                    {leader.teamName}
                  </div>
                  <div className={`text-xs truncate ${idx === 0 || tvMode ? 'text-slate-300' : 'text-slate-500'}`}>
                    {leader.participantName}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className={`text-3xl font-bold font-mono tabular-nums ${idx === 0 ? 'text-emerald-400' : tvMode ? 'text-white' : 'text-slate-900'}`}>
                    {leader.totalPoints}
                  </div>
                  <div className={`text-xs font-mono ${idx === 0 || tvMode ? 'text-slate-300' : 'text-slate-500'}`}>
                    +{leader.latestMatchPoints} last · {move > 0 ? `+${move}` : move < 0 ? `${move}` : '—'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Participant Mode Switcher (Standings vs Match Schedule when allowed) */}
      {isParticipantView && !hideMatchScheduleTab && !tvMode && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/80 rounded-lg">
            <button
              onClick={() => setParticipantTab('standings')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                participantTab === 'standings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Live Standings
            </button>
            <button
              onClick={() => setParticipantTab('matches')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                participantTab === 'matches'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Match Schedule & Results ({matches.length})
            </button>
          </div>
          {userEmail && (
            <div className="text-xs text-slate-500">
              Signed in as <strong className="text-slate-800">{userEmail}</strong>
            </div>
          )}
        </div>
      )}

      {isParticipantView && !hideMatchScheduleTab && participantTab === 'matches' && !tvMode ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Match #</th>
                  <th className="py-3 px-4">Fixture</th>
                  <th className="py-3 px-4">Date & Time</th>
                  <th className="py-3 px-4">Venue</th>
                  <th className="py-3 px-4">Status / Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {matches.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      No matches scheduled for this tournament yet.
                    </td>
                  </tr>
                ) : (
                  matches.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">M{m.matchNumber}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{m.team1} vs {m.team2}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">
                        {m.matchDate || 'TBD'} · {m.startTime || 'TBD'}
                      </td>
                      <td className="py-3 px-4 text-slate-600">{m.venue || 'TBD'}</td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-semibold text-slate-900">{m.status}</div>
                        {m.matchResult && <div className="text-emerald-700">{m.matchResult}</div>}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div
            className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
              tvMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['overall', 'Overall'],
                  ['top10', 'Top 10'],
                  ['top20', 'Top 20'],
                  ['bottom10', 'Bottom 10'],
                  ['bottom20', 'Bottom 20'],
                ] as Array<[LeaderboardFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setTierFilter(key)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    tierFilter === key
                      ? 'bg-emerald-600 text-white'
                      : tvMode
                      ? 'bg-slate-800 text-slate-300 hover:text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!tvMode && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Find team or participant..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-48 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              )}

              <select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                  tvMode
                    ? 'bg-slate-800 text-white border-slate-700'
                    : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          </div>

      {/* Live Rankings Table */}
      <div
        className={`rounded-xl border overflow-hidden ${
          tvMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        {loading ? (
          <div className="p-12 text-center text-sm text-slate-400">Syncing live standings...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full border-collapse ${tvMode ? 'text-base' : 'text-sm'}`}>
              <thead>
                <tr
                  className={`text-left text-xs font-semibold border-b ${
                    tvMode
                      ? 'bg-slate-950/60 border-slate-800 text-slate-400'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  <th className="py-3 px-4">Pos</th>
                  <th className="py-3 px-4">Prev Pos</th>
                  <th className="py-3 px-4">Movement</th>
                  <th className="py-3 px-4">Fantasy Team</th>
                  <th className="py-3 px-4">Participant Name</th>
                  <th className="py-3 px-4">Group</th>
                  <th className="py-3 px-4 text-right">Latest Match</th>
                  <th className="py-3 px-4 text-right">Total Points</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${tvMode ? 'divide-slate-800' : 'divide-slate-100'}`}>
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      No published leaderboard standings available for this tournament yet.
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((row) => {
                    const curr = getCurrPos(row);
                    const prev = getPrevPos(row);
                    const delta = prev - curr;
                    const isTop3 = curr <= 3;

                    return (
                      <tr
                        key={row.id}
                        onClick={() => isParticipantView && !tvMode && setSelectedTeam(row)}
                        className={`${isParticipantView && !tvMode ? 'cursor-pointer ' : ''}${
                          isTop3
                            ? tvMode
                              ? 'bg-emerald-950/30'
                              : 'bg-emerald-50/40'
                            : tvMode
                            ? 'hover:bg-slate-800/40'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono tabular-nums font-bold">
                          <span className={isTop3 ? 'text-emerald-500' : ''}>#{curr}</span>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-400">#{prev}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs">
                          {delta > 0 ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-500">
                              <ArrowUp className="w-3.5 h-3.5" />
                              +{delta}
                            </span>
                          ) : delta < 0 ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-500">
                              <ArrowDown className="w-3.5 h-3.5" />
                              {delta}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Minus className="w-3.5 h-3.5" />
                              0
                            </span>
                          )}
                        </td>
                        <td className={`py-3 px-4 font-semibold ${tvMode ? 'text-white' : 'text-slate-900'}`}>
                          <span>{row.teamName}</span>
                          {highlightedTeamName &&
                            row.teamName.trim().toLowerCase() === highlightedTeamName.trim().toLowerCase() && (
                              <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                                Your Team
                              </span>
                            )}
                        </td>
                        <td className={tvMode ? 'py-3 px-4 text-slate-300' : 'py-3 px-4 text-slate-700'}>
                          {row.participantName}
                        </td>
                        <td className="py-3 px-4 text-slate-400">{row.groupName}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-500 font-medium">
                          +{row.latestMatchPoints}
                        </td>
                        <td className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${tvMode ? 'text-white text-lg' : 'text-slate-900'}`}>
                          {row.totalPoints}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}

      {/* Non-PII Team Squad & Match Progression Modal for Participants */}
      {selectedTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <div className="text-xs text-emerald-400 font-medium">
                  Rank #{selectedTeam.currentPosition} · {selectedTeam.groupName} · Winner Pick: {selectedTeam.winnerPrediction || '—'}
                </div>
                <h2 className="text-lg font-bold">{selectedTeam.teamName}</h2>
                <div className="text-xs text-slate-300">{selectedTeam.participantName}</div>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">{selectedTeam.totalPoints}</div>
                  <div className="text-[11px] text-slate-300">Total Points</div>
                </div>
                <button
                  onClick={() => setSelectedTeam(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg"
                  aria-label="Close squad details"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div>
                <h3 className="text-sm font-bold text-slate-900 mb-3">
                  Selected 15-Player Squad ({selectedTeam.selectedPlayerIds.length})
                </h3>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-500">
                        <th className="py-2 px-3">ID</th>
                        <th className="py-2 px-3">Player</th>
                        <th className="py-2 px-3">Country</th>
                        <th className="py-2 px-3">Role</th>
                        <th className="py-2 px-3 text-right">Tournament Pts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedTeam.selectedPlayerIds.map((pid) => {
                        const pl = playerMap.get(pid);
                        return (
                          <tr key={pid}>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-700">{pid}</td>
                            <td className="py-2 px-3 font-medium text-slate-900">{pl?.name || `Player #${pid}`}</td>
                            <td className="py-2 px-3 text-slate-600">{pl?.country || '—'}</td>
                            <td className="py-2 px-3 text-slate-500">{pl?.role || '—'}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                              {pl ? pl.totalPoints : 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {selectedTeam.matchPointsHistory.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Match-by-Match Points</h3>
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-500">
                          <th className="py-2 px-3">Match</th>
                          <th className="py-2 px-3 text-right">Match Pts</th>
                          <th className="py-2 px-3 text-right">Cumulative</th>
                          <th className="py-2 px-3 text-right">Rank After</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedTeam.matchPointsHistory.map((h) => (
                          <tr key={h.matchId}>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900">Match #{h.matchNumber}</td>
                            <td className="py-2 px-3 text-right font-mono text-emerald-700 font-semibold">+{h.points}</td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">{h.cumulativePoints}</td>
                            <td className="py-2 px-3 text-right font-mono text-slate-600">#{h.rankAfterMatch}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
