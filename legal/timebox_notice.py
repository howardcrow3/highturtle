"""The TimeBox privacy notice: what the app keeps and sends. One text for both timeboxai.co/app-privacy.html
(timeboxai/build.py) and turtlebox.studio/timebox/privacy/ (turtlebox/build.py).

Google's review of the app's Gmail access reads it. It is checked against the app's code, so change it, and UPDATED,
before a TimeBox version that keeps or sends anything new is out. Sync is described in docs/SYNC.md of the timebox
repository, and how long backups last comes from service/template.yaml there.
"""
UPDATED = "31 December 2026"

NOTICE = f"""  <div class="wrap page-head">
    <h1>TimeBox privacy notice</h1>
    <p>Last updated {UPDATED}. TimeBox is made by High Turtle LLC under the Turtlebox name.</p>
  </div>
  <section class="section" aria-label="Privacy">
    <div class="wrap prose-help">
      <p>TimeBox runs on your computer or iPhone. Your tasks, email and voice are kept or handled there, and we can&rsquo;t see them. If you turn on sync, your tasks also pass through our sync service, encrypted so that only your devices can read them. The one exception is the tasks you share with Claude on the web, explained <a href="#web">below</a>. The text of your emails never goes to us.</p>
      <p>This notice covers the TimeBox app for Mac, Windows and iPhone and its sync service. Sync, Claude on the web and the free trial start with version 0.1.2, signing in to sync with version 0.1.5, and failure codes with version 0.1.7. The <a href="/privacy.html">website privacy notice</a> covers our websites, our email list and anything you send us, and says who we are and what rights you have.</p>

      <h2>What stays on your computer</h2>
      <ul>
        <li>Your tasks, with their steps, notes, lists, dates and history, in TimeBox&rsquo;s data folder.</li>
        <li>If you connect Gmail: the conversations that became tasks, with their text, who they are from and to, and the replies you sent from TimeBox.</li>
        <li>Your Google sign-in and, if you use sync, this computer&rsquo;s sync keys, in your computer&rsquo;s own password store (Keychain on a Mac, Credential Manager on Windows). TimeBox never sees your Google password.</li>
        <li>What the local AI reads and writes, and what you say to Voice. Both run on your computer.</li>
        <li>The day your free trial started, in the data folder and the password store. It is not sent to us.</li>
        <li>A log of what failed in TimeBox, with the message you saw, which can hold an email address. We get it only if you send it to us. It is a text file, and &ldquo;Show the log&rdquo; under Connections opens its folder.</li>
        <li>Files you export. An export is a table of all your tasks and their history, including email tasks, saved in your Downloads folder.</li>
      </ul>

      <h2 id="iphone">On an iPhone</h2>
      <p>The iPhone app keeps your tasks, its sync keys and the day your trial started on the phone in the same way, the last two in its Keychain. It keeps the same log of failures and sends the same <a href="#failures">failure codes</a>. It has no Gmail, local AI, Voice or update checks, so nothing about those applies to it. Exports are saved in the app&rsquo;s folder in Files. Its updates come from Apple. If you use a test version from TestFlight, Apple collects crash reports, usage and the feedback you send, and shows them to us, under <a href="https://www.apple.com/legal/privacy/data/en/test-flight/">Apple&rsquo;s own notice</a>.</p>

      <h2>What TimeBox sends over the internet</h2>
      <ul>
        <li><strong>Update checks</strong> go to dl.turtlebox.studio, and to GitHub if that does not answer: a request for the update file list. They see your IP address, as any website would.</li>
        <li><strong>Failure codes, unless you turn them off,</strong> go to feedback.turtlebox.studio. See <a href="#failures">When something fails</a>.</li>
        <li><strong>The local AI and Voice, only if you turn them on,</strong> are downloaded once from Hugging Face, a model host. They see your IP address too. Nothing about you or your tasks is sent.</li>
        <li><strong>Gmail, only if you connect it,</strong> goes directly between your computer and Google.</li>
        <li><strong>Sync, only if you turn it on,</strong> goes to sync.turtlebox.studio. If you sign in for it, your browser also goes to Apple or Google. See <a href="#sync">Sync between your devices</a>.</li>
        <li><strong>Claude, only if you connect it.</strong> See <a href="#claude">Claude on your computer</a> and <a href="#web">Claude on the web and your phone</a>.</li>
      </ul>
      <p>TimeBox has no advertising, no trackers and no usage statistics.</p>

      <h2 id="failures">When something fails</h2>
      <p>When something in TimeBox fails, or it closes by itself, it sends us a short code so that we can fix it. This is on from the start. TimeBox says so the first time you open it, with a button to turn it off, and you can change it later under Connections, &ldquo;When something fails&rdquo;.</p>
      <ul>
        <li><strong>What is sent:</strong> what failed and why, picked from a fixed list, for example <code>connect_google.no_mail_permission</code>, or for a crash the place in TimeBox&rsquo;s code. With it go TimeBox&rsquo;s version and whether the device is a Mac, a Windows PC or an iPhone.</li>
        <li><strong>What is not:</strong> your tasks, anything from your email or Google account, the message on your screen, your name or address, or any number for you or your device. We can&rsquo;t tell whether two codes came from the same person.</li>
        <li><strong>How long:</strong> the codes are deleted after 30 days. Our service sees your IP address, as any website would, and does not store it. To stop abuse it keeps a scrambled form (a hash) of it for two hours. It runs at Amazon Web Services in the United States.</li>
      </ul>

      <h2 id="google">Your Google account</h2>
      <p>This section is about connecting Gmail. Signing in with Google to sync your devices is separate, gives no access to your mail, and is described under <a href="#sync">Sync</a>.</p>
      <p>Connecting Gmail is optional. TimeBox asks Google for:</p>
      <ul>
        <li><strong>Your email address and basic profile,</strong> to show which account is connected.</li>
        <li><strong>Permission to read your mail</strong> (gmail.readonly), when you sign in. TimeBox uses it to find the conversations you starred and turn them into tasks, and to notice when someone writes again. If you turn on the local AI, it also reads the last week of your inbox and each new email, on your computer, to find things that need you. It keeps the conversations that become tasks. For the rest it only remembers which ones it has looked at.</li>
        <li><strong>Permission to send mail</strong> (gmail.send), only the first time you send a reply from TimeBox. It sends an email only when you press Send.</li>
      </ul>
      <p>TimeBox never changes or deletes an email in your account.</p>
      <ul>
        <li>The subject, sender, text and link of an email, the replies you write to it, and anything the AI took from it are never sent to turtlebox.studio, High Turtle LLC or any server of ours, even with sync on. No person at High Turtle LLC can read them.</li>
        <li>If you use sync, your devices need to know that a task on each of them is about the same email. For that they sync a code made from your address and the conversation&rsquo;s ID with a secret key that only your devices have. It is encrypted like the rest, and we can&rsquo;t turn it back into either.</li>
        <li>We do not sell your Google data, use it for advertising, or use it to train AI models.</li>
        <li>It is shared with someone else only if you do it: the people you send a reply to, and an AI app on your computer if you connect one, as described next.</li>
      </ul>
      <p>TimeBox&rsquo;s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

      <h2 id="claude">Claude on your computer</h2>
      <p>You can let Claude Desktop, Claude Code or another AI app on your computer use TimeBox. It is off until you turn it on. That app can then read your tasks: their titles, notes, steps, links and your answers. For a task that came from an email, it can see the subject, the sender&rsquo;s name, the link to it in Gmail and the one line that says what needs you, but not the text of the email. It can add and update tasks. It can&rsquo;t delete anything or send email.</p>
      <p>What it reads goes to the company that makes that app (Anthropic, for Claude) under your own agreement with them. Turn it off under Connections to stop.</p>

      <h2 id="sync">Sync between your devices</h2>
      <p>Sync keeps the same tasks on your devices. It is off until you turn it on. You can sign in with Apple or Google so that your devices find each other, or link them with a code and no account at all.</p>
      <ul>
        <li><strong>What is synced:</strong> your tasks, with their steps, notes, lists, dates and history, and the names of your devices. For a task about an email, only that it came from Gmail, when it was added, and what you did yourself: for example that you finished or snoozed it, your notes and steps, and a title or date you typed.</li>
        <li><strong>What we can read:</strong> not your tasks, apart from those you share with <a href="#web">Claude on the web</a>. They are encrypted on your device before they are sent, with keys that only your devices have. Signing in does not change that: a new device gets the keys only after you allow it on one that already has them. Your recovery code opens them too. We never receive it and can&rsquo;t look it up, so keep it safe.</li>
        <li><strong>If you sign in with Apple or Google:</strong> they tell our service which account it was. We keep a scrambled form (a hash) of the number they use for you, so that your next device finds the same tasks. From Google we also get your email address, which the app shows you. Our service passes it on to the app and does not keep it in a form it can read. We ask Apple for no name or email address. Apple and Google learn that you signed in to TimeBox, and nothing about your tasks.</li>
        <li><strong>What the service does see:</strong> how many devices you have and their public keys, when they connect and from which IP address, your time zone, how much data there is, and which AI services you connected and when. It does not store your IP address. To stop abuse, it counts attempts to sign in, set up sync or connect an AI under a scrambled form of the address that changes every day, and deletes the count within a few days.</li>
        <li><strong>Where it is:</strong> at Amazon Web Services in the United States, which runs the service for us.</li>
      </ul>

      <h2 id="web">Claude on the web and your phone</h2>
      <p>If you use sync, you can also connect Claude on the web and your phone. It is off until you approve it in TimeBox with a code.</p>
      <ul>
        <li><strong>What Claude can see:</strong> the tasks an AI added and the ones you share with it, with their notes, steps, links and your answers. It can add and update tasks. It never gets a task about an email, and it can&rsquo;t delete anything.</li>
        <li><strong>What our service can read:</strong> the same shared tasks, but only while it answers a request from Claude, because Claude&rsquo;s request brings the key. They are decrypted in memory for that request. We do not store or log them unencrypted, and no person looks at them.</li>
        <li><strong>Who else gets them:</strong> Anthropic, the company that makes Claude, under your own agreement with them.</li>
        <li>The page where you approve the connection sets one cookie, needed to finish connecting, that lasts at most 10 minutes.</li>
      </ul>
      <p>Stop sharing a task and Claude no longer gets it. Disconnect Claude under Connections and it can&rsquo;t reach TimeBox any more. What it has already read stays with Anthropic under their terms.</p>

      <h2>Keeping and deleting your data</h2>
      <ul>
        <li>Your data stays until you delete it. Delete a task and it is removed from TimeBox, with the copy of its email. TimeBox remembers only which conversation it was, so it does not add it again. With sync on, the task is removed from your other devices too.</li>
        <li>Sign out of Google under Connections, and TimeBox deletes your sign-in and asks Google to end its access. Tasks that came from your email stay until you delete them. You can also end access at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</li>
        <li>Turn sync off everywhere, or on your last device, and everything our sync service has for you is deleted. Backups of it, still encrypted, are gone within about 35 days. The tasks on your devices stay.</li>
        <li>Until you do that, the encrypted copy stays. It carries no name or email address, so we can&rsquo;t find yours if you ask us to delete it. If you have lost your devices, use your recovery code on a new one, then turn sync off there. Turning sync off everywhere also deletes the scrambled account number. You can end TimeBox&rsquo;s place in your Apple or Google account in that account&rsquo;s settings.</li>
        <li>Error logs of the sync service hold no tasks, codes or keys, and are deleted after 30 days.</li>
        <li>To delete everything, turn sync off, sign out of Google, quit TimeBox and delete its data folder. Mac: <code>~/Library/Application Support/studio.turtlebox.timebox</code>. Windows: <code>%APPDATA%\\studio.turtlebox.timebox</code>. The day your trial started stays in the password store under the name studio.turtlebox.timebox, where you can delete it.</li>
      </ul>

      <h2>Legal basis</h2>
      <p>Where the law asks us for one: we run update checks and sync to provide the app you asked for (our contract with you), and use failure codes and limit abuse of our services because we have a legitimate interest in keeping TimeBox working.</p>

      <h2>Changes and questions</h2>
      <p>If what TimeBox does with your data changes, we will update this page and the date at the top before that version is out. Questions? Write to <a href="mailto:info@turtlebox.studio">info@turtlebox.studio</a>, or see <a href="/contact.html">how to reach us</a>.</p>
    </div>
  </section>"""
