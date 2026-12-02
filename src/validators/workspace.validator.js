import { z } from 'zod';

export const roleEnum = z.enum(['admin', 'member', 'observer']);

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2, 'Workspace name must be at least 2 characters').max(120),
  description: z.string().trim().max(1000).nullable().optional(),
});

export const workspaceVisibilityEnum = z.enum(['private', 'public']);

export const updateWorkspaceSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    visibility: workspaceVisibilityEnum.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const inviteMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  role: roleEnum.default('member'),
});

export const acceptInviteSchema = z.object({
  token: z.string().min(10, 'Invitation token is required'),
});

export const updateMemberRoleSchema = z.object({
  role: roleEnum,
});
