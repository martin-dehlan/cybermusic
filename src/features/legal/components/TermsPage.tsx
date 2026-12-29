import { CONTRIBUTION_LICENCE, MINT_LICENCE_NOTE, RIGHTS_CONFIRMATION, UPLOAD_LICENCE_SUMMARY } from "@/lib/licence";
import { TERMS_VERSION } from "../version";
import { LegalPage, List, Mail, OutLink, PageLink, Section } from "./LegalPage";

/** Draft by the project, not by a lawyer: docs/legal/terms-and-privacy.md. New wording = new TERMS_VERSION. */
export function TermsPage() {
  return (
    <LegalPage title="Terms of use" version={TERMS_VERSION}>
      <Section title="What these terms cover">
        <p>
          Cybermusic is a free tool for making songs together in the browser. These terms apply between you and the person who runs
          it, named in the <PageLink href="/impressum">Impressum</PageLink>. You accept them when you sign in.
        </p>
      </Section>

      <Section title="Your account">
        <List>
          <li>You must be at least 16 years old to have an account.</li>
          <li>Keep your sign-in methods to yourself. Tell us if someone else uses your account.</li>
          <li>You don&apos;t need a wallet. Only minting needs one.</li>
        </List>
      </Section>

      <Section title="Your music and its licence">
        <p>{UPLOAD_LICENCE_SUMMARY}</p>
        <p>You confirm this before each track you upload:</p>
        <blockquote className="border-l-2 border-zinc-700 pl-3">{RIGHTS_CONFIRMATION}</blockquote>
        <p>
          The licence is{" "}
          <OutLink href={CONTRIBUTION_LICENCE.url}>
            {CONTRIBUTION_LICENCE.name} ({CONTRIBUTION_LICENCE.shortName})
          </OutLink>
          . We use your tracks under the same licence as everyone else.
        </p>
      </Section>

      <Section title="What is not allowed">
        <List>
          <li>Music, names, pictures or texts you don&apos;t have the rights to. That includes covers and samples.</li>
          <li>Anything illegal, and hate, threats, harassment, or sexual content involving children.</li>
          <li>Spam or fraud, including pretending to be someone else.</li>
          <li>Attacking the site, getting around its limits, or using it as general file storage.</li>
        </List>
      </Section>

      <Section title="When we take something down">
        <p>
          We can take down songs, tracks and comments that are illegal or break these terms. A person decides, and you read the reason
          under <PageLink href="/statements">Decisions about your content</PageLink>. If you think a decision is wrong, write to us and
          we look at it again. You can also go to court.
        </p>
        <p>
          With an account you can use the report button. Anyone can send a{" "}
          <PageLink href="/notice">notice of illegal content</PageLink>.
        </p>
      </Section>

      <Section title="Minting">
        <List>
          <li>{MINT_LICENCE_NOTE}</li>
          <li>
            Minting is meant for Base Sepolia, a test network where tokens have no monetary value. Check the network in your wallet
            before you sign.
          </li>
          <li>You sign the transaction with your own wallet. We never hold your keys and can&apos;t undo a transaction.</li>
          <li>What is written to a blockchain is public and stays there.</li>
        </List>
      </Section>

      <Section title="Deleting and leaving">
        <p>
          You can delete your account at any time in your profile. Songs only you worked on are deleted. Songs with other people&apos;s
          tracks, songs prepared for minting, and your tracks in other people&apos;s songs stay, without your name.
        </p>
      </Section>

      <Section title="No guarantee that it keeps running">
        <p>
          Cybermusic is free and we may change or end it. We don&apos;t promise that it is always available or that nothing gets lost.
          Keep your own copies of your recordings.
        </p>
      </Section>

      <Section title="Liability">
        <p>
          We are liable without limit for intent and gross negligence, for injury to life, body or health, and where the law says that
          liability can&apos;t be limited, for example under the German Product Liability Act.
        </p>
        <p>
          For slight negligence we are liable only if we break a duty that the use of Cybermusic depends on and that you can normally
          rely on. Liability is then limited to the damage that is typical and could be foreseen. Otherwise we are not liable for slight
          negligence.
        </p>
      </Section>

      <Section title="Changes to these terms">
        <p>
          If we change these terms, the new version appears here with a new date. It applies to what you do on Cybermusic after that
          date. If you don&apos;t agree with it, you can delete your account.
        </p>
      </Section>

      <Section title="Law">
        <p>
          German law applies. If you are a consumer, you also keep the protection of the mandatory rules of the country you live in.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          Questions about these terms: <Mail />
        </p>
      </Section>
    </LegalPage>
  );
}
