import { PRIVACY_VERSION } from "../version";
import { LegalPage, List, Mail, PageLink, Section } from "./LegalPage";

/**
 * Says what the code does today, so a change to stored data, a new service or a new retention
 * period changes this page too. Draft by the project, not by a lawyer: docs/legal/terms-and-privacy.md.
 */
export function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" version={PRIVACY_VERSION}>
      <Section title="Who is responsible">
        <p>
          The person named in the <PageLink href="/impressum">Impressum</PageLink>. For anything about your data, write to <Mail />.
        </p>
      </Section>

      <Section title="In short">
        <List>
          <li>No ads, no analytics, no tracking, and we don&apos;t sell data.</li>
          <li>Your profile is public, and so is everything you upload or post.</li>
          <li>You can download your data and delete your account in your profile.</li>
          <li>Copies on IPFS and entries on a blockchain are outside our control and can stay.</li>
        </List>
      </Section>

      <Section title="What we store">
        <List>
          <li>
            <strong>To sign you in:</strong> with Google, your Google account ID and your name; with GitHub, your GitHub account ID and
            your name; with email, your address; with a wallet, its address. GitHub also sends your email address and the link to your
            picture. They are only in the encrypted sign-in cookie in your browser, not in our database.
          </li>
          <li>
            <strong>Your sessions:</strong> when and how you signed in, and when the session ends.
          </li>
          <li>
            <strong>Your profile:</strong> name, bio, picture choice, linked wallet and the date you joined.
          </li>
          <li>
            <strong>What you make:</strong> songs, tracks, audio files and comments. We also store when you confirmed your rights
            to a track, and the type, size, time and status of each upload. A recording stays in your browser until you upload it.
          </li>
          <li>
            <strong>Notifications</strong> for you, for example that someone added a track.
          </li>
          <li>
            <strong>Reports you send,</strong> and decisions we made about your content, with the reasons.
          </li>
          <li>
            <strong>Notices of illegal content:</strong> what you write in the form, with your name and email address if you give them.
            You don&apos;t need an account for this.
          </li>
          <li>
            <strong>Protection against abuse:</strong> Cloudflare counts requests per IP address for about a minute. We also store your IP address as a
            keyed hash when you ask for a sign-in code or send a notice.
          </li>
          <li>
            <strong>Server logs:</strong> which page or function was requested and when, any errors, and details of the request
            such as the IP address and browser.
          </li>
        </List>
      </Section>

      <Section title="What everyone can see">
        <p>
          Your name, bio, picture, linked wallet address and the date you joined, and your songs, tracks and comments. Your email address
          and the way you sign in are not shown.
        </p>
      </Section>

      <Section title="Why we may use it">
        <List>
          <li>To run your account and the features you use: the contract with you, Art. 6(1)(b) GDPR.</li>
          <li>
            To keep the site secure, stop abuse and handle reports: our legitimate interest in a site that works and is safe, Art. 6(1)(f)
            GDPR.
          </li>
          <li>To handle notices of illegal content and explain our decisions: our legal duties, Art. 6(1)(c) GDPR.</li>
        </List>
        <p>You don&apos;t have to give us any data, but without a way to sign in you can&apos;t have an account.</p>
      </Section>

      <Section title="Who else gets data">
        <List>
          <li>
            <strong>Cloudflare</strong> runs the site, the database and the server logs for us.
          </li>
          <li>
            <strong>Pinata</strong> stores the audio files, covers and token metadata for us and publishes them on IPFS. Your browser
            uploads to Pinata and loads covers and audio from it directly, also when you only look at songs. So Pinata sees your IP
            address.
          </li>
          <li>
            <strong>Public IPFS gateways</strong> (ipfs.io and dweb.link): if Pinata doesn&apos;t answer, your browser loads audio
            from them, and they see your IP address.
          </li>
          <li>
            <strong>Google</strong> sends our sign-in codes through Gmail, so Google gets your address, and the sent mail stays in our
            mailbox. Mail you write to us arrives there too.
          </li>
          <li>
            <strong>Google or GitHub,</strong> if you sign in with them. They learn that you use Cybermusic.
          </li>
          <li>
            <strong>Your wallet and the Base network,</strong> if you use a wallet. Your wallet address and IP address go to the servers
            your wallet and Base use. We also ask a Base server to check signatures of contract wallets.
          </li>
        </List>
        <p>
          These companies are in the United States or may process data there. We also give data to authorities when the law requires it.
        </p>
      </Section>

      <Section title="How we use data from Google">
        <p>
          If you sign in with Google, we get your account ID, your name and the link to your profile picture. We use the ID to
          recognise you, and the name as your first display name, which you can change and which others can see. The link to the picture
          is only in the encrypted sign-in cookie in your browser. We don&apos;t use this data for anything else, and we don&apos;t sell
          it.
        </p>
      </Section>

      <Section title="IPFS and blockchain">
        <p>
          Files you upload are public on IPFS. When you delete something, we stop storing it, but others may hold copies. If a song is
          minted, the token, its metadata and the wallet address that minted it are public for good. Nobody can delete them.
        </p>
      </Section>

      <Section title="How long we keep it">
        <List>
          <li>
            <strong>Your account and what you make:</strong> until you delete your account. You can delete songs and tracks you created before that, except
            when a song is prepared for minting. To have a comment deleted, or a recording you added to someone else&apos;s track, write to
            us. See the next section for what stays.
          </li>
          <li>
            <strong>Sessions:</strong> until you sign out, or 30 days after you last used them. The entry of an expired session goes when
            you next sign in or delete your account.
          </li>
          <li>
            <strong>Sign-in codes and hashed IP addresses:</strong> a code works for 10 minutes. We delete these entries with the next
            request of the same kind, from anyone, after a day.
          </li>
          <li>
            <strong>Emails with sign-in codes, and mail you write to us:</strong> they stay in our mailbox until we delete them. There is no
            fixed date yet.
          </li>
          <li>
            <strong>Server logs:</strong> about a week.
          </li>
          <li>
            <strong>Database backups:</strong> up to 30 days, so deleted data can still be in them that long.
          </li>
          <li>
            <strong>Reports and notices, with our decisions:</strong> as long as we need them to explain or defend a decision. There is no
            fixed date yet.
          </li>
        </List>
      </Section>

      <Section title="Deleting your account">
        <p>
          You can do this in your profile. It deletes your profile, sign-in data, sessions, comments, notifications, the reasons we sent
          you for our decisions, and the songs only you worked on. These stay, without your name:
        </p>
        <List>
          <li>songs that other people added tracks to, and songs prepared for minting</li>
          <li>your tracks in other people&apos;s songs</li>
          <li>that a report was made, without who made it and what they wrote</li>
          <li>our internal log of decisions, which can include a short note by us</li>
        </List>
        <p>
          Deleting your account does not delete notices of illegal content or emails in our mailbox. Write to us if you want yours
          deleted.
        </p>
      </Section>

      <Section title="Cookies and browser storage">
        <p>
          We only use what the site needs: cookies that keep you signed in and protect the sign-in, and entries in your browser that
          the wallet button uses, for example to remember your wallet. That is why there is no cookie banner.
        </p>
      </Section>

      <Section title="Your rights">
        <p>
          You can ask us for a copy of your data, have it corrected or deleted, have its use restricted, and take it with you. Much of this
          works in your profile. For the rest, write to <Mail />.
        </p>
        <p>
          <strong>You can object</strong> to anything we do on the basis of our legitimate interest, for reasons that come from your
          situation.
        </p>
        <p>You can also complain to a data protection authority, for example the one where you live.</p>
        <p>We make no automated decisions about you.</p>
      </Section>
    </LegalPage>
  );
}
