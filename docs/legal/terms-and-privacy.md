# Terms, privacy policy and Impressum (M6.6, #45)

> **Draft for a lawyer to read.** Written by the project, not by a lawyer. Nothing here is legal
> advice, and nothing here says that the pages meet the GDPR, the DDG or any other law.

| Page | Text |
|---|---|
| `/terms` | `src/features/legal/components/TermsPage.tsx`; the licence sentences come from `src/lib/licence.ts` |
| `/privacy` | `src/features/legal/components/PrivacyPage.tsx` |
| `/impressum` | `src/features/legal/components/ImpressumPage.tsx`; name and address from the server's environment |

Change the date in `src/features/legal/version.ts` with every change of the wording. The policy
describes what the code does, so a new service, new stored data or a new retention period needs a
change there in the same PR. A test fails when a section is missing in the tables below.

## Impressum

The name and postal address are personal data and this repo is public: never put them in git, an
issue or a PR. They are the Worker secrets `IMPRESSUM_NAME` and `IMPRESSUM_ADDRESS` (one line, with
commas between the parts: street, town, country).

- Dev and tests without them show a placeholder.
- Production without them answers 503 on `/api/impressum`, the page says that the address could not
  be loaded, and `node scripts/smoke-legal.mjs <base url>` fails. `npm run smoke:preview` only warns
  (`--preview`).
- Keep both values out of `.env` on the machine that deploys. OpenNext copies `.env` into the bundle
  as a fallback, so the smoke check would pass although the Worker secrets are missing.
- The page asks search engines not to index it.

Questions: Is a mail address enough, or must there be a phone number or another fast way to reach
us? Does the site need a person responsible for content (§ 18(2) MStV)? Is a page that needs
JavaScript to show the address "directly accessible"? Must the text also be in German?

## Terms: questions per section

| Section | Question |
|---|---|
| What these terms cover | The login page says that signing in accepts the terms. Is that enough, or does it need a checkbox? Accounts from before these terms never saw them. |
| Your account | **The age of 16 is our proposal, not a decision by the owner.** Nothing checks it. Can a minor grant a licence that can't be withdrawn without their parents? |
| Your music and its licence | See the open questions in `licence-model.md`. |
| What is not allowed | Are these rules clear enough to base a takedown on (Art. 14 DSA)? |
| When we take something down | Same questions as in `notice-and-action.md`. |
| Minting | The licence summary says that a mint writes the contributors' names into the token. Today's metadata has no names; #36 adds them. The privacy policy ("IPFS and blockchain", "Deleting your account") must change with it. |
| Deleting and leaving | We have no way to close someone's account, so the terms don't claim one. Do we need it? |
| No guarantee that it keeps running | Must we announce the end of the service ahead of time? |
| Liability | Standard wording for German terms. Does it hold for a free service? |
| Changes to these terms | We send no message about changes. Is a new date on the page enough for existing accounts? |
| Law | Assumes that the owner lives in Germany. |
| Contact | |

## Privacy policy: questions per section

| Section | Question |
|---|---|
| Who is responsible | |
| In short | |
| What we store | |
| What everyone can see | A linked wallet address is shown on the profile. Must people be asked first? |
| Why we may use it | Are the legal bases right for each purpose? |
| Who else gets data | See "Contracts and transfers" below. |
| How we use data from Google | Meant for Google's review of the sign-in app too. |
| IPFS and blockchain | Is the warning enough for data that can't be erased (Art. 17)? |
| How long we keep it | **Reports, notices and decisions have no deletion date.** Which one should we set? |
| Deleting your account | The log of decisions keeps the admin's free-text note. May it? Comments can only be deleted by us or with the account. |
| Cookies and browser storage | Are the wallet entries "strictly necessary" (§ 25 TDDDG)? RainbowKit writes `rk-version` on every page, because the wallet button is in the header. |
| Your rights | Must we name one supervisory authority? |

## Contracts and transfers (for the owner)

1. **Processors.** Is there a data processing agreement with Cloudflare and with Pinata (Art. 28)?
   We found none for Pinata in a quick search; ask them.
2. **Transfers to the US.** The policy says that data may go there, but not on what basis (Data
   Privacy Framework or standard contractual clauses). A lawyer has to add it per company (Art. 13(1)(f)).
3. **Gmail.** Sign-in codes go out from a normal Gmail account, and each sent mail stays in its
   "Sent" folder with the address of the person. A consumer account has no processing agreement.
   Delete those mails regularly, or move to a mail service with one.
4. **Database region.** The preview database runs in Western Europe, but without a jurisdiction
   setting that keeps it there. That can only be chosen when a database is created, so decide it
   before the production database exists.

## Switched off today, so not in the policy

Change the policy **before** setting one of these:

- `NEXT_PUBLIC_SENTRY_DSN`: error reports from the browser to Sentry.
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`: wallet connections through WalletConnect's servers.
- A `RATE_LIMIT_KV` binding: it would store plain IP addresses for a short time (`src/lib/rate-limit.ts`).
- `BASE_SEPOLIA_RPC_URL`, `BASE_RPC_URL`: signature checks would go to that provider, not to Base.

## Where the retention facts come from

- Sessions, codes and hashed IP addresses: `src/lib/auth/sessions.ts`, `src/lib/auth/email-code.ts`,
  `src/features/moderation/server/notices.ts`.
- Account deletion: `src/features/account/server/delete-account.ts`.
- Server logs: Cloudflare Workers Logs. Cloudflare's docs name 3 days (older page) and 7 days (newer
  pricing page) for the Free plan; checked 2026-12-29.
- Backups: D1 Time Travel, 30 days on the Paid plan and less on Free. The policy names the longer one.
