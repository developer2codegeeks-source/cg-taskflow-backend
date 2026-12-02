import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter = null;

function getTransporter() {
  if (!env.smtp.host || !env.smtp.user || !env.smtp.pass) {
    return null;
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
    });
  }
  return transporter;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBrandedEmail({ heading, bodyHtml, ctaLabel, ctaUrl, footerNote }) {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#ffffff;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:8px;">
            <tr>
              <td style="padding:20px 28px;border-bottom:1px solid #e5e7eb;">
                <span style="font-size:16px;font-weight:700;color:#111827;letter-spacing:-0.01em;">CodeGeeks Tasks</span>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 14px;font-size:20px;line-height:1.35;color:#111827;font-weight:700;">
                  ${escapeHtml(heading)}
                </h1>
                <div style="font-size:14.5px;line-height:1.6;color:#374151;margin-bottom:24px;">
                  ${bodyHtml}
                </div>
                <a href="${ctaUrl}" target="_blank" style="display:inline-block;padding:11px 22px;background-color:#111827;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:6px;">
                  ${escapeHtml(ctaLabel)}
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;line-height:1.5;">
                ${escapeHtml(footerNote)}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendPasswordResetEmail({ to, name, resetUrl }) {
  const mailer = getTransporter();
  if (!mailer) {
    console.log(`[DEV MAILER] Password reset link for ${to}: ${resetUrl}`);
    return { delivered: false, previewUrl: resetUrl };
  }

  await mailer.sendMail({
    from: env.smtp.from,
    to,
    subject: 'Reset your CodeGeeks Tasks password',
    text: `Hi ${name},\n\nClick the link below to reset your password (expires in 1 hour):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    html: renderBrandedEmail({
      badge: 'Security',
      heading: 'Reset your password',
      bodyHtml: `Hi <strong>${escapeHtml(name)}</strong>,<br /><br />We received a request to reset your CodeGeeks Tasks password. Click the button below to choose a new password. This link expires in 1 hour.`,
      ctaLabel: 'Reset Password',
      ctaUrl: resetUrl,
      footerNote: 'If you did not request a password reset, you can safely ignore this email.',
    }),
  });

  return { delivered: true };
}

export async function sendWorkspaceInviteEmail({ to, inviterName, workspaceName, inviteUrl, role }) {
  const mailer = getTransporter();
  if (!mailer) {
    console.log(`[DEV MAILER] Workspace invite for ${to} (${workspaceName} as ${role}): ${inviteUrl}`);
    return { delivered: false, previewUrl: inviteUrl };
  }

  await mailer.sendMail({
    from: env.smtp.from,
    to,
    subject: `${inviterName} invited you to join ${workspaceName} on CodeGeeks Tasks`,
    text: `${inviterName} invited you to join the "${workspaceName}" workspace as a ${role}.\n\nAccept the invitation here (expires in 7 days):\n${inviteUrl}`,
    html: renderBrandedEmail({
      badge: 'Workspace Invitation',
      heading: `Join "${workspaceName}"`,
      bodyHtml: `<strong>${escapeHtml(inviterName)}</strong> invited you to collaborate in the <strong>${escapeHtml(workspaceName)}</strong> workspace as a <strong style="text-transform:capitalize;">${escapeHtml(role)}</strong>.`,
      ctaLabel: 'Accept Invitation',
      ctaUrl: inviteUrl,
      footerNote: `This private invitation is locked to ${to} and expires in 7 days.`,
    }),
  });

  return { delivered: true };
}

export async function sendBoardInviteEmail({ to, inviterName, boardTitle, inviteUrl, role }) {
  const mailer = getTransporter();
  if (!mailer) {
    console.log(`[DEV MAILER] Board invite for ${to} (${boardTitle} as ${role}): ${inviteUrl}`);
    return { delivered: false, previewUrl: inviteUrl };
  }

  await mailer.sendMail({
    from: env.smtp.from,
    to,
    subject: `${inviterName} invited you to the board "${boardTitle}"`,
    text: `${inviterName} invited you to join the private board "${boardTitle}" on CodeGeeks Tasks as a ${role}.\n\nAccept the invitation (locked to ${to}, expires in 7 days):\n${inviteUrl}`,
    html: renderBrandedEmail({
      badge: 'Private Board Invitation',
      heading: `You're invited to "${boardTitle}"`,
      bodyHtml: `<strong>${escapeHtml(inviterName)}</strong> shared the private board <strong>${escapeHtml(boardTitle)}</strong> with you as a <strong style="text-transform:capitalize;">${escapeHtml(role)}</strong>.<br /><br />Click below to accept your invitation and start collaborating.`,
      ctaLabel: 'Accept Invitation',
      ctaUrl: inviteUrl,
      footerNote: `For your security, this single-use link is locked exclusively to ${to} and expires in 7 days. It cannot be used by anyone else.`,
    }),
  });

  return { delivered: true };
}
