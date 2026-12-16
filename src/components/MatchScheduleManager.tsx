import React, { useMemo, useState } from 'react';
import { Calendar, ClipboardEdit, Download, List, Plus, Trash2, Upload, X } from 'lucide-react';
import { CricketMatch, MatchStatus, Tournament, TournamentFormat } from '../types/fantasy';
import {
  bulkImportMatches,
  createOrUpdateMatch,
  deleteMatchCascade,
} from '../lib/firestoreService';
import {
  downloadSampleExcelTemplate,
  parseMatchesFromRows,
  readSpreadsheetRows,
} from '../lib/excelAndPdf';
import { ConfirmModal, EmptyState } from './UiPrimitives';

interface MatchScheduleManagerProps {
  tournament: Tournament | null;
  matches: CricketMatch[];
  canEditSchedule?: boolean;
  onRefresh: () => Promise<void>;
  onOpenScorecard: (matchId: string) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function MatchScheduleManager({
  tournament,
  matches,
  canEditSchedule = true,
  onRefresh,
  onOpenScorecard,
  onToast,
}: MatchScheduleManagerProps) {
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('table');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [showModal, setShowModal] = useState(false);
  const [editingMatch, setEditingMatch] = useState<CricketMatch | null>(null);

  const [matchNumber, setMatchNumber] = useState(1);
  const [team1, setTeam1] = useState('');
  const [team2, setTeam2] = useState('');
  const [matchDate, setMatchDate] = useState('');
  const [startTime, setStartTime] = useState('19:30');
  const [venue, setVenue] = useState('');
  const [format, setFormat] = useState<TournamentFormat>('T20');
  const [status, setStatus] = useState<MatchStatus>('Upcoming');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<CricketMatch | null>(null);

  const liveMatch = matches.find((m) => m.status === 'Live');
  const nextUpcoming = matches.find((m) => m.status === 'Upcoming');
  const completedCount = matches.filter((m) => m.status === 'Completed').length;
  const remainingCount = matches.filter((m) => m.status === 'Upcoming' || m.status === 'Live').length;

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => statusFilter === 'All' || m.status === statusFilter);
  }, [matches, statusFilter]);

  const calendarGroups = useMemo(() => {
    const map = new Map<string, CricketMatch[]>();
    filteredMatches.forEach((m) => {
      const key = m.matchDate || 'Date TBD';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(m);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredMatches]);

  const openAdd = () => {
    if (!tournament) return;
    setEditingMatch(null);
    setMatchNumber(matches.length > 0 ? Math.max(...matches.map((m) => m.matchNumber)) + 1 : 1);
    setTeam1(tournament.teams[0] || '');
    setTeam2(tournament.teams[1] || '');
    setMatchDate(tournament.startDate || new Date().toISOString().slice(0, 10));
    setStartTime('19:30');
    setVenue('');
    setFormat(tournament.format);
    setStatus('Upcoming');
    setShowModal(true);
  };

  const openEdit = (m: CricketMatch) => {
    setEditingMatch(m);
    setMatchNumber(m.matchNumber);
    setTeam1(m.team1);
    setTeam2(m.team2);
    setMatchDate(m.matchDate);
    setStartTime(m.startTime);
    setVenue(m.venue);
    setFormat(m.format);
    setStatus(m.status);
    setShowModal(true);
  };

  const handleSaveMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tournament) return;
    if (!team1.trim() || !team2.trim()) {
      onToast('error', 'Team 1 and Team 2 are required.');
      return;
    }
    if (team1.trim().toLowerCase() === team2.trim().toLowerCase()) {
      onToast('error', 'Team 1 and Team 2 cannot be the same.');
      return;
    }
    if (!editingMatch && matches.some((m) => m.matchNumber === matchNumber)) {
      onToast('error', `Match #${matchNumber} already exists in this tournament.`);
      return;
    }
    setSaving(true);
    try {
      await createOrUpdateMatch(
        tournament.id,
        {
          matchNumber,
          team1,
          team2,
          matchDate,
          startTime,
          venue,
          format,
          status,
          isLocked: editingMatch?.isLocked ?? false,
          hasDraft: editingMatch?.hasDraft ?? false,
          winningTeam: editingMatch?.winningTeam,
          matchResult: editingMatch?.matchResult,
          playerOfTheMatchId: editingMatch?.playerOfTheMatchId,
          playerOfTheMatchName: editingMatch?.playerOfTheMatchName,
        },
        editingMatch || undefined
      );
      await onRefresh();
      setShowModal(false);
      onToast('success', editingMatch ? `Updated Match #${matchNumber}` : `Scheduled Match #${matchNumber}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save match');
    } finally {
      setSaving(false);
    }
  };

  const handleImportSchedule = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !tournament) return;
    try {
      const { rows } = await readSpreadsheetRows(file);
      const parsed = parseMatchesFromRows(rows, tournament.format);
      if (parsed.length === 0) {
        onToast('error', 'No valid match rows found in uploaded file.');
        return;
      }
      const res = await bulkImportMatches(tournament.id, parsed, matches);
      await onRefresh();
      onToast('success', `Imported ${res.created} match(es) (${res.skipped} duplicates skipped).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Schedule import failed');
    }
  };

  if (!tournament) {
    return (
      <EmptyState
        title="Select a Tournament"
        description="Select or create a tournament to manage its match schedule and scorecards."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Match Schedule</h1>
          <p className="text-sm text-slate-500">
            {tournament.name} · {matches.length} total · {completedCount} completed · {remainingCount} remaining
          </p>
        </div>

        {canEditSchedule && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => downloadSampleExcelTemplate('matches')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Sample Schedule
            </button>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5" />
              Import Excel
              <input type="file" accept=".xlsx,.xls,.csv" onChange={handleImportSchedule} className="hidden" />
            </label>
            <button
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Match
            </button>
          </div>
        )}
      </div>

      {/* Highlights Bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div className="bg-slate-900 text-white rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-emerald-400 font-medium mb-0.5">
              {liveMatch ? 'Live Match' : 'Next Upcoming Match'}
            </div>
            {(liveMatch || nextUpcoming) ? (
              <div className="text-sm font-semibold truncate">
                Match #{(liveMatch || nextUpcoming)!.matchNumber}: {(liveMatch || nextUpcoming)!.team1} vs {(liveMatch || nextUpcoming)!.team2} · {(liveMatch || nextUpcoming)!.matchDate}
              </div>
            ) : (
              <div className="text-sm text-slate-400">No upcoming or live matches</div>
            )}
          </div>
          {(liveMatch || nextUpcoming) && (
            <button
              onClick={() => onOpenScorecard((liveMatch || nextUpcoming)!.id)}
              className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg whitespace-nowrap shrink-0"
            >
              Open Scorecard
            </button>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Table View
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'calendar' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Calendar View
            </button>
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="All">All Statuses</option>
            <option value="Upcoming">Upcoming</option>
            <option value="Live">Live</option>
            <option value="Completed">Completed</option>
            <option value="Abandoned">Abandoned</option>
            <option value="No Result">No Result</option>
          </select>
        </div>
      </div>

      {/* Table or Calendar View */}
      {viewMode === 'table' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Match #</th>
                  <th className="py-3 px-4">Teams</th>
                  <th className="py-3 px-4">Date & Time</th>
                  <th className="py-3 px-4">Venue</th>
                  <th className="py-3 px-4">Format</th>
                  <th className="py-3 px-4">Status / Result</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMatches.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      No matches scheduled yet.
                    </td>
                  </tr>
                ) : (
                  filteredMatches.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono tabular-nums font-bold text-slate-900">
                        M{m.matchNumber}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {m.team1} vs {m.team2}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">
                        {m.matchDate || 'TBD'} · {m.startTime || 'TBD'}
                      </td>
                      <td className="py-3 px-4 text-slate-600">{m.venue || 'TBD'}</td>
                      <td className="py-3 px-4 text-xs text-slate-500">{m.format}</td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-semibold text-slate-900">
                          {m.status}
                          {m.isLocked ? ' · Locked' : m.hasDraft ? ' · Draft Saved' : ''}
                        </div>
                        {m.matchResult && <div className="text-slate-500">{m.matchResult}</div>}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => onOpenScorecard(m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                          >
                            <ClipboardEdit className="w-3.5 h-3.5" />
                            Score Entry
                          </button>
                          {canEditSchedule && (
                            <>
                              <button
                                onClick={() => openEdit(m)}
                                className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => setDeleteTarget(m)}
                                className="p-1 text-slate-400 hover:text-red-600"
                                aria-label={`Delete Match ${m.matchNumber}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {calendarGroups.length === 0 ? (
            <div className="col-span-full bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-400">
              No matches found for calendar view.
            </div>
          ) : (
            calendarGroups.map(([dateStr, dayMatches]) => (
              <div key={dateStr} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="text-xs font-mono font-bold text-slate-500 border-b border-slate-100 pb-2">
                  {dateStr}
                </div>
                <div className="space-y-3">
                  {dayMatches.map((m) => (
                    <div key={m.id} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-slate-700">M{m.matchNumber} · {m.startTime}</span>
                        <span className={`font-semibold ${m.status === 'Live' ? 'text-emerald-700' : m.status === 'Completed' ? 'text-slate-900' : 'text-sky-700'}`}>
                          {m.status}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-900">
                        {m.team1} vs {m.team2}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{m.venue}</div>
                      {m.matchResult && <div className="text-xs text-emerald-700 font-medium">{m.matchResult}</div>}
                      <button
                        onClick={() => onOpenScorecard(m.id)}
                        className="w-full py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                      >
                        {m.status === 'Completed' ? 'View / Correct Scorecard' : 'Enter Scorecard'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Add/Edit Match Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleSaveMatch} className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                {editingMatch ? `Edit Match #${editingMatch.matchNumber}` : 'Schedule New Match'}
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Match Number</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={matchNumber}
                  onChange={(e) => setMatchNumber(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Format</label>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as TournamentFormat)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  <option value="T20">T20</option>
                  <option value="ODI">ODI</option>
                  <option value="Test">Test</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Team 1</label>
                <input
                  type="text"
                  required
                  list="tournament-teams"
                  value={team1}
                  onChange={(e) => setTeam1(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Team 2</label>
                <input
                  type="text"
                  required
                  list="tournament-teams"
                  value={team2}
                  onChange={(e) => setTeam2(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <datalist id="tournament-teams">
                {tournament.teams.map((tm) => (
                  <option key={tm} value={tm} />
                ))}
              </datalist>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Match Date</label>
                <input
                  type="date"
                  value={matchDate}
                  onChange={(e) => setMatchDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Start Time</label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Venue / Stadium</label>
                <input
                  type="text"
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="e.g. Melbourne Cricket Ground"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Match Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as MatchStatus)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                >
                  <option value="Upcoming">Upcoming</option>
                  <option value="Live">Live</option>
                  <option value="Completed">Completed</option>
                  <option value="Abandoned">Abandoned</option>
                  <option value="No Result">No Result</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg">
                {saving ? 'Saving...' : 'Save Match'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Match & Recalculate?"
        message={`Deleting Match #${deleteTarget?.matchNumber} (${deleteTarget?.team1} vs ${deleteTarget?.team2}) will also remove its scorecard and recalculate all participant leaderboard totals.`}
        confirmLabel="Delete Match"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget && tournament) {
            await deleteMatchCascade(tournament.id, deleteTarget);
            await onRefresh();
            setDeleteTarget(null);
            onToast('success', `Deleted Match #${deleteTarget.matchNumber} and updated standings.`);
          }
        }}
      />
    </div>
  );
}
