import { getPublicAppUrl } from '../../../utils/appUrl';

export interface BrandedEmailPayload {
  subject: string;
  title: string;
  previewText?: string;
  greeting?: string;
  paragraphs: string[];
  details?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
  unsubscribeUrl?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientUrl(): string {
  return getPublicAppUrl();
}

export function renderBrandedEmail(payload: BrandedEmailPayload): {
  subject: string;
  html: string;
  text: string;
} {
  const clientUrl = getClientUrl();
  const unsubUrl = payload.unsubscribeUrl || `${clientUrl}/profile#notifications`;
  const greeting = payload.greeting || 'Hello,';

  const detailsHtml =
    payload.details && payload.details.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;background:#f8fafc;">
          ${payload.details
            .map(
              (d) => `<tr>
                <td style="padding:10px 14px;font-size:12px;color:#64748b;border-bottom:1px solid #e2e8f0;width:38%;">${escapeHtml(d.label)}</td>
                <td style="padding:10px 14px;font-size:12px;font-weight:600;color:#0f172a;border-bottom:1px solid #e2e8f0;">${escapeHtml(d.value)}</td>
              </tr>`
            )
            .join('')}
        </table>`
      : '';

  const ctaHtml =
    payload.ctaLabel && payload.ctaUrl
      ? `<div style="margin:26px 0;text-align:center;">
          <a href="${escapeHtml(payload.ctaUrl)}" style="display:inline-block;padding:12px 26px;background:#2563eb;color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;border-radius:10px;">
            ${escapeHtml(payload.ctaLabel)}
          </a>
        </div>`
      : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(payload.subject)}</title>
</head>
<body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <div style="padding:24px 28px;background:#0f172a;color:#ffffff;">
      <div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#38bdf8;">CortexCode</div>
      <div style="font-size:20px;font-weight:700;margin-top:8px;color:#ffffff;">${escapeHtml(payload.title)}</div>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 14px;font-size:14px;font-weight:600;color:#0f172a;">${escapeHtml(greeting)}</p>
      ${payload.paragraphs
        .map((p) => `<p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#334155;">${escapeHtml(p)}</p>`)
        .join('')}
      ${detailsHtml}
      ${ctaHtml}
      <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#64748b;">
        ${escapeHtml(payload.footerNote || 'This is an automated transactional notification from CortexCode.')}
      </p>
    </div>
    <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;text-align:center;">
      CortexCode Platform · <a href="${escapeHtml(unsubUrl)}" style="color:#2563eb;text-decoration:none;">Manage notification preferences</a>
    </div>
  </div>
</body>
</html>`;

  const detailsText =
    payload.details && payload.details.length > 0
      ? `\n${payload.details.map((d) => `${d.label}: ${d.value}`).join('\n')}\n`
      : '';

  const text = [
    `CortexCode — ${payload.title}`,
    '',
    greeting,
    '',
    ...payload.paragraphs,
    detailsText,
    payload.ctaLabel && payload.ctaUrl ? `${payload.ctaLabel}: ${payload.ctaUrl}` : '',
    '',
    payload.footerNote || 'This is an automated transactional notification from CortexCode.',
    `Manage notification preferences: ${unsubUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  return { subject: payload.subject, html, text };
}

export function buildWelcomeEmail(name: string, verifyUrl?: string) {
  const clientUrl = getClientUrl();
  return renderBrandedEmail({
    subject: 'Welcome to CortexCode — Verify Your Account',
    title: 'Welcome to CortexCode',
    greeting: `Hi ${name},`,
    paragraphs: [
      'Your CortexCode account has been created. You now have access to AI-powered repository intelligence, resume analysis, mock interviews, and workspace tools.',
      verifyUrl
        ? 'Please confirm your email address using the button below to complete your account verification.'
        : 'Your account is active and ready to use.',
    ],
    ctaLabel: verifyUrl ? 'Verify Email Address' : 'Open CortexCode Workspace',
    ctaUrl: verifyUrl || `${clientUrl}/workspace`,
  });
}

export function buildSecurityEventEmail(params: {
  name: string;
  eventTitle: string;
  description: string;
  details?: Array<{ label: string; value: string }>;
}) {
  const clientUrl = getClientUrl();
  return renderBrandedEmail({
    subject: `CortexCode Security Alert: ${params.eventTitle}`,
    title: params.eventTitle,
    greeting: `Hi ${params.name},`,
    paragraphs: [
      params.description,
      'If this was you, no further action is needed. If you do not recognize this activity, reset your password immediately and revoke active sessions.',
    ],
    details: params.details,
    ctaLabel: 'Review Security Settings',
    ctaUrl: `${clientUrl}/profile#security`,
    footerNote: 'Security alerts are sent automatically to protect your CortexCode account.',
  });
}

export function buildBillingEmail(params: {
  name: string;
  title: string;
  subject: string;
  message: string;
  details: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
}) {
  const clientUrl = getClientUrl();
  return renderBrandedEmail({
    subject: params.subject,
    title: params.title,
    greeting: `Hi ${params.name},`,
    paragraphs: [params.message],
    details: params.details,
    ctaLabel: params.ctaLabel || 'View Billing & Receipts',
    ctaUrl: params.ctaUrl || `${clientUrl}/billing`,
  });
}

export function buildTaskNotificationEmail(params: {
  name: string;
  subject: string;
  title: string;
  message: string;
  details?: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaUrl?: string;
}) {
  const clientUrl = getClientUrl();
  return renderBrandedEmail({
    subject: params.subject,
    title: params.title,
    greeting: `Hi ${params.name},`,
    paragraphs: [params.message],
    details: params.details,
    ctaLabel: params.ctaLabel || 'Open in CortexCode',
    ctaUrl: params.ctaUrl || `${clientUrl}/workspace`,
  });
}

export function buildSupportTicketEmail(params: {
  recipientName?: string | null;
  subject: string;
  title: string;
  message: string;
  ticketCode: string;
  ticketSubject: string;
  status: string;
  priority?: string;
  categoryLabel?: string;
  customReason?: string | null;
  issueDescription?: string;
  submittedAtText?: string;
  replyTimestampText?: string;
  attachmentLinks?: Array<{ fileName: string; url: string }>;
  expectedResolutionText?: string;
  previousEtaText?: string;
  etaDisclaimer?: string;
  ctaLabel: string;
  ctaPath: string;
}) {
  const clientUrl = (process.env.CLIENT_URL || 'https://cortexcode-frontend.vercel.app').replace(/\/+$/, '');
  const details: Array<{ label: string; value: string }> = [
    { label: 'Ticket ID', value: params.ticketCode },
    { label: 'Subject', value: params.ticketSubject },
  ];
  if (params.categoryLabel) {
    details.push({
      label: 'Category',
      value: params.customReason ? `${params.categoryLabel} — ${params.customReason}` : params.categoryLabel,
    });
  }
  details.push({ label: 'Status', value: params.status.replace(/_/g, ' ').toUpperCase() });
  if (params.priority) {
    details.push({ label: 'Priority', value: params.priority.toUpperCase() });
  }
  if (params.submittedAtText) {
    details.push({ label: 'Submitted', value: params.submittedAtText });
  }
  if (params.replyTimestampText) {
    details.push({ label: 'Reply Time', value: params.replyTimestampText });
  }
  if (params.previousEtaText) {
    details.push({ label: 'Previous Target', value: params.previousEtaText });
  }
  if (params.expectedResolutionText) {
    details.push({ label: 'Estimated Resolution', value: params.expectedResolutionText });
  }
  const paragraphs = [params.message];
  if (params.attachmentLinks && params.attachmentLinks.length > 0) {
    paragraphs.push(
      `Attached Files:\n${params.attachmentLinks.map((a) => `• ${a.fileName}: ${a.url}`).join('\n')}`
    );
  }
  if (params.issueDescription) {
    paragraphs.push(`Submitted Issue Details:\n"${params.issueDescription.slice(0, 600)}${params.issueDescription.length > 600 ? '...' : ''}"`);
  }
  if (params.etaDisclaimer) {
    paragraphs.push(params.etaDisclaimer);
  }
  return renderBrandedEmail({
    subject: params.subject,
    title: params.title,
    greeting: `Hi ${params.recipientName || 'there'},`,
    paragraphs,
    details,
    ctaLabel: params.ctaLabel,
    ctaUrl: `${clientUrl}${params.ctaPath}`,
    footerNote: 'Reply directly inside the CortexCode Help & Support Center to keep your conversation tracked in real time.',
  });
}
