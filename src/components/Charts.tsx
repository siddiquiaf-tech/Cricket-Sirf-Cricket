import React, { useState } from 'react';
import { CricketMatch, LeaderboardEntry, ParticipantMatchPoint } from '../types/fantasy';
import { getEffectiveKnownGroups, resolveParticipantGroups } from '../lib/groupUtils';

interface ChartProps {
  leaderboard: LeaderboardEntry[];
  matches: CricketMatch[];
  participantMatchPoints: ParticipantMatchPoint[];
  tournamentGroups?: string[];
}

export function PerformanceAnalyticsCharts({
  leaderboard,
  matches,
  participantMatchPoints,
  tournamentGroups = [],
}: ChartProps) {
  const [hoverInfo, setHoverInfo] = useState<string | null>(null);

  if (leaderboard.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        Import participants and enter match scorecards to unlock interactive performance charts.
      </div>
    );
  }

  // 1. Points Distribution Histogram
  const scores = leaderboard.map((e) => e.totalPoints);
  const minScore = Math.min(...scores, 0);
  const maxScore = Math.max(...scores, 100);
  const bucketCount = 6;
  const step = Math.max(10, Math.ceil((maxScore - minScore + 1) / bucketCount));
  const buckets = Array.from({ length: bucketCount }, (_, i) => {
    const start = minScore + i * step;
    const end = start + step - 1;
    const count = scores.filter((s) => s >= start && (i === bucketCount - 1 ? s <= Math.max(end, maxScore) : s <= end)).length;
    return { label: `${start}-${end}`, count };
  });
  const maxBucket = Math.max(...buckets.map((b) => b.count), 1);

  // 2. Group-wise Average Points
  const effectiveKnownGroups = getEffectiveKnownGroups(
    tournamentGroups,
    leaderboard.map((e) => e.groupName)
  );
  const groupTotals = new Map<string, { sum: number; count: number }>();
  leaderboard.forEach((e) => {
    const resolved = resolveParticipantGroups(e.groupName, effectiveKnownGroups);
    const groupsForEntry = resolved.length > 0 ? resolved : ['Unassigned'];
    groupsForEntry.forEach((g) => {
      const cur = groupTotals.get(g) || { sum: 0, count: 0 };
      cur.sum += e.totalPoints;
      cur.count += 1;
      groupTotals.set(g, cur);
    });
  });
  const groupStats = Array.from(groupTotals.entries())
    .map(([group, val]) => ({
      group,
      avg: Math.round((val.sum / val.count) * 10) / 10,
      count: val.count,
    }))
    .sort((a, b) => b.avg - a.avg);
  const maxGroupAvg = Math.max(...groupStats.map((g) => g.avg), 1);

  // 3. Points Earned Match by Match (Avg & Top Score per completed match)
  const completedMatches = matches
    .filter((m) => m.status === 'Completed')
    .sort((a, b) => a.matchNumber - b.matchNumber);

  const matchTrend = completedMatches.map((m) => {
    const rows = participantMatchPoints.filter((p) => p.matchId === m.id);
    const total = rows.reduce((acc, r) => acc + r.totalPoints, 0);
    const avg = rows.length > 0 ? Math.round((total / rows.length) * 10) / 10 : 0;
    const top = rows.length > 0 ? Math.max(...rows.map((r) => r.totalPoints)) : 0;
    return { matchNumber: m.matchNumber, label: `M${m.matchNumber}`, title: `${m.team1} vs ${m.team2}`, avg, top };
  });
  const maxMatchTop = Math.max(...matchTrend.map((m) => m.top), 1);

  // 4. Top-performing Fantasy Teams (Top 8)
  const topTeams = [...leaderboard]
    .sort((a, b) => b.totalPoints - a.totalPoints)
    .slice(0, 8);
  const maxTeamPts = Math.max(...topTeams.map((t) => t.totalPoints), 1);

  // 5. Ranking Movement Throughout Tournament (Top 5 leaders across completed matches)
  const top5 = [...leaderboard].sort((a, b) => a.currentPosition - b.currentPosition).slice(0, 5);
  const lineColors = ['#059669', '#0f172a', '#0284c7', '#d97706', '#7c3aed'];
  const totalTeamsCount = Math.max(leaderboard.length, 2);

  return (
    <div className="space-y-4">
      {hoverInfo && (
        <div className="text-xs font-mono text-slate-600 bg-slate-100 border border-slate-200 rounded-lg px-3 py-1.5">
          {hoverInfo}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: Points Distribution */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-baseline justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Points Distribution Among Participants</h3>
            <span className="text-xs text-slate-500 tabular-nums">{leaderboard.length} teams</span>
          </div>
          <div className="h-48 flex items-end gap-2 pt-4">
            {buckets.map((b) => {
              const pct = Math.round((b.count / maxBucket) * 100);
              return (
                <div
                  key={b.label}
                  onMouseEnter={() => setHoverInfo(`Range ${b.label} pts: ${b.count} participant(s)`)}
                  onMouseLeave={() => setHoverInfo(null)}
                  className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group"
                >
                  <span className="text-xs font-mono tabular-nums text-slate-600">{b.count}</span>
                  <div className="w-full bg-slate-100 rounded-t-md flex items-end h-32 overflow-hidden">
                    <div
                      className="w-full bg-slate-900 group-hover:bg-emerald-600 transition-colors rounded-t-md"
                      style={{ height: `${Math.max(pct, b.count > 0 ? 8 : 0)}%` }}
                    />
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 truncate max-w-full">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Chart 2: Group-wise Average Points */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-baseline justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Group-wise Average Points</h3>
            <span className="text-xs text-slate-500 tabular-nums">{groupStats.length} groups</span>
          </div>
          <div className="space-y-3">
            {groupStats.map((g) => {
              const pct = Math.round((g.avg / maxGroupAvg) * 100);
              return (
                <div
                  key={g.group}
                  onMouseEnter={() => setHoverInfo(`${g.group}: ${g.avg} avg pts across ${g.count} teams`)}
                  onMouseLeave={() => setHoverInfo(null)}
                  className="space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{g.group} ({g.count})</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">{g.avg} pts</span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 rounded-full transition-all"
                      style={{ width: `${Math.max(pct, g.avg > 0 ? 4 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Chart 3: Points Earned Match by Match */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-baseline justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Points Earned Match by Match</h3>
            <span className="text-xs text-slate-500">Top (dark) vs Avg (green)</span>
          </div>
          {matchTrend.length === 0 ? (
            <div className="h-44 flex items-center justify-center text-xs text-slate-400">
              No completed match scorecards yet.
            </div>
          ) : (
            <div className="h-44 flex items-end gap-3 pt-4">
              {matchTrend.map((m) => (
                <div
                  key={m.matchNumber}
                  onMouseEnter={() => setHoverInfo(`Match #${m.matchNumber} (${m.title}): Top ${m.top} pts · Avg ${m.avg} pts`)}
                  onMouseLeave={() => setHoverInfo(null)}
                  className="flex-1 flex flex-col items-center justify-end h-full gap-1"
                >
                  <span className="text-[11px] font-mono tabular-nums text-slate-600">{m.top}</span>
                  <div className="w-full flex items-end justify-center gap-1 h-28">
                    <div
                      className="w-3 sm:w-4 bg-slate-900 rounded-t"
                      style={{ height: `${Math.max(Math.round((m.top / maxMatchTop) * 100), 6)}%` }}
                    />
                    <div
                      className="w-3 sm:w-4 bg-emerald-500 rounded-t"
                      style={{ height: `${Math.max(Math.round((m.avg / maxMatchTop) * 100), 6)}%` }}
                    />
                  </div>
                  <span className="text-xs font-mono text-slate-600">{m.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Chart 4: Top-Performing Fantasy Teams */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-baseline justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">Top-Performing Fantasy Teams</h3>
            <span className="text-xs text-slate-500">Top {topTeams.length}</span>
          </div>
          <div className="space-y-2.5">
            {topTeams.map((t, idx) => {
              const pct = Math.round((t.totalPoints / maxTeamPts) * 100);
              return (
                <div key={t.id} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <div className="col-span-5 truncate font-medium text-slate-800">
                    <span className="font-mono text-slate-400 mr-1.5">#{t.currentPosition}</span>
                    {t.teamName}
                  </div>
                  <div className="col-span-5 h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${idx === 0 ? 'bg-emerald-600' : 'bg-slate-800'}`}
                      style={{ width: `${Math.max(pct, t.totalPoints > 0 ? 5 : 0)}%` }}
                    />
                  </div>
                  <div className="col-span-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {t.totalPoints}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Chart 5: Ranking Movement Throughout Tournament */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Ranking Movement Throughout Tournament</h3>
            <p className="text-xs text-slate-500">Position progression of current top 5 teams across completed matches (Rank #1 at top)</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {top5.map((t, idx) => (
              <div key={t.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                <span className="w-3 h-1 rounded-full inline-block" style={{ backgroundColor: lineColors[idx % lineColors.length] }} />
                <span className="truncate max-w-[120px]">{t.teamName}</span>
              </div>
            ))}
          </div>
        </div>

        {completedMatches.length < 2 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Complete at least 2 matches to visualize rank progression lines.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <svg viewBox="0 0 720 200" className="w-full h-48 min-w-[480px]">
              {/* Grid lines */}
              {[1, Math.ceil(totalTeamsCount / 2), totalTeamsCount].map((rankVal) => {
                const y = 20 + ((rankVal - 1) / Math.max(totalTeamsCount - 1, 1)) * 150;
                return (
                  <g key={rankVal}>
                    <line x1="40" y1={y} x2="690" y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
                    <text x="12" y={y + 4} fontSize="10" fill="#64748b" fontFamily="monospace">
                      #{rankVal}
                    </text>
                  </g>
                );
              })}

              {completedMatches.map((m, i) => {
                const x =
                  completedMatches.length === 1
                    ? 365
                    : 60 + (i / (completedMatches.length - 1)) * 610;
                return (
                  <text key={m.id} x={x} y="192" textAnchor="middle" fontSize="10" fill="#64748b" fontFamily="monospace">
                    M{m.matchNumber}
                  </text>
                );
              })}

              {top5.map((team, idx) => {
                const color = lineColors[idx % lineColors.length];
                const pts = completedMatches.map((m, i) => {
                  const histItem = team.matchPointsHistory?.find((h) => h.matchId === m.id);
                  const rank = histItem ? histItem.rankAfterMatch : team.currentPosition;
                  const x =
                    completedMatches.length === 1
                      ? 365
                      : 60 + (i / (completedMatches.length - 1)) * 610;
                  const y = 20 + ((rank - 1) / Math.max(totalTeamsCount - 1, 1)) * 150;
                  return { x, y, rank, matchNumber: m.matchNumber };
                });

                const pathD = pts
                  .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                  .join(' ');

                return (
                  <g key={team.id}>
                    <path d={pathD} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                    {pts.map((p) => (
                      <circle
                        key={`${team.id}_${p.matchNumber}`}
                        cx={p.x}
                        cy={p.y}
                        r="4"
                        fill="#ffffff"
                        stroke={color}
                        strokeWidth="2.5"
                      >
                        <title>{`${team.teamName} — Match #${p.matchNumber}: Rank #${p.rank}`}</title>
                      </circle>
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
