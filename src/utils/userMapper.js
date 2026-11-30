export const DEFAULT_NOTIFICATION_PREFERENCES = {
  emailNotifications: true,
  inAppNotifications: true,
  mentions: true,
  dueDateReminders: true,
  cardAssignments: true,
};

export function formatUser(row) {
  if (!row) return null;

  let preferences = DEFAULT_NOTIFICATION_PREFERENCES;
  if (row.notification_preferences) {
    try {
      const parsed =
        typeof row.notification_preferences === 'string'
          ? JSON.parse(row.notification_preferences)
          : row.notification_preferences;
      preferences = { ...DEFAULT_NOTIFICATION_PREFERENCES, ...parsed };
    } catch {
      preferences = DEFAULT_NOTIFICATION_PREFERENCES;
    }
  }

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatar_url || null,
    bio: row.bio || null,
    notificationPreferences: preferences,
    emailVerified: Boolean(row.email_verified),
    hasPassword: Boolean(row.password_hash),
    googleConnected: Boolean(row.google_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
