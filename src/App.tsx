import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  ClipboardEdit,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorPlay,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trophy,
  UserCheck,
  Users,
  UserSquare2,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { auth, googleProvider, testConnection } from './lib/firebase';
import {
  createTournament,
  deleteTournamentCascade,
  fetchLeaderboardEntries,
  fetchMatches,
  fetchMyAdminRole,
  fetchParticipants,
  fetchPlayers,
  fetchTournamentParticipantMatchPoints,
  fetchTournamentPlayerFantasyPoints,
  fetchTournaments,
  seedSampleTournamentWorkflow,
  signInWithAdminCredentials,
  updateTournament,
  verifyParticipantTeamName,
} from './lib/firestoreService';
import {
  AdminRole,
  CricketMatch,
  LeaderboardEntry,
  Participant,
  ParticipantMatchPoint,
  ParticipantSession,
  Player,
  PlayerFantasyPoint,
  SignInPortal,
  Tournament,
} from './types/fantasy';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastContainer, ToastMessage } from './components/UiPrimitives';
import { AdminDashboard } from './components/AdminDashboard';
import { TournamentManager } from './components/TournamentManager';
import { PlayerManager } from './components/PlayerManager';
import { ParticipantManager } from './components/ParticipantManager';
import { MatchScheduleManager } from './components/MatchScheduleManager';
import { ScorecardEntry } from './components/ScorecardEntry';
import { ScoringRulesConfig } from './components/ScoringRulesConfig';
import { LiveLeaderboardView } from './components/LiveLeaderboardView';
import { ReportsCenter } from './components/ReportsCenter';
import { SystemSettings } from './components/SystemSettings';
import { ParticipantProfileModal } from './components/ParticipantProfileModal';

type NavTab =
  | 'dashboard'
  | 'tournaments'
  | 'participants'
  | 'players'
  | 'schedule'
  | 'scorecard'
  | 'scoring'
  | 'leaderboard'
  | 'reports'
  | 'settings';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: AdminRole[];
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['MainAdmin', 'TournamentOrganizer', 'Scorer'] },
  { id: 'tournaments', label: 'Tournaments', icon: Trophy, roles: ['MainAdmin', 'TournamentOrganizer'] },
  { id: 'participants', label: 'Participants', icon: Users, roles: ['MainAdmin', 'TournamentOrganizer'] },
  { id: 'players', label: 'Players', icon: UserSquare2, roles: ['MainAdmin', 'TournamentOrganizer'] },
  { id: 'schedule', label: 'Match Schedule', icon: CalendarDays, roles: ['MainAdmin', 'TournamentOrganizer', 'Scorer'] },
  { id: 'scorecard', label: 'Scorecard Entry', icon: ClipboardEdit, roles: ['MainAdmin', 'TournamentOrganizer', 'Scorer'] },
  { id: 'scoring', label: 'Scoring Rules', icon: Sliders, roles: ['MainAdmin', 'TournamentOrganizer'] },
  { id: 'leaderboard', label: 'Live Leaderboard', icon: MonitorPlay, roles: ['MainAdmin', 'TournamentOrganizer'] },
  { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet, roles: ['MainAdmin', 'TournamentOrganizer'] },
  { id: 'settings', label: 'System Settings', icon: Settings, roles: ['MainAdmin'] },
];

const PARTICIPANT_NAV_TABS: NavTab[] = ['dashboard', 'leaderboard'];
const GUEST_NAV_TABS: NavTab[] = ['leaderboard'];

const ROLE_LABELS: Record<AdminRole, string> = {
  MainAdmin: 'Main Admin',
  TournamentOrganizer: 'Tournament Organizer',
  Scorer: 'Scorer',
};

const ROLE_RANK: Record<AdminRole, number> = {
  MainAdmin: 3,
  TournamentOrganizer: 2,
  Scorer: 1,
};

const PORTAL_STORAGE_KEY = 'cscf_selected_portal';
const GUEST_STORAGE_KEY = 'cscf_guest_mode';
const PARTICIPANT_SESSION_KEY = 'cscf_participant_session';

function readStoredPortal(): AdminRole {
  if (typeof window === 'undefined') return 'MainAdmin';
  const raw = window.sessionStorage.getItem(PORTAL_STORAGE_KEY);
  if (raw === 'MainAdmin' || raw === 'TournamentOrganizer' || raw === 'Scorer') {
    return raw;
  }
  return 'MainAdmin';
}

