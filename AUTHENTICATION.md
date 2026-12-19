# Staff Sign-in (Admin Panel and Internal CRM)

Status: implemented on branch `feature/internal-crm`. **Not yet released to production.** Production release
needs the client's approval of this sign-in process and of the staging results.

## Summary

Staff sign in with **email address and password only**. Two-step sign-in (authenticator app codes, QR codes,
recovery codes) was removed at the client's request in December 2026. All other protections stay in place:
password hashing, sign-in rate limits, account lockout, secure sessions, CSRF protection, the seven roles,
individual CRM permissions, record-level access rules, audit logging, session revocation and
last-administrator protection.

## Sign-in page (`/admin/login`)

The page shows only:

- company name and logo
- Email address
- Password, with a **Show / Hide** button
- **Sign in** button
- a help line: "Forgotten your password? Ask a Platform Administrator for a password reset link."

| Situation | What the person sees | HTTP status |
|---|---|---|
| Email or password empty | "Enter your email address and password." (the browser also blocks empty fields) | 400 |
| Wrong password, unknown email or deactivated account | "Invalid email or password." (same message, so the page never reveals which accounts exist) | 401 |
| Account created but password not set yet | "Your account is not set up yet. Open the single-use setup link from your administrator to create your password." | 403 |
| 8 wrong passwords for one account within 15 minutes | "Too many failed sign-in attempts for this account. Try again in 15 minutes or ask an administrator for a password reset link." | 429 |
| More than 15 sign-in attempts from one network address within 1 minute | "Too many sign-in attempts. Please wait N seconds." | 429 |
| Success | Goes to `/admin/`, the dashboard for that person's role and CRM permissions | 302 |

After a failed attempt the email stays filled in and the password is cleared. Anyone already signed in who opens
`/admin/login` goes straight to the dashboard. **Sign out** returns to the sign-in page with "You have been signed out."

## New staff and forgotten passwords

There is no self-service "forgot password" email. A Platform Administrator issues a **single-use link**:

- **New staff (Users & Roles → Add User):**
  - Either the administrator sets a starting password,
  - or the staff member sets their own password through an **account setup link**. The administrator copies the
    link, or, once Microsoft 365 is configured, has it emailed.
- **Forgotten password (Users & Roles → Edit User → Copy password reset link):** gives a **password reset link**.

How the links behave:

- A link works **once**, expires after **60 minutes**, or 24 hours when sent by email, and issuing a new link
  cancels any earlier unused one.
- Only a SHA-256 hash of the link is stored. The link itself is never written to the database or the audit log.
- The page `/admin/account-setup?token=…` asks for a new password (at least 10 characters) twice, each field with
  Show / Hide. It is protected by its own CSRF token and limited to 15 attempts per minute per network address.
- Saving the password **signs the person out on every other device** and then signs them in.
- An administrator can also set a password directly in **Edit User → Optional Password Reset**. This also signs the
  person out everywhere.
- Command-line recovery for the very first administrator, or when no administrator can sign in:
  `npm run admin:recover -- --email … --confirm-reset` prints a password reset link, and
  `npm run admin:create` creates a Platform Administrator. See the README.

## Technical controls

| Control | Implementation |
|---|---|
| Password storage | scrypt with a random 16-byte salt per password; compared in constant time. Plain passwords are never stored or logged. |
| Unknown-account timing | A dummy password check runs for unknown or deactivated accounts, so response time does not reveal whether an account exists. |
| Per-IP rate limit | 15 sign-in attempts per minute per network address (in memory, per server instance). |
| Per-account lockout | 8 failed attempts within 15 minutes locks that account for the rest of the window. Failures are counted from the database audit log, so the lockout applies across all server instances and survives restarts. A successful sign-in resets the count. The lockout key is a hash of the email address, not the email itself. |
| Sessions | Random 256-bit session ID in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` on HTTPS); 8-hour lifetime; expired sessions are deleted when next used. |
| CSRF | Every signed-in form and API call needs the session's CSRF token. Logout needs it too. |
| Session revocation | Changing a person's roles, password or status, deactivating them, or using **Revoke Sessions** ends all their sessions immediately. |
| Authorisation | Unchanged: 7 roles, individual CRM permissions, record-level checks on every request. |
| Last administrator | The last active Platform Administrator cannot be deactivated or demoted. |
| Audit log | `login_success`, `login_failed`, `login_locked`, `account_link_issued`, `account_setup_completed`, `password_reset_completed`, `logout`. Earlier MFA-related audit entries are kept unchanged. |
| Credentials in activity views | Session IDs are never shown: sign-in and sign-out entries show a short reference (`session:ref-1a2b3c4d`) derived from a one-way hash, so the two entries of one session can still be matched. Detail fields holding tokens are shown as `[hidden]`, and any token-shaped value is masked. Search runs on the masked values. Applies to Reviews & Activity (Platform Administrators and Approvers & Publishers), user Activity History and the user-details API. Stored records are unchanged. |

## What was removed

- Sign-in code field, QR code and authenticator setup page (`/admin/mfa-setup`, now 404), recovery codes, the
  two-step banner on the dashboard, the "My MFA Settings" button and all MFA wording in the Admin Panel.
- The API `/admin/api/users/:id/mfa-recovery-token`, replaced by `/admin/api/users/:id/setup-link`.
- TOTP, secret-encryption and recovery-code functions, the `qrcode` package, the `admin:mfa-setup` script and the
  `--rotate-mfa` recovery option.
- Environment variables `ADMIN_MFA_REQUIRED` and `MFA_ENCRYPTION_KEY`. They are no longer read and can be deleted from
  Vercel **after** the release. Leaving them set does no harm.

Old database columns and tables are **kept, unused**, until separately approved. See
[MFA_DATA_RETIREMENT_PLAN.md](MFA_DATA_RETIREMENT_PLAN.md). Risks are covered in
[AUTH_SECURITY_RISK_ASSESSMENT.md](AUTH_SECURITY_RISK_ASSESSMENT.md).

## Tests

- `tests/integration.test.js` → `AUTH-01`: login page contents, removed endpoints (404), no MFA wording on admin
  pages, generic errors, audit entries without passwords, lockout and unlock, per-IP limit, session expiry, logout
  with CSRF, setup link (CSRF, length, mismatch, single use).
- `PHASE-3-USERS` and `PHASE-6-ONBOARDING`: password reset links, onboarding links, Microsoft 365 email path.
- `tests/unit.test.js`: scrypt hashing, and confirmation that no MFA helpers or settings remain.
- Browser check (Edge, 1440 px and 390 px): sign-in and setup pages, Show / Hide, error messages, all 7 roles reach
  their dashboard, sign out. Screenshots are in [docs/auth-screenshots/](docs/auth-screenshots/).
