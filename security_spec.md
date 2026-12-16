# Security Specification & Red-Team Audit Matrix

## 1. Data Invariants
1. **Strict Admin-Only Mutations**: Only verified administrators (`isAdmin()`)—bootstrapped to `siddiquiaf@gmail.com` (`email_verified == true`) or registered in `/administrators/{emailKey}`—may create, update, or delete any tournament, player, participant, match, scorecard, scoring rule, or leaderboard record.
2. **PII Isolation**: `/participants/{participantId}` stores `mobile` contact numbers and is strictly denied to unauthenticated users and non-admin users (`allow read, write: if isAdmin()`).
3. **Public Leaderboard Read-Only**: `/leaderboards/{entryId}`, `/tournaments/{tournamentId}`, `/groups/{groupId}`, and `/matches/{matchId}` expose only non-PII standings and match metadata for public display and TV mode (`allow read: if true;`), with zero write access for non-admins.
4. **Path Variable Hardening**: Every document write validates `isValidId(docId)` (`^[a-zA-Z0-9_-]+$`, length 1–128).
5. **No Shadow Fields**: Every `isValid[Entity]()` validator enforces `keys().hasAll(...)` and `keys().hasOnly(...)` on write, plus type and string/array `.size()` bounds.
6. **Temporal Integrity & Immutability**: `createdAt == request.time` on create; `createdAt == existing().createdAt` and `updatedAt == request.time` on update. `/auditLogs/{logId}` is append-only (`allow update, delete: if false;`).
7. **Terminal Lock Guard**: Locked matches (`/matches/{matchId}` with `isLocked == true`) and `/matchScorecards/{scorecardId}` require explicit unlocking before scorecard stat edits, while admins retain unlock capability.

## 2. "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Participant Read**: `GET /participants/p1` without auth -> Denied (`isAdmin()` false).
2. **Non-Admin Participant List**: `LIST /participants` as non-admin verified Google user -> Denied (`isAdmin()` false).
3. **Email Spoofing Attack**: `CREATE /tournaments/t1` with `email: 'siddiquiaf@gmail.com'` and `email_verified: false` -> Denied (`email_verified == true` required).
4. **Shadow Field Injection**: `CREATE /tournaments/t1` by admin with extra key `shadowAdmin: true` -> Denied (`keys().hasOnly(...)` fails).
5. **Document ID Poisoning**: `CREATE /players/../../../etc/passwd` -> Denied (`isValidId()` fails).
6. **String Size Exhaustion**: `CREATE /players/p1` with 50KB `name` string -> Denied (`name.size() <= 120` fails).
7. **Unbounded Array Injection**: `CREATE /participants/p1` with 500 elements in `selectedPlayerIds` -> Denied (`selectedPlayerIds.size() <= 20` fails).
8. **Fake Timestamp Backdating**: `CREATE /tournaments/t1` with `createdAt: Timestamp(2020-01-01)` -> Denied (`createdAt == request.time` fails).
9. **Audit Log Tampering**: `UPDATE /auditLogs/log1` or `DELETE /auditLogs/log1` even as admin -> Denied (`allow update, delete: if false;`).
10. **Public Leaderboard Write**: `CREATE /leaderboards/l1` by non-admin -> Denied.
11. **Self-Privilege Escalation**: `CREATE /administrators/evil_at_gmail_com` by non-admin -> Denied.
12. **Type Poisoning on Update**: `UPDATE /matches/m1` setting `matchNumber: "one"` instead of number -> Denied (`isValidMatch()` fails).
