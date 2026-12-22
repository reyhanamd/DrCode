# DrCode Firestore Security Specification

## Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`preferences`, `repositories`, `findings`, `fix_history`) belongs exclusively to `userId == request.auth.uid` with `request.auth.token.email_verified == true`.
2. Document IDs `{prefId}`, `{repoId}`, `{findingId}`, `{historyId}` match `^[a-zA-Z0-9_-]{1,128}$`.
3. `ownerId` and `createdAt` are immutable after document creation.
4. `createdAt` and `updatedAt` must equal `request.time` on creation/update respectively.
5. `findings` status transitions strictly follow `open`, `fixed`, or `pushed`, and once `pushed`, core target fields (`repoId`, `filePath`, `ownerId`) cannot change.

## Adversarial Payloads Rejected
1. Unauthenticated read/write to `/users/{userId}` -> DENIED
2. Unverified email account (`email_verified == false`) write -> DENIED
3. Cross-user read or list on `/users/{otherUid}/repositories` -> DENIED
4. Shadow field injection (`{ isAdmin: true }` in UserProfile or Repository) -> DENIED
5. Oversized `filePath` (> 400 chars) or `snippet` (> 12000 chars) -> DENIED
6. Invalid path ID containing `/` or `..` -> DENIED
7.Spoofed `ownerId` mismatching `request.auth.uid` -> DENIED
8. Forged past/future `createdAt` not matching `request.time` -> DENIED
9. Mutating `ownerId` or `createdAt` during an update -> DENIED
10. Invalid finding `severity` (`"unknown"`) or `status` (`"hacked"`) -> DENIED
11. Unrecognized key in `fix_history` -> DENIED
12. Deleting another user's repository or finding -> DENIED
