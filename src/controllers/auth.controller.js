import { env } from '../config/env.js';
import { parseDurationToMs } from '../utils/jwt.js';
import * as authService from '../services/auth.service.js';
import {
  forgotPasswordSchema,
  googleTokenSchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
} from '../validators/auth.validator.js';

const REFRESH_COOKIE_NAME = 'refreshToken';

function setRefreshCookie(res, refreshToken) {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    maxAge: parseDurationToMs(env.jwt.refreshExpiresIn),
    path: '/api/auth',
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    path: '/api/auth',
  });
}

export async function signup(req, res, next) {
  try {
    const data = signupSchema.parse(req.body);
    const session = await authService.signup(data);
    setRefreshCookie(res, session.refreshToken);
    return res.status(201).json({
      success: true,
      data: {
        user: session.user,
        accessToken: session.accessToken,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function login(req, res, next) {
  try {
    const data = loginSchema.parse(req.body);
    const session = await authService.login(data);
    setRefreshCookie(res, session.refreshToken);
    return res.status(200).json({
      success: true,
      data: {
        user: session.user,
        accessToken: session.accessToken,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function refresh(req, res, next) {
  try {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    const session = await authService.refreshSession(token);
    setRefreshCookie(res, session.refreshToken);
    return res.status(200).json({
      success: true,
      data: {
        user: session.user,
        accessToken: session.accessToken,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function logout(req, res, next) {
  try {
    const token = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
    await authService.logout(token);
    clearRefreshCookie(res);
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (err) {
    return next(err);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    const { email } = forgotPasswordSchema.parse(req.body);
    const result = await authService.forgotPassword(email);
    return res.status(200).json({
      success: true,
      message: 'If an account exists for that email, a password reset link has been sent.',
      ...(result.devResetUrl ? { devResetUrl: result.devResetUrl } : {}),
    });
  } catch (err) {
    return next(err);
  }
}

export async function resetPassword(req, res, next) {
  try {
    const data = resetPasswordSchema.parse(req.body);
    await authService.resetPassword(data);
    clearRefreshCookie(res);
    return res.status(200).json({
      success: true,
      message: 'Password has been reset successfully. Please log in again.',
    });
  } catch (err) {
    return next(err);
  }
}

export function googleAuthRedirect(_req, res, next) {
  try {
    const url = authService.getGoogleAuthUrl();
    return res.redirect(url);
  } catch (err) {
    return next(err);
  }
}

export async function googleAuthCallback(req, res, next) {
  try {
    const session = await authService.handleGoogleCallback(req.query.code);
    setRefreshCookie(res, session.refreshToken);
    const redirectUrl = new URL('/auth/callback', env.frontendUrl);
    redirectUrl.searchParams.set('accessToken', session.accessToken);
    return res.redirect(redirectUrl.toString());
  } catch (err) {
    return next(err);
  }
}

export async function googleAuthToken(req, res, next) {
  try {
    const { idToken } = googleTokenSchema.parse(req.body);
    const session = await authService.loginWithGoogleIdToken(idToken);
    setRefreshCookie(res, session.refreshToken);
    return res.status(200).json({
      success: true,
      data: {
        user: session.user,
        accessToken: session.accessToken,
      },
    });
  } catch (err) {
    return next(err);
  }
}
