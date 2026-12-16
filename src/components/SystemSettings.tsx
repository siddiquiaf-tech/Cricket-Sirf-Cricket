import React, { useEffect, useState } from 'react';
import {
  Database,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Pencil,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { Timestamp } from 'firebase/firestore';
import { AdministratorRecord, AdminRole, AuditLog, Tournament } from '../types/fantasy';
import {
  addAdministrator,
  createCredentialAdmin,
  exportDatabaseBackup,
  exportPublicDatabaseBackup,
  fetchAdministrators,
  fetchAuditLogs,
  normalizeAdminRole,
  removeAdministrator,
  updateAdministratorAccount,
} from '../lib/firestoreService';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import { ConfirmModal } from './UiPrimitives';

interface SystemSettingsProps {
  tournament: Tournament | null;
  currentUserUid?: string;
  currentUserEmail?: string;
  isGuest?: boolean;
  onToast: (type: 'success' | 'error' | 'info', text: string) => void;
}

const ROLE_LABELS: Record<AdminRole, string> = {
  MainAdmin: 'Main Admin',
  TournamentOrganizer: 'Tournament Organizer',
  Scorer: 'Scorer',
};

export function SystemSettings({
  tournament,
  currentUserUid,
  currentUserEmail,
  isGuest = false,
  onToast,
}: SystemSettingsProps) {
  const [admins, setAdmins] = useState<AdministratorRecord[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);

  // Creation mode tabs: ID/Password credentials vs Google email
  const [createMode, setCreateMode] = useState<'credentials' | 'google'>('credentials');

  // ID + Password creation state
  const [credAdminId, setCredAdminId] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [showCredPassword, setShowCredPassword] = useState(false);
  const [credDisplayName, setCredDisplayName] = useState('');
  const [credRole, setCredRole] = useState<AdminRole>('TournamentOrganizer');

  // Google email admin state
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<AdminRole>('TournamentOrganizer');

  const [savingAdmin, setSavingAdmin] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  // Edit admin modal state
  const [editTarget, setEditTarget] = useState<AdministratorRecord | null>(null);
  const [editAdminId, setEditAdminId] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<AdminRole>('TournamentOrganizer');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation state
  const [removeTarget, setRemoveTarget] = useState<AdministratorRecord | null>(null);

  const loadSettingsData = async () => {
    if (isGuest) return;
    try {
      const [a, l] = await Promise.all([
        fetchAdministrators(),
        fetchAuditLogs(tournament?.id),
      ]);
      setAdmins(a);
      setLogs(l);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load settings');
    }
  };

  useEffect(() => {
    loadSettingsData();
  }, [tournament?.id, isGuest]);

  const handleCreateCredentialAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credAdminId.trim() || !credPassword) return;
    setSavingAdmin(true);
    try {
      await createCredentialAdmin({
        adminId: credAdminId,
        displayName: credDisplayName,
        password: credPassword,
        role: credRole,
      });
      const createdId = credAdminId.trim().toLowerCase();
      setCredAdminId('');
      setCredPassword('');
      setCredDisplayName('');
      await loadSettingsData();
      onToast('success', `Created ${ROLE_LABELS[credRole]} account: ${createdId}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create admin account');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleAddGoogleAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setSavingAdmin(true);
    try {
      await addAdministrator(newEmail, newName, newRole);
      setNewEmail('');
      setNewName('');
      await loadSettingsData();
      onToast('success', `Authorized Google ${ROLE_LABELS[newRole]}: ${newEmail}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add administrator');
    } finally {
      setSavingAdmin(false);
    }
  };

  const openEditModal = (admin: AdministratorRecord) => {
    setEditTarget(admin);
    setEditAdminId(admin.adminId || '');
    setEditDisplayName(admin.displayName || '');
    setEditRole(normalizeAdminRole(admin.role) || 'Scorer');
    setEditNewPassword('');
    setShowEditPassword(false);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      await updateAdministratorAccount(editTarget, {
        adminId: editTarget.authType === 'credentials' || editTarget.adminId ? editAdminId : undefined,
        displayName: editDisplayName,
        role: editRole,
        newPassword: editNewPassword || undefined,
      });
      setEditTarget(null);
      await loadSettingsData();
      onToast('success', `Updated administrator ${editDisplayName || editAdminId || editTarget.email}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update administrator');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (!tournament) {
      onToast('info', 'Select a tournament to export its full database backup.');
      return;
    }
    setBackingUp(true);
    try {
      const backup = isGuest
        ? await exportPublicDatabaseBackup(tournament.id)
        : await exportDatabaseBackup(tournament.id);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cricleague_backup_${tournament.year}_${tournament.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onToast('success', isGuest ? 'Public tournament JSON snapshot downloaded.' : 'Full tournament JSON backup downloaded.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Backup export failed');
    } finally {
      setBackingUp(false);
    }
  };

  if (isGuest) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">System Settings & Configuration</h1>
          <p className="text-sm text-slate-500">
            Guest view of system configuration, public tournament JSON snapshot export, Module 1 compatibility, and role access rules.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Guest Role Access Matrix Overview */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h2 className="text-sm font-bold text-slate-900">Access Roles Overview</h2>
            </div>
            <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
              <p>
                Signed in as <strong className="text-slate-900">C. Guest</strong>. You have access to{' '}
                <strong>Live Leaderboard</strong>, <strong>Report &amp; Exports</strong>, and <strong>System Settings</strong>.
              </p>
              <p className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-600">
                Administrator account creation, password resets, and audit trail records are restricted to the{' '}
                <strong className="text-slate-900">Main Admin</strong>.
              </p>
            </div>
          </div>

          {/* Public Database Snapshot & Module 1 Info */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Database className="w-4 h-4 text-emerald-700" />
              <h2 className="text-sm font-bold text-slate-900">Database Backup &amp; Module 1 Compatibility</h2>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Export a non-PII JSON snapshot of the active tournament (players, match schedule, fantasy points, and live leaderboard standings) for archival or offline viewing.
            </p>

            <button
              onClick={handleDownloadBackup}
              disabled={backingUp || !tournament}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {backingUp ? 'Exporting Backup...' : 'Export Public Tournament JSON'}
            </button>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5 text-xs text-slate-600">
              <div className="font-semibold text-slate-900">Module 1 Team Submission Mapping</div>
              <div className="font-mono text-[11px] text-slate-700">
                SN | Your Name | Team Name | Mobile # | Winner Team | Group | 1..15 (Player IDs)
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">System Settings & Audit Trail</h1>
        <p className="text-sm text-slate-500">
          Create, edit, or delete Tournament Organizer and Scorer admin accounts, inspect audit logs, and export backups.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Administrator Access Control */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <h2 className="text-sm font-bold text-slate-900">Admin Accounts & Access Control</h2>
            </div>
            <span className="text-[11px] font-medium text-slate-500">{admins.length} configured</span>
          </div>

          <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-600">
            Primary Main Admin: <strong className="text-slate-900">{BOOTSTRAPPED_ADMIN_EMAIL}</strong> (always authorized via Google Sign-In).
          </div>

          {/* Mode Selector Tabs */}
          <div className="flex gap-1.5 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setCreateMode('credentials')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold rounded-md transition-colors ${
                createMode === 'credentials'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
              Create ID & Password Admin
            </button>
            <button
              type="button"
              onClick={() => setCreateMode('google')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold rounded-md transition-colors ${
                createMode === 'google'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mail className="w-3.5 h-3.5 text-slate-600" />
              Add Google Email Admin
            </button>
          </div>

          {createMode === 'credentials' ? (
            <form onSubmit={handleCreateCredentialAdmin} className="space-y-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Admin Name (ID) *
                  </label>
                  <input
                    type="text"
                    required
                    value={credAdminId}
                    onChange={(e) => setCredAdminId(e.target.value)}
                    placeholder="e.g. org_rahul"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Password * (min 6 chars)
                  </label>
                  <div className="relative">
                    <input
                      type={showCredPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={credPassword}
                      onChange={(e) => setCredPassword(e.target.value)}
                      placeholder="Set initial password"
                      className="w-full pl-3 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCredPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showCredPassword ? 'Hide password' : 'Show password'}
                    >
                      {showCredPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Full / Display Name
                  </label>
                  <input
                    type="text"
                    value={credDisplayName}
                    onChange={(e) => setCredDisplayName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Admin Role *
                  </label>
                  <select
                    value={credRole}
                    onChange={(e) => setCredRole(e.target.value as AdminRole)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    <option value="TournamentOrganizer">2. Tournament Organizer</option>
                    <option value="Scorer">3. Scorer</option>
                    <option value="MainAdmin">1. Main Admin</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">
                  ID allows letters, numbers, underscores (_) and hyphens (-).
                </span>
                <button
                  type="submit"
                  disabled={savingAdmin}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {savingAdmin ? 'Creating...' : 'Create Admin'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleAddGoogleAdmin} className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-50/70 border border-slate-200 rounded-lg p-3.5">
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="admin@gmail.com"
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Display Name"
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              />
              <div className="flex gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as AdminRole)}
                  className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg flex-1"
                >
                  <option value="TournamentOrganizer">Tournament Organizer</option>
                  <option value="Scorer">Scorer</option>
                  <option value="MainAdmin">Main Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={savingAdmin}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-80 overflow-y-auto">
            {admins.length === 0 ? (
              <div className="p-4 text-xs text-slate-400 text-center">
                No additional administrators created yet. Use the form above to add Organizers or Scorers.
              </div>
            ) : (
              admins.map((a) => {
                const normalized = normalizeAdminRole(a.role) || 'Scorer';
                const isCred = a.authType === 'credentials' || Boolean(a.adminId);
                const isBootstrapped = a.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
                const isSelf =
                  (currentUserUid && a.uid === currentUserUid) ||
                  (currentUserEmail && a.email.toLowerCase() === currentUserEmail.toLowerCase());

                return (
                  <div key={a.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900 truncate">{a.displayName}</span>
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                          {ROLE_LABELS[normalized]}
                        </span>
                      </div>
                      <div className="text-slate-500 mt-0.5 truncate">
                        {isCred ? (
                          <span>
                            ID: <strong className="font-mono text-slate-700">{a.adminId}</strong> · Password Auth
                          </span>
                        ) : (
                          <span>Google: {a.email}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(a)}
                        className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors"
                        title="Edit admin"
                        aria-label={`Edit ${a.adminId || a.email}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {!isBootstrapped && !isSelf && (
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(a)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                          title="Delete admin"
                          aria-label={`Delete ${a.adminId || a.email}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Database Backup & Module 1 Integration */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <Database className="w-4 h-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-slate-900">Database Backup & Module 1 Compatibility</h2>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Export a complete JSON snapshot of the active tournament (players, participants, schedules, scoring rules, match stats, calculated fantasy points, and leaderboard standings) for archival or offline backup.
          </p>

          <button
            onClick={handleDownloadBackup}
            disabled={backingUp || !tournament}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {backingUp ? 'Exporting Backup...' : 'Export Tournament JSON Backup'}
          </button>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5 text-xs text-slate-600">
            <div className="font-semibold text-slate-900">Module 1 Team Submission Mapping</div>
            <div>
              Import participant exports directly in the <strong>Participants</strong> module using the Module 1 schema:
            </div>
            <div className="font-mono text-[11px] text-slate-700">
              SN | Your Name | Team Name | Mobile # | Winner Team | Group | 1..15 (Player IDs)
            </div>
          </div>
        </div>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Administrative Audit Trail</h2>
          <span className="text-xs text-slate-500">Immutable record of score entries, unlocks, imports & rule updates</span>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left font-semibold text-slate-500">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Summary</th>
                <th className="py-2.5 px-4">Actor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-400">
                    No audit log entries recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((l) => {
                  const ts =
                    l.createdAt instanceof Timestamp
                      ? l.createdAt.toDate().toLocaleString()
                      : 'Pending';
                  return (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="py-2 px-4 font-mono text-slate-500 whitespace-nowrap">{ts}</td>
                      <td className="py-2 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{l.action}</td>
                      <td className="py-2 px-4 text-slate-700">{l.summary}</td>
                      <td className="py-2 px-4 text-slate-500 whitespace-nowrap">{l.actorEmail}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Admin Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Edit Administrator</h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close edit modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              {(editTarget.authType === 'credentials' || Boolean(editTarget.adminId)) ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Admin Name (ID) *
                  </label>
                  <input
                    type="text"
                    required
                    value={editAdminId}
                    onChange={(e) => setEditAdminId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              ) : (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                  Google Account: <strong className="text-slate-900">{editTarget.email}</strong>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Display Name *
                </label>
                <input
                  type="text"
                  required
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Role *
                </label>
                <select
                  value={editRole}
                  disabled={editTarget.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL}
                  onChange={(e) => setEditRole(e.target.value as AdminRole)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  <option value="TournamentOrganizer">Tournament Organizer</option>
                  <option value="Scorer">Scorer</option>
                  <option value="MainAdmin">Main Admin</option>
                </select>
              </div>

              {(editTarget.authType === 'credentials' || Boolean(editTarget.adminId)) && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Reset Password (optional)
                  </label>
                  <div className="relative">
                    <input
                      type={showEditPassword ? 'text' : 'password'}
                      minLength={6}
                      value={editNewPassword}
                      onChange={(e) => setEditNewPassword(e.target.value)}
                      placeholder="Leave blank to keep existing password"
                      className="w-full pl-3 pr-8 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEditPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showEditPassword ? 'Hide password' : 'Show password'}
                    >
                      {showEditPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Setting a new password immediately invalidates the old password.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(removeTarget)}
        title="Delete Administrator Account?"
        message={`Delete "${removeTarget?.adminId || removeTarget?.email}" and immediately revoke all administrative access?`}
        confirmLabel="Delete Admin"
        danger
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (removeTarget) {
            try {
              await removeAdministrator(removeTarget);
              await loadSettingsData();
              onToast('info', `Deleted admin ${removeTarget.adminId || removeTarget.email}`);
            } catch (err) {
              onToast('error', err instanceof Error ? err.message : 'Failed to delete admin');
            } finally {
              setRemoveTarget(null);
            }
          }
        }}
      />
    </div>
  );
}
