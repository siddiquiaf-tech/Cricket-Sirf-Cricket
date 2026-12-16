import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Save } from 'lucide-react';
import { ScoringRules, Tournament, TournamentFormat } from '../types/fantasy';
import {
  fetchScoringRuleConfig,
  recalculateAllMatchesWithCurrentRules,
  saveScoringRuleConfig,
} from '../lib/firestoreService';
import { getDefaultScoringRules } from '../lib/scoringEngine';
import { EmptyState } from './UiPrimitives';

interface ScoringRulesConfigProps {
  tournament: Tournament | null;
  onRefresh: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ScoringRulesConfig({ tournament, onRefresh, onToast }: ScoringRulesConfigProps) {
  const [format, setFormat] = useState<TournamentFormat>(tournament?.format || 'T20');
  const [rules, setRules] = useState<ScoringRules>(getDefaultScoringRules(tournament?.format || 'T20'));
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  useEffect(() => {
    if (tournament) {
      setFormat(tournament.format);
    }
  }, [tournament?.id]);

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

  const updateField = (key: keyof ScoringRules, value: number | boolean) => {
    setRules((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async (recalculateAfter: boolean) => {
    if (!tournament) return;
    setSaving(true);
    if (recalculateAfter) setRecalculating(true);
    try {
      await saveScoringRuleConfig(tournament.id, format, rules);
      if (recalculateAfter) {
        await recalculateAllMatchesWithCurrentRules(tournament);
        await onRefresh();
        onToast('success', `Saved ${format} rules and recalculated all completed matches.`);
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
        value={Number(rules[field])}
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
            {tournament.name} · Configure custom point multipliers, milestones, economy, and strike rate thresholds.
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

          {/* Bowling, Fielding & Match Rules */}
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
                Fielding & Match Bonuses
              </h2>
              <NumField label="Playing XI Appearance Bonus" field="playingXIBonus" />
              <NumField label="Catch Points" field="catchPoints" />
              <NumField label="3+ Catches Bonus" field="threeCatchBonus" />
              <NumField label="Run Out Points" field="runOutPoints" />
              <NumField label="Stumping Points" field="stumpingPoints" />
              <NumField label="Player of the Match Bonus" field="playerOfMatchBonus" />
              <NumField label="Winning Team Player Bonus" field="winningTeamBonus" />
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
