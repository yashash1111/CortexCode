import crypto from 'crypto';
import { NotificationService } from '../../notifications/services/notification.service';
import { buildSecurityEventEmail } from '../../notifications/services/emailTemplates';

export interface LoginSecurityDetails {
  date: string;
  time: string;
  device: string;
  browser: string;
  os: string;
  ipAddress: string;
  location: string;
}

export interface PasswordSecurityDetails {
  date: string;
  time: string;
  device: string;
  browser: string;
  ipAddress: string;
}

export async function sendLoginAlert(
  user: { id?: string; email: string; name?: string },
  details: LoginSecurityDetails
) {
  const userName = user.name || 'Developer';
  const emailPayload = buildSecurityEventEmail({
    name: userName,
    eventTitle: 'New Login Detected',
    description: `A new sign-in was detected on your CortexCode account (${user.email}).`,
    details: [
      { label: 'Account', value: user.email },
      { label: 'Date & Time', value: `${details.date} · ${details.time}` },
      { label: 'Device & OS', value: `${details.device} (${details.os})` },
      { label: 'Browser', value: details.browser },
      { label: 'IP Address', value: details.ipAddress },
      { label: 'Location', value: details.location || 'Unavailable' },
    ],
  });

  if (user.id) {
    return NotificationService.notify({
      userId: user.id,
      eventId: `sec_login_${user.id}_${crypto.randomUUID()}`,
      type: 'security',
      category: 'security',
      title: 'New Login Detected',
      content: `Sign-in from ${details.browser} on ${details.os} (IP: ${details.ipAddress}).`,
      link: '/profile#security',
      critical: true,
      email: emailPayload,
    });
  }

  return null;
}

export async function sendPasswordChangeAlert(
  user: { id?: string; email: string; name?: string },
  details: PasswordSecurityDetails
) {
  const userName = user.name || 'Developer';
  const emailPayload = buildSecurityEventEmail({
    name: userName,
    eventTitle: 'Password Changed',
    description: `Your CortexCode account password for ${user.email} was recently updated.`,
    details: [
      { label: 'Account', value: user.email },
      { label: 'Date & Time', value: `${details.date} · ${details.time}` },
      { label: 'Device', value: details.device },
      { label: 'Browser', value: details.browser },
      { label: 'IP Address', value: details.ipAddress },
    ],
  });

  if (user.id) {
    return NotificationService.notify({
      userId: user.id,
      eventId: `sec_pwd_${user.id}_${crypto.randomUUID()}`,
      type: 'security',
      category: 'security',
      title: 'Password Changed',
      content: `Your password was changed from ${details.browser} (IP: ${details.ipAddress}).`,
      link: '/profile#security',
      critical: true,
      email: emailPayload,
    });
  }

  return null;
}
