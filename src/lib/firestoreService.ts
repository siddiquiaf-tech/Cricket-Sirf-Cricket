import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  buildCredentialEmail,
  db,
  emailToKey,
  getSecondaryAuth,
  handleFirestoreError,
  normalizeAdminIdKey,
  OperationType,
  sanitizeId,
} from './firebase';
import {
  calculatePlayerMatchFantasyPoints,
  calculateTournamentAwardBonuses,
  getDefaultScoringRules,
  mergeScoringRulesWithDefaults,
} from './scoringEngine';
import { resolveParticipantGroups } from './groupUtils';
import {
  AdministratorRecord,
  AdminRole,
  AuditLog,
  CricketMatch,
  FIELD_LIMITS,
  GroupRecord,
  LeaderboardEntry,
  MatchHistoryPoint,
  Participant,
  ParticipantMatchPoint,
  ParticipantPlayerMatchBreakdown,
  ParticipantSession,
  Player,
  PlayerFantasyPoint,
  PlayerMatchStat,
  ScoringRuleConfig,
  ScoringRules,
  Tournament,
  TournamentFormat,
} from '../types/fantasy';

// Helper to chunk batch writes under 400 ops
async function commitInChunks(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  const CHUNK_SIZE = 380;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const fn of slice) {
      fn(batch);
    }
    await batch.commit();
  }
}

function getActorIdentifier(): string {
  const user = auth.currentUser;
  if (!user) return 'admin';
  if (user.email && !user.email.endsWith('@cscf.local')) {
    return user.email.slice(0, 160);
  }
  return (user.displayName || user.email || user.uid).slice(0, 160);
}

