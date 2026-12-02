import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

interface SendOtpOptions {
  to: string;
  name: string;
  otp: string;
}

interface SendEmailResult {
  success: boolean;
  devMode?: boolean;
  message?: string;
  error?: string;
}

interface ProviderResult {
  ok: boolean;
  error?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HTTP_REQUEST_TIMEOUT_MS = 10000;

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  const user = process.env.EMAIL_USER?.trim();
  const rawPass = process.env.EMAIL_PASS?.trim();

  if (!user || !rawPass) {
    return null;
  }

  // Remove whitespace from Google App Passwords
  const pass = rawPass.replace(/\s+/g, '');

  // Create transporter if not cached
  if (!transporter) {
    const service = process.env.EMAIL_SERVICE?.trim().toLowerCase();
    const host = process.env.EMAIL_HOST?.trim();
    const port = process.env.EMAIL_PORT ? parseInt(process.env.EMAIL_PORT, 10) : undefined;

    // For Gmail or default, explicitly use IPv4 and port 587/STARTTLS to avoid ENETUNREACH IPv6 bugs
    if (service === 'gmail' || user.endsWith('@gmail.com') || (!host && !service)) {
      transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false, // Use STARTTLS on port 587
        family: 4,     // Force IPv4 to prevent ENETUNREACH on IPv6-incompatible networks
        auth: { user, pass },
        connectionTimeout: 5000, // 5s timeout so Render firewall doesn't hang
        greetingTimeout: 5000,
        socketTimeout: 5000,
        tls: {
          rejectUnauthorized: false
        }
      } as any);
    } else if (host) {
      transporter = nodemailer.createTransport({
        host,
        port: port || 587,
        secure: port === 465,
        family: 4,     // Force IPv4
        auth: { user, pass },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 5000,
        tls: {
          rejectUnauthorized: false
        }
      } as any);
    } else {
      transporter = nodemailer.createTransport({
        service,
        family: 4,     // Force IPv4
        auth: { user, pass },
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 5000
      } as any);
    }
  }

  return transporter;
}

