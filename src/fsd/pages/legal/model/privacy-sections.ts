import { OPERATOR, SUPPORT_EMAIL } from "@/fsd/shared/config/operator";

import type { LegalSection } from "./legal-pages";

const POLAR_BEFORE_CHECKOUT =
  "Paid plans are not sold yet. When checkout opens, Polar will process payments as the merchant of record, and this page will name it before that happens.";

const POLAR_PROCESSOR =
  "Polar: sells paid plans as the merchant of record. Stagekeeper sends Polar your internal account ID and the IP address of the request that starts a checkout. Polar itself collects your email address, name, billing address and payment method; they do not reach Stagekeeper.";

const SUBSCRIPTION_STORED =
  "Subscription, when you buy a plan: the Polar subscription ID, its status, whether it is billed monthly or yearly, and when the current period ends.";

const POLAR_ON_DELETION =
  "If you have a paid subscription, deleting your account ends it and asks Polar to delete your customer record. Polar keeps anonymized order records that tax law requires.";

export function privacySections(checkoutOpen: boolean): LegalSection[] {
  return [
  {
    heading: "Who operates Stagekeeper",
    blocks: [
      `Stagekeeper is operated by ${OPERATOR}. The operator decides how the information described here is used and is the contact for privacy questions: ${SUPPORT_EMAIL}.`,
    ],
  },
  {
    heading: "What Stagekeeper stores",
    blocks: [
      [
        "Account: your GitHub numeric ID and username, received when you sign in with GitHub. Stagekeeper does not store your email address, your name or a password.",
        "GitHub connection: if you connect repositories, the access and refresh tokens GitHub issues and the installation ID. They are used to read repository names, owners and default branches.",
        "Connected computers: the name and operating system each computer reports, a hash of its connection secret, and when it was last used. When a computer asks to connect, a one-way hash of its IP address is stored with the request to limit repeated requests.",
        "Project records: the repository name, owner and branch; backlog items; board status and history; notes; the file paths and commit hashes of plans and reports; pipeline settings; workspace paths; and the background runner's status, including the computer's host name and a short status text.",
        "Release announcements: the approved changes, sources and approval evidence you enter, the intended audience, and your brand guidance and its version.",
        "Announcement history: draft text and its revisions, review and approval decisions and notes, and the account and time of each review or decision.",
        "Plan: the name of your plan and how it was granted.",
        ...(checkoutOpen ? [SUBSCRIPTION_STORED] : []),
      ],
      "Stagekeeper does not store your source code. Agents read and change code on your computer, in your repository. Project plan and report records point to files and commits by path and hash.",
      "The hosting provider records the IP address, browser and time of each request in its logs.",
    ],
  },
  {
    heading: "Cookies",
    blocks: [
      "Stagekeeper sets one sign-in session cookie, which expires after 8 hours without use, and the short-lived cookies that signing in with GitHub needs. There are no analytics or advertising cookies and no third-party trackers.",
    ],
  },
  {
    heading: "How the information is used",
    blocks: [
      "The information is used to run the service for you: to sign you in, show your projects, pass work to your agents, apply plan limits, and keep accounts secure. Under European law the grounds are performing the contract with you and a legitimate interest in keeping the service secure.",
      "Your information is not sold and is not used for advertising.",
    ],
  },
  {
    heading: "Companies that process it",
    blocks: [
      [
        "Vercel: hosts the website and the server, keeps request logs, and serves the recordings on the home page.",
        "Neon: hosts the database, in the United States.",
        "GitHub: signs you in and provides the repository connection.",
        ...(checkoutOpen ? [POLAR_PROCESSOR] : []),
      ],
      ...(checkoutOpen ? [] : [POLAR_BEFORE_CHECKOUT]),
    ],
  },
  {
    heading: "Where it is stored",
    blocks: [
      "The database and the servers are in the United States. If you use Stagekeeper from another country, your information is transferred to and stored in the United States.",
    ],
  },
  {
    heading: "How long it is kept",
    blocks: [
      "Records are kept while your account exists. A request to connect a computer expires after 10 minutes. Copies in database backups are removed as those backups expire.",
      "When an account is deleted, Stagekeeper keeps the time of the deletion and a one-way hash of the GitHub numeric ID for one year, as a record that the deletion was done. The record holds no username, project or plan.",
    ],
  },
  {
    heading: "Deleting your account",
    blocks: [
      "You can delete your account yourself in Settings → Account. The account and its records are deleted at once, and this cannot be undone.",
      ...(checkoutOpen ? [POLAR_ON_DELETION] : []),
      `If you cannot sign in, write to ${SUPPORT_EMAIL} with your GitHub username. Your account and its records are deleted within 30 days.`,
      "Deleting your account does not uninstall the Stagekeeper GitHub App from your GitHub account. Remove it in your GitHub settings.",
      "You can disconnect a computer at any time in Settings → Connected devices.",
    ],
  },
  {
    heading: "Your rights",
    blocks: [
      `You can ask for a copy of your information, ask for it to be corrected or deleted, and ask for its use to be limited or stopped. Write to ${SUPPORT_EMAIL}. You can also complain to the data protection authority where you live.`,
    ],
  },
  {
    heading: "Children",
    blocks: ["Stagekeeper is not intended for anyone under 16."],
  },
  {
    heading: "Changes to this policy",
    blocks: ["Changes are published on this page with a new effective date. A change that affects how your information is used is published here before it takes effect."],
  },
  ];
}