export async function logAuditAction(
  tournamentId: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const logId = sanitizeId(`log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      tournamentId: tournamentId.slice(0, FIELD_LIMITS.ID_MAX),
      action: action.slice(0, 80),
      entityType: entityType.slice(0, 60),
      entityId: entityId.slice(0, FIELD_LIMITS.ID_MAX),
      summary: summary.slice(0, FIELD_LIMITS.SUMMARY_MAX),
      actorEmail: getActorIdentifier(),
      actorUid: user.uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function normalizeAdminRole(rawRole: string | undefined): AdminRole | null {
  if (!rawRole) return null;
  if (rawRole === 'MainAdmin' || rawRole === 'SuperAdmin') return 'MainAdmin';
  if (rawRole === 'TournamentOrganizer' || rawRole === 'Admin') return 'TournamentOrganizer';
  if (rawRole === 'Scorer') return 'Scorer';
  return null;
}

export async function fetchMyAdminRole(user: User | null | undefined): Promise<AdminRole | null> {
  if (!user) return null;
  const normalizedEmail = (user.email || '').trim().toLowerCase();
  if (normalizedEmail === BOOTSTRAPPED_ADMIN_EMAIL) return 'MainAdmin';

  // 1. Check UID-indexed adminDirectory (used by Name (ID) + Password admins)
  try {
    const dirSnap = await getDoc(doc(db, 'adminDirectory', user.uid));
    if (dirSnap.exists()) {
      const data = dirSnap.data() as { role?: string };
      return normalizeAdminRole(data.role) || 'Scorer';
    }
  } catch {
    // Fall through to Google-email administrator lookup
  }

  // 2. Check verified Google email administrator registry
  if (normalizedEmail && user.emailVerified) {
    const key = emailToKey(normalizedEmail);
    try {
      const snap = await getDoc(doc(db, 'administrators', key));
      if (snap.exists()) {
        const data = snap.data() as { role?: string };
        return normalizeAdminRole(data.role) || 'Scorer';
      }
    } catch {
      return null;
    }
  }

  return null;
}

export async function signInWithAdminCredentials(
  adminIdInput: string,
  password: string
): Promise<{ role: AdminRole; adminId: string }> {
  const cleanIdKey = normalizeAdminIdKey(adminIdInput);
  if (!adminIdInput.trim() || !cleanIdKey || !password) {
    throw new Error('Please enter both Admin Name (ID) and Password.');
  }

  let idxSnap;
  try {
    idxSnap = await getDoc(doc(db, 'adminLoginIndex', cleanIdKey));
  } catch (err) {
    throw new Error(err instanceof Error ? err.message : 'Unable to verify Admin Name (ID).');
  }

  if (!idxSnap.exists()) {
    throw new Error('Invalid Admin Name (ID) or Password.');
  }

  const idxData = idxSnap.data() as {
    adminId: string;
    authHandle: string;
    credentialVersion: number;
    role: string;
  };
  const authEmail = buildCredentialEmail(idxData.authHandle, idxData.credentialVersion || 1);

  try {
    const cred = await signInWithEmailAndPassword(auth, authEmail, password);
    const verifiedRole = await fetchMyAdminRole(cred.user);
    if (!verifiedRole) {
      await signOut(auth);
      throw new Error('This administrator account is no longer active. Contact the Main Admin.');
    }
    return { role: verifiedRole, adminId: idxData.adminId };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      throw new Error(
        'Email/Password sign-in is disabled in Firebase Authentication. Enable the Email/Password provider in Firebase Console -> Authentication -> Sign-in method.'
      );
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found' ||
      code === 'auth/invalid-email'
    ) {
      throw new Error('Invalid Admin Name (ID) or Password.');
    }
    throw err;
  }
}

// ==================== TOURNAMENTS ====================
export function sortTournamentsByStartDateDesc(list: Tournament[]): Tournament[] {
  const getTimestamp = (rawDate?: string): number | null => {
    const raw = (rawDate || '').trim();
    if (!raw) return null;
    const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (isoMatch) {
      const [, y, m, d] = isoMatch;
      return Date.UTC(Number(y), Number(m) - 1, Number(d));
    }
    const slashMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (slashMatch) {
      const p1 = Number(slashMatch[1]);
      const p2 = Number(slashMatch[2]);
      const y = Number(slashMatch[3]);
      const m = p1 > 12 ? p2 : p1;
      const d = p1 > 12 ? p1 : p2;
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return Date.UTC(y, m - 1, d);
      }
    }
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : parsed;
  };

  return [...list].sort((a, b) => {
    const ta = getTimestamp(a.startDate);
    const tb = getTimestamp(b.startDate);
    if (ta !== null && tb !== null && ta !== tb) return tb - ta;
    if (ta !== null && tb === null) return -1;
    if (ta === null && tb !== null) return 1;
    const rawCmp = (b.startDate || '').localeCompare(a.startDate || '');
    if (rawCmp !== 0) return rawCmp;
    return b.year - a.year || a.name.localeCompare(b.name);
  });
}

export async function fetchTournaments(): Promise<Tournament[]> {
  const path = 'tournaments';
  try {
    const q = query(
      collection(db, path),
      where('status', 'in', ['Active', 'Upcoming', 'Closed']),
      limit(50)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }));
    return sortTournamentsByStartDateDesc(list);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createTournament(
  input: Omit<Tournament, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>
): Promise<Tournament> {
  const uid = auth.currentUser?.uid || 'system';
  const id = sanitizeId(`trn_${input.year}_${input.name.slice(0, 24)}_${Date.now().toString(36)}`);
  const path = `tournaments/${id}`;
  const payload = {
    name: input.name.trim().slice(0, FIELD_LIMITS.NAME_MAX),
    year: Number(input.year),
    format: input.format,
    teams: input.teams.map((t) => t.trim().slice(0, FIELD_LIMITS.SHORT_MAX)).filter(Boolean).slice(0, 32),
    groups: input.groups.map((g) => g.trim().slice(0, FIELD_LIMITS.SHORT_MAX)).filter(Boolean).slice(0, 32),
    startDate: input.startDate.slice(0, 20),
    endDate: input.endDate.slice(0, 20),
    status: input.status,
    manOfSeriesPlayerId: (input.manOfSeriesPlayerId || '').trim().slice(0, 64),
    manOfSeriesPlayerName: (input.manOfSeriesPlayerName || '').trim().slice(0, FIELD_LIMITS.NAME_MAX),
    finalWinningTeam: (input.finalWinningTeam || '').trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    createdBy: uid.slice(0, 128),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'tournaments', id), payload);
    // Create default scoring rules for tournament format
    const ruleId = sanitizeId(`${id}_${input.format}`);
    await setDoc(doc(db, 'scoringRules', ruleId), {
      tournamentId: id,
      format: input.format,
      rules: getDefaultScoringRules(input.format),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    // Create group records
    for (const grpName of payload.groups) {
      const gid = sanitizeId(`${id}_grp_${grpName}`);
      await setDoc(doc(db, 'groups', gid), {
        tournamentId: id,
        name: grpName,
        description: `${grpName} division`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await logAuditAction(id, 'TOURNAMENT_CREATED', 'Tournament', id, `Created tournament ${payload.name} (${payload.year})`);
    const createdSnap = await getDoc(doc(db, 'tournaments', id));
    if (createdSnap.exists()) {
      return { id, ...(createdSnap.data() as Omit<Tournament, 'id'>) };
    }
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTournament(
  id: string,
  updates: Partial<Omit<Tournament, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>>,
  existingTournament: Tournament
): Promise<void> {
  const path = `tournaments/${id}`;
  const merged = {
    name: (updates.name ?? existingTournament.name).trim().slice(0, FIELD_LIMITS.NAME_MAX),
    year: Number(updates.year ?? existingTournament.year),
    format: updates.format ?? existingTournament.format,
    teams: (updates.teams ?? existingTournament.teams).map((t) => t.trim().slice(0, FIELD_LIMITS.SHORT_MAX)).filter(Boolean).slice(0, 32),
    groups: (updates.groups ?? existingTournament.groups).map((g) => g.trim().slice(0, FIELD_LIMITS.SHORT_MAX)).filter(Boolean).slice(0, 32),
    startDate: (updates.startDate ?? existingTournament.startDate).slice(0, 20),
    endDate: (updates.endDate ?? existingTournament.endDate).slice(0, 20),
    status: updates.status ?? existingTournament.status,
    manOfSeriesPlayerId: (updates.manOfSeriesPlayerId ?? existingTournament.manOfSeriesPlayerId ?? '').trim().slice(0, 64),
    manOfSeriesPlayerName: (updates.manOfSeriesPlayerName ?? existingTournament.manOfSeriesPlayerName ?? '').trim().slice(0, FIELD_LIMITS.NAME_MAX),
    finalWinningTeam: (updates.finalWinningTeam ?? existingTournament.finalWinningTeam ?? '').trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    createdBy: existingTournament.createdBy,
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(db, 'tournaments', id), merged);
    await logAuditAction(id, 'TOURNAMENT_UPDATED', 'Tournament', id, `Updated tournament ${merged.name} (${merged.status})`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTournamentCascade(tournamentId: string): Promise<void> {
  const path = `tournaments/${tournamentId}`;
  try {
    const collectionsToClean = [
      'groups',
      'players',
      'participants',
      'fantasyTeams',
      'matches',
      'matchScorecards',
      'playerMatchStats',
      'playerFantasyPoints',
      'participantMatchPoints',
      'leaderboards',
      'scoringRules',
    ];
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const colName of collectionsToClean) {
      const snap = await getDocs(query(collection(db, colName), where('tournamentId', '==', tournamentId)));
      snap.docs.forEach((d) => {
        ops.push((b) => b.delete(d.ref));
      });
    }
    ops.push((b) => b.delete(doc(db, 'tournaments', tournamentId)));
    await commitInChunks(ops);
    await logAuditAction(tournamentId, 'TOURNAMENT_DELETED', 'Tournament', tournamentId, `Deleted tournament ${tournamentId} and associated records`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==================== GROUPS ====================
export async function fetchGroups(tournamentId: string): Promise<GroupRecord[]> {
  const path = 'groups';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<GroupRecord, 'id'>) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addGroup(tournament: Tournament, name: string, description = ''): Promise<void> {
  const cleanName = name.trim().slice(0, FIELD_LIMITS.SHORT_MAX);
  if (!cleanName) return;
  const gid = sanitizeId(`${tournament.id}_grp_${cleanName}`);
  const path = `groups/${gid}`;
  try {
    await setDoc(doc(db, 'groups', gid), {
      tournamentId: tournament.id,
      name: cleanName,
      description: description.trim().slice(0, 240),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (!tournament.groups.includes(cleanName)) {
      await updateTournament(tournament.id, { groups: [...tournament.groups, cleanName] }, tournament);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ==================== PLAYERS ====================
export async function fetchPlayers(tournamentId: string): Promise<Player[]> {
  const path = 'players';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(500)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Player, 'id'>) }))
      .sort((a, b) => {
        const na = Number(a.playerId);
        const nb = Number(b.playerId);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return a.playerId.localeCompare(b.playerId);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertPlayer(
  tournamentId: string,
  player: Omit<Player, 'id' | 'tournamentId' | 'selectionCount' | 'totalPoints' | 'matchesPlayed' | 'createdAt' | 'updatedAt'>,
  existingPlayer?: Player
): Promise<void> {
  const cleanPlayerId = sanitizeId(player.playerId);
  const docId = sanitizeId(`${tournamentId}_pl_${cleanPlayerId}`);
  const path = `players/${docId}`;
  try {
    if (existingPlayer) {
      await updateDoc(doc(db, 'players', docId), {
        tournamentId,
        playerId: cleanPlayerId,
        name: player.name.trim().slice(0, FIELD_LIMITS.NAME_MAX),
        country: player.country.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
        role: player.role,
        battingStyle: player.battingStyle,
        bowlingStyle: player.bowlingStyle,
        imageUrl: (player.imageUrl || '').trim().slice(0, 500),
        status: player.status,
        selectionCount: existingPlayer.selectionCount,
        totalPoints: existingPlayer.totalPoints,
        matchesPlayed: existingPlayer.matchesPlayed,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'players', docId), {
        tournamentId,
        playerId: cleanPlayerId,
        name: player.name.trim().slice(0, FIELD_LIMITS.NAME_MAX),
        country: player.country.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
        role: player.role,
        battingStyle: player.battingStyle,
        bowlingStyle: player.bowlingStyle,
        imageUrl: (player.imageUrl || '').trim().slice(0, 500),
        status: player.status,
        selectionCount: 0,
        totalPoints: 0,
        matchesPlayed: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function bulkImportPlayers(
  tournamentId: string,
  playersList: Array<Omit<Player, 'id' | 'tournamentId' | 'selectionCount' | 'totalPoints' | 'matchesPlayed' | 'createdAt' | 'updatedAt'>>,
  existingPlayers: Player[]
): Promise<{ created: number; updated: number }> {
  const existingMap = new Map(existingPlayers.map((p) => [p.playerId.toLowerCase(), p]));
  let created = 0;
  let updated = 0;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  for (const p of playersList) {
    const cleanId = sanitizeId(p.playerId);
    const docId = sanitizeId(`${tournamentId}_pl_${cleanId}`);
    const existing = existingMap.get(cleanId.toLowerCase());
    if (existing) {
      updated++;
      ops.push((b) =>
        b.update(doc(db, 'players', existing.id), {
          tournamentId,
          playerId: existing.playerId,
          name: p.name.trim().slice(0, FIELD_LIMITS.NAME_MAX),
          country: p.country.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
          role: p.role,
          battingStyle: p.battingStyle,
          bowlingStyle: p.bowlingStyle,
          imageUrl: (p.imageUrl || '').trim().slice(0, 500),
          status: p.status,
          selectionCount: existing.selectionCount,
          totalPoints: existing.totalPoints,
          matchesPlayed: existing.matchesPlayed,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      created++;
      ops.push((b) =>
        b.set(doc(db, 'players', docId), {
          tournamentId,
          playerId: cleanId,
          name: p.name.trim().slice(0, FIELD_LIMITS.NAME_MAX),
          country: p.country.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
          role: p.role,
          battingStyle: p.battingStyle,
          bowlingStyle: p.bowlingStyle,
          imageUrl: (p.imageUrl || '').trim().slice(0, 500),
          status: p.status,
          selectionCount: 0,
          totalPoints: 0,
          matchesPlayed: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  try {
    await commitInChunks(ops);
    await logAuditAction(tournamentId, 'PLAYERS_IMPORTED', 'Player', tournamentId, `Bulk imported ${created} new and ${updated} updated players`);
    return { created, updated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'players');
  }
}

export async function deletePlayer(playerDocId: string, tournamentId: string, playerName: string): Promise<void> {
  const path = `players/${playerDocId}`;
  try {
    await deleteDoc(doc(db, 'players', playerDocId));
    await logAuditAction(tournamentId, 'PLAYER_DELETED', 'Player', playerDocId, `Deleted player ${playerName}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==================== PARTICIPANTS & LEADERBOARD SEEDING ====================
export async function fetchParticipants(tournamentId: string): Promise<Participant[]> {
  const path = 'participants';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(1000)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Participant, 'id'>) }))
      .sort((a, b) => a.sn - b.sn);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchLeaderboardEntries(tournamentId: string): Promise<LeaderboardEntry[]> {
  const path = 'leaderboards';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(1000)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaderboardEntry, 'id'>) }))
      .sort((a, b) => a.currentPosition - b.currentPosition || a.sn - b.sn);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function refreshPlayerSelectionCounts(
  tournamentId: string,
  players: Player[],
  participants: Participant[]
): Promise<void> {
  const counts = new Map<string, number>();
  for (const part of participants) {
    const unique = new Set(part.selectedPlayerIds);
    unique.forEach((pid) => {
      counts.set(pid, (counts.get(pid) || 0) + 1);
    });
  }

  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  for (const pl of players) {
    const nextCount = counts.get(pl.playerId) || 0;
    if (nextCount !== pl.selectionCount) {
      ops.push((b) =>
        b.update(doc(db, 'players', pl.id), {
          tournamentId: pl.tournamentId,
          playerId: pl.playerId,
          name: pl.name,
          country: pl.country,
          role: pl.role,
          battingStyle: pl.battingStyle,
          bowlingStyle: pl.bowlingStyle,
          imageUrl: pl.imageUrl || '',
          status: pl.status,
          selectionCount: nextCount,
          totalPoints: pl.totalPoints,
          matchesPlayed: pl.matchesPlayed,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }
  if (ops.length > 0) {
    await commitInChunks(ops);
  }
}

export async function bulkImportParticipants(
  tournament: Tournament,
  records: Array<{
    sn: number;
    name: string;
    teamName: string;
    mobile: string;
    winnerPrediction: string;
    groupName: string;
    selectedPlayerIds: string[];
    importKey: string;
  }>,
  existingParticipants: Participant[],
  players: Player[],
  mode: 'skip-duplicates' | 'update-existing' = 'skip-duplicates'
): Promise<{ imported: number; updated: number; skipped: number }> {
  const byImportKey = new Map(existingParticipants.map((p) => [p.importKey, p]));
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  let imported = 0;
  let updated = 0;
  let skipped = 0;

  const knownFromDbAndBatch = [
    ...existingParticipants.map((p) => p.groupName),
    ...records.map((r) => r.groupName),
  ].filter((g) => g.trim().length > 0);
  const newGroups = new Set<string>();
  existingParticipants.forEach((p) => {
    if (p.groupName.trim()) {
      resolveParticipantGroups(p.groupName, knownFromDbAndBatch).forEach((g) => newGroups.add(g));
    }
  });

  for (const rec of records) {
    const existing = byImportKey.get(rec.importKey);
    if (existing && mode === 'skip-duplicates') {
      skipped++;
      continue;
    }

    if (rec.groupName.trim()) {
      resolveParticipantGroups(rec.groupName, knownFromDbAndBatch).forEach((g) => newGroups.add(g));
    }

    const participantId = existing
      ? existing.id
      : sanitizeId(`${tournament.id}_pt_${rec.sn}_${rec.teamName.slice(0, 16)}_${Math.random().toString(36).slice(2, 6)}`);

    const partBase = {
      tournamentId: tournament.id,
      sn: Number(rec.sn) || 0,
      name: rec.name.trim().slice(0, FIELD_LIMITS.NAME_MAX),
      teamName: rec.teamName.trim().slice(0, FIELD_LIMITS.NAME_MAX),
      mobile: rec.mobile.trim().slice(0, FIELD_LIMITS.MOBILE_MAX),
      winnerPrediction: rec.winnerPrediction.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
      groupName: rec.groupName.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
      selectedPlayerIds: rec.selectedPlayerIds.map((id) => sanitizeId(id)).slice(0, 20),
      importKey: rec.importKey.slice(0, 180),
      updatedAt: serverTimestamp(),
    };

    const teamId = sanitizeId(`${tournament.id}_ft_${participantId}`);
    const ftBase = {
      tournamentId: tournament.id,
      participantId,
      participantName: partBase.name,
      teamName: partBase.teamName,
      groupName: partBase.groupName,
      winnerPrediction: partBase.winnerPrediction,
      selectedPlayerIds: partBase.selectedPlayerIds,
      totalPoints: 0,
      matchesPlayed: 0,
      updatedAt: serverTimestamp(),
    };

    const lbId = sanitizeId(`${tournament.id}_${participantId}`);
    const lbBase = {
      tournamentId: tournament.id,
      participantId,
      sn: partBase.sn,
      participantName: partBase.name,
      teamName: partBase.teamName,
      groupName: partBase.groupName,
      winnerPrediction: partBase.winnerPrediction,
      totalPoints: 0,
      latestMatchPoints: 0,
      matchesPlayed: 0,
      currentPosition: 1,
      previousPosition: 1,
      groupPosition: 1,
      previousGroupPosition: 1,
      selectedPlayerIds: partBase.selectedPlayerIds,
      matchPointsHistory: [],
      updatedAt: serverTimestamp(),
    };

    if (existing) {
      updated++;
      ops.push((b) => b.update(doc(db, 'participants', participantId), partBase));
      ops.push((b) =>
        b.update(doc(db, 'fantasyTeams', teamId), {
          participantName: partBase.name,
          teamName: partBase.teamName,
          groupName: partBase.groupName,
          winnerPrediction: partBase.winnerPrediction,
          selectedPlayerIds: partBase.selectedPlayerIds,
          updatedAt: serverTimestamp(),
        })
      );
      ops.push((b) =>
        b.update(doc(db, 'leaderboards', lbId), {
          sn: partBase.sn,
          participantName: partBase.name,
          teamName: partBase.teamName,
          groupName: partBase.groupName,
          winnerPrediction: partBase.winnerPrediction,
          selectedPlayerIds: partBase.selectedPlayerIds,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      imported++;
      ops.push((b) => b.set(doc(db, 'participants', participantId), { ...partBase, createdAt: serverTimestamp() }));
      ops.push((b) => b.set(doc(db, 'fantasyTeams', teamId), { ...ftBase, createdAt: serverTimestamp() }));
      ops.push((b) => b.set(doc(db, 'leaderboards', lbId), { ...lbBase, createdAt: serverTimestamp() }));
    }
  }

  try {
    await commitInChunks(ops);
    // Sync newly discovered groups
    const mergedGroups = Array.from(newGroups);
    if (mergedGroups.length !== tournament.groups.length) {
      await updateTournament(tournament.id, { groups: mergedGroups }, tournament);
      for (const g of mergedGroups) {
        if (!tournament.groups.includes(g)) {
          const gid = sanitizeId(`${tournament.id}_grp_${g}`);
          await setDoc(doc(db, 'groups', gid), {
            tournamentId: tournament.id,
            name: g,
            description: `${g} division`,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    const updatedParticipants = await fetchParticipants(tournament.id);
    await refreshPlayerSelectionCounts(tournament.id, players, updatedParticipants);
    // Recalculate standings if there are already completed matches
    await recalculateTournamentStandings(tournament.id, `Participant import (${imported} added, ${updated} updated)`);
    await logAuditAction(
      tournament.id,
      'PARTICIPANTS_IMPORTED',
      'Participant',
      tournament.id,
      `Imported ${imported}, updated ${updated}, skipped ${skipped} participants`
    );
    return { imported, updated, skipped };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'participants');
  }
}

export async function updateParticipantRecord(
  tournamentId: string,
  participant: Participant,
  updates: Partial<Pick<Participant, 'name' | 'teamName' | 'mobile' | 'winnerPrediction' | 'groupName' | 'sn'>>
): Promise<void> {
  const path = `participants/${participant.id}`;
  const merged = {
    tournamentId,
    sn: Number(updates.sn ?? participant.sn),
    name: (updates.name ?? participant.name).trim().slice(0, FIELD_LIMITS.NAME_MAX),
    teamName: (updates.teamName ?? participant.teamName).trim().slice(0, FIELD_LIMITS.NAME_MAX),
    mobile: (updates.mobile ?? participant.mobile).trim().slice(0, FIELD_LIMITS.MOBILE_MAX),
    winnerPrediction: (updates.winnerPrediction ?? participant.winnerPrediction).trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    groupName: (updates.groupName ?? participant.groupName).trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    selectedPlayerIds: participant.selectedPlayerIds,
    importKey: participant.importKey,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'participants', participant.id), merged);
    const lbId = sanitizeId(`${tournamentId}_${participant.id}`);
    const lbSnap = await getDoc(doc(db, 'leaderboards', lbId));
    if (lbSnap.exists()) {
      await updateDoc(doc(db, 'leaderboards', lbId), {
        sn: merged.sn,
        participantName: merged.name,
        teamName: merged.teamName,
        groupName: merged.groupName,
        winnerPrediction: merged.winnerPrediction,
        updatedAt: serverTimestamp(),
      });
    }
    const ftId = sanitizeId(`${tournamentId}_ft_${participant.id}`);
    const ftSnap = await getDoc(doc(db, 'fantasyTeams', ftId));
    if (ftSnap.exists()) {
      await updateDoc(doc(db, 'fantasyTeams', ftId), {
        participantName: merged.name,
        teamName: merged.teamName,
        groupName: merged.groupName,
        winnerPrediction: merged.winnerPrediction,
        updatedAt: serverTimestamp(),
      });
    }
    await logAuditAction(tournamentId, 'PARTICIPANT_UPDATED', 'Participant', participant.id, `Updated participant ${merged.name} (${merged.teamName})`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteParticipant(tournamentId: string, participant: Participant): Promise<void> {
  const path = `participants/${participant.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'participants', participant.id));
    batch.delete(doc(db, 'fantasyTeams', sanitizeId(`${tournamentId}_ft_${participant.id}`)));
    batch.delete(doc(db, 'leaderboards', sanitizeId(`${tournamentId}_${participant.id}`)));
    await batch.commit();
    await logAuditAction(tournamentId, 'PARTICIPANT_DELETED', 'Participant', participant.id, `Deleted participant ${participant.name}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==================== MATCHES ====================
export async function fetchMatches(tournamentId: string): Promise<CricketMatch[]> {
  const path = 'matches';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(250)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CricketMatch, 'id'>) }))
      .sort((a, b) => a.matchNumber - b.matchNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrUpdateMatch(
  tournamentId: string,
  matchData: Omit<CricketMatch, 'id' | 'tournamentId' | 'createdAt' | 'updatedAt'>,
  existingMatch?: CricketMatch
): Promise<CricketMatch> {
  const matchId = existingMatch
    ? existingMatch.id
    : sanitizeId(`${tournamentId}_m_${matchData.matchNumber}_${Date.now().toString(36)}`);
  const path = `matches/${matchId}`;

  const payload: Record<string, unknown> = {
    tournamentId,
    matchNumber: Number(matchData.matchNumber),
    team1: matchData.team1.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    team2: matchData.team2.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    matchDate: matchData.matchDate.slice(0, 20),
    startTime: matchData.startTime.slice(0, 20),
    venue: matchData.venue.trim().slice(0, FIELD_LIMITS.VENUE_MAX),
    format: matchData.format,
    status: matchData.status,
    winningTeam: (matchData.winningTeam ?? '').trim().slice(0, FIELD_LIMITS.SHORT_MAX),
    matchResult: (matchData.matchResult ?? '').trim().slice(0, FIELD_LIMITS.RESULT_MAX),
    playerOfTheMatchId: (matchData.playerOfTheMatchId ?? '').trim().slice(0, 64),
    playerOfTheMatchName: (matchData.playerOfTheMatchName ?? '').trim().slice(0, FIELD_LIMITS.NAME_MAX),
    isLocked: Boolean(matchData.isLocked),
    hasDraft: Boolean(matchData.hasDraft),
    team1Extras: Math.max(0, Number(matchData.team1Extras ?? existingMatch?.team1Extras ?? 0) || 0),
    team2Extras: Math.max(0, Number(matchData.team2Extras ?? existingMatch?.team2Extras ?? 0) || 0),
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingMatch) {
      await updateDoc(doc(db, 'matches', matchId), payload);
      await logAuditAction(tournamentId, 'MATCH_UPDATED', 'Match', matchId, `Updated Match #${payload.matchNumber}: ${payload.team1} vs ${payload.team2}`);
    } else {
      await setDoc(doc(db, 'matches', matchId), { ...payload, createdAt: serverTimestamp() });
      await logAuditAction(tournamentId, 'MATCH_CREATED', 'Match', matchId, `Scheduled Match #${payload.matchNumber}: ${payload.team1} vs ${payload.team2}`);
    }
    const savedSnap = await getDoc(doc(db, 'matches', matchId));
    if (savedSnap.exists()) {
      return { id: matchId, ...(savedSnap.data() as Omit<CricketMatch, 'id'>) };
    }
    return { id: matchId, ...(payload as Omit<CricketMatch, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function bulkImportMatches(
  tournamentId: string,
  matchesList: Array<Omit<CricketMatch, 'id' | 'tournamentId' | 'createdAt' | 'updatedAt'>>,
  existingMatches: CricketMatch[]
): Promise<{ created: number; skipped: number }> {
  const existingNumbers = new Set(existingMatches.map((m) => m.matchNumber));
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  let created = 0;
  let skipped = 0;

  for (const m of matchesList) {
    if (existingNumbers.has(m.matchNumber)) {
      skipped++;
      continue;
    }
    existingNumbers.add(m.matchNumber);
    created++;
    const matchId = sanitizeId(`${tournamentId}_m_${m.matchNumber}_${Math.random().toString(36).slice(2, 6)}`);
    ops.push((b) =>
      b.set(doc(db, 'matches', matchId), {
        tournamentId,
        matchNumber: Number(m.matchNumber),
        team1: m.team1.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
        team2: m.team2.trim().slice(0, FIELD_LIMITS.SHORT_MAX),
        matchDate: m.matchDate.slice(0, 20),
        startTime: m.startTime.slice(0, 20),
        venue: m.venue.trim().slice(0, FIELD_LIMITS.VENUE_MAX),
        format: m.format,
        status: m.status,
        winningTeam: '',
        matchResult: '',
        playerOfTheMatchId: '',
        playerOfTheMatchName: '',
        isLocked: false,
        hasDraft: false,
        team1Extras: 0,
        team2Extras: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  }

  try {
    await commitInChunks(ops);
    await logAuditAction(tournamentId, 'MATCHES_IMPORTED', 'Match', tournamentId, `Imported ${created} matches (${skipped} duplicate match numbers skipped)`);
    return { created, skipped };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'matches');
  }
}

export async function deleteMatchCascade(tournamentId: string, match: CricketMatch): Promise<void> {
  const path = `matches/${match.id}`;
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const colName of ['matchScorecards', 'playerMatchStats', 'playerFantasyPoints', 'participantMatchPoints']) {
      const snap = await getDocs(query(collection(db, colName), where('matchId', '==', match.id)));
      snap.docs.forEach((d) => ops.push((b) => b.delete(d.ref)));
    }
    ops.push((b) => b.delete(doc(db, 'matches', match.id)));
    await commitInChunks(ops);
    await recalculateTournamentStandings(tournamentId, `Removed Match #${match.matchNumber}`);
    await logAuditAction(tournamentId, 'MATCH_DELETED', 'Match', match.id, `Deleted Match #${match.matchNumber}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==================== SCORING RULES ====================
export async function fetchScoringRuleConfig(
  tournamentId: string,
  format: TournamentFormat
): Promise<ScoringRuleConfig> {
  const ruleId = sanitizeId(`${tournamentId}_${format}`);
  const path = `scoringRules/${ruleId}`;
  try {
    const snap = await getDoc(doc(db, 'scoringRules', ruleId));
    if (snap.exists()) {
      const data = snap.data() as Omit<ScoringRuleConfig, 'id'>;
      return {
        id: snap.id,
        ...data,
        rules: mergeScoringRulesWithDefaults(format, data.rules),
      };
    }
    return {
      id: ruleId,
      tournamentId,
      format,
      rules: getDefaultScoringRules(format),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveScoringRuleConfig(
  tournamentId: string,
  format: TournamentFormat,
  rules: ScoringRules
): Promise<void> {
  const ruleId = sanitizeId(`${tournamentId}_${format}`);
  const path = `scoringRules/${ruleId}`;
  try {
    const existing = await getDoc(doc(db, 'scoringRules', ruleId));
    if (existing.exists()) {
      await updateDoc(doc(db, 'scoringRules', ruleId), {
        tournamentId,
        format,
        rules,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'scoringRules', ruleId), {
        tournamentId,
        format,
        rules,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await logAuditAction(tournamentId, 'SCORING_RULES_UPDATED', 'ScoringRule', ruleId, `Updated ${format} scoring configuration`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ==================== SCORECARDS & POINTS CALCULATION ENGINE ====================
export async function fetchMatchPlayerStats(matchId: string): Promise<PlayerMatchStat[]> {
  const path = 'playerMatchStats';
  try {
    const snap = await getDocs(query(collection(db, path), where('matchId', '==', matchId), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlayerMatchStat, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchTournamentPlayerFantasyPoints(tournamentId: string): Promise<PlayerFantasyPoint[]> {
  const path = 'playerFantasyPoints';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(3000)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlayerFantasyPoint, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchTournamentParticipantMatchPoints(tournamentId: string): Promise<ParticipantMatchPoint[]> {
  const path = 'participantMatchPoints';
  try {
    const snap = await getDocs(query(collection(db, path), where('tournamentId', '==', tournamentId), limit(5000)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ParticipantMatchPoint, 'id'>) }))
      .sort((a, b) => a.matchNumber - b.matchNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveMatchScorecardDraft(
  match: CricketMatch,
  stats: Array<Omit<PlayerMatchStat, 'id' | 'createdAt' | 'updatedAt'>>,
  matchMeta: {
    winningTeam: string;
    matchResult: string;
    playerOfTheMatchId: string;
    playerOfTheMatchName: string;
    status: CricketMatch['status'];
    team1Extras: number;
    team2Extras: number;
  }
): Promise<void> {
  const userEmail = auth.currentUser?.email || 'admin';
  const scorecardId = sanitizeId(`${match.id}_sc`);
  const t1Extras = Math.max(0, Number(matchMeta.team1Extras) || 0);
  const t2Extras = Math.max(0, Number(matchMeta.team2Extras) || 0);
  try {
    const existingSc = await getDoc(doc(db, 'matchScorecards', scorecardId));
    const existingStatsSnap = await getDocs(query(collection(db, 'playerMatchStats'), where('matchId', '==', match.id)));
    const existingStatsMap = new Map(existingStatsSnap.docs.map((d) => [d.id, d.data()]));

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    // Update match metadata as draft
    ops.push((b) =>
      b.update(doc(db, 'matches', match.id), {
        tournamentId: match.tournamentId,
        matchNumber: match.matchNumber,
        team1: match.team1,
        team2: match.team2,
        matchDate: match.matchDate,
        startTime: match.startTime,
        venue: match.venue,
        format: match.format,
        status: matchMeta.status,
        winningTeam: (matchMeta.winningTeam || '').slice(0, FIELD_LIMITS.SHORT_MAX),
        matchResult: (matchMeta.matchResult || '').slice(0, FIELD_LIMITS.RESULT_MAX),
        playerOfTheMatchId: (matchMeta.playerOfTheMatchId || '').slice(0, 64),
        playerOfTheMatchName: (matchMeta.playerOfTheMatchName || '').slice(0, FIELD_LIMITS.NAME_MAX),
        isLocked: match.isLocked,
        hasDraft: true,
        team1Extras: t1Extras,
        team2Extras: t2Extras,
        updatedAt: serverTimestamp(),
      })
    );

    const scBase = {
      tournamentId: match.tournamentId,
      matchId: match.id,
      status: 'Draft',
      isLocked: match.isLocked,
      winningTeam: (matchMeta.winningTeam || '').slice(0, FIELD_LIMITS.SHORT_MAX),
      matchResult: (matchMeta.matchResult || '').slice(0, FIELD_LIMITS.RESULT_MAX),
      playerOfTheMatchId: (matchMeta.playerOfTheMatchId || '').slice(0, 64),
      team1Extras: t1Extras,
      team2Extras: t2Extras,
      updatedBy: userEmail.slice(0, 128),
      updatedAt: serverTimestamp(),
    };
    if (existingSc.exists()) {
      ops.push((b) => b.update(doc(db, 'matchScorecards', scorecardId), scBase));
    } else {
      ops.push((b) => b.set(doc(db, 'matchScorecards', scorecardId), { ...scBase, createdAt: serverTimestamp() }));
    }

    for (const s of stats) {
      const statId = sanitizeId(`${match.id}_${s.playerId}`);
      const prev = existingStatsMap.get(statId);
      const statBase = {
        ...s,
        playerId: sanitizeId(s.playerId),
        playerName: s.playerName.slice(0, FIELD_LIMITS.NAME_MAX),
        country: s.country.slice(0, FIELD_LIMITS.SHORT_MAX),
        role: s.role.slice(0, 40),
        isPlayerOfMatch: s.playerId === matchMeta.playerOfTheMatchId,
        updatedAt: serverTimestamp(),
      };
      if (prev) {
        ops.push((b) => b.update(doc(db, 'playerMatchStats', statId), statBase));
      } else {
        ops.push((b) => b.set(doc(db, 'playerMatchStats', statId), { ...statBase, createdAt: serverTimestamp() }));
      }
    }

    await commitInChunks(ops);
    await logAuditAction(match.tournamentId, 'SCORECARD_DRAFT_SAVED', 'Match', match.id, `Saved draft scorecard for Match #${match.matchNumber}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `matchScorecards/${scorecardId}`);
  }
}

/**
 * Publishes a match scorecard, calculates/replaces playerFantasyPoints for this match,
 * and idempotently recalculates all participant match points, overall/group rankings,
 * and player aggregate totals for the tournament.
 */
export async function publishAndCalculateMatchScorecard(
  match: CricketMatch,
  stats: Array<Omit<PlayerMatchStat, 'id' | 'createdAt' | 'updatedAt'>>,
  matchMeta: {
    winningTeam: string;
    matchResult: string;
    playerOfTheMatchId: string;
    playerOfTheMatchName: string;
    lockAfterPublish: boolean;
    team1Extras?: number;
    team2Extras?: number;
  }
): Promise<void> {
  const userEmail = auth.currentUser?.email || 'admin';
  const scorecardId = sanitizeId(`${match.id}_sc`);
  const t1Extras = Math.max(0, Number(matchMeta.team1Extras ?? match.team1Extras ?? 0) || 0);
  const t2Extras = Math.max(0, Number(matchMeta.team2Extras ?? match.team2Extras ?? 0) || 0);

  try {
    const ruleCfg = await fetchScoringRuleConfig(match.tournamentId, match.format);
    const existingSc = await getDoc(doc(db, 'matchScorecards', scorecardId));
    const existingStatsSnap = await getDocs(query(collection(db, 'playerMatchStats'), where('matchId', '==', match.id)));
    const existingStatsMap = new Map(existingStatsSnap.docs.map((d) => [d.id, d.data()]));

    const existingPfpSnap = await getDocs(query(collection(db, 'playerFantasyPoints'), where('matchId', '==', match.id)));
    const existingPfpMap = new Map(existingPfpSnap.docs.map((d) => [d.id, d.data()]));

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    // 1. Update Match status to Completed
    ops.push((b) =>
      b.update(doc(db, 'matches', match.id), {
        tournamentId: match.tournamentId,
        matchNumber: match.matchNumber,
        team1: match.team1,
        team2: match.team2,
        matchDate: match.matchDate,
        startTime: match.startTime,
        venue: match.venue,
        format: match.format,
        status: 'Completed',
        winningTeam: (matchMeta.winningTeam || '').slice(0, FIELD_LIMITS.SHORT_MAX),
        matchResult: (matchMeta.matchResult || '').slice(0, FIELD_LIMITS.RESULT_MAX),
        playerOfTheMatchId: (matchMeta.playerOfTheMatchId || '').slice(0, 64),
        playerOfTheMatchName: (matchMeta.playerOfTheMatchName || '').slice(0, FIELD_LIMITS.NAME_MAX),
        isLocked: matchMeta.lockAfterPublish,
        hasDraft: false,
        team1Extras: t1Extras,
        team2Extras: t2Extras,
        updatedAt: serverTimestamp(),
      })
    );

    // 2. Update MatchScorecard record
    const scBase = {
      tournamentId: match.tournamentId,
      matchId: match.id,
      status: 'Published',
      isLocked: matchMeta.lockAfterPublish,
      winningTeam: (matchMeta.winningTeam || '').slice(0, FIELD_LIMITS.SHORT_MAX),
      matchResult: (matchMeta.matchResult || '').slice(0, FIELD_LIMITS.RESULT_MAX),
      playerOfTheMatchId: (matchMeta.playerOfTheMatchId || '').slice(0, 64),
      team1Extras: t1Extras,
      team2Extras: t2Extras,
      updatedBy: userEmail.slice(0, 128),
      updatedAt: serverTimestamp(),
    };
    if (existingSc.exists()) {
      ops.push((b) => b.update(doc(db, 'matchScorecards', scorecardId), scBase));
    } else {
      ops.push((b) => b.set(doc(db, 'matchScorecards', scorecardId), { ...scBase, createdAt: serverTimestamp() }));
    }

    // 3. Save PlayerMatchStats and replace PlayerFantasyPoints for this match
    const activePfpIds = new Set<string>();
    for (const s of stats) {
      const cleanPid = sanitizeId(s.playerId);
      const statId = sanitizeId(`${match.id}_${cleanPid}`);
      const prevStat = existingStatsMap.get(statId);
      const isPom = cleanPid === sanitizeId(matchMeta.playerOfTheMatchId || '');

      const statBase = {
        tournamentId: match.tournamentId,
        matchId: match.id,
        playerId: cleanPid,
        playerName: s.playerName.slice(0, FIELD_LIMITS.NAME_MAX),
        country: s.country.slice(0, FIELD_LIMITS.SHORT_MAX),
        role: s.role.slice(0, 40),
        entryStatus: s.entryStatus,
        playingXI: s.entryStatus === 'Played' ? Boolean(s.playingXI) : false,
        runs: Number(s.runs) || 0,
        ballsFaced: Number(s.ballsFaced) || 0,
        fours: Number(s.fours) || 0,
        sixes: Number(s.sixes) || 0,
        wickets: Number(s.wickets) || 0,
        overs: Number(s.overs) || 0,
        runsConceded: Number(s.runsConceded) || 0,
        maidens: Number(s.maidens) || 0,
        catches: Number(s.catches) || 0,
        runOuts: Number(s.runOuts) || 0,
        stumpings: Number(s.stumpings) || 0,
        isPlayerOfMatch: isPom,
        updatedAt: serverTimestamp(),
      };

      if (prevStat) {
        ops.push((b) => b.update(doc(db, 'playerMatchStats', statId), statBase));
      } else {
        ops.push((b) => b.set(doc(db, 'playerMatchStats', statId), { ...statBase, createdAt: serverTimestamp() }));
      }

      if (s.entryStatus === 'Played') {
        activePfpIds.add(statId);
        const calc = calculatePlayerMatchFantasyPoints(statBase, ruleCfg.rules, matchMeta.winningTeam);
        const prevPfp = existingPfpMap.get(statId);
        const pfpBase = {
          tournamentId: match.tournamentId,
          matchId: match.id,
          matchNumber: match.matchNumber,
          playerId: cleanPid,
          playerName: statBase.playerName,
          country: statBase.country,
          role: statBase.role,
          playingXI: statBase.playingXI,
          battingPoints: calc.battingPoints,
          bowlingPoints: calc.bowlingPoints,
          fieldingPoints: calc.fieldingPoints,
          bonusPoints: calc.bonusPoints,
          totalPoints: calc.totalPoints,
          breakdown: calc.breakdown,
          updatedAt: serverTimestamp(),
        };
        if (prevPfp) {
          ops.push((b) => b.update(doc(db, 'playerFantasyPoints', statId), pfpBase));
        } else {
          ops.push((b) => b.set(doc(db, 'playerFantasyPoints', statId), { ...pfpBase, createdAt: serverTimestamp() }));
        }
      }
    }

    // Delete any stale PlayerFantasyPoint docs if a player changed from Played -> DNP/Pending
    for (const [pfpId] of existingPfpMap.entries()) {
      if (!activePfpIds.has(pfpId)) {
        ops.push((b) => b.delete(doc(db, 'playerFantasyPoints', pfpId)));
      }
    }

    await commitInChunks(ops);

    // 4. Recalculate all participant match points, leaderboard rankings, and player aggregates
    await recalculateTournamentStandings(
      match.tournamentId,
      `Published & calculated Match #${match.matchNumber} (${match.team1} vs ${match.team2})`
    );

    await logAuditAction(
      match.tournamentId,
      'SCORECARD_PUBLISHED',
      'Match',
      match.id,
      `Published Match #${match.matchNumber} scorecard and recalculated standings`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `matches/${match.id}`);
  }
}

export async function toggleMatchLock(match: CricketMatch, locked: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'matches', match.id), {
      tournamentId: match.tournamentId,
      matchNumber: match.matchNumber,
      team1: match.team1,
      team2: match.team2,
      matchDate: match.matchDate,
      startTime: match.startTime,
      venue: match.venue,
      format: match.format,
      status: match.status,
      winningTeam: match.winningTeam || '',
      matchResult: match.matchResult || '',
      playerOfTheMatchId: match.playerOfTheMatchId || '',
      playerOfTheMatchName: match.playerOfTheMatchName || '',
      isLocked: locked,
      hasDraft: match.hasDraft,
      team1Extras: Math.max(0, Number(match.team1Extras ?? 0) || 0),
      team2Extras: Math.max(0, Number(match.team2Extras ?? 0) || 0),
      updatedAt: serverTimestamp(),
    });
    await logAuditAction(
      match.tournamentId,
      locked ? 'MATCH_LOCKED' : 'MATCH_UNLOCKED',
      'Match',
      match.id,
      `${locked ? 'Locked' : 'Unlocked'} Match #${match.matchNumber} scorecard`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `matches/${match.id}`);
  }
}

/**
 * Re-runs scoring rules across all Published/Completed matches in the tournament
 * (used when Scoring Rules are edited so every match reflects the updated rules).
 */
export async function recalculateAllMatchesWithCurrentRules(tournament: Tournament): Promise<void> {
  try {
    const matches = await fetchMatches(tournament.id);
    const completedMatches = matches.filter((m) => m.status === 'Completed');
    const ruleCfg = await fetchScoringRuleConfig(tournament.id, tournament.format);

    const existingPfpSnap = await getDocs(query(collection(db, 'playerFantasyPoints'), where('tournamentId', '==', tournament.id)));
    const existingPfpMap = new Map(existingPfpSnap.docs.map((d) => [d.id, d.data()]));

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    for (const match of completedMatches) {
      const matchRuleCfg =
        match.format === tournament.format
          ? ruleCfg
          : await fetchScoringRuleConfig(tournament.id, match.format);

      const stats = await fetchMatchPlayerStats(match.id);
      for (const s of stats) {
        if (s.entryStatus === 'Played') {
          const statId = sanitizeId(`${match.id}_${s.playerId}`);
          const calc = calculatePlayerMatchFantasyPoints(s, matchRuleCfg.rules, match.winningTeam);
          const prevPfp = existingPfpMap.get(statId);
          const pfpBase = {
            tournamentId: tournament.id,
            matchId: match.id,
            matchNumber: match.matchNumber,
            playerId: s.playerId,
            playerName: s.playerName,
            country: s.country,
            role: s.role,
            playingXI: s.playingXI,
            battingPoints: calc.battingPoints,
            bowlingPoints: calc.bowlingPoints,
            fieldingPoints: calc.fieldingPoints,
            bonusPoints: calc.bonusPoints,
            totalPoints: calc.totalPoints,
            breakdown: calc.breakdown,
            updatedAt: serverTimestamp(),
          };
          if (prevPfp) {
            ops.push((b) => b.update(doc(db, 'playerFantasyPoints', statId), pfpBase));
          } else {
            ops.push((b) => b.set(doc(db, 'playerFantasyPoints', statId), { ...pfpBase, createdAt: serverTimestamp() }));
          }
        }
      }
    }

    if (ops.length > 0) {
      await commitInChunks(ops);
    }

    await recalculateTournamentStandings(tournament.id, 'Recalculated all completed matches with updated scoring rules');
    await logAuditAction(tournament.id, 'FULL_RECALCULATION', 'Tournament', tournament.id, `Recalculated ${completedMatches.length} matches with updated scoring rules`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'playerFantasyPoints');
  }
}

/**
 * Core Idempotent Ranking & Aggregation Engine:
 * Computes standard competition rankings (handling ties properly: 1, 1, 3),
 * previous positions, group positions, match-by-match participant points,
 * and overall player totals.
 */
export async function recalculateTournamentStandings(
  tournamentId: string,
  reason = 'Recalculated standings'
): Promise<void> {
  try {
    const [tournamentSnap, players, participants, matches, allPfp, existingPmpSnap, existingLbSnap, existingFtSnap] =
      await Promise.all([
        getDoc(doc(db, 'tournaments', tournamentId)),
        fetchPlayers(tournamentId),
        fetchParticipants(tournamentId),
        fetchMatches(tournamentId),
        fetchTournamentPlayerFantasyPoints(tournamentId),
        getDocs(query(collection(db, 'participantMatchPoints'), where('tournamentId', '==', tournamentId))),
        getDocs(query(collection(db, 'leaderboards'), where('tournamentId', '==', tournamentId))),
        getDocs(query(collection(db, 'fantasyTeams'), where('tournamentId', '==', tournamentId))),
      ]);

    const tournamentObj: Tournament | null = tournamentSnap.exists()
      ? { id: tournamentSnap.id, ...(tournamentSnap.data() as Omit<Tournament, 'id'>) }
      : null;
    const ruleCfg = await fetchScoringRuleConfig(tournamentId, tournamentObj?.format || 'T20');

    const existingPmpMap = new Map(existingPmpSnap.docs.map((d) => [d.id, d.data()]));
    const existingLbMap = new Map(existingLbSnap.docs.map((d) => [d.id, d.data()]));
    const existingFtMap = new Map(existingFtSnap.docs.map((d) => [d.id, d.data()]));

    // Completed matches sorted chronologically by matchNumber
    const completedMatches = matches
      .filter((m) => m.status === 'Completed')
      .sort((a, b) => a.matchNumber - b.matchNumber);
    const completedMatchIds = new Set(completedMatches.map((m) => m.id));

    // Group PlayerFantasyPoint by matchId -> Map<playerId, PlayerFantasyPoint>
    // Also fetch raw PlayerMatchStats for completed matches so breakdown shows runs/wickets
    const pfpByMatch = new Map<string, Map<string, PlayerFantasyPoint>>();
    const playerTotals = new Map<string, { total: number; matches: number }>();

    for (const pfp of allPfp) {
      if (!completedMatchIds.has(pfp.matchId)) continue;
      if (!pfpByMatch.has(pfp.matchId)) pfpByMatch.set(pfp.matchId, new Map());
      pfpByMatch.get(pfp.matchId)!.set(pfp.playerId, pfp);

      const cur = playerTotals.get(pfp.playerId) || { total: 0, matches: 0 };
      cur.total += pfp.totalPoints;
      cur.matches += 1;
      playerTotals.set(pfp.playerId, cur);
    }

    // Load raw stats for completed matches to include runs/wickets in participant breakdown
    const rawStatsSnap = await getDocs(
      query(collection(db, 'playerMatchStats'), where('tournamentId', '==', tournamentId))
    );
    const rawStatsByMatchPlayer = new Map<string, PlayerMatchStat>();
    rawStatsSnap.docs.forEach((d) => {
      const st = d.data() as PlayerMatchStat;
      rawStatsByMatchPlayer.set(`${st.matchId}_${st.playerId}`, st);
    });

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    // 1. Update player aggregate points (including Man of the Series bonus if awarded) & matchesPlayed
    const mosPlayerId = (tournamentObj?.manOfSeriesPlayerId || '').trim();
    const mosBonusForPlayer = Number(ruleCfg.rules.manOfSeriesBonus) || 0;
    for (const pl of players) {
      const agg = playerTotals.get(pl.playerId) || { total: 0, matches: 0 };
      const mosExtra = mosPlayerId && pl.playerId === mosPlayerId ? mosBonusForPlayer : 0;
      const totalWithMos = agg.total + mosExtra;
      if (pl.totalPoints !== totalWithMos || pl.matchesPlayed !== agg.matches) {
        ops.push((b) =>
          b.update(doc(db, 'players', pl.id), {
            tournamentId: pl.tournamentId,
            playerId: pl.playerId,
            name: pl.name,
            country: pl.country,
            role: pl.role,
            battingStyle: pl.battingStyle,
            bowlingStyle: pl.bowlingStyle,
            imageUrl: pl.imageUrl || '',
            status: pl.status,
            selectionCount: pl.selectionCount,
            totalPoints: totalWithMos,
            matchesPlayed: agg.matches,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    // 2. Step chronologically through completed matches to compute ParticipantMatchPoints & historical ranks
    const cumulativeByParticipant = new Map<string, number>();
    const historyByParticipant = new Map<string, MatchHistoryPoint[]>();
    const prevOverallRankByParticipant = new Map<string, number>();
    const prevGroupRankByParticipant = new Map<string, number>();

    participants.forEach((p) => {
      cumulativeByParticipant.set(p.id, 0);
      historyByParticipant.set(p.id, []);
      prevOverallRankByParticipant.set(p.id, 1);
      prevGroupRankByParticipant.set(p.id, 1);
    });

    const activePmpIds = new Set<string>();

    // Helper for competition ranking with ties (1, 1, 3)
    const assignCompetitionRanks = (
      items: Array<{ id: string; group: string; score: number }>
    ): { overall: Map<string, number>; group: Map<string, number> } => {
      const sorted = [...items].sort((a, b) => b.score - a.score);
      const overall = new Map<string, number>();
      let prevScore: number | null = null;
      let prevRank = 0;
      sorted.forEach((item, idx) => {
        const rank = prevScore !== null && item.score === prevScore ? prevRank : idx + 1;
        prevScore = item.score;
        prevRank = rank;
        overall.set(item.id, rank);
      });

      const group = new Map<string, number>();
      const byGroup = new Map<string, Array<{ id: string; score: number }>>();
      const allKnownGroups = items.map((i) => i.group).filter(Boolean);
      sorted.forEach((item) => {
        const resolved = resolveParticipantGroups(item.group, allKnownGroups);
        const groupsForItem = resolved.length > 0 ? resolved : [item.group];
        groupsForItem.forEach((g) => {
          if (!byGroup.has(g)) byGroup.set(g, []);
          byGroup.get(g)!.push({ id: item.id, score: item.score });
        });
      });
      byGroup.forEach((list) => {
        let gPrevScore: number | null = null;
        let gPrevRank = 0;
        list.forEach((item, idx) => {
          const rank = gPrevScore !== null && item.score === gPrevScore ? gPrevRank : idx + 1;
          gPrevScore = item.score;
          gPrevRank = rank;
          if (!group.has(item.id)) {
            group.set(item.id, rank);
          }
        });
      });

      return { overall, group };
    };

    for (let mIdx = 0; mIdx < completedMatches.length; mIdx++) {
      const m = completedMatches[mIdx];
      const matchPfpMap = pfpByMatch.get(m.id) || new Map<string, PlayerFantasyPoint>();

      // Snapshot previous ranks right before the LAST match
      if (mIdx === completedMatches.length - 1 && mIdx > 0) {
        const prevRanks = assignCompetitionRanks(
          participants.map((p) => ({
            id: p.id,
            group: p.groupName,
            score: cumulativeByParticipant.get(p.id) || 0,
          }))
        );
        prevRanks.overall.forEach((r, id) => prevOverallRankByParticipant.set(id, r));
        prevRanks.group.forEach((r, id) => prevGroupRankByParticipant.set(id, r));
      }

      const matchBreakdowns = new Map<
        string,
        { points: number; breakdown: ParticipantPlayerMatchBreakdown[] }
      >();

      for (const part of participants) {
        const playerBreakdown: ParticipantPlayerMatchBreakdown[] = [];
        let matchSum = 0;
        const seenPlayerIds = new Set<string>();

        for (const pid of part.selectedPlayerIds) {
          if (seenPlayerIds.has(pid)) continue;
          seenPlayerIds.add(pid);
          const pfp = matchPfpMap.get(pid);
          if (pfp) {
            const raw = rawStatsByMatchPlayer.get(`${m.id}_${pid}`);
            matchSum += pfp.totalPoints;
            playerBreakdown.push({
              playerId: pfp.playerId,
              playerName: pfp.playerName,
              country: pfp.country,
              role: pfp.role,
              runs: raw?.runs ?? 0,
              wickets: raw?.wickets ?? 0,
              fielding: pfp.fieldingPoints,
              bonus: pfp.bonusPoints,
              totalPoints: pfp.totalPoints,
            });
          }
        }

        matchBreakdowns.set(part.id, { points: matchSum, breakdown: playerBreakdown });
        cumulativeByParticipant.set(part.id, (cumulativeByParticipant.get(part.id) || 0) + matchSum);
      }

      const ranksAfterThisMatch = assignCompetitionRanks(
        participants.map((p) => ({
          id: p.id,
          group: p.groupName,
          score: cumulativeByParticipant.get(p.id) || 0,
        }))
      );

      for (const part of participants) {
        const entry = matchBreakdowns.get(part.id)!;
        const rankAfter = ranksAfterThisMatch.overall.get(part.id) || 1;
        const cumScore = cumulativeByParticipant.get(part.id) || 0;

        historyByParticipant.get(part.id)!.push({
          matchId: m.id,
          matchNumber: m.matchNumber,
          points: entry.points,
          cumulativePoints: cumScore,
          rankAfterMatch: rankAfter,
        });

        const pmpId = sanitizeId(`${m.id}_${part.id}`);
        activePmpIds.add(pmpId);
        const prevPmp = existingPmpMap.get(pmpId);
        const pmpBase = {
          tournamentId,
          matchId: m.id,
          matchNumber: m.matchNumber,
          participantId: part.id,
          participantName: part.name,
          teamName: part.teamName,
          groupName: part.groupName,
          totalPoints: entry.points,
          playerBreakdown: entry.breakdown,
          rankAfterMatch: rankAfter,
          updatedAt: serverTimestamp(),
        };

        if (prevPmp) {
          ops.push((b) => b.update(doc(db, 'participantMatchPoints', pmpId), pmpBase));
        } else {
          ops.push((b) => b.set(doc(db, 'participantMatchPoints', pmpId), { ...pmpBase, createdAt: serverTimestamp() }));
        }
      }
    }

    // Delete any stale ParticipantMatchPoint docs for matches no longer Completed
    for (const [pmpId] of existingPmpMap.entries()) {
      if (!activePmpIds.has(pmpId)) {
        ops.push((b) => b.delete(doc(db, 'participantMatchPoints', pmpId)));
      }
    }

    // Apply tournament-level bonuses (Man of the Series + Final Winning Team prediction)
    const tournamentBonusByParticipant = new Map<string, number>();
    for (const part of participants) {
      const { totalBonusPoints } = calculateTournamentAwardBonuses(part, tournamentObj, ruleCfg.rules);
      tournamentBonusByParticipant.set(part.id, totalBonusPoints);
      if (totalBonusPoints !== 0) {
        cumulativeByParticipant.set(part.id, (cumulativeByParticipant.get(part.id) || 0) + totalBonusPoints);
      }
    }

    // 3. Final rankings -> update leaderboards and fantasyTeams
    const finalRanks = assignCompetitionRanks(
      participants.map((p) => ({
        id: p.id,
        group: p.groupName,
        score: cumulativeByParticipant.get(p.id) || 0,
      }))
    );

    const participantIds = new Set(participants.map((p) => p.id));

    for (const part of participants) {
      const hist = historyByParticipant.get(part.id) || [];
      const totalPoints = cumulativeByParticipant.get(part.id) || 0;
      const latestMatchPoints = hist.length > 0 ? hist[hist.length - 1].points : 0;
      const tournamentBonusPoints = tournamentBonusByParticipant.get(part.id) || 0;
      const currentPos = finalRanks.overall.get(part.id) || 1;
      const prevPos =
        completedMatches.length <= 1
          ? currentPos
          : prevOverallRankByParticipant.get(part.id) || currentPos;
      const groupPos = finalRanks.group.get(part.id) || 1;
      const prevGroupPos =
        completedMatches.length <= 1
          ? groupPos
          : prevGroupRankByParticipant.get(part.id) || groupPos;

      const lbId = sanitizeId(`${tournamentId}_${part.id}`);
      const prevLb = existingLbMap.get(lbId);
      const lbBase = {
        tournamentId,
        participantId: part.id,
        sn: part.sn,
        participantName: part.name,
        teamName: part.teamName,
        groupName: part.groupName,
        winnerPrediction: part.winnerPrediction,
        totalPoints,
        latestMatchPoints,
        tournamentBonusPoints,
        matchesPlayed: completedMatches.length,
        currentPosition: currentPos,
        previousPosition: prevPos,
        groupPosition: groupPos,
        previousGroupPosition: prevGroupPos,
        selectedPlayerIds: part.selectedPlayerIds,
        matchPointsHistory: hist.slice(-120),
        updatedAt: serverTimestamp(),
      };
      if (prevLb) {
        ops.push((b) => b.update(doc(db, 'leaderboards', lbId), lbBase));
      } else {
        ops.push((b) => b.set(doc(db, 'leaderboards', lbId), { ...lbBase, createdAt: serverTimestamp() }));
      }

      const ftId = sanitizeId(`${tournamentId}_ft_${part.id}`);
      const prevFt = existingFtMap.get(ftId);
      const ftBase = {
        tournamentId,
        participantId: part.id,
        participantName: part.name,
        teamName: part.teamName,
        groupName: part.groupName,
        winnerPrediction: part.winnerPrediction,
        selectedPlayerIds: part.selectedPlayerIds,
        totalPoints,
        matchesPlayed: completedMatches.length,
        updatedAt: serverTimestamp(),
      };
      if (prevFt) {
        ops.push((b) => b.update(doc(db, 'fantasyTeams', ftId), ftBase));
      } else {
        ops.push((b) => b.set(doc(db, 'fantasyTeams', ftId), { ...ftBase, createdAt: serverTimestamp() }));
      }
    }

    // Clean up orphaned leaderboard docs if a participant was removed
    for (const [lbId, lbData] of existingLbMap.entries()) {
      if (!participantIds.has(lbData.participantId)) {
        ops.push((b) => b.delete(doc(db, 'leaderboards', lbId)));
      }
    }

    if (ops.length > 0) {
      await commitInChunks(ops);
    }

    if (reason) {
      console.debug(`Standings updated: ${reason}`);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leaderboards');
  }
}

// ==================== SYSTEM SETTINGS: ADMINS, AUDIT LOGS, BACKUP ====================
export async function fetchAdministrators(): Promise<AdministratorRecord[]> {
  const path = 'administrators';
  try {
    const snap = await getDocs(query(collection(db, path), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AdministratorRecord, 'id'>) }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function addAdministrator(
  email: string,
  displayName: string,
  role: AdminRole
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const key = emailToKey(cleanEmail);
  const path = `administrators/${key}`;
  try {
    await setDoc(doc(db, 'administrators', key), {
      email: cleanEmail.slice(0, 160),
      adminId: '',
      authHandle: '',
      authType: 'google',
      uid: '',
      credentialVersion: 0,
      displayName: (displayName.trim() || cleanEmail).slice(0, FIELD_LIMITS.NAME_MAX),
      role,
      addedBy: getActorIdentifier().slice(0, 128),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logAuditAction('SYSTEM', 'ADMIN_ADDED', 'Administrator', key, `Granted ${role} Google access to ${cleanEmail}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createCredentialAdmin(input: {
  adminId: string;
  displayName: string;
  password: string;
  role: AdminRole;
}): Promise<void> {
  const rawId = input.adminId.trim();
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(rawId)) {
    throw new Error('Admin Name (ID) must be 2–64 characters using only letters, numbers, underscores (_), or hyphens (-).');
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const adminIdKey = normalizeAdminIdKey(rawId);
  const existingIdx = await getDoc(doc(db, 'adminLoginIndex', adminIdKey));
  if (existingIdx.exists()) {
    throw new Error(`An administrator with ID "${rawId}" already exists.`);
  }

  const docId = sanitizeId(`adm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const authHandle = docId;
  const authEmail = buildCredentialEmail(authHandle, 1);
  const cleanDisplayName = (input.displayName.trim() || rawId).slice(0, FIELD_LIMITS.NAME_MAX);

  const secAuth = getSecondaryAuth();
  let newUid = '';
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, authEmail, input.password);
    newUid = cred.user.uid;
    await updateProfile(cred.user, { displayName: `${cleanDisplayName} (${adminIdKey})` });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
      throw new Error(
        'Email/Password sign-in must be enabled in Firebase Console (Authentication -> Sign-in method -> Email/Password) before creating ID/Password admins.'
      );
    }
    throw err;
  } finally {
    await signOut(secAuth).catch(() => undefined);
  }

  const path = `administrators/${docId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'administrators', docId), {
      email: authEmail,
      adminId: adminIdKey,
      authHandle,
      authType: 'credentials',
      uid: newUid,
      credentialVersion: 1,
      displayName: cleanDisplayName,
      role: input.role,
      addedBy: getActorIdentifier().slice(0, 128),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'adminDirectory', newUid), {
      adminId: adminIdKey,
      displayName: cleanDisplayName,
      role: input.role,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'adminLoginIndex', adminIdKey), {
      adminId: adminIdKey,
      authHandle,
      credentialVersion: 1,
      role: input.role,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await logAuditAction(
      'SYSTEM',
      'ADMIN_CREATED',
      'Administrator',
      docId,
      `Created ${input.role} account for ID "${adminIdKey}" (${cleanDisplayName})`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAdministratorAccount(
  existing: AdministratorRecord,
  updates: {
    adminId?: string;
    displayName: string;
    role: AdminRole;
    newPassword?: string;
  }
): Promise<void> {
  if (existing.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && updates.role !== 'MainAdmin') {
    throw new Error('The primary bootstrapped Main Admin role cannot be downgraded.');
  }

  const cleanDisplayName = (updates.displayName.trim() || existing.displayName).slice(0, FIELD_LIMITS.NAME_MAX);
  const path = `administrators/${existing.id}`;

  if (existing.authType === 'credentials' || Boolean(existing.adminId)) {
    const oldAdminIdKey = normalizeAdminIdKey(existing.adminId || '');
    const rawNewId = (updates.adminId ?? existing.adminId ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(rawNewId)) {
      throw new Error('Admin Name (ID) must be 2–64 characters using only letters, numbers, underscores (_), or hyphens (-).');
    }
    const nextAdminIdKey = normalizeAdminIdKey(rawNewId);

    if (nextAdminIdKey !== oldAdminIdKey) {
      const collision = await getDoc(doc(db, 'adminLoginIndex', nextAdminIdKey));
      if (collision.exists()) {
        throw new Error(`Admin Name (ID) "${rawNewId}" is already in use.`);
      }
    }

    const authHandle = existing.authHandle || sanitizeId(`adm_${Date.now().toString(36)}`);
    let nextVersion = existing.credentialVersion || 1;
    let nextUid = existing.uid || '';
    let nextEmail = existing.email;
    const passwordTrimmed = updates.newPassword?.trim() || '';

    if (passwordTrimmed) {
      if (passwordTrimmed.length < 6) {
        throw new Error('New password must be at least 6 characters.');
      }
      nextVersion += 1;
      nextEmail = buildCredentialEmail(authHandle, nextVersion);
      const secAuth = getSecondaryAuth();
      try {
        const cred = await createUserWithEmailAndPassword(secAuth, nextEmail, passwordTrimmed);
        nextUid = cred.user.uid;
        await updateProfile(cred.user, { displayName: `${cleanDisplayName} (${nextAdminIdKey})` });
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
          throw new Error(
            'Email/Password sign-in must be enabled in Firebase Console before resetting credential passwords.'
          );
        }
        throw err;
      } finally {
        await signOut(secAuth).catch(() => undefined);
      }
    }

    try {
      const oldUid = existing.uid || '';
      const dirSnap = nextUid ? await getDoc(doc(db, 'adminDirectory', nextUid)) : null;
      const idxSnap = await getDoc(doc(db, 'adminLoginIndex', nextAdminIdKey));

      const batch = writeBatch(db);
      batch.update(doc(db, 'administrators', existing.id), {
        email: nextEmail,
        adminId: nextAdminIdKey,
        authHandle,
        authType: 'credentials',
        uid: nextUid,
        credentialVersion: nextVersion,
        displayName: cleanDisplayName,
        role: updates.role,
        addedBy: existing.addedBy || getActorIdentifier().slice(0, 128),
        updatedAt: serverTimestamp(),
      });

      if (oldUid && oldUid !== nextUid) {
        batch.delete(doc(db, 'adminDirectory', oldUid));
      }
      if (nextUid) {
        if (dirSnap?.exists()) {
          batch.update(doc(db, 'adminDirectory', nextUid), {
            adminId: nextAdminIdKey,
            displayName: cleanDisplayName,
            role: updates.role,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'adminDirectory', nextUid), {
            adminId: nextAdminIdKey,
            displayName: cleanDisplayName,
            role: updates.role,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (oldAdminIdKey && oldAdminIdKey !== nextAdminIdKey) {
        batch.delete(doc(db, 'adminLoginIndex', oldAdminIdKey));
      }
      if (idxSnap.exists()) {
        batch.update(doc(db, 'adminLoginIndex', nextAdminIdKey), {
          adminId: nextAdminIdKey,
          authHandle,
          credentialVersion: nextVersion,
          role: updates.role,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'adminLoginIndex', nextAdminIdKey), {
          adminId: nextAdminIdKey,
          authHandle,
          credentialVersion: nextVersion,
          role: updates.role,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      await logAuditAction(
        'SYSTEM',
        'ADMIN_UPDATED',
        'Administrator',
        existing.id,
        `Updated admin "${nextAdminIdKey}" (${updates.role}${passwordTrimmed ? ', password reset' : ''})`
      );
      return;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  // Google-email admin update
  try {
    await updateDoc(doc(db, 'administrators', existing.id), {
      email: existing.email,
      adminId: existing.adminId || '',
      authHandle: existing.authHandle || '',
      authType: 'google',
      uid: existing.uid || '',
      credentialVersion: existing.credentialVersion || 0,
      displayName: cleanDisplayName,
      role: updates.role,
      addedBy: existing.addedBy || getActorIdentifier().slice(0, 128),
      updatedAt: serverTimestamp(),
    });
    await logAuditAction(
      'SYSTEM',
      'ADMIN_UPDATED',
      'Administrator',
      existing.id,
      `Updated Google admin ${existing.email} to ${updates.role}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeAdministrator(admin: AdministratorRecord): Promise<void> {
  if (admin.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL) {
    throw new Error('Cannot remove the primary bootstrapped Main Admin.');
  }
  const path = `administrators/${admin.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'administrators', admin.id));
    if (admin.uid) {
      batch.delete(doc(db, 'adminDirectory', admin.uid));
    }
    if (admin.adminId) {
      batch.delete(doc(db, 'adminLoginIndex', normalizeAdminIdKey(admin.adminId)));
    }
    await batch.commit();
    const label = admin.adminId || admin.email;
    await logAuditAction('SYSTEM', 'ADMIN_REMOVED', 'Administrator', admin.id, `Deleted admin account ${label}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchAuditLogs(tournamentId?: string): Promise<AuditLog[]> {
  const path = 'auditLogs';
  try {
    const q = tournamentId
      ? query(collection(db, path), where('tournamentId', '==', tournamentId), limit(150))
      : query(collection(db, path), orderBy('createdAt', 'desc'), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
      .sort((a, b) => {
        const ta = a.createdAt instanceof Timestamp ? a.createdAt.toMillis() : 0;
        const tb = b.createdAt instanceof Timestamp ? b.createdAt.toMillis() : 0;
        return tb - ta;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function exportDatabaseBackup(tournamentId: string): Promise<Record<string, unknown>> {
  const [tournaments, players, participants, matches, scoringRules, playerFantasyPoints, participantMatchPoints, leaderboards] =
    await Promise.all([
      fetchTournaments(),
      fetchPlayers(tournamentId),
      fetchParticipants(tournamentId),
      fetchMatches(tournamentId),
      getDocs(query(collection(db, 'scoringRules'), where('tournamentId', '==', tournamentId))),
      fetchTournamentPlayerFantasyPoints(tournamentId),
      fetchTournamentParticipantMatchPoints(tournamentId),
      fetchLeaderboardEntries(tournamentId),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    tournament: tournaments.find((t) => t.id === tournamentId) || null,
    players,
    participants,
    matches,
    scoringRules: scoringRules.docs.map((d) => ({ id: d.id, ...d.data() })),
    playerFantasyPoints,
    participantMatchPoints,
    leaderboards,
  };
}

export async function exportPublicDatabaseBackup(tournamentId: string): Promise<Record<string, unknown>> {
  const [tournaments, players, matches, playerFantasyPoints, participantMatchPoints, leaderboards] =
    await Promise.all([
      fetchTournaments(),
      fetchPlayers(tournamentId),
      fetchMatches(tournamentId),
      fetchTournamentPlayerFantasyPoints(tournamentId),
      fetchTournamentParticipantMatchPoints(tournamentId),
      fetchLeaderboardEntries(tournamentId),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    scope: 'public-non-pii',
    tournament: tournaments.find((t) => t.id === tournamentId) || null,
    players,
    matches,
    playerFantasyPoints,
    participantMatchPoints,
    leaderboards,
  };
}

export async function verifyParticipantTeamName(teamNameInput: string): Promise<ParticipantSession> {
  const normalizeTeam = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const cleanTarget = normalizeTeam(teamNameInput);
  if (!cleanTarget) {
    throw new Error('Please enter your Fantasy Team Name.');
  }

  const tournaments = await fetchTournaments();
  if (tournaments.length === 0) {
    throw new Error('No tournaments are available yet. Please check back once teams are imported.');
  }

  // Prefer Active tournaments first, then Upcoming / Closed
  const orderedTournaments = [...tournaments].sort((a, b) => {
    const rank = (s: Tournament['status']) => (s === 'Active' ? 0 : s === 'Upcoming' ? 1 : 2);
    return rank(a.status) - rank(b.status);
  });

  const lists = await Promise.all(orderedTournaments.map((t) => fetchLeaderboardEntries(t.id)));
  for (let i = 0; i < orderedTournaments.length; i++) {
    const found = lists[i].find((entry) => normalizeTeam(entry.teamName) === cleanTarget);
    if (found) {
      return {
        participantId: found.participantId,
        participantName: found.participantName,
        teamName: found.teamName,
        groupName: found.groupName,
        tournamentId: orderedTournaments[i].id,
      };
    }
  }

  throw new Error('Fantasy Team Name not found. Enter the exact registered team name (no password required).');
}

// ==================== SAMPLE WORKFLOW SEEDER (EXPLICIT ACTION) ====================
export async function seedSampleTournamentWorkflow(): Promise<Tournament> {
  const tournament = await createTournament({
    name: 'Champions Trophy Fantasy League',
    year: 2026,
    format: 'T20',
    teams: ['India', 'Australia', 'England', 'Pakistan', 'South Africa', 'New Zealand'],
    groups: ['A', 'B', 'C'],
    startDate: '2026-03-01',
    endDate: '2026-03-29',
    status: 'Active',
  });

  const samplePlayersData: Array<{
    playerId: string;
    name: string;
    country: string;
    role: Player['role'];
    battingStyle: Player['battingStyle'];
    bowlingStyle: Player['bowlingStyle'];
  }> = [
    { playerId: '1', name: 'Virat Kohli', country: 'India', role: 'Batsman', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '2', name: 'Rohit Sharma', country: 'India', role: 'Batsman', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '3', name: 'Jasprit Bumrah', country: 'India', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '4', name: 'Hardik Pandya', country: 'India', role: 'All-rounder', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '5', name: 'Rishabh Pant', country: 'India', role: 'Wicketkeeper', battingStyle: 'Left', bowlingStyle: 'Other' },
    { playerId: '6', name: 'Suryakumar Yadav', country: 'India', role: 'Batsman', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '7', name: 'Pat Cummins', country: 'Australia', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '8', name: 'Travis Head', country: 'Australia', role: 'Batsman', battingStyle: 'Left', bowlingStyle: 'Spin' },
    { playerId: '9', name: 'Mitchell Marsh', country: 'Australia', role: 'All-rounder', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '10', name: 'Glenn Maxwell', country: 'Australia', role: 'All-rounder', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '11', name: 'Josh Inglis', country: 'Australia', role: 'Wicketkeeper', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '12', name: 'Adam Zampa', country: 'Australia', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '13', name: 'Jos Buttler', country: 'England', role: 'Wicketkeeper', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '14', name: 'Phil Salt', country: 'England', role: 'Batsman', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '15', name: 'Jofra Archer', country: 'England', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '16', name: 'Ben Stokes', country: 'England', role: 'All-rounder', battingStyle: 'Left', bowlingStyle: 'Fast' },
    { playerId: '17', name: 'Adil Rashid', country: 'England', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '18', name: 'Babar Azam', country: 'Pakistan', role: 'Batsman', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '19', name: 'Mohammad Rizwan', country: 'Pakistan', role: 'Wicketkeeper', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '20', name: 'Shaheen Afridi', country: 'Pakistan', role: 'Bowler', battingStyle: 'Left', bowlingStyle: 'Fast' },
    { playerId: '21', name: 'Shadab Khan', country: 'Pakistan', role: 'All-rounder', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '22', name: 'Naseem Shah', country: 'Pakistan', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '23', name: 'Heinrich Klaasen', country: 'South Africa', role: 'Wicketkeeper', battingStyle: 'Right', bowlingStyle: 'Other' },
    { playerId: '24', name: 'Kagiso Rabada', country: 'South Africa', role: 'Bowler', battingStyle: 'Left', bowlingStyle: 'Fast' },
    { playerId: '25', name: 'Aiden Markram', country: 'South Africa', role: 'All-rounder', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '26', name: 'Kane Williamson', country: 'New Zealand', role: 'Batsman', battingStyle: 'Right', bowlingStyle: 'Spin' },
    { playerId: '27', name: 'Trent Boult', country: 'New Zealand', role: 'Bowler', battingStyle: 'Right', bowlingStyle: 'Fast' },
    { playerId: '28', name: 'Rachin Ravindra', country: 'New Zealand', role: 'All-rounder', battingStyle: 'Left', bowlingStyle: 'Spin' },
    { playerId: '29', name: 'Devon Conway', country: 'New Zealand', role: 'Wicketkeeper', battingStyle: 'Left', bowlingStyle: 'Other' },
    { playerId: '30', name: 'Mitchell Santner', country: 'New Zealand', role: 'All-rounder', battingStyle: 'Left', bowlingStyle: 'Spin' },
  ];

  await bulkImportPlayers(
    tournament.id,
    samplePlayersData.map((p) => ({ ...p, imageUrl: '', status: 'Active' as const })),
    []
  );
  const seededPlayers = await fetchPlayers(tournament.id);

  const sampleParticipants = [
    { sn: 1, name: 'Aarav Mehta', teamName: 'Mumbai Mavericks', mobile: '+91-9820111001', winnerPrediction: 'India', groupName: 'A', selectedPlayerIds: ['1','2','3','4','5','7','8','10','13','15','18','20','23','24','28'] },
    { sn: 2, name: 'Zainab Khan', teamName: 'Lahore Lions XI', mobile: '+92-3001112002', winnerPrediction: 'Pakistan', groupName: 'A', selectedPlayerIds: ['1','3','6','8','12','13','18','19','20','21','22','24','26','27','28'] },
    { sn: 3, name: 'Liam O’Connor', teamName: 'Melbourne Strikers', mobile: '+61-4120003003', winnerPrediction: 'Australia', groupName: 'A', selectedPlayerIds: ['2','3','7','8','9','10','11','12','13','15','16','24','26','27','30'] },
    { sn: 4, name: 'Priya Nair', teamName: 'Chennai Super Stars', mobile: '+91-9840111004', winnerPrediction: 'India', groupName: 'B', selectedPlayerIds: ['1','2','3','4','5','6','12','13','17','19','20','23','25','28','30'] },
    { sn: 5, name: 'Oliver Grant', teamName: 'London Royals', mobile: '+44-7700900505', winnerPrediction: 'England', groupName: 'B', selectedPlayerIds: ['1','3','7','8','13','14','15','16','17','20','23','24','26','27','29'] },
    { sn: 6, name: 'Tariq Mahmood', teamName: 'Karachi Kingsmen', mobile: '+92-3214446006', winnerPrediction: 'Pakistan', groupName: 'B', selectedPlayerIds: ['3','4','6','10','13','15','18','19','20','21','22','23','24','27','28'] },
    { sn: 7, name: 'Ananya Verma', teamName: 'Bengaluru Titans', mobile: '+91-9900222707', winnerPrediction: 'India', groupName: 'C', selectedPlayerIds: ['1','2','3','4','6','8','9','10','13','15','19','21','24','28','29'] },
    { sn: 8, name: 'Daniel Van Dijk', teamName: 'Cape Proteas XI', mobile: '+27-825558008', winnerPrediction: 'South Africa', groupName: 'C', selectedPlayerIds: ['1','3','7','10','13','15','18','20','23','24','25','26','27','28','30'] },
    { sn: 9, name: 'Sophie Mitchell', teamName: 'Auckland Blackcaps', mobile: '+64-215559009', winnerPrediction: 'New Zealand', groupName: 'C', selectedPlayerIds: ['1','3','7','8','12','13','16','20','23','24','26','27','28','29','30'] },
  ];

  await bulkImportParticipants(
    tournament,
    sampleParticipants.map((p) => ({
      ...p,
      importKey: `${p.sn}_${p.teamName.toLowerCase()}`,
    })),
    [],
    seededPlayers,
    'update-existing'
  );

  // Schedule 4 matches
  const m1 = await createOrUpdateMatch(tournament.id, {
    matchNumber: 1,
    team1: 'India',
    team2: 'Pakistan',
    matchDate: '2026-03-02',
    startTime: '19:30',
    venue: 'Dubai International Stadium',
    format: 'T20',
    status: 'Upcoming',
    isLocked: false,
    hasDraft: false,
  });

  const m2 = await createOrUpdateMatch(tournament.id, {
    matchNumber: 2,
    team1: 'Australia',
    team2: 'England',
    matchDate: '2026-03-04',
    startTime: '19:30',
    venue: 'Melbourne Cricket Ground',
    format: 'T20',
    status: 'Upcoming',
    isLocked: false,
    hasDraft: false,
  });

  await createOrUpdateMatch(tournament.id, {
    matchNumber: 3,
    team1: 'South Africa',
    team2: 'New Zealand',
    matchDate: '2026-03-07',
    startTime: '15:30',
    venue: 'Newlands, Cape Town',
    format: 'T20',
    status: 'Live',
    isLocked: false,
    hasDraft: false,
  });

  await createOrUpdateMatch(tournament.id, {
    matchNumber: 4,
    team1: 'India',
    team2: 'Australia',
    matchDate: '2026-03-10',
    startTime: '19:30',
    venue: 'Wankhede Stadium, Mumbai',
    format: 'T20',
    status: 'Upcoming',
    isLocked: false,
    hasDraft: false,
  });

  // Publish Match 1 Scorecard (India vs Pakistan)
  const m1Stats = seededPlayers
    .filter((p) => p.country === 'India' || p.country === 'Pakistan')
    .map((p) => {
      const presets: Record<string, Partial<PlayerMatchStat>> = {
        '1': { entryStatus: 'Played', playingXI: true, runs: 82, ballsFaced: 53, fours: 6, sixes: 4, catches: 1, isPlayerOfMatch: true },
        '2': { entryStatus: 'Played', playingXI: true, runs: 34, ballsFaced: 21, fours: 4, sixes: 2, catches: 1 },
        '3': { entryStatus: 'Played', playingXI: true, runs: 0, ballsFaced: 0, wickets: 3, overs: 4, runsConceded: 19, maidens: 1 },
        '4': { entryStatus: 'Played', playingXI: true, runs: 28, ballsFaced: 16, fours: 2, sixes: 2, wickets: 2, overs: 4, runsConceded: 29, catches: 1 },
        '5': { entryStatus: 'Played', playingXI: true, runs: 19, ballsFaced: 14, fours: 2, sixes: 0, catches: 2, stumpings: 1 },
        '6': { entryStatus: 'Played', playingXI: true, runs: 14, ballsFaced: 10, fours: 2, sixes: 0 },
        '18': { entryStatus: 'Played', playingXI: true, runs: 54, ballsFaced: 41, fours: 6, sixes: 1 },
        '19': { entryStatus: 'Played', playingXI: true, runs: 42, ballsFaced: 31, fours: 4, sixes: 1, catches: 1 },
        '20': { entryStatus: 'Played', playingXI: true, runs: 6, ballsFaced: 4, wickets: 2, overs: 4, runsConceded: 32 },
        '21': { entryStatus: 'Played', playingXI: true, runs: 18, ballsFaced: 12, wickets: 1, overs: 4, runsConceded: 35, runOuts: 1 },
        '22': { entryStatus: 'Played', playingXI: true, runs: 0, ballsFaced: 2, wickets: 1, overs: 4, runsConceded: 38 },
      };
      const pr = presets[p.playerId] || { entryStatus: 'Did Not Play', playingXI: false };
      return {
        tournamentId: tournament.id,
        matchId: m1.id,
        playerId: p.playerId,
        playerName: p.name,
        country: p.country,
        role: p.role,
        entryStatus: pr.entryStatus || 'Did Not Play',
        playingXI: Boolean(pr.playingXI),
        runs: pr.runs || 0,
        ballsFaced: pr.ballsFaced || 0,
        fours: pr.fours || 0,
        sixes: pr.sixes || 0,
        wickets: pr.wickets || 0,
        overs: pr.overs || 0,
        runsConceded: pr.runsConceded || 0,
        maidens: pr.maidens || 0,
        catches: pr.catches || 0,
        runOuts: pr.runOuts || 0,
        stumpings: pr.stumpings || 0,
        isPlayerOfMatch: Boolean(pr.isPlayerOfMatch),
      };
    });

  await publishAndCalculateMatchScorecard(m1, m1Stats, {
    winningTeam: 'India',
    matchResult: 'India won by 4 wickets',
    playerOfTheMatchId: '1',
    playerOfTheMatchName: 'Virat Kohli',
    lockAfterPublish: true,
  });

  // Publish Match 2 Scorecard (Australia vs England)
  const m2Stats = seededPlayers
    .filter((p) => p.country === 'Australia' || p.country === 'England')
    .map((p) => {
      const presets: Record<string, Partial<PlayerMatchStat>> = {
        '7': { entryStatus: 'Played', playingXI: true, runs: 12, ballsFaced: 7, wickets: 3, overs: 4, runsConceded: 24, catches: 1 },
        '8': { entryStatus: 'Played', playingXI: true, runs: 76, ballsFaced: 42, fours: 8, sixes: 4, isPlayerOfMatch: true },
        '9': { entryStatus: 'Played', playingXI: true, runs: 31, ballsFaced: 22, fours: 3, sixes: 1, wickets: 1, overs: 2, runsConceded: 16 },
        '10': { entryStatus: 'Played', playingXI: true, runs: 44, ballsFaced: 20, fours: 3, sixes: 4, wickets: 1, overs: 3, runsConceded: 22, catches: 2 },
        '11': { entryStatus: 'Played', playingXI: true, runs: 22, ballsFaced: 15, fours: 2, sixes: 1, catches: 1, stumpings: 1 },
        '12': { entryStatus: 'Played', playingXI: true, runs: 0, ballsFaced: 0, wickets: 2, overs: 4, runsConceded: 27 },
        '13': { entryStatus: 'Played', playingXI: true, runs: 63, ballsFaced: 38, fours: 5, sixes: 3, catches: 2 },
        '14': { entryStatus: 'Played', playingXI: true, runs: 29, ballsFaced: 18, fours: 4, sixes: 1 },
        '15': { entryStatus: 'Played', playingXI: true, runs: 4, ballsFaced: 3, wickets: 2, overs: 4, runsConceded: 31 },
        '16': { entryStatus: 'Played', playingXI: true, runs: 38, ballsFaced: 26, fours: 3, sixes: 2, wickets: 1, overs: 3, runsConceded: 26 },
        '17': { entryStatus: 'Played', playingXI: true, runs: 5, ballsFaced: 4, wickets: 2, overs: 4, runsConceded: 28 },
      };
      const pr = presets[p.playerId] || { entryStatus: 'Did Not Play', playingXI: false };
      return {
        tournamentId: tournament.id,
        matchId: m2.id,
        playerId: p.playerId,
        playerName: p.name,
        country: p.country,
        role: p.role,
        entryStatus: pr.entryStatus || 'Did Not Play',
        playingXI: Boolean(pr.playingXI),
        runs: pr.runs || 0,
        ballsFaced: pr.ballsFaced || 0,
        fours: pr.fours || 0,
        sixes: pr.sixes || 0,
        wickets: pr.wickets || 0,
        overs: pr.overs || 0,
        runsConceded: pr.runsConceded || 0,
        maidens: pr.maidens || 0,
        catches: pr.catches || 0,
        runOuts: pr.runOuts || 0,
        stumpings: pr.stumpings || 0,
        isPlayerOfMatch: Boolean(pr.isPlayerOfMatch),
      };
    });

  await publishAndCalculateMatchScorecard(m2, m2Stats, {
    winningTeam: 'Australia',
    matchResult: 'Australia won by 18 runs',
    playerOfTheMatchId: '8',
    playerOfTheMatchName: 'Travis Head',
    lockAfterPublish: false,
  });

  return tournament;
}
