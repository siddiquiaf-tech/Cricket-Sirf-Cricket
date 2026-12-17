import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, TrendingDown, TrendingUp, X } from 'lucide-react';
import {
  CricketMatch,
  LeaderboardEntry,
  ParticipantMatchPoint,
  Player,
} from '../types/fantasy';

interface ParticipantProfileModalProps {
  participantId: string | null;
  leaderboard: LeaderboardEntry[];
  players: Player[];
  matches: CricketMatch[];
  participantMatchPoints: ParticipantMatchPoint[];
  onClose: () => void;
}

export function ParticipantProfileModal({
  participantId,
  leaderboard,
  players,
  matches,
  participantMatchPoints,
  onClose,
}: ParticipantProfileModalProps) {
  const [activeTab, setActiveTab] = useState<'profile' | 'compare'>('profile');
  const [selectedMatchFilter, setSelectedMatchFilter] = useState<string>('ALL');
  const [compareTargetId, setCompareTargetId] = useState<string>('');

  const entry = useMemo(
    () => leaderboard.find((l) => l.participantId === participantId) || null,
    [leaderboard, participantId]
  );

  const playerMap = useMemo(() => new Map(players.map((p) => [p.playerId, p])), [players]);
  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  const myMatchPoints = useMemo(() => {
    if (!entry) return [];
    return participantMatchPoints
      .filter((p) => p.participantId === entry.participantId)
      .sort((a, b) => a.matchNumber - b.matchNumber);
  }, [participantMatchPoints, entry]);

  // Aggregate player-wise total contribution across tournament for this participant
  const playerContributionList = useMemo(() => {
    if (!entry) return [];
    const totals = new Map<
      string,
      { playerId: string; name: string; country: string; role: string; runs: number; wickets: number; fielding: number; bonus: number; totalPoints: number }
    >();

    entry.selectedPlayerIds.forEach((pid) => {
      const pl = playerMap.get(pid);
      totals.set(pid, {
        playerId: pid,
        name: pl?.name || `Player #${pid}`,
        country: pl?.country || '—',
        role: pl?.role || '—',
        runs: 0,
        wickets: 0,
        fielding: 0,
        bonus: 0,
        totalPoints: 0,
      });
    });

    const sourceRows =
      selectedMatchFilter === 'ALL'
        ? myMatchPoints
        : myMatchPoints.filter((m) => m.matchId === selectedMatchFilter);

    sourceRows.forEach((pmp) => {
      pmp.playerBreakdown.forEach((pb) => {
        const cur = totals.get(pb.playerId) || {
          playerId: pb.playerId,
          name: pb.playerName,
          country: pb.country,
          role: pb.role,
          runs: 0,
          wickets: 0,
          fielding: 0,
          bonus: 0,
          totalPoints: 0,
        };
        cur.runs += pb.runs;
        cur.wickets += pb.wickets;
        cur.fielding += pb.fielding;
        cur.bonus += pb.bonus;
        cur.totalPoints += pb.totalPoints;
        totals.set(pb.playerId, cur);
      });
    });

    return Array.from(totals.values()).sort((a, b) => b.totalPoints - a.totalPoints);
  }, [entry, playerMap, myMatchPoints, selectedMatchFilter]);

  const topContributor = playerContributionList[0] || null;
  const leastContributor =
    playerContributionList.length > 0
      ? playerContributionList[playerContributionList.length - 1]
      : null;

  const compareEntry = useMemo(() => {
    if (!entry) return null;
    if (compareTargetId) {
      return leaderboard.find((l) => l.participantId === compareTargetId) || null;
    }
    return leaderboard.find((l) => l.participantId !== entry.participantId) || null;
  }, [leaderboard, entry, compareTargetId]);

  if (!participantId || !entry) return null;

  const history = entry.matchPointsHistory || [];
  const maxRank = Math.max(leaderboard.length, 2);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-start justify-between gap-4">
          <div>
            <div className="text-xs text-emerald-400 font-medium">
              {entry.groupName} · Winner Pick: {entry.winnerPrediction || '—'} · SN #{entry.sn}
            </div>
            <h2 className="text-xl font-bold mt-0.5">{entry.teamName}</h2>
            <div className="text-xs text-slate-300">{entry.participantName}</div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-800 rounded-lg text-xs">
              <button
                onClick={() => setActiveTab('profile')}
                className={`px-3 py-1 rounded font-medium transition-colors ${
                  activeTab === 'profile' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Team Profile
              </button>
              <button
                onClick={() => setActiveTab('compare')}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded font-medium transition-colors ${
                  activeTab === 'compare' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Compare Teams
              </button>
            </div>
            <button onClick={onClose} className="text-slate-400 hover:text-white p-1" aria-label="Close modal">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {activeTab === 'profile' ? (
            <>
              {/* Key Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">Overall Position</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    #{entry.currentPosition}
                  </div>
                  <div className="text-xs text-slate-500">Prev: #{entry.previousPosition}</div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">Group Position</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    #{entry.groupPosition}
                  </div>
                  <div className="text-xs text-slate-500">{entry.groupName || 'Unassigned'}</div>
                </div>
                <div className="bg-slate-900 text-white rounded-lg p-3">
                  <div className="text-xs text-slate-300">Total Fantasy Points</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
                    {entry.totalPoints}
                  </div>
                  <div className="text-xs text-slate-300">Latest match: +{entry.latestMatchPoints}</div>
                  {(entry.tournamentBonusPoints || 0) !== 0 && (
                    <div className="text-[11px] text-emerald-300 font-medium mt-0.5">
                      {(entry.tournamentBonusPoints || 0) > 0 ? `+${entry.tournamentBonusPoints}` : entry.tournamentBonusPoints} tournament bonus (MOS / Final Winner)
                    </div>
                  )}
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-xs text-slate-500">Matches Completed</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {entry.matchesPlayed}
                  </div>
                  <div className="text-xs text-slate-500">{entry.selectedPlayerIds.length} squad players</div>
                </div>
              </div>

              {/* Highest & Least Contributors */}
              {topContributor && leastContributor && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="border border-emerald-200 bg-emerald-50/50 rounded-lg p-3.5 flex items-center justify-between">
                    <div>
                      <div className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                        <TrendingUp className="w-3.5 h-3.5" />
                        Top Contributing Player
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">
                        {topContributor.name} (#{topContributor.playerId})
                      </div>
                      <div className="text-xs text-slate-500">{topContributor.country} · {topContributor.role}</div>
                    </div>
                    <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                      {topContributor.totalPoints} pts
                    </div>
                  </div>
                  <div className="border border-slate-200 bg-slate-50 rounded-lg p-3.5 flex items-center justify-between">
                    <div>
                      <div className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600">
                        <TrendingDown className="w-3.5 h-3.5" />
                        Lowest Contributing Player
                      </div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">
                        {leastContributor.name} (#{leastContributor.playerId})
                      </div>
                      <div className="text-xs text-slate-500">{leastContributor.country} · {leastContributor.role}</div>
                    </div>
                    <div className="text-xl font-bold font-mono tabular-nums text-slate-700">
                      {leastContributor.totalPoints} pts
                    </div>
                  </div>
                </div>
              )}

              {/* Match-wise Performance Strip + Ranking Progression */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-xl p-4">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Match-wise Points Earned</h3>
                  {myMatchPoints.length === 0 ? (
                    <div className="text-xs text-slate-400 py-6 text-center">No completed matches yet.</div>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {myMatchPoints.map((pmp) => {
                        const m = matchMap.get(pmp.matchId);
                        return (
                          <div
                            key={pmp.id}
                            className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0"
                          >
                            <div>
                              <span className="font-mono font-bold text-slate-800 mr-2">M{pmp.matchNumber}</span>
                              <span className="text-slate-700">
                                {m ? `${m.team1} vs ${m.team2}` : 'Match'}
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="text-slate-500 font-mono">Rank #{pmp.rankAfterMatch}</span>
                              <span className="font-mono tabular-nums font-bold text-emerald-700">
                                +{pmp.totalPoints} pts
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="border border-slate-200 rounded-xl p-4">
                  <h3 className="text-sm font-bold text-slate-900 mb-3">Ranking Progression</h3>
                  {history.length < 2 ? (
                    <div className="text-xs text-slate-400 py-6 text-center">
                      Complete at least 2 matches to plot ranking movement.
                    </div>
                  ) : (
                    <svg viewBox="0 0 360 120" className="w-full h-32">
                      {[1, maxRank].map((r) => {
                        const y = 16 + ((r - 1) / Math.max(maxRank - 1, 1)) * 84;
                        return (
                          <g key={r}>
                            <line x1="28" y1={y} x2="345" y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
                            <text x="4" y={y + 3} fontSize="9" fill="#64748b" fontFamily="monospace">
                              #{r}
                            </text>
                          </g>
                        );
                      })}
                      <path
                        d={history
                          .map((h, i) => {
                            const x = 40 + (i / (history.length - 1)) * 295;
                            const y = 16 + ((h.rankAfterMatch - 1) / Math.max(maxRank - 1, 1)) * 84;
                            return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
                          })
                          .join(' ')}
                        fill="none"
                        stroke="#059669"
                        strokeWidth="2.5"
                      />
                      {history.map((h, i) => {
                        const x = 40 + (i / (history.length - 1)) * 295;
                        const y = 16 + ((h.rankAfterMatch - 1) / Math.max(maxRank - 1, 1)) * 84;
                        return (
                          <g key={h.matchId}>
                            <circle cx={x} cy={y} r="3.5" fill="#fff" stroke="#059669" strokeWidth="2" />
                            <text x={x} y="114" textAnchor="middle" fontSize="9" fill="#64748b" fontFamily="monospace">
                              M{h.matchNumber}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  )}
                </div>
              </div>

              {/* Selected 15 Players Breakdown Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Selected 15 Players Contribution Breakdown
                  </h3>
                  <select
                    value={selectedMatchFilter}
                    onChange={(e) => setSelectedMatchFilter(e.target.value)}
                    className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    <option value="ALL">All Completed Matches (Cumulative)</option>
                    {myMatchPoints.map((m) => (
                      <option key={m.matchId} value={m.matchId}>
                        Match #{m.matchNumber} Only ({m.totalPoints} pts)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-b border-slate-200 text-left text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3">Player Name</th>
                        <th className="py-2.5 px-3">Player ID</th>
                        <th className="py-2.5 px-3">Country · Role</th>
                        <th className="py-2.5 px-3 text-right">Match Runs</th>
                        <th className="py-2.5 px-3 text-right">Wickets</th>
                        <th className="py-2.5 px-3 text-right">Fielding Pts</th>
                        <th className="py-2.5 px-3 text-right">Bonus Pts</th>
                        <th className="py-2.5 px-3 text-right">Total Points</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {playerContributionList.map((row) => (
                        <tr key={row.playerId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-medium text-slate-900">{row.name}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{row.playerId}</td>
                          <td className="py-2 px-3 text-slate-500">{row.country} · {row.role}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{row.runs}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{row.wickets}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{row.fielding}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{row.bonus}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            {row.totalPoints}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            /* Compare Any Two Fantasy Teams */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div>
                  <div className="text-xs text-slate-500">Team A</div>
                  <div className="text-sm font-bold text-slate-900">
                    {entry.teamName} ({entry.participantName}) — {entry.totalPoints} pts
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Compare against:</span>
                  <select
                    value={compareEntry?.participantId || ''}
                    onChange={(e) => setCompareTargetId(e.target.value)}
                    className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {leaderboard
                      .filter((l) => l.participantId !== entry.participantId)
                      .map((l) => (
                        <option key={l.participantId} value={l.participantId}>
                          #{l.currentPosition} {l.teamName} ({l.participantName}) · {l.totalPoints} pts
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {compareEntry ? (
                (() => {
                  const setA = new Set(entry.selectedPlayerIds);
                  const setB = new Set(compareEntry.selectedPlayerIds);
                  const shared = entry.selectedPlayerIds.filter((id) => setB.has(id));
                  const onlyA = entry.selectedPlayerIds.filter((id) => !setB.has(id));
                  const onlyB = compareEntry.selectedPlayerIds.filter((id) => !setA.has(id));
                  const diff = entry.totalPoints - compareEntry.totalPoints;

                  return (
                    <div className="space-y-4">
                      <div className="grid grid-cols-3 gap-3 text-center">
                        <div className="border border-slate-200 rounded-lg p-3">
                          <div className="text-xs text-slate-500">Points Differential</div>
                          <div className={`text-xl font-bold font-mono tabular-nums ${diff >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                            {diff >= 0 ? `+${diff}` : diff} pts
                          </div>
                        </div>
                        <div className="border border-slate-200 rounded-lg p-3">
                          <div className="text-xs text-slate-500">Shared Players</div>
                          <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                            {shared.length} / 15
                          </div>
                        </div>
                        <div className="border border-slate-200 rounded-lg p-3">
                          <div className="text-xs text-slate-500">Differential Picks</div>
                          <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                            {onlyA.length} each
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="border border-slate-200 rounded-xl p-4">
                          <h4 className="text-xs font-bold text-slate-900 mb-2">
                            Only in {entry.teamName} ({onlyA.length})
                          </h4>
                          <ul className="space-y-1.5 text-xs">
                            {onlyA.map((id) => {
                              const p = playerMap.get(id);
                              return (
                                <li key={id} className="flex justify-between py-1 border-b border-slate-100 last:border-0">
                                  <span>#{id} {p?.name || 'Unknown'}</span>
                                  <span className="font-mono font-semibold">{p?.totalPoints ?? 0}</span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>

                        <div className="border border-emerald-200 bg-emerald-50/30 rounded-xl p-4">
                          <h4 className="text-xs font-bold text-emerald-900 mb-2">
                            Shared Players ({shared.length})
                          </h4>
                          <ul className="space-y-1.5 text-xs">
                            {shared.map((id) => {
                              const p = playerMap.get(id);
                              return (
                                <li key={id} className="flex justify-between py-1 border-b border-emerald-100 last:border-0">
                                  <span>#{id} {p?.name || 'Unknown'}</span>
                                  <span className="font-mono font-semibold">{p?.totalPoints ?? 0}</span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>

                        <div className="border border-slate-200 rounded-xl p-4">
                          <h4 className="text-xs font-bold text-slate-900 mb-2">
                            Only in {compareEntry.teamName} ({onlyB.length})
                          </h4>
                          <ul className="space-y-1.5 text-xs">
                            {onlyB.map((id) => {
                              const p = playerMap.get(id);
                              return (
                                <li key={id} className="flex justify-between py-1 border-b border-slate-100 last:border-0">
                                  <span>#{id} {p?.name || 'Unknown'}</span>
                                  <span className="font-mono font-semibold">{p?.totalPoints ?? 0}</span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="text-sm text-slate-400 text-center py-8">
                  Import at least 2 participants to compare fantasy teams.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
