import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Edit3, Search, Trash2, Upload, X } from 'lucide-react';
import { LeaderboardEntry, Participant, Player, Tournament } from '../types/fantasy';
import {
  bulkImportParticipants,
  deleteParticipant,
  updateParticipantRecord,
} from '../lib/firestoreService';
import {
  autoDetectParticipantMapping,
  downloadSampleExcelTemplate,
  ParsedParticipantPreviewRow,
  ParticipantColumnMapping,
  readSpreadsheetRows,
  validateParticipantImportRows,
} from '../lib/excelAndPdf';
import { ConfirmModal, EmptyState } from './UiPrimitives';
import {
  collectAvailableGroups,
  getEffectiveKnownGroups,
  matchesGroupFilter,
} from '../lib/groupUtils';

interface ParticipantManagerProps {
  tournament: Tournament | null;
  participants: Participant[];
  players: Player[];
  leaderboard: LeaderboardEntry[];
  onRefresh: () => Promise<void>;
  onOpenParticipantProfile: (participantId: string) => void;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ParticipantManager({
  tournament,
  participants,
  players,
  leaderboard,
  onRefresh,
  onOpenParticipantProfile,
  onToast,
}: ParticipantManagerProps) {
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('All Groups');

  // Import state
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importRows, setImportRows] = useState<Record<string, unknown>[]>([]);
  const [mapping, setMapping] = useState<ParticipantColumnMapping | null>(null);
  const [importMode, setImportMode] = useState<'skip-duplicates' | 'update-existing'>('skip-duplicates');
  const [importing, setImporting] = useState(false);

  // Edit participant modal
  const [editing, setEditing] = useState<Participant | null>(null);
  const [editName, setEditName] = useState('');
  const [editTeamName, setEditTeamName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editWinner, setEditWinner] = useState('');
  const [editGroup, setEditGroup] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Participant | null>(null);

  const lbMap = useMemo(() => new Map(leaderboard.map((l) => [l.participantId, l])), [leaderboard]);
  const playerMap = useMemo(() => new Map(players.map((p) => [p.playerId, p])), [players]);

  const effectiveKnownGroups = useMemo(
    () =>
      getEffectiveKnownGroups(
        tournament?.groups || [],
        participants.map((p) => p.groupName)
      ),
    [tournament, participants]
  );

  const groups = useMemo(
    () =>
      collectAvailableGroups(
        tournament?.groups || [],
        participants.map((p) => p.groupName)
      ),
    [tournament, participants]
  );

