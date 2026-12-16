'use strict';
// Sends sign-in emails. MAIL_PROVIDER=resend sends through Resend's HTTP API (free tier: 3,000 a month);
// anything else prints the email to the server log, which is only for running it on your own machine.
function createMailer(env = process.env) {
  if (env.MAIL_PROVIDER === 'resend') {
    if (!env.RESEND_API_KEY || !env.MAIL_FROM) throw new Error('MAIL_PROVIDER=resend needs RESEND_API_KEY and MAIL_FROM');
    return {
      kind: 'resend',
      async send({ to, subject, text, html }) {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text, html }),
          signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) throw new Error(`Resend answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
      },
    };
  }
  return {
    kind: 'log',
    async send({ to, subject, text }) { console.log(`\n--- email (MAIL_PROVIDER not set, so not sent) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---\n`); },
  };
}
module.exports = { createMailer };
