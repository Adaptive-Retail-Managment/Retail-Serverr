export interface WelcomeTemplateData {
  userName: string;
  loginUrl: string;
}

export function generateWelcomeEmail(data: WelcomeTemplateData): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = 'Welcome to Adaptive Retail! 🎉';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Welcome to Adaptive Retail</title>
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
    .features {
      background: linear-gradient(135deg, #f8f9ff 0%, #f0f4ff 100%);
      padding: 30px;
      border-radius: 12px;
      margin: 30px 0;
    }
    .features h3 {
      color: #667eea;
      font-size: 20px;
      margin-bottom: 20px;
      text-align: center;
    }
    .feature-list {
      list-style: none;
      padding: 0;
    }
    .feature-list li {
      padding: 12px 0;
      padding-left: 30px;
      position: relative;
      color: #555;
      font-size: 15px;
    }
    .feature-list li::before {
      content: '✓';
      position: absolute;
      left: 0;
      color: #667eea;
      font-weight: bold;
      font-size: 18px;
    }
    .divider {
      height: 1px;
      background: linear-gradient(90deg, transparent, #e0e0e0, transparent);
      margin: 30px 0;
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
      <h1 class="title">Welcome to Adaptive Retail! 🎉</h1>
      <p class="description">
        Your email has been successfully verified. Welcome to the Adaptive Retail platform! We're thrilled to have you on board and excited to help you grow your business.
      </p>
      <div class="features">
        <h3>What's Next?</h3>
        <ul class="feature-list">
          <li>Set up your business profile and customize your settings</li>
          <li>Add your branches and locations</li>
          <li>Start managing your inventory efficiently</li>
          <li>Track sales and analytics in real-time</li>
          <li>Explore our AI-powered retail intelligence features</li>
        </ul>
      </div>
      <div class="button-container">
        <a href="${data.loginUrl}" class="button">Get Started</a>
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
Welcome to Adaptive Retail! 🎉

Hi ${data.userName},

Your email has been successfully verified. Welcome to the Adaptive Retail platform!

We're thrilled to have you on board and excited to help you grow your business.

What's Next?
- Set up your business profile and customize your settings
- Add your branches and locations
- Start managing your inventory efficiently
- Track sales and analytics in real-time
- Explore our AI-powered retail intelligence features

Get started here: ${data.loginUrl}

If you have any questions, our support team is here to help.

© ${new Date().getFullYear()} Adaptive Retail. All rights reserved.
  `.trim();

  return { subject, html, text };
}