  const filtered = useMemo(() => {
    return participants.filter((p) => {
      if (groupFilter !== 'All Groups' && !matchesGroupFilter(p.groupName, groupFilter, effectiveKnownGroups)) {
        return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          p.teamName.toLowerCase().includes(q) ||
          p.mobile.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [participants, groupFilter, effectiveKnownGroups, search]);

  const previewRows: ParsedParticipantPreviewRow[] = useMemo(() => {
    if (!mapping || importRows.length === 0) return [];
    return validateParticipantImportRows(importRows, mapping, players, participants);
  }, [importRows, mapping, players, participants]);

  const validPreviewCount = previewRows.filter((r) => r.isValid).length;
  const invalidPreviewCount = previewRows.filter((r) => !r.isValid).length;
  const duplicateDbCount = previewRows.filter((r) => r.alreadyInDb).length;

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { headers, rows } = await readSpreadsheetRows(file);
      if (rows.length === 0) {
        onToast('error', 'The uploaded file contains no rows.');
        return;
      }
      setImportHeaders(headers);
      setImportRows(rows);
      setMapping(autoDetectParticipantMapping(headers));
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to read Excel/CSV file');
    }
  };

  const handleConfirmImport = async () => {
    if (!tournament) return;
    const validRows = previewRows.filter((r) => r.isValid);
    if (validRows.length === 0) {
      onToast('error', 'No valid participant rows to import. Fix mapping or Player IDs first.');
      return;
    }
    setImporting(true);
    try {
      const res = await bulkImportParticipants(
        tournament,
        validRows.map((r) => ({
          sn: r.sn,
          name: r.name,
          teamName: r.teamName,
          mobile: r.mobile,
          winnerPrediction: r.winnerPrediction,
          groupName: r.groupName,
          selectedPlayerIds: r.selectedPlayerIds,
          importKey: r.importKey,
        })),
        participants,
        players,
        importMode
      );
      await onRefresh();
      setImportRows([]);
      setMapping(null);
      onToast(
        'success',
        `Import complete: ${res.imported} added, ${res.updated} updated, ${res.skipped} duplicate(s) skipped.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Participant import failed');
    } finally {
      setImporting(false);
    }
  };

  const openEdit = (p: Participant) => {
    setEditing(p);
    setEditName(p.name);
    setEditTeamName(p.teamName);
    setEditMobile(p.mobile);
    setEditWinner(p.winnerPrediction);
    setEditGroup(p.groupName);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tournament || !editing) return;
    setSavingEdit(true);
    try {
      await updateParticipantRecord(tournament.id, editing, {
        name: editName,
        teamName: editTeamName,
        mobile: editMobile,
        winnerPrediction: editWinner,
        groupName: editGroup,
      });
      await onRefresh();
      setEditing(null);
      onToast('success', `Updated ${editName} (original 15 player selections preserved)`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update participant');
    } finally {
      setSavingEdit(false);
    }
  };

  if (!tournament) {
    return (
      <EmptyState
        title="Select a Tournament"
        description="Select or create a tournament to manage participants and import Module 1 team selections."
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Participants & Excel Import</h1>
          <p className="text-sm text-slate-500">
            {tournament.name} · {participants.length} registered participants · Module 1 export compatible
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => downloadSampleExcelTemplate('participants')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Module 1 Sample Excel
          </button>
          <label className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="w-4 h-4" />
            Upload Participant Excel / CSV
            <input type="file" accept=".xlsx,.xls,.csv" onChange={handleUpload} className="hidden" />
          </label>
        </div>
      </div>

      {/* Column Mapping & Validation Preview Drawer */}
      {mapping && importRows.length > 0 && (
        <div className="bg-white border border-emerald-600 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Excel Column Mapping & Validation Preview</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {previewRows.length} rows found · {validPreviewCount} valid · {invalidPreviewCount} with errors · {duplicateDbCount} already in database
              </p>
            </div>
            <button
              onClick={() => {
                setMapping(null);
                setImportRows([]);
              }}
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {players.length === 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Official Player Database is empty for this tournament. Import players first so Player IDs (1–15) can be validated.
            </div>
          )}

          {/* Core Column Mapping */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {(
              [
                ['sn', 'SN'],
                ['name', 'Your Name'],
                ['teamName', 'Team Name'],
                ['mobile', 'Mobile #'],
                ['winnerPrediction', 'Winner Team'],
                ['groupName', 'Group'],
              ] as Array<[keyof Omit<ParticipantColumnMapping, 'playerSlots'>, string]>
            ).map(([field, label]) => (
              <div key={field}>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">{label}</label>
                <select
                  value={mapping[field]}
                  onChange={(e) => setMapping({ ...mapping, [field]: e.target.value })}
                  className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50"
                >
                  <option value="">-- Unmapped --</option>
                  {importHeaders.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {/* 15 Player Slot Mappings */}
          <div>
            <div className="text-[11px] font-semibold text-slate-600 mb-1.5">Selected Player ID Columns (1 to 15)</div>
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-15 gap-1.5">
              {mapping.playerSlots.map((col, idx) => (
                <div key={idx}>
                  <div className="text-[10px] font-mono text-slate-400 mb-0.5">P{idx + 1}</div>
                  <select
                    value={col}
                    onChange={(e) => {
                      const next = [...mapping.playerSlots];
                      next[idx] = e.target.value;
                      setMapping({ ...mapping, playerSlots: next });
                    }}
                    className="w-full px-1 py-1 text-[11px] border border-slate-200 rounded bg-slate-50"
                  >
                    <option value="">—</option>
                    {importHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Preview Table */}
          <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
                <tr>
                  <th className="py-2 px-3">Row</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">SN</th>
                  <th className="py-2 px-3">Name</th>
                  <th className="py-2 px-3">Team Name</th>
                  <th className="py-2 px-3">Group</th>
                  <th className="py-2 px-3">Players</th>
                  <th className="py-2 px-3">Validation Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewRows.map((r) => (
                  <tr key={r.rowIndex} className={r.isValid ? '' : 'bg-red-50/70'}>
                    <td className="py-2 px-3 font-mono">{r.rowIndex}</td>
                    <td className="py-2 px-3">
                      {r.isValid ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {r.alreadyInDb ? 'Existing' : 'Ready'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-600 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Invalid
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono">{r.sn}</td>
                    <td className="py-2 px-3 font-medium text-slate-900">{r.name}</td>
                    <td className="py-2 px-3">{r.teamName}</td>
                    <td className="py-2 px-3">{r.groupName}</td>
                    <td className="py-2 px-3 font-mono">{r.selectedPlayerIds.length}/15</td>
                    <td className="py-2 px-3 text-red-600">
                      {r.errors.length > 0
                        ? r.errors.join('; ')
                        : r.alreadyInDb
                        ? 'Matches existing record in database'
                        : 'Valid'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  checked={importMode === 'skip-duplicates'}
                  onChange={() => setImportMode('skip-duplicates')}
                />
                Skip existing duplicates (recommended)
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  checked={importMode === 'update-existing'}
                  onChange={() => setImportMode('update-existing')}
                />
                Overwrite matching existing records
              </label>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  setMapping(null);
                  setImportRows([]);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmImport}
                disabled={importing || validPreviewCount === 0}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
              >
                {importing ? 'Importing Batch...' : `Import ${validPreviewCount} Valid Participant(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Search & Group Filter */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by participant name, team name, or mobile..."
            className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg"
        >
          {groups.map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>
      </div>

      {/* Participants Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">SN</th>
                <th className="py-3 px-4">Participant</th>
                <th className="py-3 px-4">Fantasy Team</th>
                <th className="py-3 px-4">Mobile # (Private)</th>
                <th className="py-3 px-4">Group</th>
                <th className="py-3 px-4">Winner Pick</th>
                <th className="py-3 px-4">Selected 15 IDs</th>
                <th className="py-3 px-4 text-right">Points</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No participants imported yet. Upload an Excel/CSV file from Module 1 above.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const lb = lbMap.get(p.id);
                  const missingIds = p.selectedPlayerIds.filter((id) => !playerMap.has(id));
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600">{p.sn}</td>
                      <td className="py-2.5 px-4">
                        <button
                          onClick={() => onOpenParticipantProfile(p.id)}
                          className="font-medium text-emerald-700 hover:underline text-left"
                        >
                          {p.name}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 font-medium">{p.teamName}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500">{p.mobile || '—'}</td>
                      <td className="py-2.5 px-4 text-slate-600">{p.groupName}</td>
                      <td className="py-2.5 px-4 text-slate-600">{p.winnerPrediction || '—'}</td>
                      <td className="py-2.5 px-4">
                        <div className="text-xs font-mono text-slate-600 max-w-[220px] truncate" title={p.selectedPlayerIds.join(', ')}>
                          {p.selectedPlayerIds.join(', ')}
                        </div>
                        {missingIds.length > 0 && (
                          <div className="text-[11px] text-red-600">Missing IDs: {missingIds.join(', ')}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                        {lb ? lb.totalPoints : 0}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          onClick={() => openEdit(p)}
                          className="p-1.5 text-slate-500 hover:text-slate-900"
                          aria-label={`Edit ${p.name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(p)}
                          className="p-1.5 text-slate-400 hover:text-red-600"
                          aria-label={`Delete ${p.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Participant Modal (preserves original 15 player selections) */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleSaveEdit} className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">Edit Participant Info</h2>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Original 15 Player ID selections ({editing.selectedPlayerIds.join(', ')}) are locked and preserved.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Participant Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Fantasy Team Name</label>
                <input
                  type="text"
                  required
                  value={editTeamName}
                  onChange={(e) => setEditTeamName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mobile #</label>
                <input
                  type="text"
                  value={editMobile}
                  onChange={(e) => setEditMobile(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Group</label>
                  <input
                    type="text"
                    value={editGroup}
                    onChange={(e) => setEditGroup(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Winner Prediction</label>
                  <input
                    type="text"
                    value={editWinner}
                    onChange={(e) => setEditWinner(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg">
                Cancel
              </button>
              <button type="submit" disabled={savingEdit} className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg">
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Participant?"
        message={`Remove "${deleteTarget?.name}" (${deleteTarget?.teamName}) and their leaderboard standing from this tournament?`}
        confirmLabel="Delete Participant"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget && tournament) {
            await deleteParticipant(tournament.id, deleteTarget);
            await onRefresh();
            setDeleteTarget(null);
            onToast('success', `Deleted ${deleteTarget.name}`);
          }
        }}
      />
    </div>
  );
}
