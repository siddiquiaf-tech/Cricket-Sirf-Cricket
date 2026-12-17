import React, { useState } from 'react';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { Tournament, TournamentFormat, TournamentStatus } from '../types/fantasy';
import { ConfirmModal } from './UiPrimitives';

interface TournamentManagerProps {
  tournaments: Tournament[];
  activeTournamentId: string | null;
  onSelectTournament: (id: string) => void;
  onCreateTournament: (data: Omit<Tournament, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onUpdateTournament: (id: string, updates: Partial<Tournament>, existing: Tournament) => Promise<void>;
  onDeleteTournament: (id: string) => Promise<void>;
  onNavigateTab: (tab: string) => void;
  onLoadSampleWorkflow: () => Promise<void>;
  seedingSample: boolean;
}

export function TournamentManager({
  tournaments,
  activeTournamentId,
  onSelectTournament,
  onCreateTournament,
  onUpdateTournament,
  onDeleteTournament,
  onNavigateTab,
  onLoadSampleWorkflow,
  seedingSample,
}: TournamentManagerProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingTournament, setEditingTournament] = useState<Tournament | null>(null);
  const [name, setName] = useState('');
  const [year, setYear] = useState(2026);
  const [format, setFormat] = useState<TournamentFormat>('T20');
  const [teamsInput, setTeamsInput] = useState('India, Australia, England, Pakistan, South Africa, New Zealand');
  const [groupsInput, setGroupsInput] = useState('');
  const [startDate, setStartDate] = useState('2026-04-01');
  const [endDate, setEndDate] = useState('2026-04-30');
  const [status, setStatus] = useState<TournamentStatus>('Active');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Tournament | null>(null);

  const openNew = () => {
    setEditingTournament(null);
    setName('');
    setYear(2026);
    setFormat('T20');
    setTeamsInput('India, Australia, England, Pakistan, South Africa, New Zealand');
    setGroupsInput('');
    setStartDate('2026-04-01');
    setEndDate('2026-04-30');
    setStatus('Active');
    setShowForm(true);
  };

  const openEdit = (t: Tournament) => {
    setEditingTournament(t);
    setName(t.name);
    setYear(t.year);
    setFormat(t.format);
    setTeamsInput(t.teams.join(', '));
    setGroupsInput(t.groups.join(', '));
    setStartDate(t.startDate);
    setEndDate(t.endDate);
    setStatus(t.status);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const teams = teamsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const groups = groupsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (editingTournament) {
        await onUpdateTournament(
          editingTournament.id,
          { name, year, format, teams, groups, startDate, endDate, status },
          editingTournament
        );
      } else {
        await onCreateTournament({ name, year, format, teams, groups, startDate, endDate, status });
      }
      setShowForm(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tournament Management</h1>
          <p className="text-sm text-slate-500">
            Manage independent tournaments, participating countries, groups, and lifecycle states.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={onLoadSampleWorkflow}
            disabled={seedingSample}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {seedingSample ? 'Loading Sample Data...' : 'Load Sample Tournament Workflow'}
          </button>
          <button
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            New Tournament
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              {editingTournament ? `Edit ${editingTournament.name}` : 'Create New Tournament'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Tournament Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. ICC World T20 Fantasy League"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Year</label>
              <input
                type="number"
                required
                min={1990}
                max={2100}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Format</label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as TournamentFormat)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="T20">T20</option>
                <option value="ODI">ODI</option>
                <option value="Test">Test</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as TournamentStatus)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="Active">Active</option>
                <option value="Upcoming">Upcoming</option>
                <option value="Closed">Closed</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Participating Countries / Teams (comma-separated)
              </label>
              <input
                type="text"
                value={teamsInput}
                onChange={(e) => setTeamsInput(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Participant Groups (comma-separated)
              </label>
              <input
                type="text"
                value={groupsInput}
                onChange={(e) => setGroupsInput(e.target.value)}
                placeholder="Optional (auto-picked from database participants)"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingTournament ? 'Save Changes' : 'Create Tournament'}
            </button>
          </div>
        </form>
      )}

      {/* Tournaments Grid */}
      {tournaments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No tournaments created yet. Click <strong>New Tournament</strong> or <strong>Load Sample Tournament Workflow</strong> above to begin.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {tournaments.map((t) => {
            const isSelected = t.id === activeTournamentId;
            return (
              <div
                key={t.id}
                className={`bg-white rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isSelected ? 'border-emerald-600 ring-1 ring-emerald-600/20' : 'border-slate-200'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-500 mb-0.5">
                        {t.year} · {t.format} · {t.status}
                      </div>
                      <h3 className="text-lg font-bold text-slate-900">{t.name}</h3>
                    </div>
                    {isSelected ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                        <CheckCircle2 className="w-4 h-4" />
                        Selected
                      </span>
                    ) : (
                      <button
                        onClick={() => onSelectTournament(t.id)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                      >
                        Switch to Tournament
                      </button>
                    )}
                  </div>

                  <div className="text-xs text-slate-600">
                    Schedule: {t.startDate || 'TBD'} to {t.endDate || 'TBD'}
                  </div>
                  <div className="text-xs text-slate-600">
                    Teams ({t.teams.length}): {t.teams.join(', ') || 'None'}
                  </div>
                  <div className="text-xs text-slate-600">
                    Groups ({t.groups.length}): {t.groups.join(', ') || 'None'}
                  </div>
                  {(t.manOfSeriesPlayerName || t.manOfSeriesPlayerId || t.finalWinningTeam) && (
                    <div className="text-xs text-emerald-700 font-medium">
                      {t.manOfSeriesPlayerName || t.manOfSeriesPlayerId
                        ? `MOS: ${t.manOfSeriesPlayerName || `#${t.manOfSeriesPlayerId}`}`
                        : ''}
                      {(t.manOfSeriesPlayerName || t.manOfSeriesPlayerId) && t.finalWinningTeam ? ' · ' : ''}
                      {t.finalWinningTeam ? `Final Winner: ${t.finalWinningTeam}` : ''}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => {
                        onSelectTournament(t.id);
                        onNavigateTab('players');
                      }}
                      className="text-xs font-medium text-slate-700 hover:text-slate-900 underline"
                    >
                      Players
                    </button>
                    <button
                      onClick={() => {
                        onSelectTournament(t.id);
                        onNavigateTab('participants');
                      }}
                      className="text-xs font-medium text-slate-700 hover:text-slate-900 underline"
                    >
                      Participants
                    </button>
                    <button
                      onClick={() => {
                        onSelectTournament(t.id);
                        onNavigateTab('scoring');
                      }}
                      className="text-xs font-medium text-slate-700 hover:text-slate-900 underline"
                    >
                      Scoring Rules
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openEdit(t)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() =>
                        onUpdateTournament(
                          t.id,
                          { status: t.status === 'Closed' ? 'Active' : 'Closed' },
                          t
                        )
                      }
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                    >
                      {t.status === 'Closed' ? 'Reopen' : 'Close'}
                    </button>
                    <button
                      onClick={() => setDeleteTarget(t)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                      aria-label={`Delete ${t.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Tournament?"
        message={`This will permanently delete "${deleteTarget?.name}" along with all its players, participants, matches, scorecards, and leaderboard records.`}
        confirmLabel="Delete Tournament"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await onDeleteTournament(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
