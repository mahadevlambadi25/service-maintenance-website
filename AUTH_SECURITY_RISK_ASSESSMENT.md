# Security Risk Assessment: Removing Two-Step Sign-in

Date: December 18, 2026 · Scope: Service Maintenance Admin Panel and Internal CRM · Branch: `feature/internal-crm`

## Decision being approved

Staff sign in with email and password only. Two-step sign-in is removed completely.

Before this change, two-step sign-in existed but was **switched off in production** (the `auth_policy_state`
record shows `mfa_required = 0`). Only 2 of 11 production accounts had ever finished authenticator setup. In
practice production has already been running on passwords alone. This change removes the unused feature and
makes the password-only process explicit, simpler and better protected than before. The per-account lockout
below is new.

## What two-step sign-in protected against, and what is lost

The main risk is **a stolen or guessed password giving full access**. With two-step sign-in, a password alone
was not enough. Without it, anyone who has a staff member's password can sign in as them.

Ways passwords get stolen: phishing pages, reuse of a password leaked from another website, malware on a
personal device, or a password shared or written down.

What an attacker could reach depends on the account:

| Account | What a stolen password exposes |
|---|---|
| Platform Administrator | Everything: staff accounts, website content, CRM customer records, backups and settings |
| CRM staff with Export permission | Customer names, emails, phone numbers and addresses, which can be downloaded |
| Hiring Owner / Reviewer | Applicant résumés and personal details |
| Content Editor / Publisher | Website wording; a publisher could put changes live |
| Analyst / Project Contributor | Aggregate figures, or project photos as drafts only |

## Controls that remain or were added

| Risk | Control | Status |
|---|---|---|
| Password guessing from one location | 15 attempts per minute per network address | Kept |
| Slow or distributed guessing against one account | **Account lockout:** 8 failures in 15 minutes, counted in the database across all servers | **New** |
| Finding out which emails have accounts | Same message and similar timing for unknown and real accounts | Kept and improved |
| Stolen database | Passwords stored only as salted scrypt hashes | Kept |
| Weak passwords | Minimum 10 characters for every password set in the Admin Panel | Kept |
| Session theft | HttpOnly, SameSite and Secure cookie; 8-hour expiry; CSRF tokens | Kept |
| A compromised account stays signed in | Administrators can revoke sessions or deactivate instantly; a password change signs out every device | Kept |
| Abuse of setup or reset links | Single use, 60-minute expiry (24 hours by email), stored hashed, earlier links cancelled | Kept |
| Too much access per account | 7 least-privilege roles, individual CRM permissions, record-level checks | Kept |
| Losing the last administrator | The last active Platform Administrator cannot be deactivated or demoted | Kept |
| Not noticing an attack | Every sign-in, failure, lockout and link is in the audit log (Reviews & Activity) | Kept and extended |

## Remaining risks and trade-offs

| # | Risk | Likelihood | Impact | Notes / mitigation |
|---|---|---|---|---|
| R1 | A phished or reused password gives full access to that account | Medium | High for administrators, medium for others | Main accepted risk. Use unique passwords from a password manager. Keep the number of Platform Administrators small. Review the audit log for unexpected sign-ins. |
| R2 | Someone deliberately locks a staff member out by entering wrong passwords | Low | Low (15 minutes) | The lockout clears on its own, or an administrator sends a reset link. Other accounts are unaffected. |
| R3 | The per-network limit is held in memory, so on Vercel each server instance counts separately | Medium | Low | The database-backed account lockout covers this across instances. |
| R4 | No self-service "forgot password" | n/a | Low (inconvenience) | Deliberate: an emailed reset link would make the mailbox the only protection. An administrator issues the link. |
| R5 | Old authenticator secrets and recovery code hashes remain in the database, unused | Low | Very low (encrypted or hashed, and no longer accepted anywhere) | Removed later under the approved retirement plan. |
| R6 | Microsoft 365 is not configured yet, so administrators copy setup links by hand | n/a | Low | Send links only over a trusted channel; they expire in 60 minutes and work once. |

**Overall:** acceptable for a small staff team, provided the recommendations below are followed. The highest
residual risk is R1 for Platform Administrator accounts.

## Recommendations (no code change needed)

1. Every staff member uses a **long, unique password** (at least 12 characters), ideally from a password manager.
2. Keep **Platform Administrator** to as few people as possible.
3. **Deactivate accounts on the same day** someone leaves, and use **Revoke Sessions** if a device is lost.
4. Review **Reviews & Activity** weekly for sign-in failures, lockouts and sign-ins at unusual times.
5. Consider single sign-on through Microsoft 365 later, if the company's Microsoft accounts already require
   two-step sign-in. That would restore strong protection without codes inside this Admin Panel. It is optional
   and not part of this change.

## Verification

- Automated: `npm test` gives 98 passed, 0 failed, 1 skipped. On a throwaway Postgres database: integration 23/23,
  CRM 11/11, CRM permissions 13/13, QA 16/16, catalog 9/9.
- No authentication bypass:
  - Every session is still created only after a password check, by sign-in or a setup link.
  - The old flow never stored half-finished (password-only) sessions, so existing sessions keep the same meaning.
  - Removed URLs return 404.
- Browser: 40/40 checks across the sign-in and setup pages and all 7 roles.
- Crawl of 205 admin pages across 11 accounts found no MFA wording.