function readStoredGuestMode(): boolean {
  if (typeof window === 'undefined') return false;
  return window.sessionStorage.getItem(GUEST_STORAGE_KEY) === 'true';
}

function readStoredParticipantSession(): ParticipantSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PARTICIPANT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ParticipantSession;
    if (parsed && typeof parsed.teamName === 'string' && typeof parsed.tournamentId === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function MainApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [selectedPortal, setSelectedPortalState] = useState<AdminRole>(readStoredPortal);
  const [guestMode, setGuestModeState] = useState<boolean>(readStoredGuestMode);
  const [participantSession, setParticipantSessionState] = useState<ParticipantSession | null>(readStoredParticipantSession);
  const [participantTeamInput, setParticipantTeamInput] = useState('');
  const [participantAuthError, setParticipantAuthError] = useState('');
  const [verifyingParticipant, setVerifyingParticipant] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [credModalPortal, setCredModalPortal] = useState<'TournamentOrganizer' | 'Scorer' | null>(null);
  const [credIdInput, setCredIdInput] = useState('');
  const [credPasswordInput, setCredPasswordInput] = useState('');
  const [showCredPassword, setShowCredPassword] = useState(false);
  const [credError, setCredError] = useState('');
  const [signingInCred, setSigningInCred] = useState(false);

  const setSelectedPortal = useCallback((portal: SignInPortal) => {
    const nextRole: AdminRole = portal === 'Participant' ? 'MainAdmin' : portal;
    setSelectedPortalState(nextRole);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(PORTAL_STORAGE_KEY, nextRole);
    }
  }, []);

  const setGuestMode = useCallback((enabled: boolean) => {
    setGuestModeState(enabled);
    if (typeof window !== 'undefined') {
      if (enabled) {
        window.sessionStorage.setItem(GUEST_STORAGE_KEY, 'true');
      } else {
        window.sessionStorage.removeItem(GUEST_STORAGE_KEY);
      }
    }
  }, []);

  const setParticipantSession = useCallback((session: ParticipantSession | null) => {
    setParticipantSessionState(session);
    if (typeof window !== 'undefined') {
      if (session) {
        window.sessionStorage.setItem(PARTICIPANT_SESSION_KEY, JSON.stringify(session));
      } else {
        window.sessionStorage.removeItem(PARTICIPANT_SESSION_KEY);
      }
    }
  }, []);

  const [publicMode, setPublicMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('view') === 'leaderboard';
    }
    return false;
  });

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [activeTournamentId, setActiveTournamentId] = useState<string | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [matches, setMatches] = useState<CricketMatch[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [playerPoints, setPlayerPoints] = useState<PlayerFantasyPoint[]>([]);
  const [participantMatchPoints, setParticipantMatchPoints] = useState<ParticipantMatchPoint[]>([]);

  const [loadingData, setLoadingData] = useState(false);
  const [seedingSample, setSeedingSample] = useState(false);
  const [selectedMatchIdForScorecard, setSelectedMatchIdForScorecard] = useState<string | null>(null);
  const [profileParticipantId, setProfileParticipantId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        setCheckingRole(true);
        const role = await fetchMyAdminRole(firebaseUser);
        setAdminRole(role);
        setCheckingRole(false);
      } else {
        setAdminRole(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const isAdminPortalAllowed = useMemo(() => {
    if (!adminRole) return false;
    return ROLE_RANK[adminRole] >= ROLE_RANK[selectedPortal];
  }, [adminRole, selectedPortal]);

  const effectiveAdminRole: AdminRole | null = useMemo(() => {
    if (!adminRole) return null;
    return isAdminPortalAllowed ? selectedPortal : null;
  }, [adminRole, selectedPortal, isAdminPortalAllowed]);

  const visibleNavItems = useMemo(() => {
    if (!user && guestMode) {
      return NAV_ITEMS.filter((item) => GUEST_NAV_TABS.includes(item.id));
    }
    if (!user && participantSession) {
      return NAV_ITEMS.filter((item) => PARTICIPANT_NAV_TABS.includes(item.id));
    }
    if (!effectiveAdminRole) return [];
    return NAV_ITEMS.filter((item) => item.roles.includes(effectiveAdminRole));
  }, [user, guestMode, participantSession, effectiveAdminRole]);

  useEffect(() => {
    if (visibleNavItems.length > 0 && !visibleNavItems.some((item) => item.id === activeTab)) {
      setActiveTab(visibleNavItems[0].id);
    }
  }, [visibleNavItems, activeTab]);

  // Load tournaments list for Public Leaderboard, Participant Portal, Guest Portal, and Admin Console
  const loadTournamentsList = useCallback(async () => {
    try {
      const list = await fetchTournaments();
      setTournaments(list);
      setActiveTournamentId((prev) => {
        if (prev && list.some((t) => t.id === prev)) return prev;
        if (participantSession && list.some((t) => t.id === participantSession.tournamentId)) {
          return participantSession.tournamentId;
        }
        const active = list.find((t) => t.status === 'Active') || list[0];
        return active ? active.id : null;
      });
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to load tournaments');
    }
  }, [addToast, participantSession]);

  useEffect(() => {
    if (!authReady) return;
    if (Boolean(user) || publicMode || guestMode || Boolean(participantSession)) {
      loadTournamentsList();
    }
  }, [authReady, user, publicMode, guestMode, participantSession, loadTournamentsList]);

  const activeTournament = useMemo(
    () => tournaments.find((t) => t.id === activeTournamentId) || null,
    [tournaments, activeTournamentId]
  );

  // Load tournament dataset for authorized Admin workspace, Participant portal, or Guest portal (strictly non-PII for Participant/Guest)
  const refreshTournamentData = useCallback(async () => {
    const isGuestSession = guestMode && !user;
    const isParticipantSession = Boolean(participantSession) && !user;
    if ((!effectiveAdminRole && !isGuestSession && !isParticipantSession) || !activeTournamentId) {
      setPlayers([]);
      setParticipants([]);
      setMatches([]);
      setLeaderboard([]);
      setPlayerPoints([]);
      setParticipantMatchPoints([]);
      return;
    }
    setLoadingData(true);
    try {
      if (isGuestSession) {
        setPlayers([]);
        setParticipants([]);
        setMatches([]);
        setLeaderboard([]);
        setPlayerPoints([]);
        setParticipantMatchPoints([]);
      } else if (isParticipantSession) {
        const [pl, mt, lb, pmp] = await Promise.all([
          fetchPlayers(activeTournamentId),
          fetchMatches(activeTournamentId),
          fetchLeaderboardEntries(activeTournamentId),
          fetchTournamentParticipantMatchPoints(activeTournamentId),
        ]);
        setPlayers(pl);
        setParticipants([]);
        setMatches(mt);
        setLeaderboard(lb);
        setPlayerPoints([]);
        setParticipantMatchPoints(pmp);
      } else {
        const canReadParticipants = effectiveAdminRole !== 'Scorer';
        const [pl, pt, mt, lb, pfp, pmp] = await Promise.all([
          fetchPlayers(activeTournamentId),
          canReadParticipants ? fetchParticipants(activeTournamentId) : Promise.resolve([]),
          fetchMatches(activeTournamentId),
          fetchLeaderboardEntries(activeTournamentId),
          fetchTournamentPlayerFantasyPoints(activeTournamentId),
          fetchTournamentParticipantMatchPoints(activeTournamentId),
        ]);
        setPlayers(pl);
        setParticipants(pt);
        setMatches(mt);
        setLeaderboard(lb);
        setPlayerPoints(pfp);
        setParticipantMatchPoints(pmp);
      }
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to load tournament records');
    } finally {
      setLoadingData(false);
    }
  }, [effectiveAdminRole, guestMode, participantSession, user, activeTournamentId, addToast]);

  useEffect(() => {
    refreshTournamentData();
  }, [refreshTournamentData]);

  const handleGoogleSignIn = async (portal: AdminRole) => {
    setSelectedPortal(portal);
    setActiveTab('dashboard');
    setCredModalPortal(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setGuestMode(false);
      setParticipantSession(null);
      setPublicMode(false);
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Sign-in cancelled or failed');
    }
  };

  const openCredentialSignIn = (portal: 'TournamentOrganizer' | 'Scorer') => {
    setCredModalPortal(portal);
    setCredIdInput('');
    setCredPasswordInput('');
    setShowCredPassword(false);
    setCredError('');
  };

  const handleCredentialSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credModalPortal) return;
    setSigningInCred(true);
    setCredError('');
    setSelectedPortal(credModalPortal);
    setActiveTab('dashboard');
    try {
      await signInWithAdminCredentials(credIdInput, credPasswordInput);
      setCredModalPortal(null);
      setGuestMode(false);
      setParticipantSession(null);
      setPublicMode(false);
    } catch (err) {
      setCredError(err instanceof Error ? err.message : 'Invalid Admin Name (ID) or Password.');
    } finally {
      setSigningInCred(false);
    }
  };

  const handleParticipantSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyingParticipant(true);
    setParticipantAuthError('');
    try {
      const session = await verifyParticipantTeamName(participantTeamInput);
      setGuestMode(false);
      setPublicMode(false);
      setParticipantSession(session);
      setActiveTournamentId(session.tournamentId);
      setActiveTab('dashboard');
      setParticipantTeamInput('');
    } catch (err) {
      setParticipantAuthError(
        err instanceof Error ? err.message : 'Fantasy Team Name not found.'
      );
    } finally {
      setVerifyingParticipant(false);
    }
  };

  const handleEnterGuest = () => {
    setParticipantSession(null);
    setGuestMode(true);
    setPublicMode(false);
    setActiveTab('leaderboard');
  };

  const handleSignOut = async () => {
    if (auth.currentUser) {
      await signOut(auth);
    }
    setGuestMode(false);
    setParticipantSession(null);
    setPublicMode(false);
    setActiveTab('dashboard');
  };

  const handleOpenParticipantProfile = useCallback((pid: string) => {
    setProfileParticipantId(pid);
  }, []);

  const handleOpenScorecard = (matchId: string) => {
    setSelectedMatchIdForScorecard(matchId);
    setActiveTab('scorecard');
  };

  const handleLoadSampleWorkflow = async () => {
    setSeedingSample(true);
    try {
      const seeded = await seedSampleTournamentWorkflow();
      await loadTournamentsList();
      setActiveTournamentId(seeded.id);
      addToast(
        'success',
        'Sample tournament created with 30 players, 9 participants, 4 matches, and 2 calculated scorecards.'
      );
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to seed sample workflow');
    } finally {
      setSeedingSample(false);
    }
  };

  if (!authReady || checkingRole) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-300">Initializing Cricket Sirf Cricket Fantasy...</div>
      </div>
    );
  }

  // Public Standalone Read-Only Leaderboard View (no login required, zero PII)
  if (publicMode) {
    return (
      <div className="min-h-screen bg-slate-50 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
        <LiveLeaderboardView
          tournaments={tournaments}
          activeTournamentId={activeTournamentId}
          onSelectTournament={setActiveTournamentId}
          isPublicStandalone
          onExitPublicView={() => setPublicMode(false)}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Guest Mode: Live Leaderboard ONLY
  if (!user && guestMode) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-slate-950 text-white border-b border-slate-800 px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={`${import.meta.env.BASE_URL}src/assets/images/cricket_championship_crest_1797360708453.jpg`}
              alt="Cricket Sirf Cricket Fantasy Crest"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-slate-700 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold font-display text-white leading-tight truncate">
                Cricket Sirf Cricket Fantasy
              </div>
              <div className="text-[11px] text-emerald-400">C. Guest · Live Leaderboard</div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-white hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
          >
            Sign In Options
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <LiveLeaderboardView
            tournaments={tournaments}
            activeTournamentId={activeTournamentId}
            onSelectTournament={setActiveTournamentId}
            hideMatchScheduleTab
          />
        </main>

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // B. Participant Shell: Dashboard + Live Leaderboard ONLY
  if (!user && participantSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-slate-950 text-slate-200 border-r border-slate-800 shrink-0">
          <div className="px-5 py-5 border-b border-slate-800 flex items-center gap-3">
            <img
              src={`${import.meta.env.BASE_URL}src/assets/images/cricket_championship_crest_1797360708453.jpg`}
              alt="Cricket Sirf Cricket Fantasy Crest"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-cover border border-slate-700 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-bold font-display text-white leading-snug">Cricket Sirf Cricket Fantasy</div>
              <div className="text-[11px] text-emerald-400 truncate">B. Participant</div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-emerald-600 text-white font-semibold'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-800 space-y-3">
            <div className="text-xs">
              <div className="font-semibold text-white truncate">{participantSession.teamName}</div>
              <div className="text-slate-400 truncate">{participantSession.participantName}</div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
            <aside className="relative w-64 bg-slate-950 text-slate-200 flex flex-col h-full z-10">
              <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                <div className="min-w-0">
                  <span className="text-sm font-bold text-white leading-snug block">Cricket Sirf Cricket Fantasy</span>
                  <span className="text-[11px] text-emerald-400">B. Participant</span>
                </div>
                <button onClick={() => setMobileMenuOpen(false)} className="text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium ${
                        active ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-900'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-900 rounded-lg"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Shell */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4 sticky top-0 z-30">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-2 min-w-0">
                <BarChart3 className="w-4 h-4 text-emerald-700 shrink-0 hidden sm:block" />
                <select
                  value={activeTournamentId || ''}
                  onChange={(e) => setActiveTournamentId(e.target.value)}
                  className="px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg max-w-[260px] sm:max-w-xs truncate focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  aria-label="Active Tournament"
                >
                  {tournaments.length === 0 ? (
                    <option value="">No Tournaments Available</option>
                  ) : (
                    tournaments.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.year}) — {t.status}
                      </option>
                    ))
                  )}
                </select>
                {loadingData && <span className="text-xs text-slate-400 hidden md:inline">Syncing...</span>}
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              Sign In Options
            </button>
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
            {activeTab === 'dashboard' && (
              <AdminDashboard
                tournament={activeTournament}
                participants={participants}
                players={players}
                matches={matches}
                leaderboard={leaderboard}
                participantMatchPoints={participantMatchPoints}
                onOpenParticipantProfile={handleOpenParticipantProfile}
                onOpenScorecard={() => undefined}
                onNavigateTab={(tab) => setActiveTab(tab as NavTab)}
                onLoadSampleWorkflow={() => undefined}
                seedingSample={false}
                isReadOnly
                highlightedTeamName={participantSession.teamName}
              />
            )}

            {activeTab === 'leaderboard' && (
              <LiveLeaderboardView
                tournaments={tournaments}
                activeTournamentId={activeTournamentId}
                onSelectTournament={setActiveTournamentId}
                isParticipantView
                hideMatchScheduleTab
                highlightedTeamName={participantSession.teamName}
              />
            )}
          </main>
        </div>

        <ParticipantProfileModal
          participantId={profileParticipantId}
          leaderboard={leaderboard}
          players={players}
          matches={matches}
          participantMatchPoints={participantMatchPoints}
          onClose={() => setProfileParticipantId(null)}
        />

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Unauthenticated Landing / First Page: App Title + Picture + Sign-In Options (A, B, C)
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col justify-center py-10 px-6 lg:px-12">
        <div className="max-w-6xl w-full mx-auto space-y-8">
          {/* App Title */}
          <h1
            className="text-3xl sm:text-5xl font-bold font-display tracking-tight text-white text-center"
            style={{ textWrap: 'balance' }}
          >
            Cricket Sirf Cricket Fantasy
          </h1>

          {/* Feature Picture */}
          <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 aspect-[16/9] max-h-[360px] w-full">
            {heroImgFailed ? (
              <div className="w-full h-full bg-gradient-to-br from-slate-900 via-emerald-950/60 to-slate-950 flex flex-col items-center justify-center gap-3 p-6">
                <Trophy className="w-12 h-12 text-emerald-400" />
                <span className="text-lg font-bold font-display text-white">Cricket Sirf Cricket Fantasy</span>
              </div>
            ) : (
              <img
                src={`${import.meta.env.BASE_URL}src/assets/images/cricket_stadium_twilight_1797360710268.jpg`}
                alt="Cricket Sirf Cricket Fantasy stadium under floodlights"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            )}
          </div>

          {/* Sign-In Options: A. Admin Overall, B. Tournament Participant, C. Guest */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
            {/* A. Admin Overall */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-5">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <h2 className="text-lg font-bold text-white">A. Admin Overall</h2>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => handleGoogleSignIn('MainAdmin')}
                  className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl transition-colors whitespace-nowrap"
                >
                  <span>1. Main Admin</span>
                  <span className="text-xs font-medium text-emerald-100">Google Sign-In</span>
                </button>

                <button
                  type="button"
                  onClick={() => openCredentialSignIn('TournamentOrganizer')}
                  className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-xl transition-colors whitespace-nowrap"
                >
                  <span>2. Tournament Organizer</span>
                  <span className="text-xs font-medium text-slate-300">ID & Password</span>
                </button>

                <button
                  type="button"
                  onClick={() => openCredentialSignIn('Scorer')}
                  className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-xl transition-colors whitespace-nowrap"
                >
                  <span>3. Scorer</span>
                  <span className="text-xs font-medium text-slate-300">ID & Password</span>
                </button>
              </div>
            </div>

            {/* B. Tournament Participant (Fantasy Team Name only, no password) */}
            <form
              onSubmit={handleParticipantSignInSubmit}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <UserCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                  <h2 className="text-lg font-bold text-white">B. Tournament Participant</h2>
                </div>
                <p className="text-sm text-slate-400">
                  Enter your registered Fantasy Team Name (no password required) to view Dashboard and Live Leaderboard.
                </p>
              </div>

              <div className="space-y-3">
                {participantAuthError && (
                  <div className="text-xs text-red-200 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2">
                    {participantAuthError}
                  </div>
                )}
                <input
                  type="text"
                  required
                  value={participantTeamInput}
                  onChange={(e) => {
                    setParticipantTeamInput(e.target.value);
                    if (participantAuthError) setParticipantAuthError('');
                  }}
                  placeholder="Enter Fantasy Team Name"
                  aria-label="Fantasy Team Name"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-950 border border-slate-700 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="submit"
                  disabled={verifyingParticipant}
                  className="w-full px-5 py-3 text-sm font-semibold bg-white hover:bg-slate-100 text-slate-950 rounded-xl transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {verifyingParticipant ? 'Checking Team Name...' : 'Enter as Participant'}
                </button>
                <a
                  href="https://siddiquiaf-tech.github.io/CSC-Fantasy-Team-Entry/tournaments/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl transition-colors whitespace-nowrap"
                >
                  I want to participate
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              </div>
            </form>

            {/* C. Guest */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <Globe className="w-5 h-5 text-emerald-400 shrink-0" />
                  <h2 className="text-lg font-bold text-white">C. Guest</h2>
                </div>
                <p className="text-sm text-slate-400">
                  Open access for anyone to view the Live Leaderboard.
                </p>
              </div>

              <button
                type="button"
                onClick={handleEnterGuest}
                className="w-full px-5 py-3.5 text-sm font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-xl transition-colors whitespace-nowrap"
              >
                Enter as Guest (Live Leaderboard)
              </button>
            </div>
          </div>
        </div>

        {/* Credential Sign-In Modal for Tournament Organizer & Scorer */}
        {credModalPortal && (
          <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-5 text-white">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-5 h-5 text-emerald-400" />
                  <div>
                    <h3 className="text-base font-bold text-white">
                      {credModalPortal === 'TournamentOrganizer' ? '2. Tournament Organizer' : '3. Scorer'} Sign In
                    </h3>
                    <p className="text-xs text-slate-400">Enter the Name (ID) and Password created by Main Admin</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCredModalPortal(null)}
                  className="text-slate-400 hover:text-white"
                  aria-label="Close sign in dialog"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {credError && (
                <div className="text-xs text-red-200 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2.5">
                  {credError}
                </div>
              )}

              <form onSubmit={handleCredentialSignInSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Admin Name (ID)
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={credIdInput}
                    onChange={(e) => setCredIdInput(e.target.value)}
                    placeholder="Enter Admin ID"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-950 border border-slate-700 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showCredPassword ? 'text' : 'password'}
                      required
                      value={credPasswordInput}
                      onChange={(e) => setCredPasswordInput(e.target.value)}
                      placeholder="Enter password"
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-slate-950 border border-slate-700 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCredPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      aria-label={showCredPassword ? 'Hide password' : 'Show password'}
                    >
                      {showCredPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={signingInCred}
                  className="w-full py-2.5 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl transition-colors disabled:opacity-50"
                >
                  {signingInCred ? 'Signing In...' : 'Sign In'}
                </button>
              </form>

              <div className="pt-2 border-t border-slate-800 text-center">
                <button
                  type="button"
                  onClick={() => handleGoogleSignIn(credModalPortal)}
                  className="text-xs font-medium text-slate-400 hover:text-emerald-400 transition-colors"
                >
                  Or sign in with Google Account instead
                </button>
              </div>
            </div>
          </div>
        )}

        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Signed-in user clicked Admin Overall, but is NOT registered as an administrator
  if (!adminRole) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5 text-center">
          <ShieldAlert className="w-10 h-10 text-amber-600 mx-auto" />
          <div>
            <h1 className="text-xl font-bold text-slate-900">Administrator Access Required</h1>
            <p className="text-sm text-slate-600 mt-2">
              Signed in as <strong>{user.email?.endsWith('@cscf.local') ? (user.displayName || 'Credential Account') : user.email}</strong>. This account is not registered under Admin Overall (Main Admin, Tournament Organizer, or Scorer).
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <button
              onClick={handleSignOut}
              className="w-full py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Sign Out & Switch Account
            </button>
          </div>
        </div>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Signed-in admin selected a higher portal than their registered role (e.g. Scorer selected Main Admin)
  if (!isAdminPortalAllowed || !effectiveAdminRole) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5 text-center">
          <ShieldAlert className="w-10 h-10 text-amber-600 mx-auto" />
          <div>
            <h1 className="text-xl font-bold text-slate-900">Role Scope Notice</h1>
            <p className="text-sm text-slate-600 mt-2">
              <strong>{user.email?.endsWith('@cscf.local') ? (user.displayName || 'This account') : user.email}</strong> is authorized as <strong>{ROLE_LABELS[adminRole]}</strong>, not{' '}
              <strong>{ROLE_LABELS[selectedPortal as AdminRole]}</strong>.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            <button
              onClick={() => {
                setSelectedPortal(adminRole);
                setActiveTab('dashboard');
              }}
              className="w-full py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
            >
              Enter {ROLE_LABELS[adminRole]} Workspace
            </button>
            <button
              onClick={handleSignOut}
              className="w-full py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Sign Out & Switch Account
            </button>
          </div>
        </div>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // Authorized Admin Control Centre Shell
  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-slate-950 text-slate-200 border-r border-slate-800 shrink-0">
        <div className="px-5 py-5 border-b border-slate-800 flex items-center gap-3">
          <img
            src={`${import.meta.env.BASE_URL}src/assets/images/cricket_championship_crest_1797360708453.jpg`}
            alt="Cricket Sirf Cricket Fantasy Crest"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-lg object-cover border border-slate-700 shrink-0"
          />
          <div className="min-w-0">
            <div className="text-xs font-bold font-display text-white leading-snug">Cricket Sirf Cricket Fantasy</div>
            <div className="text-[11px] text-emerald-400 truncate">{ROLE_LABELS[effectiveAdminRole]}</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600 text-white font-semibold'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-white truncate">{user.displayName || ROLE_LABELS[effectiveAdminRole]}</div>
            <div className="text-slate-400 truncate">
              {user.email?.endsWith('@cscf.local') ? `${ROLE_LABELS[effectiveAdminRole]} (ID Login)` : user.email}
            </div>
          </div>
          {adminRole === 'MainAdmin' && effectiveAdminRole !== 'MainAdmin' && (
            <button
              onClick={() => setSelectedPortal('MainAdmin')}
              className="w-full px-3 py-1.5 text-xs font-medium text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-800/70 rounded-lg transition-colors"
            >
              Switch to Main Admin
            </button>
          )}
          <button
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 bg-slate-950 text-slate-200 flex flex-col h-full z-10">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="min-w-0">
                <span className="text-sm font-bold text-white leading-snug block">Cricket Sirf Cricket Fantasy</span>
                <span className="text-[11px] text-emerald-400">{ROLE_LABELS[effectiveAdminRole]}</span>
              </div>
              <button onClick={() => setMobileMenuOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium ${
                      active ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-800">
              <button
                onClick={handleSignOut}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-900 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Context Bar */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <BarChart3 className="w-4 h-4 text-emerald-700 shrink-0 hidden sm:block" />
              <select
                value={activeTournamentId || ''}
                onChange={(e) => setActiveTournamentId(e.target.value)}
                className="px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg max-w-[260px] sm:max-w-xs truncate focus:outline-none focus:ring-2 focus:ring-emerald-600"
                aria-label="Active Tournament"
              >
                {tournaments.length === 0 ? (
                  <option value="">No Tournaments Created</option>
                ) : (
                  tournaments.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.year}) — {t.status}
                    </option>
                  ))
                )}
              </select>
              {loadingData && <span className="text-xs text-slate-400 hidden md:inline">Syncing...</span>}
            </div>
          </div>

          {effectiveAdminRole !== 'Scorer' && (
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                onClick={() => setActiveTab('leaderboard')}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                TV Leaderboard
              </button>
            </div>
          )}
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && (
            <AdminDashboard
              tournament={activeTournament}
              participants={participants}
              players={players}
              matches={matches}
              leaderboard={leaderboard}
              participantMatchPoints={participantMatchPoints}
              onOpenParticipantProfile={handleOpenParticipantProfile}
              onOpenScorecard={handleOpenScorecard}
              onNavigateTab={(tab) => setActiveTab(tab as NavTab)}
              onLoadSampleWorkflow={handleLoadSampleWorkflow}
              seedingSample={seedingSample}
              canManageParticipants={effectiveAdminRole !== 'Scorer'}
              canOpenScorecards
            />
          )}

          {activeTab === 'tournaments' && (
            <TournamentManager
              tournaments={tournaments}
              activeTournamentId={activeTournamentId}
              onSelectTournament={setActiveTournamentId}
              onCreateTournament={async (data) => {
                const created = await createTournament(data);
                await loadTournamentsList();
                setActiveTournamentId(created.id);
                addToast('success', `Created tournament: ${created.name}`);
              }}
              onUpdateTournament={async (id, updates, existing) => {
                await updateTournament(id, updates, existing);
                await loadTournamentsList();
                addToast('success', `Updated ${existing.name}`);
              }}
              onDeleteTournament={async (id) => {
                await deleteTournamentCascade(id);
                await loadTournamentsList();
                addToast('info', 'Tournament deleted.');
              }}
              onNavigateTab={(tab) => setActiveTab(tab as NavTab)}
              onLoadSampleWorkflow={handleLoadSampleWorkflow}
              seedingSample={seedingSample}
            />
          )}

          {activeTab === 'participants' && (
            <ParticipantManager
              tournament={activeTournament}
              participants={participants}
              players={players}
              leaderboard={leaderboard}
              onRefresh={refreshTournamentData}
              onOpenParticipantProfile={handleOpenParticipantProfile}
              onToast={addToast}
            />
          )}

          {activeTab === 'players' && (
            <PlayerManager
              tournament={activeTournament}
              players={players}
              playerPoints={playerPoints}
              matches={matches}
              onRefresh={refreshTournamentData}
              onToast={addToast}
            />
          )}

          {activeTab === 'schedule' && (
            <MatchScheduleManager
              tournament={activeTournament}
              matches={matches}
              canEditSchedule={effectiveAdminRole !== 'Scorer'}
              onRefresh={refreshTournamentData}
              onOpenScorecard={handleOpenScorecard}
              onToast={addToast}
            />
          )}

          {activeTab === 'scorecard' && (
            <ScorecardEntry
              tournament={activeTournament}
              matches={matches}
              players={players}
              selectedMatchId={selectedMatchIdForScorecard}
              onSelectMatchId={setSelectedMatchIdForScorecard}
              onRefresh={refreshTournamentData}
              onToast={addToast}
            />
          )}

          {activeTab === 'scoring' && (
            <ScoringRulesConfig
              tournament={activeTournament}
              players={players}
              onRefresh={refreshTournamentData}
              onTournamentUpdated={loadTournamentsList}
              onToast={addToast}
            />
          )}

          {activeTab === 'leaderboard' && (
            <LiveLeaderboardView
              tournaments={tournaments}
              activeTournamentId={activeTournamentId}
              onSelectTournament={setActiveTournamentId}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsCenter
              tournament={activeTournament}
              leaderboard={leaderboard}
              participants={participants}
              players={players}
              matches={matches}
              playerPoints={playerPoints}
              participantMatchPoints={participantMatchPoints}
              onToast={addToast}
            />
          )}

          {activeTab === 'settings' && (
            <SystemSettings
              tournament={activeTournament}
              currentUserUid={user.uid}
              currentUserEmail={user.email || ''}
              onToast={addToast}
            />
          )}
        </main>
      </div>

      {/* Participant Profile & Team Comparison Modal */}
      <ParticipantProfileModal
        participantId={profileParticipantId}
        leaderboard={leaderboard}
        players={players}
        matches={matches}
        participantMatchPoints={participantMatchPoints}
        onClose={() => setProfileParticipantId(null)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
