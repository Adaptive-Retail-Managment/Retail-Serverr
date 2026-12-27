export interface VerificationTemplateData {
  userName: string;
  verificationUrl: string;
  expiryHours: number;
}

export function generateVerificationEmail(data: VerificationTemplateData): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = 'Verify your email address - Adaptive Retail';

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
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: #ffffff;
      padding: 16px 40px;
      text-decoration: none;
      border-radius: 50px;
      font-weight: 600;
      font-size: 16px;
      box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
      transition: all 0.3s ease;
    }
    .button:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(102, 126, 234, 0.5);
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
    .info-box-text strong {
      color: #667eea;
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
      color: #667eea;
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
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
          <polyline points="22 4 12 14.01 9 11.01"></polyline>
        </svg>
      </div>
      <div class="logo">Adaptive Retail</div>
    </div>
    <div class="content">
      <p class="greeting">Hi ${data.userName},</p>
      <h1 class="title">Verify Your Email Address</h1>
      <p class="description">
        Thank you for registering with Adaptive Retail! We're excited to have you on board. To complete your registration and access all features, please verify your email address.
      </p>
      <div class="button-container">
        <a href="${data.verificationUrl}" class="button">Verify Email Address</a>
      </div>
      <div class="info-box">
        <p class="info-box-text">
          <strong>🔒 Security Notice:</strong> This verification link will expire in <strong>${data.expiryHours} hours</strong> for your protection. After that, you'll need to request a new verification email.
        </p>
      </div>
      <div class="security-note">
        If you didn't create an account with Adaptive Retail, you can safely ignore this email. Your account won't be created until you verify your email.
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
Verify Your Email Address

Hi ${data.userName},

Thank you for registering with Adaptive Retail! We're excited to have you on board.

To complete your registration and access all features, please verify your email address by clicking the link below:

${data.verificationUrl}

🔒 Security Notice: This verification link will expire in ${data.expiryHours} hours for your protection.

If you didn't create an account with Adaptive Retail, you can safely ignore this email.

© ${new Date().getFullYear()} Adaptive Retail. All rights reserved.
  `.trim();

  return { subject, html, text };
}

export interface VerificationCodeTemplateData {
  userName: string;
  code: string;
  verifyUrl: string;
  expiryMinutes: number;
}

/**
 * 6-digit code variant — the product verifies with a short code entered on
 * /verify-email, not a bare link. The link carries ?code= so clicking it
 * pre-fills the form.
 */
export function generateVerificationCodeEmail(data: VerificationCodeTemplateData): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = 'Your verification code - Adaptive Retail';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Verification Code</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#1a1a1a;background:#f4f5fb;padding:24px;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#667eea 0%,#764ba2 100%);padding:32px 28px;text-align:center;">
      <div style="font-size:26px;font-weight:700;color:#ffffff;">Adaptive Retail</div>
    </div>
    <div style="padding:32px 28px;">
      <p style="font-size:16px;color:#555;margin:0 0 16px;">Hi ${data.userName},</p>
      <p style="font-size:16px;color:#555;margin:0 0 24px;">
        Enter this verification code to finish setting up your account:
      </p>
      <div style="text-align:center;margin:24px 0;">
        <span style="display:inline-block;font-size:32px;font-weight:700;letter-spacing:8px;color:#1a1a1a;background:#f0f4ff;border:2px solid #667eea;border-radius:12px;padding:14px 28px;">${data.code}</span>
      </div>
      <p style="text-align:center;margin:0 0 24px;">
        <a href="${data.verifyUrl}" style="display:inline-block;background:linear-gradient(135deg,#667eea 0%,#764ba2 100%);color:#ffffff;padding:14px 36px;text-decoration:none;border-radius:50px;font-weight:600;">Verify Email Address</a>
      </p>
      <p style="font-size:13px;color:#888;text-align:center;margin:0;">
        This code expires in <strong>${data.expiryMinutes} minutes</strong>. If you didn't create an account with Adaptive Retail, you can safely ignore this email.
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();

  const text = `
Your Verification Code - Adaptive Retail

Hi ${data.userName},

Enter this verification code to finish setting up your account:

${data.code}

Or open this link to verify automatically: ${data.verifyUrl}

This code expires in ${data.expiryMinutes} minutes. If you didn't create an account with Adaptive Retail, you can safely ignore this email.

© ${new Date().getFullYear()} Adaptive Retail. All rights reserved.
  `.trim();

  return { subject, html, text };
}
