import { BrevoClient } from '@getbrevo/brevo';

/* eslint-disable no-console */
async function sendTestEmail() {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME;

  if (!apiKey || !senderEmail) {
    console.error('Missing BREVO_API_KEY or BREVO_SENDER_EMAIL environment variables');
    process.exit(1);
  }

  const client = new BrevoClient({ apiKey });
  const emailApi = client.transactionalEmails;

  const emailRequest = {
    to: [{ email: senderEmail, name: 'Test Recipient' }],
    sender: { email: senderEmail, name: senderName || 'Adaptive Retail' },
    subject: 'Brevo Email Integration Test',
    htmlContent: `
      <html>
        <body>
          <h1>Test Email</h1>
          <p>This is a test email from the Adaptive Retail Brevo integration.</p>
          <p>If you receive this, the integration is working correctly!</p>
        </body>
      </html>
    `,
    textContent:
      'This is a test email from the Adaptive Retail Brevo integration. If you receive this, the integration is working correctly!',
  };

  try {
    const result = await emailApi.sendTransacEmail(emailRequest);
    console.log('✅ Test email sent successfully!');
    console.log('Response:', result);
  } catch (error) {
    console.error('❌ Failed to send test email:', error);
    process.exit(1);
  }
}

sendTestEmail();
/* eslint-enable no-console */
