import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lock, Plus, Save, Search, Unlock } from 'lucide-react';
import {
  CricketMatch,
  MatchStatus,
  Player,
  PlayerMatchStat,
  ScoringRules,
  StatEntryStatus,
  Tournament,
} from '../types/fantasy';
import {
  fetchMatchPlayerStats,
  fetchScoringRuleConfig,
  publishAndCalculateMatchScorecard,
  saveMatchScorecardDraft,
  toggleMatchLock,
} from '../lib/firestoreService';
import {
  calculatePlayerMatchFantasyPoints,
  getDefaultScoringRules,
  sumCricketOvers,
} from '../lib/scoringEngine';
import { ConfirmModal, EmptyState } from './UiPrimitives';

interface ScorecardEntryProps {
  tournament: Tournament | null;
  matches: CricketMatch[];
  players: Player[];
  selectedMatchId: string | null;
  onSelectMatchId: (id: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

type EditableStatRow = Omit<PlayerMatchStat, 'id' | 'createdAt' | 'updatedAt'>;

export function ScorecardEntry({
  tournament,
  matches,
  players,
  selectedMatchId,
  onSelectMatchId,
  onRefresh,
  onToast,
}: ScorecardEntryProps) {
  const activeMatch = useMemo(() => {
    if (selectedMatchId) {
      const found = matches.find((m) => m.id === selectedMatchId);
      if (found) return found;
    }
    return matches.find((m) => m.status === 'Live') || matches[0] || null;
  }, [matches, selectedMatchId]);

  const [rules, setRules] = useState<ScoringRules>(getDefaultScoringRules('T20'));
  const [rows, setRows] = useState<EditableStatRow[]>([]);
  const [loadingStats, setLoadingStats] = useState(false);

  const [winningTeam, setWinningTeam] = useState('');
  const [matchResult, setMatchResult] = useState('');
  const [pomId, setPomId] = useState('');
  const [matchStatus, setMatchStatus] = useState<MatchStatus>('Live');
  const [team1Extras, setTeam1Extras] = useState<number>(0);
  const [team2Extras, setTeam2Extras] = useState<number>(0);
  const [lockAfterPublish, setLockAfterPublish] = useState(true);

  const [searchFilter, setSearchFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState<'All' | 'Team1' | 'Team2'>('All');
  const [extraPlayerId, setExtraPlayerId] = useState('');

  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);

  // Load rules & existing stats whenever activeMatch changes
  useEffect(() => {
    if (!tournament || !activeMatch) return;
    let cancelled = false;

    const load = async () => {
      setLoadingStats(true);
      try {
        const [ruleCfg, existingStats] = await Promise.all([
          fetchScoringRuleConfig(tournament.id, activeMatch.format),
          fetchMatchPlayerStats(activeMatch.id),
        ]);
        if (cancelled) return;

        setRules(ruleCfg.rules);
        setWinningTeam(activeMatch.winningTeam || '');
        setMatchResult(activeMatch.matchResult || '');
        setPomId(activeMatch.playerOfTheMatchId || '');
        setMatchStatus(activeMatch.status);
        setTeam1Extras(Math.max(0, Number(activeMatch.team1Extras ?? 0) || 0));
        setTeam2Extras(Math.max(0, Number(activeMatch.team2Extras ?? 0) || 0));

        const existingMap = new Map(existingStats.map((s) => [s.playerId, s]));
        const t1 = activeMatch.team1.trim().toLowerCase();
        const t2 = activeMatch.team2.trim().toLowerCase();

        // Automatically populate players belonging to Team 1 and Team 2 + any already saved stats
        const relevantPlayers = players.filter((p) => {
          const c = p.country.trim().toLowerCase();
          return c === t1 || c === t2 || existingMap.has(p.playerId);
        });

        const builtRows: EditableStatRow[] = relevantPlayers.map((p) => {
          const ex = existingMap.get(p.playerId);
          if (ex) {
            return {
              tournamentId: tournament.id,
              matchId: activeMatch.id,
              playerId: ex.playerId,
              playerName: ex.playerName,
              country: ex.country,
              role: ex.role,
              entryStatus: ex.entryStatus,
              playingXI: ex.playingXI,
              runs: ex.runs,
              ballsFaced: ex.ballsFaced,
              fours: ex.fours,
              sixes: ex.sixes,
              wickets: ex.wickets,
              overs: ex.overs,
              runsConceded: ex.runsConceded,
              maidens: ex.maidens,
              catches: ex.catches,
              runOuts: ex.runOuts,
              stumpings: ex.stumpings,
              isPlayerOfMatch: ex.isPlayerOfMatch,
            };
          }
          return {
            tournamentId: tournament.id,
            matchId: activeMatch.id,
            playerId: p.playerId,
            playerName: p.name,
            country: p.country,
            role: p.role,
            entryStatus: 'Pending',
            playingXI: false,
            runs: 0,
            ballsFaced: 0,
            fours: 0,
            sixes: 0,
            wickets: 0,
            overs: 0,
            runsConceded: 0,
            maidens: 0,
            catches: 0,
            runOuts: 0,
            stumpings: 0,
            isPlayerOfMatch: false,
          };
        });

        setRows(builtRows);
      } catch (err) {
        onToast('error', err instanceof Error ? err.message : 'Failed to load match scorecard');
      } finally {
        if (!cancelled) setLoadingStats(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [tournament, activeMatch?.id, players]);

  const updateRow = (playerId: string, patch: Partial<EditableStatRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.playerId !== playerId) return r;
        const next = { ...r, ...patch };
        if (patch.entryStatus === 'Did Not Play' || patch.entryStatus === 'Pending') {
          next.playingXI = false;
        } else if (patch.entryStatus === 'Played' && patch.playingXI === undefined) {
          next.playingXI = true;
        }
        if (patch.playingXI === true && r.entryStatus !== 'Played') {
          next.entryStatus = 'Played';
        }
        return next;
      })
    );
  };

  const handleAddExtraPlayer = () => {
    if (!tournament || !activeMatch || !extraPlayerId) return;
    if (rows.some((r) => r.playerId === extraPlayerId)) {
      onToast('info', 'Player is already in this match scorecard.');
      return;
    }
    const p = players.find((pl) => pl.playerId === extraPlayerId);
    if (!p) return;
    setRows((prev) => [
      ...prev,
      {
        tournamentId: tournament.id,
        matchId: activeMatch.id,
        playerId: p.playerId,
        playerName: p.name,
        country: p.country,
        role: p.role,
        entryStatus: 'Pending',
        playingXI: false,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        wickets: 0,
        overs: 0,
        runsConceded: 0,
        maidens: 0,
        catches: 0,
        runOuts: 0,
        stumpings: 0,
        isPlayerOfMatch: false,
      },
    ]);
    setExtraPlayerId('');
  };

  const filteredRows = useMemo(() => {
    if (!activeMatch) return [];
    const t1 = activeMatch.team1.trim().toLowerCase();
    const t2 = activeMatch.team2.trim().toLowerCase();
    return rows.filter((r) => {
      if (teamFilter === 'Team1' && r.country.trim().toLowerCase() !== t1) return false;
      if (teamFilter === 'Team2' && r.country.trim().toLowerCase() !== t2) return false;
      if (searchFilter.trim()) {
        const q = searchFilter.trim().toLowerCase();
        return r.playerName.toLowerCase().includes(q) || r.playerId.toLowerCase().includes(q);
      }
      return true;
    });
  }, [rows, activeMatch, teamFilter, searchFilter]);

  const playedCount = rows.filter((r) => r.entryStatus === 'Played').length;
  const pendingCount = rows.filter((r) => r.entryStatus === 'Pending').length;
  const dnpCount = rows.filter((r) => r.entryStatus === 'Did Not Play').length;

  // Live Team Totals = sum of individual batter runs ('Played') + Extra runs
  const teamScoreSummary = useMemo(() => {
    if (!activeMatch) return null;
    const t1Key = activeMatch.team1.trim().toLowerCase();
    const t2Key = activeMatch.team2.trim().toLowerCase();

    const playedRows = rows.filter((r) => r.entryStatus === 'Played');
    const t1Rows = playedRows.filter((r) => r.country.trim().toLowerCase() === t1Key);
    const t2Rows = playedRows.filter((r) => r.country.trim().toLowerCase() === t2Key);

    const t1BattingSum = t1Rows.reduce((acc, r) => acc + (Number(r.runs) || 0), 0);
    const t2BattingSum = t2Rows.reduce((acc, r) => acc + (Number(r.runs) || 0), 0);

    const t1Fours = t1Rows.reduce((acc, r) => acc + (Number(r.fours) || 0), 0);
    const t1Sixes = t1Rows.reduce((acc, r) => acc + (Number(r.sixes) || 0), 0);
    const t2Fours = t2Rows.reduce((acc, r) => acc + (Number(r.fours) || 0), 0);
    const t2Sixes = t2Rows.reduce((acc, r) => acc + (Number(r.sixes) || 0), 0);

    const t1OppWickets = t2Rows.reduce((acc, r) => acc + (Number(r.wickets) || 0), 0);
    const t1OppRunsConceded = t2Rows.reduce((acc, r) => acc + (Number(r.runsConceded) || 0), 0);
    const t2OppWickets = t1Rows.reduce((acc, r) => acc + (Number(r.wickets) || 0), 0);
    const t2OppRunsConceded = t1Rows.reduce((acc, r) => acc + (Number(r.runsConceded) || 0), 0);

    const t1OwnOversBowled = sumCricketOvers(t1Rows.map((r) => Number(r.overs) || 0));
    const t2OwnOversBowled = sumCricketOvers(t2Rows.map((r) => Number(r.overs) || 0));

    return {
      team1: {
        name: activeMatch.team1,
        played: t1Rows.length,
        individualRuns: t1BattingSum,
        extras: team1Extras,
        totalRuns: t1BattingSum + team1Extras,
        fours: t1Fours,
        sixes: t1Sixes,
        ownOversBowled: t1OwnOversBowled,
        oppOversBowled: t2OwnOversBowled,
        oppWickets: t1OppWickets,
        oppRunsConceded: t1OppRunsConceded,
      },
      team2: {
        name: activeMatch.team2,
        played: t2Rows.length,
        individualRuns: t2BattingSum,
        extras: team2Extras,
        totalRuns: t2BattingSum + team2Extras,
        fours: t2Fours,
        sixes: t2Sixes,
        ownOversBowled: t2OwnOversBowled,
        oppOversBowled: t1OwnOversBowled,
        oppWickets: t2OppWickets,
        oppRunsConceded: t2OppRunsConceded,
      },
    };
  }, [activeMatch, rows, team1Extras, team2Extras]);

  const filteredTableTotals = useMemo(() => {
    const active = filteredRows.filter((r) => r.entryStatus === 'Played');
    const totals = active.reduce(
      (acc, r) => {
        const preview = calculatePlayerMatchFantasyPoints(
          { ...r, isPlayerOfMatch: r.playerId === pomId },
          rules,
          winningTeam
        );
        acc.runs += Number(r.runs) || 0;
        acc.balls += Number(r.ballsFaced) || 0;
        acc.fours += Number(r.fours) || 0;
        acc.sixes += Number(r.sixes) || 0;
        acc.wickets += Number(r.wickets) || 0;
        acc.runsConceded += Number(r.runsConceded) || 0;
        acc.maidens += Number(r.maidens) || 0;
        acc.catches += Number(r.catches) || 0;
        acc.runOuts += Number(r.runOuts) || 0;
        acc.stumpings += Number(r.stumpings) || 0;
        acc.estPts += preview.totalPoints;
        return acc;
      },
      {
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        wickets: 0,
        runsConceded: 0,
        maidens: 0,
        catches: 0,
        runOuts: 0,
        stumpings: 0,
        estPts: 0,
      }
    );
    return {
      ...totals,
      oversDisplay: sumCricketOvers(active.map((r) => Number(r.overs) || 0)),
    };
  }, [filteredRows, pomId, rules, winningTeam]);

  const isLocked = Boolean(activeMatch?.isLocked);

  const handleSaveDraft = async () => {
    if (!activeMatch) return;
    setSavingDraft(true);
    try {
      const pomName = rows.find((r) => r.playerId === pomId)?.playerName || '';
      await saveMatchScorecardDraft(activeMatch, rows, {
        winningTeam,
        matchResult,
        playerOfTheMatchId: pomId,
        playerOfTheMatchName: pomName,
        status: matchStatus === 'Completed' ? 'Live' : matchStatus,
        team1Extras,
        team2Extras,
      });
      await onRefresh();
      onToast('success', `Saved draft scorecard for Match #${activeMatch.matchNumber}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save draft');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleConfirmPublish = async () => {
    if (!activeMatch) return;
    setPublishing(true);
    try {
      const pomName = rows.find((r) => r.playerId === pomId)?.playerName || '';
      await publishAndCalculateMatchScorecard(activeMatch, rows, {
        winningTeam,
        matchResult,
        playerOfTheMatchId: pomId,
        playerOfTheMatchName: pomName,
        lockAfterPublish,
        team1Extras,
        team2Extras,
      });
      await onRefresh();
      setConfirmPublishOpen(false);
      onToast(
        'success',
        `Match #${activeMatch.matchNumber} published and all participant rankings updated.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to publish scorecard');
    } finally {
      setPublishing(false);
    }
  };

  const handleToggleLock = async () => {
    if (!activeMatch) return;
    try {
      await toggleMatchLock(activeMatch, !activeMatch.isLocked);
      await onRefresh();
      onToast(
        'info',
        activeMatch.isLocked
          ? `Match #${activeMatch.matchNumber} unlocked for authorized corrections.`
          : `Match #${activeMatch.matchNumber} locked.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not change match lock');
    }
  };

  if (!tournament) {
    return (
      <EmptyState
        title="Select a Tournament"
        description="Select a tournament first to enter match scorecards."
      />
    );
  }

  if (matches.length === 0) {
    return (
      <EmptyState
        title="No Matches Scheduled"
        description="Add matches in the Match Schedule module before entering scorecards."
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Match Picker */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Match Scoreboard Entry</h1>
          <p className="text-sm text-slate-500">
            Enter actual player statistics, distinguish Played vs Did Not Play vs Pending, and recalculate standings.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <select
            value={activeMatch?.id || ''}
            onChange={(e) => onSelectMatchId(e.target.value)}
            className="px-3 py-2 text-sm font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                Match #{m.matchNumber}: {m.team1} vs {m.team2} ({m.status})
              </option>
            ))}
          </select>

          {activeMatch && (
            <button
              onClick={handleToggleLock}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                isLocked
                  ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              {isLocked ? 'Unlock to Edit' : 'Lock Match'}
            </button>
          )}
        </div>
      </div>

      {activeMatch && (
        <>
          {/* Match Information Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <div className="text-xs text-slate-500">
                  {tournament.name} · Match #{activeMatch.matchNumber} · {activeMatch.format} · {activeMatch.matchDate} · {activeMatch.venue}
                </div>
                <h2 className="text-lg font-bold text-slate-900">
                  {activeMatch.team1} vs {activeMatch.team2}
                </h2>
              </div>
              <div className="text-xs font-mono text-slate-600">
                Played: <strong className="text-emerald-700">{playedCount}</strong> · DNP: <strong>{dnpCount}</strong> · Pending: <strong className="text-amber-700">{pendingCount}</strong>
              </div>
            </div>

            {isLocked && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                This match scorecard is locked. Click <strong>Unlock to Edit</strong> above to make authorized corrections and recalculate rankings.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Match Status</label>
                <select
                  disabled={isLocked}
                  value={matchStatus}
                  onChange={(e) => setMatchStatus(e.target.value as MatchStatus)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg disabled:bg-slate-100"
                >
                  <option value="Upcoming">Upcoming</option>
                  <option value="Live">Live</option>
                  <option value="Completed">Completed</option>
                  <option value="Abandoned">Abandoned</option>
                  <option value="No Result">No Result</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Winning Team</label>
                <select
                  disabled={isLocked}
                  value={winningTeam}
                  onChange={(e) => setWinningTeam(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg disabled:bg-slate-100"
                >
                  <option value="">-- Select Winner --</option>
                  <option value={activeMatch.team1}>{activeMatch.team1}</option>
                  <option value={activeMatch.team2}>{activeMatch.team2}</option>
                  <option value="Tie / No Result">Tie / No Result</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Match Result Summary</label>
                <input
                  type="text"
                  disabled={isLocked}
                  value={matchResult}
                  onChange={(e) => setMatchResult(e.target.value)}
                  placeholder="e.g. India won by 5 wickets"
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Man of the Match (MOM)</label>
                <select
                  disabled={isLocked}
                  value={pomId}
                  onChange={(e) => setPomId(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg disabled:bg-slate-100"
                >
                  <option value="">-- None Selected --</option>
                  {rows.map((r) => (
                    <option key={r.playerId} value={r.playerId}>
                      {r.playerName} ({r.country})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Team Scorecard Totals & Extra Runs Reconciliation */}
          {teamScoreSummary && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(
                [
                  {
                    key: 'team1' as const,
                    data: teamScoreSummary.team1,
                    extrasValue: team1Extras,
                    onChangeExtras: (val: number) => setTeam1Extras(val),
                  },
                  {
                    key: 'team2' as const,
                    data: teamScoreSummary.team2,
                    extrasValue: team2Extras,
                    onChangeExtras: (val: number) => setTeam2Extras(val),
                  },
                ]
              ).map((side) => (
                <div
                  key={side.key}
                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-500">
                        Team Innings Total ({side.data.played} Played)
                      </div>
                      <h3 className="text-base font-bold text-slate-900">{side.data.name}</h3>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-medium text-slate-500">Total Score</div>
                      <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                        {side.data.totalRuns}
                        {side.data.oppWickets > 0 && (
                          <span className="text-base text-slate-500 font-semibold">
                            /{side.data.oppWickets}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 items-end bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        Individual Runs Sum
                      </div>
                      <div className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono tabular-nums text-sm font-semibold text-slate-800">
                        {side.data.individualRuns}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        + Extra Runs (W, NB, B, LB)
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={isLocked}
                        value={side.extrasValue}
                        onChange={(e) =>
                          side.onChangeExtras(Math.max(0, Number(e.target.value) || 0))
                        }
                        aria-label={`${side.data.name} extra runs`}
                        className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums font-semibold bg-white border border-emerald-300 rounded-md disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>

                    <div>
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        = Team Total
                      </div>
                      <div className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-md font-mono tabular-nums text-sm font-bold text-right">
                        {side.data.totalRuns}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      Overs Bowled ({side.data.name}):{' '}
                      <strong className="font-mono text-slate-800">{side.data.ownOversBowled}</strong> · 4s/6s:{' '}
                      <strong className="text-slate-700">{side.data.fours}/{side.data.sixes}</strong>
                    </span>
                    <span>
                      Opp. Bowler Wkts: <strong className="font-mono text-slate-800">{side.data.oppWickets}</strong> · Opp. Overs:{' '}
                      <strong className="font-mono text-slate-800">{side.data.oppOversBowled}</strong> · Opp. RC:{' '}
                      <strong className="font-mono text-slate-800">{side.data.oppRunsConceded}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Toolbar for Filtering & Adding Players */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Search player or ID..."
                  className="pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-48"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                {(
                  [
                    ['All', 'Both Teams'],
                    ['Team1', activeMatch.team1],
                    ['Team2', activeMatch.team2],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setTeamFilter(k)}
                    className={`px-2.5 py-1 rounded font-medium transition-colors ${
                      teamFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {!isLocked && (
              <div className="flex items-center gap-2">
                <select
                  value={extraPlayerId}
                  onChange={(e) => setExtraPlayerId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg max-w-[200px]"
                >
                  <option value="">Add other tournament player...</option>
                  {players
                    .filter((p) => !rows.some((r) => r.playerId === p.playerId))
                    .map((p) => (
                      <option key={p.id} value={p.playerId}>
                        #{p.playerId} {p.name} ({p.country})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddExtraPlayer}
                  disabled={!extraPlayerId}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            )}
          </div>

          {/* Individual Player Performance Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingStats ? (
              <div className="p-10 text-center text-sm text-slate-400">Loading match roster and stats...</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-900 text-slate-200 text-left">
                      <th className="py-2.5 px-2.5">ID</th>
                      <th className="py-2.5 px-2.5 min-w-[140px]">Player Name</th>
                      <th className="py-2.5 px-2">Country</th>
                      <th className="py-2.5 px-2">Status</th>
                      <th className="py-2.5 px-2 text-center">XI</th>
                      <th className="py-2.5 px-1.5 text-right">Runs</th>
                      <th className="py-2.5 px-1.5 text-right">Balls</th>
                      <th className="py-2.5 px-1.5 text-right">4s</th>
                      <th className="py-2.5 px-1.5 text-right">6s</th>
                      <th className="py-2.5 px-1.5 text-right">Wkts</th>
                      <th className="py-2.5 px-1.5 text-right">Overs</th>
                      <th className="py-2.5 px-1.5 text-right">RC</th>
                      <th className="py-2.5 px-1.5 text-right">Mdn</th>
                      <th className="py-2.5 px-1.5 text-right">Ct</th>
                      <th className="py-2.5 px-1.5 text-right">RO</th>
                      <th className="py-2.5 px-1.5 text-right">St</th>
                      <th className="py-2.5 px-2.5 text-right">Est. Pts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={17} className="py-8 text-center text-slate-400">
                          No players found for {activeMatch.team1} or {activeMatch.team2}. Import players matching these country names first.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((r) => {
                        const preview = calculatePlayerMatchFantasyPoints(
                          { ...r, isPlayerOfMatch: r.playerId === pomId },
                          rules,
                          winningTeam
                        );
                        const numInputCls =
                          'w-12 px-1 py-1 text-right font-mono tabular-nums border border-slate-200 rounded bg-white disabled:bg-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-600';
                        const disabledRow = isLocked || r.entryStatus !== 'Played';

                        return (
                          <tr
                            key={r.playerId}
                            className={
                              r.entryStatus === 'Played'
                                ? 'bg-white hover:bg-emerald-50/30'
                                : r.entryStatus === 'Did Not Play'
                                ? 'bg-slate-50/80 text-slate-400'
                                : 'bg-amber-50/20'
                            }
                          >
                            <td className="py-2 px-2.5 font-mono font-semibold text-slate-700">{r.playerId}</td>
                            <td className="py-2 px-2.5">
                              <div className="font-medium text-slate-900">{r.playerName}</div>
                              <div className="text-[10px] text-slate-500">{r.role}</div>
                            </td>
                            <td className="py-2 px-2 text-slate-600 whitespace-nowrap">{r.country}</td>
                            <td className="py-2 px-2">
                              <select
                                disabled={isLocked}
                                value={r.entryStatus}
                                onChange={(e) =>
                                  updateRow(r.playerId, { entryStatus: e.target.value as StatEntryStatus })
                                }
                                className={`px-1.5 py-1 rounded border text-[11px] font-medium ${
                                  r.entryStatus === 'Played'
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                    : r.entryStatus === 'Did Not Play'
                                    ? 'border-slate-200 bg-slate-100 text-slate-500'
                                    : 'border-amber-300 bg-amber-50 text-amber-800'
                                }`}
                              >
                                <option value="Pending">Pending</option>
                                <option value="Played">Played</option>
                                <option value="Did Not Play">Did Not Play</option>
                              </select>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="checkbox"
                                disabled={isLocked}
                                checked={r.playingXI}
                                onChange={(e) => updateRow(r.playerId, { playingXI: e.target.checked })}
                              />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.runs} onChange={(e) => updateRow(r.playerId, { runs: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.ballsFaced} onChange={(e) => updateRow(r.playerId, { ballsFaced: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.fours} onChange={(e) => updateRow(r.playerId, { fours: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.sixes} onChange={(e) => updateRow(r.playerId, { sixes: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.wickets} onChange={(e) => updateRow(r.playerId, { wickets: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} step="0.1" disabled={disabledRow} value={r.overs} onChange={(e) => updateRow(r.playerId, { overs: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.runsConceded} onChange={(e) => updateRow(r.playerId, { runsConceded: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.maidens} onChange={(e) => updateRow(r.playerId, { maidens: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.catches} onChange={(e) => updateRow(r.playerId, { catches: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.runOuts} onChange={(e) => updateRow(r.playerId, { runOuts: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-1.5 text-right">
                              <input type="number" min={0} disabled={disabledRow} value={r.stumpings} onChange={(e) => updateRow(r.playerId, { stumpings: Number(e.target.value) || 0 })} className={numInputCls} />
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums font-bold">
                              {r.entryStatus === 'Pending' ? (
                                <span className="text-amber-600 font-normal">Pending</span>
                              ) : r.entryStatus === 'Did Not Play' ? (
                                <span className="text-slate-400 font-normal">DNP</span>
                              ) : (
                                <span className="text-emerald-700">{preview.totalPoints}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {filteredRows.length > 0 && (
                    <tfoot>
                      <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                        <td colSpan={5} className="py-2.5 px-2.5 text-xs">
                          {teamFilter === 'Team1'
                            ? `${activeMatch.team1} Individual Sum (+ ${team1Extras} Extras = ${filteredTableTotals.runs + team1Extras} Total)`
                            : teamFilter === 'Team2'
                            ? `${activeMatch.team2} Individual Sum (+ ${team2Extras} Extras = ${filteredTableTotals.runs + team2Extras} Total)`
                            : 'Filtered Played Players Sum'}
                        </td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.runs}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.balls}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.fours}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.sixes}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.wickets}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.oversDisplay}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.runsConceded}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.maidens}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.catches}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.runOuts}</td>
                        <td className="py-2.5 px-1.5 text-right font-mono tabular-nums">{filteredTableTotals.stumpings}</td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-emerald-700">{filteredTableTotals.estPts}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>

          {/* Action Bar */}
          {!isLocked && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lockAfterPublish}
                  onChange={(e) => setLockAfterPublish(e.target.checked)}
                />
                Lock match scorecard immediately after publishing
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={handleSaveDraft}
                  disabled={savingDraft || publishing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {savingDraft ? 'Saving Draft...' : 'Save as Draft'}
                </button>
                <button
                  onClick={() => setConfirmPublishOpen(true)}
                  disabled={savingDraft || publishing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Publish & Calculate Points
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmModal
        open={confirmPublishOpen}
        title="Publish Scorecard & Calculate Fantasy Points?"
        message={`Match #${activeMatch?.matchNumber} (${activeMatch?.team1} vs ${activeMatch?.team2}): ${playedCount} players marked Played, ${dnpCount} Did Not Play, ${pendingCount} Pending. Publishing will recalculate all player totals, participant match points, and overall/group rankings.`}
        confirmLabel="Publish & Recalculate"
        loading={publishing}
        onCancel={() => setConfirmPublishOpen(false)}
        onConfirm={handleConfirmPublish}
      />
    </div>
  );
}
