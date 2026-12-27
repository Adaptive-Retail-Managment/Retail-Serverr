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

  // New design HTML
  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Email</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #1a1a1a;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      padding: 20px;
    }
    .container {
      max-width: 600px;
      margin: 0 auto;
      background-color: #ffffff;
      border-radius: 16px;
      overflow: hidden;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    }
    .header {
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      padding: 40px 30px;
      text-align: center;
      position: relative;
    }
    .logo {
      font-size: 32px;
      font-weight: 700;
      color: #ffffff;
      letter-spacing: 1px;
    }
    .icon-circle {
      width: 80px;
      height: 80px;
      background: rgba(255, 255, 255, 0.2);
      border-radius: 50%;
      margin: 0 auto 20px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .icon-circle svg {
      width: 40px;
      height: 40px;
      fill: #ffffff;
    }
    .content {
      padding: 40px 30px;
    }
    .greeting {
      font-size: 18px;
      color: #666;
      margin-bottom: 20px;
    }
    .title {
      font-size: 28px;
      font-weight: 700;
      color: #1a1a1a;
      margin-bottom: 15px;
      line-height: 1.3;
    }
    .description {
      font-size: 16px;
      color: #555;
      margin-bottom: 30px;
      line-height: 1.7;
    }
    .button-container {
      text-align: center;
      margin: 30px 0;
    }
    .button {
      display: inline-block;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: #ffffff;
      padding: 16px 40px;
      text-decoration: none;
      border-radius: 50px;
      font-weight: 600;
      font-size: 16px;
      box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
    }
    .info-box {
      background: linear-gradient(135deg, #f8f9ff 0%, #f0f4ff 100%);
      border-left: 4px solid #667eea;
      padding: 20px;
      border-radius: 8px;
      margin: 25px 0;
    }
    .info-box-text {
      font-size: 14px;
      color: #555;
      line-height: 1.6;
    }
    .footer {
      background-color: #f8f9fa;
      padding: 30px;
      text-align: center;
    }
    .footer-text {
      font-size: 13px;
      color: #888;
      line-height: 1.6;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="icon-circle">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
          <polyline points="22 4 12 14.01 9 11.01"></polyline>
        </svg>
      </div>
      <div class="logo">Adaptive Retail</div>
    </div>
    <div class="content">
      <p class="greeting">Hi Test User,</p>
      <h1 class="title">✨ New Email Design Test</h1>
      <p class="description">
        This is a test of the new, modern email design for Adaptive Retail. The template features gradient backgrounds, smooth animations, and a professional layout optimized for all devices.
      </p>
      <div class="button-container">
        <a href="http://localhost:5173" class="button">View Design</a>
      </div>
      <div class="info-box">
        <p class="info-box-text">
          <strong>🎨 Design Features:</strong> Modern gradients, responsive layout, smooth hover effects, and professional typography.
        </p>
      </div>
    </div>
    <div class="footer">
      <p class="footer-text">
        &copy; 2026 Adaptive Retail. All rights reserved.
      </p>
    </div>
  </div>
</body>
</html>
  `;

  const emailRequest = {
    to: [{ email: senderEmail, name: 'Test Recipient' }],
    sender: { email: senderEmail, name: senderName || 'Adaptive Retail' },
    subject: '✨ New Email Design Test - Adaptive Retail',
    htmlContent: html,
    textContent: 'New email design test for Adaptive Retail.',
  };

  try {
    const result = await emailApi.sendTransacEmail(emailRequest);
    console.log('✅ Test email with new design sent successfully!');
    console.log('Response:', result);
  } catch (error) {
    console.error('❌ Failed to send test email:', error);
    process.exit(1);
  }
}

sendTestEmail();
/* eslint-enable no-console */