function buildOtpHtml(name: string, otp: string): string {
  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Verify your CareerMap Account</title>
      <style>
        body {
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          background-color: #f8fafc;
          margin: 0;
          padding: 30px 15px;
          color: #1e293b;
        }
        .container {
          max-width: 520px;
          margin: 0 auto;
          background: #ffffff;
          border-radius: 20px;
          padding: 40px 32px;
          border: 1px solid #e2e8f0;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.05);
        }
        .header {
          text-align: center;
          margin-bottom: 28px;
        }
        .brand-title {
          font-size: 24px;
          font-weight: 800;
          color: #4338ca;
          letter-spacing: -0.5px;
          margin: 0;
        }
        .brand-subtitle {
          font-size: 13px;
          color: #64748b;
          margin-top: 4px;
        }
        .greeting {
          font-size: 16px;
          font-weight: 600;
          color: #0f172a;
          margin-bottom: 12px;
        }
        .description {
          font-size: 14px;
          line-height: 1.6;
          color: #475569;
          margin-bottom: 24px;
        }
        .otp-box {
          background: #f0f4ff;
          border: 2px dashed #6366f1;
          border-radius: 14px;
          padding: 20px 10px;
          text-align: center;
          margin: 24px 0;
        }
        .otp-code {
          font-size: 34px;
          font-weight: 800;
          letter-spacing: 10px;
          color: #3730a3;
          margin: 0;
          font-family: 'Courier New', Courier, monospace;
        }
        .expiry-note {
          font-size: 13px;
          color: #64748b;
          margin-top: 10px;
        }
        .footer {
          margin-top: 32px;
          padding-top: 20px;
          border-top: 1px solid #f1f5f9;
          font-size: 12px;
          color: #94a3b8;
          text-align: center;
          line-height: 1.5;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1 class="brand-title">CareerMap</h1>
          <p class="brand-subtitle">AI-Powered Career Intelligence</p>
        </div>
        <div class="greeting">Hello ${name || 'there'},</div>
        <div class="description">
          Thank you for signing up with CareerMap! Please use the 6-digit verification code below to verify your email address and activate your account:
        </div>
        <div class="otp-box">
          <div class="otp-code">${otp}</div>
          <div class="expiry-note">⏱ This code expires in <strong>10 minutes</strong>.</div>
        </div>
        <div class="description">
          If you did not initiate this registration request, please disregard this email. Your email address remains safe and no account has been activated.
        </div>
        <div class="footer">
          &copy; ${new Date().getFullYear()} CareerMap. All rights reserved.<br>
          This is an automated security email, please do not reply directly.
        </div>
      </div>
    </body>
    </html>
  `;
}

function buildOtpText(name: string, otp: string): string {
  return `Hello ${name || 'there'},\n\nYour CareerMap verification code is: ${otp}\n\nThis code will expire in 10 minutes.\n\nIf you did not request this, please ignore this email.`;
}

async function sendViaGoogleAppsScript(
  scriptUrl: string,
  scriptSecret: string | undefined,
  to: string,
  otp: string
): Promise<ProviderResult> {
  if (!scriptSecret) {
    return { ok: false, error: 'Google Apps Script secret is not configured.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(scriptUrl);
  } catch {
    return { ok: false, error: 'Google Apps Script URL is invalid.' };
  }

  if (parsedUrl.protocol !== 'https:' || (parsedUrl.port !== '' && parsedUrl.port !== '443')) {
    return { ok: false, error: 'Google Apps Script URL must use HTTPS on port 443.' };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HTTP_REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        secret: scriptSecret,
        email: to,
        otp
      }),
      redirect: 'follow',
      signal: controller.signal
    });

    if (!res.ok) {
      console.warn(`[EMAIL OTP SERVICE - GOOGLE APPS SCRIPT WARN] HTTP ${res.status}`);
      return { ok: false, error: `Google Apps Script HTTP error (${res.status})` };
    }

    const rawText = await res.text();
    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
    } catch {
      console.warn('[EMAIL OTP SERVICE - GOOGLE APPS SCRIPT WARN] Invalid JSON response');
      return { ok: false, error: 'Google Apps Script returned an invalid JSON response.' };
    }

    if (
      payload &&
      typeof payload === 'object' &&
      (payload as { success?: unknown }).success === true
    ) {
      console.log(`[EMAIL OTP SERVICE - GOOGLE APPS SCRIPT] Verification code sent to ${to}`);
      return { ok: true };
    }

    const remoteError =
      payload &&
      typeof payload === 'object' &&
      typeof (payload as { error?: unknown }).error === 'string' &&
      (payload as { error: string }).error.trim()
        ? (payload as { error: string }).error.trim()
        : 'Google Apps Script rejected email delivery.';

    console.warn(`[EMAIL OTP SERVICE - GOOGLE APPS SCRIPT WARN] ${remoteError}`);
    return { ok: false, error: remoteError };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      console.warn('[EMAIL OTP SERVICE - GOOGLE APPS SCRIPT ERROR] Request timed out');
      return { ok: false, error: 'Google Apps Script request timed out.' };
    }
    const message = err?.message || 'Google Apps Script network error';
    console.warn(`[EMAIL OTP SERVICE - GOOGLE APPS SCRIPT ERROR] ${message}`);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function sendViaResend(
  apiKey: string,
  to: string,
  otp: string,
  htmlContent: string,
  textContent: string
): Promise<ProviderResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HTTP_REQUEST_TIMEOUT_MS);

  try {
    const from = process.env.EMAIL_FROM?.trim() || 'CareerMap <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `Your CareerMap Verification Code: ${otp}`,
        html: htmlContent,
        text: textContent
      }),
      signal: controller.signal
    });

    if (res.ok) {
      console.log(`[EMAIL OTP SERVICE - RESEND] Verification code sent to ${to}`);
      return { ok: true };
    }

    const errText = await res.text();
    console.warn(`[EMAIL OTP SERVICE - RESEND WARN] HTTP ${res.status}`);
    return { ok: false, error: `Resend error (${res.status}): ${errText}` };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      console.warn('[EMAIL OTP SERVICE - RESEND ERROR] Request timed out');
      return { ok: false, error: 'Resend request timed out.' };
    }
    const message = err?.message || 'Resend network error';
    console.warn(`[EMAIL OTP SERVICE - RESEND ERROR] ${message}`);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function sendViaSmtp(
  mailTransporter: Transporter,
  to: string,
  otp: string,
  htmlContent: string,
  textContent: string
): Promise<ProviderResult> {
  const fromAddress = process.env.EMAIL_FROM?.trim() || `"CareerMap" <${process.env.EMAIL_USER?.trim()}>`;
  try {
    await mailTransporter.sendMail({
      from: fromAddress,
      to,
      subject: `Your CareerMap Verification Code: ${otp}`,
      text: textContent,
      html: htmlContent
    });

    console.log(`[EMAIL OTP SERVICE - SMTP] Verification code sent successfully to ${to}`);
    return { ok: true };
  } catch (err: any) {
    const message = err?.message || String(err);
    console.error(`[EMAIL OTP SERVICE - SMTP ERROR] Failed to send email to ${to}:`, message);
    return { ok: false, error: message };
  }
}

export async function sendOtpEmail({ to, name, otp }: SendOtpOptions): Promise<SendEmailResult> {
  const recipientEmail = typeof to === 'string' ? to.trim().toLowerCase() : '';
  if (!EMAIL_REGEX.test(recipientEmail)) {
    return {
      success: false,
      error: 'Invalid recipient email address.'
    };
  }

  const googleScriptUrl = process.env.GOOGLE_SCRIPT_URL?.trim();
  const googleScriptSecret = process.env.GOOGLE_SCRIPT_SECRET?.trim();
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const isProduction = process.env.NODE_ENV === 'production';
  const mailTransporter = !isProduction ? getTransporter() : null;

  // Only allow devMode outside production when no email provider is configured
  if (!googleScriptUrl && !resendApiKey && !mailTransporter) {
    if (!isProduction) {
      console.log('\n=============================================================');
      console.log('📬 [EMAIL OTP SERVICE - DEV MODE]');
      console.log(`Recipient : ${recipientEmail} (${name || 'there'})`);
      console.log('OTP generated in dev mode (not logged for security).');
      console.log('To send real emails, configure GOOGLE_SCRIPT_URL, RESEND_API_KEY, or EMAIL_USER + EMAIL_PASS.');
      console.log('=============================================================\n');

      return {
        success: true,
        devMode: true,
        message: `Verification code generated for ${recipientEmail} (dev mode)`
      };
    }

    return {
      success: false,
      error: 'No email delivery provider is configured.'
    };
  }

  const htmlContent = buildOtpHtml(name, otp);
  const textContent = buildOtpText(name, otp);
  const providerErrors: string[] = [];

  // 1. Primary: Google Apps Script HTTPS webhook (port 443)
  if (googleScriptUrl) {
    const result = await sendViaGoogleAppsScript(googleScriptUrl, googleScriptSecret, recipientEmail, otp);
    if (result.ok) {
      return { success: true };
    }
    if (result.error) providerErrors.push(result.error);
  }

  // 2. Optional fallback: Resend HTTP API (port 443)
  if (resendApiKey) {
    const result = await sendViaResend(resendApiKey, recipientEmail, otp, htmlContent, textContent);
    if (result.ok) {
      return { success: true };
    }
    if (result.error) providerErrors.push(result.error);
  }

  // 3. Development fallback only: Gmail / custom SMTP
  if (mailTransporter) {
    const result = await sendViaSmtp(mailTransporter, recipientEmail, otp, htmlContent, textContent);
    if (result.ok) {
      return { success: true };
    }
    if (result.error) providerErrors.push(result.error);
  }

  const combinedError = providerErrors.join(' | ') || 'All configured email providers failed.';
  console.error(`[EMAIL OTP SERVICE - ALL PROVIDERS FAILED] Recipient: ${recipientEmail} | Error: ${combinedError}`);

  return {
    success: false,
    error: combinedError
  };
}
