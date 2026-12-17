import React, { useEffect, useMemo, useState } from 'react';
import { Award, RefreshCw, RotateCcw, Save } from 'lucide-react';
import { Player, ScoringRules, Tournament, TournamentFormat } from '../types/fantasy';
import {
  fetchScoringRuleConfig,
  recalculateAllMatchesWithCurrentRules,
  recalculateTournamentStandings,
  saveScoringRuleConfig,
  updateTournament,
} from '../lib/firestoreService';
import { getDefaultScoringRules } from '../lib/scoringEngine';
import { EmptyState } from './UiPrimitives';

interface ScoringRulesConfigProps {
  tournament: Tournament | null;
  players?: Player[];
  onRefresh: () => Promise<void>;
  onTournamentUpdated?: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ScoringRulesConfig({
  tournament,
  players = [],
  onRefresh,
  onTournamentUpdated,
  onToast,
}: ScoringRulesConfigProps) {
  const [format, setFormat] = useState<TournamentFormat>(tournament?.format || 'T20');
  const [rules, setRules] = useState<ScoringRules>(getDefaultScoringRules(tournament?.format || 'T20'));
  const [mosPlayerId, setMosPlayerId] = useState<string>(tournament?.manOfSeriesPlayerId || '');
  const [finalWinningTeam, setFinalWinningTeam] = useState<string>(tournament?.finalWinningTeam || '');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  useEffect(() => {
    if (tournament) {
      setFormat(tournament.format);
      setMosPlayerId(tournament.manOfSeriesPlayerId || '');
      setFinalWinningTeam(tournament.finalWinningTeam || '');
    } else {
      setMosPlayerId('');
      setFinalWinningTeam('');
    }
  }, [tournament?.id, tournament?.manOfSeriesPlayerId, tournament?.finalWinningTeam]);

  useEffect(() => {
    if (!tournament) return;
    let cancelled = false;
    setLoading(true);
    fetchScoringRuleConfig(tournament.id, format)
      .then((cfg) => {
        if (!cancelled) setRules(cfg.rules);
      })
      .catch((err) => onToast('error', err instanceof Error ? err.message : 'Failed to load rules'))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tournament?.id, format]);

  const teamOptions = useMemo(() => {
    const seen = new Map<string, string>();
    const addTeam = (raw: string | undefined) => {
      const t = (raw || '').trim();
      if (!t) return;
      const key = t.toLowerCase();
      if (!seen.has(key)) seen.set(key, t);
    };
    (tournament?.teams || []).forEach(addTeam);
    players.forEach((p) => addTeam(p.country));
    addTeam(finalWinningTeam);
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [tournament?.teams, players, finalWinningTeam]);

  const updateField = (key: keyof ScoringRules, value: number | boolean) => {
    setRules((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async (recalculateAfter: boolean) => {
    if (!tournament) return;
    setSaving(true);
    if (recalculateAfter) setRecalculating(true);
    try {
      await saveScoringRuleConfig(tournament.id, format, rules);

      const prevMos = (tournament.manOfSeriesPlayerId || '').trim();
      const prevFinalWinner = (tournament.finalWinningTeam || '').trim();
      const nextMos = mosPlayerId.trim();
      const nextFinalWinner = finalWinningTeam.trim();
      const outcomesChanged = nextMos !== prevMos || nextFinalWinner !== prevFinalWinner;

      let effectiveTournament = tournament;
      if (outcomesChanged) {
        const mosPlayerName = nextMos
          ? players.find((p) => p.playerId === nextMos)?.name || tournament.manOfSeriesPlayerName || ''
          : '';
        await updateTournament(
          tournament.id,
          {
            manOfSeriesPlayerId: nextMos,
            manOfSeriesPlayerName: mosPlayerName,
            finalWinningTeam: nextFinalWinner,
          },
          tournament
        );
        effectiveTournament = {
          ...tournament,
          manOfSeriesPlayerId: nextMos,
          manOfSeriesPlayerName: mosPlayerName,
          finalWinningTeam: nextFinalWinner,
        };
      }

      if (recalculateAfter) {
        await recalculateAllMatchesWithCurrentRules(effectiveTournament);
        if (outcomesChanged) {
          await onTournamentUpdated?.();
        }
        await onRefresh();
        onToast('success', `Saved ${format} rules, tournament awards, and recalculated all points & standings.`);
      } else if (outcomesChanged) {
        await recalculateTournamentStandings(
          tournament.id,
          'Updated Man of the Series / Final Winning Team outcomes'
        );
        await onTournamentUpdated?.();
        await onRefresh();
        onToast('success', `Saved ${format} rules and recalculated tournament award points.`);
      } else {
        onToast('success', `Saved ${format} scoring rules.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save scoring rules');
    } finally {
      setSaving(false);
      setRecalculating(false);
    }
  };

  if (!tournament) {
    return (
      <EmptyState
        title="Select a Tournament"
        description="Select a tournament to configure format-specific fantasy scoring rules."
      />
    );
  }

  const NumField = ({ label, field }: { label: string; field: keyof ScoringRules }) => (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-0">
      <label className="text-xs font-medium text-slate-700">{label}</label>
      <input
        type="number"
        step="0.5"
        value={Number(rules[field] ?? 0)}
        onChange={(e) => updateField(field, Number(e.target.value))}
        className="w-24 px-2.5 py-1 text-sm text-right font-mono tabular-nums border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
      />
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Fantasy Scoring Engine Rules</h1>
          <p className="text-sm text-slate-500">
            {tournament.name} · Configure point multipliers, Man of the Match (MOM), Man of the Series (MOS), and Final Winning Team bonuses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {(['T20', 'ODI', 'Test', 'Other'] as TournamentFormat[]).map((fmt) => (
              <button
                key={fmt}
                onClick={() => setFormat(fmt)}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  format === fmt ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>

          <button
            onClick={() => setRules(getDefaultScoringRules(format))}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset {format} Defaults
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-400">
          Loading scoring rules...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Batting Rules */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
            <h2 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-200">
              Batting Points & Strike Rate ({format})
            </h2>
            <NumField label="Points per Run" field="runPoints" />
            <NumField label="Boundary Bonus (per Four)" field="fourBonus" />
            <NumField label="Six Bonus (per Six)" field="sixBonus" />
            <NumField label="30-Run Bonus" field="thirtyRunBonus" />
            <NumField label="Half-Century Bonus (50+)" field="halfCenturyBonus" />
            <NumField label="Century Bonus (100+)" field="centuryBonus" />
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <label className="text-xs font-medium text-slate-700">Stack Milestone Bonuses (30+50+100)</label>
              <input
                type="checkbox"
                checked={rules.stackMilestoneBonuses}
                onChange={(e) => updateField('stackMilestoneBonuses', e.target.checked)}
              />
            </div>
            <NumField label="Duck Penalty (0 runs, faced balls)" field="duckPenalty" />
            <NumField label="Min Balls for Strike Rate Rule (0 = off)" field="minBallsForStrikeRate" />
            <NumField label="Strike Rate > 170 Bonus" field="srAbove170Bonus" />
            <NumField label="Strike Rate 150–170 Bonus" field="sr150To170Bonus" />
            <NumField label="Strike Rate 130–150 Bonus" field="sr130To150Bonus" />
            <NumField label="Strike Rate < 70 Penalty" field="srBelow70Penalty" />
            <NumField label="Strike Rate < 60 Penalty" field="srBelow60Penalty" />
            <NumField label="Strike Rate < 50 Penalty" field="srBelow50Penalty" />
          </div>

          {/* Bowling, Fielding & Match/Tournament Rules */}
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h2 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-200">
                Bowling Points & Economy Rate ({format})
              </h2>
              <NumField label="Points per Wicket" field="wicketPoints" />
              <NumField label="Maiden Over Bonus" field="maidenOverBonus" />
              <NumField label="3-Wicket Haul Bonus" field="threeWicketBonus" />
              <NumField label="4-Wicket Haul Bonus" field="fourWicketBonus" />
              <NumField label="5-Wicket Haul Bonus" field="fiveWicketBonus" />
              <NumField label="Min Overs for Economy Rule (0 = off)" field="minOversForEconomy" />
              <NumField label="Economy < 5.00 Bonus" field="econBelow5Bonus" />
              <NumField label="Economy 5.00–5.99 Bonus" field="econ5To6Bonus" />
              <NumField label="Economy 6.00–7.00 Bonus" field="econ6To7Bonus" />
              <NumField label="Economy 10.00–10.99 Penalty" field="econ10To11Penalty" />
              <NumField label="Economy 11.00–12.00 Penalty" field="econ11To12Penalty" />
              <NumField label="Economy > 12.00 Penalty" field="econAbove12Penalty" />
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <h2 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-200">
                Fielding, Match & Tournament Awards
              </h2>
              <NumField label="Playing XI Appearance Bonus" field="playingXIBonus" />
              <NumField label="Catch Points" field="catchPoints" />
              <NumField label="3+ Catches Bonus" field="threeCatchBonus" />
              <NumField label="Run Out Points" field="runOutPoints" />
              <NumField label="Stumping Points" field="stumpingPoints" />
              <NumField label="Man of the Match (MOM) Bonus" field="playerOfMatchBonus" />
              <NumField label="Winning Team Player Bonus (Per Match)" field="winningTeamBonus" />
              <NumField label="Man of the Series (MOS) Bonus" field="manOfSeriesBonus" />
              <NumField label="Final Winning Team Prediction Bonus" field="finalWinningTeamBonus" />
            </div>

            <div className="bg-white border border-emerald-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                <Award className="w-4 h-4 text-emerald-700" />
                <h2 className="text-sm font-bold text-slate-900">
                  Tournament Outcomes (MOS & Final Winning Team)
                </h2>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Man of the Series (MOS) Player
                  </label>
                  <select
                    value={mosPlayerId}
                    onChange={(e) => setMosPlayerId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    <option value="">-- Not Decided Yet --</option>
                    {players.map((p) => (
                      <option key={p.id} value={p.playerId}>
                        #{p.playerId} {p.name} ({p.country})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Adds MOS Bonus ({Number(rules.manOfSeriesBonus ?? 0)} pts) to this player and every participant holding them.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Final Winning Team
                  </label>
                  <select
                    value={finalWinningTeam}
                    onChange={(e) => setFinalWinningTeam(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    <option value="">-- Not Decided Yet --</option>
                    {teamOptions.map((team) => (
                      <option key={team} value={team}>
                        {team}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Adds Final Winning Team Bonus ({Number(rules.finalWinningTeamBonus ?? 0)} pts) to participants whose Winner Prediction matches.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-end gap-3">
        <button
          onClick={() => handleSave(false)}
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          Save {format} Rules
        </button>
        <button
          onClick={() => handleSave(true)}
          disabled={saving || recalculating}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${recalculating ? 'animate-spin' : ''}`} />
          {recalculating ? 'Recalculating All Matches...' : 'Save & Recalculate Completed Matches'}
        </button>
      </div>
    </div>
  );
}
