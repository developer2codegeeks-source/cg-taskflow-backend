import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { DEFAULT_NOTIFICATION_PREFERENCES, formatUser } from '../utils/userMapper.js';

const SALT_ROUNDS = 12;

export async function getUserProfile(userId) {
  const [rows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
  if (rows.length === 0) {
    throw new AppError('User not found', 404);
  }
  return formatUser(rows[0]);
}

export async function updateUserProfile(userId, updates) {
  const [rows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
  if (rows.length === 0) {
    throw new AppError('User not found', 404);
  }

  const currentUser = formatUser(rows[0]);
  const fields = [];
  const values = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    values.push(updates.name);
  }
  if (updates.bio !== undefined) {
    fields.push('bio = ?');
    values.push(updates.bio);
  }
  if (updates.avatarUrl !== undefined) {
    fields.push('avatar_url = ?');
    values.push(updates.avatarUrl);
  }
  if (updates.notificationPreferences !== undefined) {
    const mergedPrefs = {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      ...currentUser.notificationPreferences,
      ...updates.notificationPreferences,
    };
    fields.push('notification_preferences = ?');
    values.push(JSON.stringify(mergedPrefs));
  }

  if (fields.length > 0) {
    values.push(userId);
    await pool.execute(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, values);
  }

  const [updatedRows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
  return formatUser(updatedRows[0]);
}

export async function changeUserPassword(userId, { currentPassword, newPassword }) {
  const [rows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
  if (rows.length === 0) {
    throw new AppError('User not found', 404);
  }

  const user = rows[0];
  if (user.password_hash) {
    const matches = await bcrypt.compare(currentPassword, user.password_hash);
    if (!matches) {
      throw new AppError('Current password is incorrect', 400);
    }
  }

  const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, userId]);
  await pool.execute(
    'UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
    [userId]
  );
}
