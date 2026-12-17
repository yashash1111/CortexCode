import { Response } from 'express';

const isProduction = process.env.NODE_ENV === 'production';

export const setAuthCookies = (
  res: Response,
  accessToken: string,
  refreshToken: string,
  options?: { sessionOnly?: boolean }
) => {
  const sessionOnly = Boolean(options?.sessionOnly);

  // Access Token Cookie (session-only for Main Admin, 15 mins for standard users)
  res.cookie('accessToken', accessToken, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    ...(sessionOnly ? {} : { maxAge: 15 * 60 * 1000 }),
    path: '/'
  });

  // Refresh Token Cookie (session-only for Main Admin, 7 days for standard users)
  res.cookie('refreshToken', refreshToken, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    ...(sessionOnly ? {} : { maxAge: 7 * 24 * 60 * 60 * 1000 }),
    path: '/'
  });
};

export const clearAuthCookies = (res: Response) => {
  res.clearCookie('accessToken', {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/'
  });
  res.clearCookie('refreshToken', {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/'
  });
};
