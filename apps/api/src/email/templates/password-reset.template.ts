export interface PasswordResetTemplateData {
  userName: string;
  resetUrl: string;
  expiryMinutes: number;
}

export function generatePasswordResetEmail(data: PasswordResetTemplateData): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = 'Reset your password - Adaptive Retail';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password</title>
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
      background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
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
      background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
      padding: 40px 30px;
      text-align: center;
      position: relative;
    }
    .header::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="2"/></svg>');
      background-size: 50px 50px;
      opacity: 0.5;
    }
    .logo {
      font-size: 32px;
      font-weight: 700;
      color: #ffffff;
      position: relative;
      z-index: 1;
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
      position: relative;
      z-index: 1;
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
      background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
      color: #ffffff;
      padding: 16px 40px;
      text-decoration: none;
      border-radius: 50px;
      font-weight: 600;
      font-size: 16px;
      box-shadow: 0 4px 15px rgba(245, 87, 108, 0.4);
      transition: all 0.3s ease;
    }
    .button:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(245, 87, 108, 0.5);
    }
    .warning-box {
      background: linear-gradient(135deg, #fff3cd 0%, #ffe9a0 100%);
      border-left: 4px solid #ffc107;
      padding: 20px;
      border-radius: 8px;
      margin: 25px 0;
    }
    .warning-box-text {
      font-size: 14px;
      color: #555;
      line-height: 1.6;
    }
    .warning-box-text strong {
      color: #f5576c;
    }
    .divider {
      height: 1px;
      background: linear-gradient(90deg, transparent, #e0e0e0, transparent);
      margin: 30px 0;
    }
    .security-note {
      font-size: 13px;
      color: #888;
      text-align: center;
      margin-top: 20px;
      padding: 15px;
      background: #fafafa;
      border-radius: 8px;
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
    .footer-link {
      color: #f5576c;
      text-decoration: none;
      font-weight: 500;
    }
    .footer-link:hover {
      text-decoration: underline;
    }
    @media only screen and (max-width: 600px) {
      body {
        padding: 10px;
      }
      .header {
        padding: 30px 20px;
      }
      .content {
        padding: 30px 20px;
      }
      .title {
        font-size: 24px;
      }
      .button {
        padding: 14px 30px;
        font-size: 15px;
      }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="icon-circle">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      </div>
      <div class="logo">Adaptive Retail</div>
    </div>
    <div class="content">
      <p class="greeting">Hi ${data.userName},</p>
      <h1 class="title">Reset Your Password</h1>
      <p class="description">
        We received a request to reset your password for your Adaptive Retail account. Don't worry, this happens! Click the button below to create a new secure password.
      </p>
      <div class="button-container">
        <a href="${data.resetUrl}" class="button">Reset Password</a>
      </div>
      <div class="warning-box">
        <p class="warning-box-text">
          <strong>⚠️ Important:</strong> This link will expire in <strong>${data.expiryMinutes} minutes</strong> for your security. If you didn't request a password reset, please ignore this email and your password will remain unchanged.
        </p>
      </div>
      <div class="security-note">
        For your security, all sessions will be revoked after password reset. You'll need to log in again on all devices.
      </div>
    </div>
    <div class="divider"></div>
    <div class="footer">
      <p class="footer-text">
        &copy; ${new Date().getFullYear()} Adaptive Retail. All rights reserved.<br>
        Need help? <a href="#" class="footer-link">Contact Support</a>
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();

  const text = `
Reset Your Password

Hi ${data.userName},

We received a request to reset your password for your Adaptive Retail account.

Click the link below to create a new secure password:

${data.resetUrl}

⚠️ Important: This link will expire in ${data.expiryMinutes} minutes for your security.

If you didn't request a password reset, please ignore this email and your password will remain unchanged.

For your security, all sessions will be revoked after password reset. You'll need to log in again on all devices.

© ${new Date().getFullYear()} Adaptive Retail. All rights reserved.
  `.trim();

  return { subject, html, text };
}
