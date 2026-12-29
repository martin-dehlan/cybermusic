# Notices of illegal content and statements of reasons (M6.5, #44)

> **Draft for a lawyer to read.** Written by the project, not by a lawyer. Nothing here is legal
> advice, and nothing here says that the site complies with the Digital Services Act (DSA,
> Regulation (EU) 2022/2065) or any other law. The article numbers only say what a part was built
> with in mind.

## What is built

| Part | Where | Built with in mind |
|---|---|---|
| Contact address for users and authorities | `/notice`, footer | Art. 11, 12 |
| Form for notices, no account needed | `/notice` | Art. 16 |
| Receipt: a number on the page, no mail | `/notice` | Art. 16(4) |
| Answer to the sender, mailed by hand by an admin | `/admin`, "Answer and close" | Art. 16(5) |
| Statement of reasons to the uploader | `/statements`, linked from the notification and the profile | Art. 17 |

A notice takes nothing down. An admin reads it, decides, answers and closes it.

## Sentences a lawyer should read

They live in `src/features/moderation/legal.ts`. A test fails when one is missing here.

### On `/notice`

| Sentence | Question |
|---|---|
| Tell us about something on Cybermusic that you think is illegal. You don't need an account. | |
| Users and authorities can also write to this address: cyb4rmusicclub@gmail.com | Is one mail address enough as the contact point for both? Must the page name the languages we accept? |
| You get a number for your notice as soon as you send it. | Is a number on the page a confirmation of receipt, or must it be a mail? We send none, because the address is not verified and the form could be used to flood someone's inbox. |
| A person reads your notice and decides whether the content stays. No automated tool decides. | |
| If you gave an email address, we write to you with the decision and what you can do if you disagree. Spam gets no answer. | No deadline is promised. Should there be one? May an admin close obvious spam without an answer? |
| If we take something down, we tell its uploader why. We don't tell them who sent the notice, unless the law requires it. | When must the uploader learn who sent it (for example in a copyright case)? |
| We use your name and email address only to handle this notice. | How long may we keep them? Nothing deletes them today. |
| You can leave out your name and email address, because this is about sexual abuse of a child. | Is the exception worded and limited correctly? |
| We received your notice | Shown with the number after sending. |
| Write the number down: you need it if you ask us about this notice. | |
| I believe in good faith that what I say in this notice is correct and complete. | Is this the statement Art. 16(2)(d) asks for? |

The kinds of content to pick from. Is one missing, or worded wrongly?

- Copyright or related rights
- Privacy, or use of a name or picture
- Hate speech or threats
- Sexual abuse of a child
- Fraud or scam
- Something else that is illegal

### On `/statements`

| Sentence | Question |
|---|---|
| It is no longer shown on Cybermusic, in any country. There is no end date. | Is this enough on territorial scope and duration? See open question 6. |
| This takedown was lifted. | |
| We removed its files from the song. | Says only that. A file can stay in our storage when another song uses it or deleting it failed, and others may hold copies on IPFS. Must we say so here? |
| We looked at it because someone reported it. | |
| We found it ourselves. | The admin picks this or the sentence above in each takedown. |
| A person made this decision. No automated tool found the content or decided about it. | True today. It has to change when a filter is added. |
| If you think this is wrong, write to us and name the decision number. A person looks at it again. You can also go to court. | Must it name an out-of-court dispute body (Art. 21), or an internal complaint system (Art. 20), or does the exception for small companies apply? |

The admin also writes free text into each statement: which law or rule, and why.

### In the answer to a notice

| Sentence | Question |
|---|---|
| We took the content down. It is no longer shown on Cybermusic. | See open question 6. |
| The content stays online. | |
| The content is no longer on Cybermusic. We did not take it down. | For content its owner deleted before we decided. |
| A person made this decision. No automated tool was used. | |
| If you disagree, reply to this mail and we look at it again. You can also go to court. | Same question as on `/statements`. |

## Open questions

1. **Rules.** A takedown can rest on "our rules": the section "What is not allowed" in `/terms`
   (M6.6). Those are a draft too (`terms-and-privacy.md`).
2. **Crimes.** Must we tell the police about sexual abuse of a child or a threat to someone's
   life (Art. 18)? There is no process for it.
3. **Musicians on a song that is taken down.** Their tracks disappear with the song. Today only
   the song's creator gets a statement. Do the others need one?
4. **Deleted accounts.** An uploader who deletes their account loses their statements. May we,
   or must we, keep them?
5. **Privacy policy.** `/privacy` says that notices hold names and mail addresses of people without
   an account, and that no deletion date is set. Which one should it be?
6. **What a takedown leaves.** It hides the content on the site. Unless the admin also deletes the
   files, they stay in our storage and open for anyone who has the file's address. Files of a song
   that may be minted are never deleted. A copy someone made with "Remix" keeps the name and cover
   and stays up until it is taken down itself. Is that enough, and must the texts say it?
7. **Who learns of a notice.** Admins get a notification in the app, no mail. If no admin opens the
   app, the notice waits.

## What is stored

- `notices`: what the form sent, a number, and later the outcome, the answer and who closed it.
- `notice_ip_sends`: a keyed hash of the sender's IP address with a count. The next notice after a
  day deletes it.
- `statements`: one per takedown, for the uploader. Part of the data they can download.
