# Security

Shotroom stores other people's photos, often of weddings and families. A leak is a serious harm to a studio and its clients, and the end of trust in the product. Each item is labelled **Now**, **Before launch** or **When the team grows**.

## Your accounts and machine (Now)

- Turn on two-factor authentication on GitHub, your email, and every account you add later (domain registrar, Cloudflare, hosting provider). Prefer a passkey or an authenticator app to SMS.
- Use a password manager. Keep recovery codes in it.
- Turn on FileVault (disk encryption) and a screen lock on your Mac.
- Keep secrets in `.env` only. Never send a `.env` over chat or email. See `docs/ci.md` for the rules and what to do if a secret leaks.
- Keep the private repository private. Add people only when they need access, with the lowest role that works.

## In the repository (Now)

- CI scans every pull request and push for secrets. Install gitleaks locally to catch them before you commit (`brew install gitleaks`).
- Dependabot opens update pull requests weekly, and the audit runs weekly. Read and merge them, do not let them pile up.
- Acknowledge a known advisory in writing (see "Known advisories" in `docs/ci.md`). Never leave one unexplained.

## In the product (Before launch)

Test each of these, do not just assume it:

- **Share links:** random, unguessable tokens (at least 128 bits), expiry (default 30 days), revoke, optional password, rate-limited password attempts, `noindex` on every client page. Do not log full link URLs. Built in ADR 0010 (128-bit HMAC tokens, expiry, turn off, `noindex`, rate limit, tokens redacted from logs); the optional password is still to do.
- **Tokens at rest:** links are stored so they can be copied again. Keep the database private, or derive tokens from an HMAC (open risk 6 in the design notes).
- **Storage:** buckets are private. Browsers get short-lived signed URLs only. Direct-to-storage upload allows only your own app origins (CORS).
- **Company isolation:** every query filters by `companyId`. Write tests that prove studio A can never read studio B's photos, albums, links or downloads.
- **Deleted photos:** one missed `deletedAt` filter shows a deleted photo to a client. Keep the filter in one place and test it. Direct reads are filtered by the database client (ADR 0012); photos reached through another model still need their own filter.
- **Uploads:** check the file type by its content, not its name. Enforce the size limit on the server. Treat file metadata (EXIF) as untrusted text.
- **Login:** Better Auth with secure cookies (`HttpOnly`, `Secure`, `SameSite`), and a rate limit on login attempts.
- **Browser protections:** `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`.
- **Errors and logs:** never log passwords, tokens, signed URLs or photo contents.

## Privacy and law (Before launch)

Photos of people are personal data. Shotroom's market is India, where the Digital Personal Data Protection Act, 2023 applies to personal data, with rules still being phased in. Before taking real studios, get advice from a lawyer on consent, how long you keep data, deletion requests, how you notify people of a breach, and what you must tell studios. Write the answers into a short privacy policy and terms. This note is a reminder, not legal advice.

## When the team grows

- Role-based access on GitHub and hosting, and a yearly review of who has access.
- `CODEOWNERS` and required reviews for sensitive folders (auth, sharing, storage).
- Signed commits, a security review checklist for each release, and a third-party penetration test before large customers.
- A written security contact on the website (`/.well-known/security.txt`) and a `SECURITY.md`.
