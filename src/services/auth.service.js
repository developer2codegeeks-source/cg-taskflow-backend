import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { generateId, generateRandomToken, hashToken } from '../utils/crypto.js';
import {
  parseDurationToMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';
import { sendPasswordResetEmail } from '../utils/mailer.js';
import { DEFAULT_NOTIFICATION_PREFERENCES, formatUser } from '../utils/userMapper.js';

const SALT_ROUNDS = 12;

function getGoogleClient() {
  if (!env.google.clientId) {
    throw new AppError('Google OAuth is not configured on the server', 503);
  }
  return new OAuth2Client(
    env.google.clientId,
    env.google.clientSecret || undefined,
    env.google.callbackUrl
  );
}

async function issueAuthSession(userRow) {
  const accessToken = signAccessToken(userRow);
  const refreshToken = signRefreshToken(userRow);
  const refreshHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + parseDurationToMs(env.jwt.refreshExpiresIn));

  await pool.execute(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
     VALUES (?, ?, ?, ?)`,
    [generateId(), userRow.id, refreshHash, expiresAt]
  );

  return {
    user: formatUser(userRow),
    accessToken,
    refreshToken,
  };
}

export async function signup({ name, email, password }) {
  const [existing] = await pool.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
  if (existing.length > 0) {
    throw new AppError('An account with this email already exists', 409);
  }

  const id = generateId();
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  await pool.execute(
    `INSERT INTO users (id, name, email, password_hash, notification_preferences)
     VALUES (?, ?, ?, ?, ?)`,
    [id, name, email, passwordHash, JSON.stringify(DEFAULT_NOTIFICATION_PREFERENCES)]
  );

  const [rows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  return issueAuthSession(rows[0]);
}

export async function login({ email, password }) {
  const [rows] = await pool.execute('SELECT * FROM users WHERE email = ? LIMIT 1', [email]);
  const user = rows[0];

  if (!user || !user.password_hash) {
    throw new AppError('Invalid email or password', 401);
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    throw new AppError('Invalid email or password', 401);
  }

  return issueAuthSession(user);
}

export async function refreshSession(refreshToken) {
  if (!refreshToken) {
    throw new AppError('Refresh token is required', 401);
  }

  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401);
  }

  const tokenHash = hashToken(refreshToken);
  const [tokenRows] = await pool.execute(
    `SELECT * FROM refresh_tokens
     WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()
     LIMIT 1`,
    [tokenHash]
  );

  if (tokenRows.length === 0) {
    throw new AppError('Refresh token has been revoked or expired', 401);
  }

  // Rotate token: revoke old one before issuing a new pair
  await pool.execute('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE id = ?', [
    tokenRows[0].id,
  ]);

  const [userRows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [payload.sub]);
  if (userRows.length === 0) {
    throw new AppError('User no longer exists', 401);
  }

  return issueAuthSession(userRows[0]);
}

export async function logout(refreshToken) {
  if (!refreshToken) return;
  const tokenHash = hashToken(refreshToken);
  await pool.execute(
    'UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE token_hash = ? AND revoked_at IS NULL',
    [tokenHash]
  );
}

export async function forgotPassword(email) {
  const [rows] = await pool.execute('SELECT id, name, email FROM users WHERE email = ? LIMIT 1', [
    email,
  ]);

  // Always return a generic response to prevent account enumeration
  if (rows.length === 0) {
    return { sent: true };
  }

  const user = rows[0];
  const rawToken = generateRandomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  await pool.execute(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
     VALUES (?, ?, ?, ?)`,
    [generateId(), user.id, tokenHash, expiresAt]
  );

  const resetUrl = `${env.frontendUrl.replace(/\/$/, '')}/reset-password?token=${rawToken}`;
  const mailResult = await sendPasswordResetEmail({
    to: user.email,
    name: user.name,
    resetUrl,
  });

  return {
    sent: true,
    ...(env.isProd ? {} : { devResetUrl: mailResult.previewUrl }),
  };
}

export async function resetPassword({ token, password }) {
  const tokenHash = hashToken(token);
  const [rows] = await pool.execute(
    `SELECT * FROM password_reset_tokens
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
     LIMIT 1`,
    [tokenHash]
  );

  if (rows.length === 0) {
    throw new AppError('Password reset token is invalid or has expired', 400);
  }

  const resetRow = rows[0];
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [
    passwordHash,
    resetRow.user_id,
  ]);
  await pool.execute('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?', [
    resetRow.id,
  ]);
  // Revoke all active sessions after password reset
  await pool.execute(
    'UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
    [resetRow.user_id]
  );
}

export function getGoogleAuthUrl() {
  const client = getGoogleClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    scope: ['openid', 'email', 'profile'],
    prompt: 'select_account',
  });
}

async function upsertGoogleUser(profile) {
  const email = profile.email.toLowerCase();
  const [existing] = await pool.execute(
    'SELECT * FROM users WHERE google_id = ? OR email = ? LIMIT 1',
    [profile.sub, email]
  );

  if (existing.length > 0) {
    const user = existing[0];
    await pool.execute(
      `UPDATE users
       SET google_id = COALESCE(google_id, ?),
           avatar_url = COALESCE(avatar_url, ?),
           email_verified = TRUE
       WHERE id = ?`,
      [profile.sub, profile.picture || null, user.id]
    );
    const [updated] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [user.id]);
    return issueAuthSession(updated[0]);
  }

  const id = generateId();
  await pool.execute(
    `INSERT INTO users (id, name, email, google_id, avatar_url, notification_preferences, email_verified)
     VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
    [
      id,
      profile.name || email.split('@')[0],
      email,
      profile.sub,
      profile.picture || null,
      JSON.stringify(DEFAULT_NOTIFICATION_PREFERENCES),
    ]
  );

  const [created] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  return issueAuthSession(created[0]);
}

export async function loginWithGoogleIdToken(idToken) {
  const client = getGoogleClient();
  const ticket = await client.verifyIdToken({
    idToken,
    audience: env.google.clientId,
  });
  const payload = ticket.getPayload();

  if (!payload || !payload.email || !payload.sub) {
    throw new AppError('Invalid Google token payload', 401);
  }

  return upsertGoogleUser(payload);
}

export async function handleGoogleCallback(code) {
  if (!code) {
    throw new AppError('Authorization code is missing', 400);
  }
  const client = getGoogleClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) {
    throw new AppError('Google did not return an ID token', 401);
  }
  return loginWithGoogleIdToken(tokens.id_token);
}
