# Security Specification - ChipScope AI

## Data Invariants
1. Sessions must belong to a project owned by the user.
2. Reports and History must belong to a session and project owned by the user.
3. Users can only read/write their own data.
4. Timestamps (`createdAt`) must be server-generated.
5. `ownerId` must match the authenticated `request.auth.uid`.

## The Dirty Dozen Payloads (Rejection Tests)

1. **Identity Spoofing**: Creating a project with `ownerId: "someone_else"`.
2. **Project Injection**: Creating a session with a `projectId` that exists but belongs to another user.
3. **Data Poisoning**: Uploading a report with `content` larger than 1MB (handled by Firestore defaults, but we check sizes).
4. **Timestamp Manipulation**: Providing a future `createdAt` from the client.
5. **Orphaned Writes**: Creating a report for a non-existent session ID.
6. **Cross-Project Access**: Reading reports from `project_A/session_B` while only having access to `project_B`.
7. **Ghost Fields**: Adding `isAdmin: true` to a project document.
8. **Unauthorized Update**: Modifying `ownerId` or `projectId` of an existing session.
9. **Email Spoofing**: Writing data with an unverified email (if verification required).
10. **Resource Exhaustion**: Sending a 1.5KB junk string as a document ID.
11. **State Shortcutting**: Updating a session status (if we had one) to "Signoff Complete" without proper authorization.
12. **PII Leak**: Attempting to list all projects in the system without an owner filter.

## Test Strategy
- Verify `request.auth.uid` matches `ownerId`.
- Use `get()` to verify parent ownership for sub-collections.
- Strict size checks on strings.
- `affectedKeys().hasOnly()` for updates.
