import rateLimit from 'express-rate-limit';

export const apiRateLimiter: any = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Rate limit exceeded. Please slow down and try again shortly.',
    },
  },
});

export const authRateLimiter: any = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many authentication attempts. Please try again after 15 minutes.',
    },
  },
});

export const passwordResetRateLimiter: any = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many password reset requests. Please check back in an hour.',
    },
  },
});

export const adminOtpRateLimiter: any = rateLimit({
  windowMs: 2 * 60 * 1000, // 2 minutes (never lock admins out for 1 hour)
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Too many OTP attempts in a short burst. Please wait a moment and try again.',
    },
  },
});

export const demoRateLimiter: any = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      message: 'Demo AI rate limit reached. Sign in for higher fair-use limits.',
    },
  },
});
