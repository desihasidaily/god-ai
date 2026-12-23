'use strict';
/** Privacy Policy, Terms, Data Deletion — needed for Meta App Review/publish
 *  and Google OAuth verification. Served at /privacy, /terms, /data-deletion
 *  on the server and mirrored as static pages on the website. */
const CONTACT = 'kankanmanisharma66@gmail.com';
const UPDATED = '23 December 2026';
function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${title} — GOD AI</title></head>` +
    `<body style="font-family:system-ui;max-width:760px;margin:0 auto;padding:32px 20px;line-height:1.65;color:#16130e;background:#fffaf0">` +
    `<h1>${title}</h1><p><b>GOD AI</b> · Last updated: ${UPDATED}</p>${body}` +
    `<p>Contact: <a href="mailto:${CONTACT}">${CONTACT}</a></p>` +
    `<p><a href="https://desihasidaily.github.io/">GOD AI home</a> · ` +
    `<a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a> · ` +
    `<a href="/data-deletion">Data Deletion</a></p></body></html>`;
}
const privacy = () => page('Privacy Policy', `
<p>GOD AI is a free tool that helps a creator make and schedule videos and
reply to comments on accounts <b>they themselves connect</b> (YouTube,
Instagram, Facebook, Gmail).</p>
<h2>What we collect</h2>
<ul>
<li>The email address you enter to activate GOD AI.</li>
<li>When you connect an account through the official Google/Meta sign-in,
an access token for that account. Tokens are encrypted (AES-256-GCM) on
our server and are never shown in the browser or shared with anyone.</li>
<li>Your settings: posting time, topics, language, and schedule.</li>
<li>Basic records of jobs we run for you (video made, post published,
comment replied) so you can see what happened.</li>
</ul>
<p>We never ask for or store your password, PIN, or OTP. Sign-in always
happens on Google's or Meta's official pages.</p>
<h2>How we use it</h2>
<p>Only to do what you asked GOD AI to do: make videos from free-licensed
stock or code animation, publish them to your connected accounts at your
chosen time, and reply to genuine comments. We do not sell your data, we
do not post to accounts you did not connect, and money, brand deals,
contracts, or deleting content always need your approval first.</p>
<h2>Ads</h2>
<p>The website may show Google AdSense ads. Google may use cookies to
serve ads based on visits to this and other websites. You can opt out of
personalised advertising in your Google Ads Settings.</p>
<h2>Your choices</h2>
<p>You can disconnect any account at any time from GOD AI or from your
Google/Meta account permissions, and you can ask us to delete all your
data — see <a href="/data-deletion">Data Deletion</a>.</p>`);
const terms = () => page('Terms of Service', `
<p>By using GOD AI you agree to these terms.</p>
<ul>
<li>GOD AI is provided free, as-is. Views, followers, monetisation, and
earnings are <b>not guaranteed</b>.</li>
<li>Only connect accounts you own or are authorised to manage. You are
responsible for the content published to your accounts and for following
YouTube, Instagram, and Facebook rules.</li>
<li>Videos are made from free-licensed stock clips (with source credit
kept), code animation, or footage you upload. Do not upload content you
do not have rights to.</li>
<li>GOD AI will not accept brand deals, money, or contracts for you, and
will not delete your videos, without your explicit approval.</li>
<li>Platform rules change; a connection may need to be re-approved, and
some features may pause until the platform approves them.</li>
<li>We may stop the service or an account that abuses it (spam, fake
engagement, copyright abuse, or harming other users).</li>
</ul>`);
const dataDeletion = () => page('Data Deletion Instructions', `
<p>To delete everything GOD AI holds about you:</p>
<ol>
<li>Email <a href="mailto:${CONTACT}">${CONTACT}</a> from the email
address you used in GOD AI, with subject <b>“Delete my GOD AI data”</b>.</li>
<li>We will delete your activation record, settings, job records, and
all encrypted access tokens for your connected YouTube, Instagram,
Facebook, and Gmail accounts, normally within 7 days, and reply to
confirm.</li>
<li>You can also remove GOD AI's access yourself any time: Google
Account → Security → Third-party access; Facebook → Settings → Apps and
websites. Removing access stops GOD AI posting immediately.</li>
</ol>
<p>Deleting GOD AI data does not delete videos already published on your
channels — those stay yours, under your control.</p>`);
module.exports = { privacy, terms, dataDeletion };
