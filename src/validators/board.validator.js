import { z } from 'zod';

export const boardVisibilityEnum = z.enum(['private', 'workspace', 'public']);
export const backgroundTypeEnum = z.enum(['color', 'gradient', 'image']);
export const boardRoleEnum = z.enum(['admin', 'member', 'observer']);

export const createBoardSchema = z.object({
  workspaceId: z.string().uuid('Valid workspaceId is required'),
  title: z.string().trim().min(1, 'Board title is required').max(150),
  description: z.string().trim().max(1000).nullable().optional(),
  visibility: boardVisibilityEnum.default('workspace'),
  backgroundType: backgroundTypeEnum.default('color'),
  backgroundValue: z.string().trim().min(1).default('#0079BF'),
});

export const updateBoardSchema = z
  .object({
    title: z.string().trim().min(1).max(150).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    visibility: boardVisibilityEnum.optional(),
    backgroundType: backgroundTypeEnum.optional(),
    backgroundValue: z.string().trim().min(1).optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const addBoardMemberSchema = z
  .object({
    userId: z.string().uuid().optional(),
    email: z.string().trim().toLowerCase().email().optional(),
    role: boardRoleEnum.default('member'),
  })
  .refine((data) => Boolean(data.userId || data.email), {
    message: 'Either userId or email is required',
  });

export const inviteToBoardSchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email address is required'),
  role: boardRoleEnum.default('member'),
});

export const acceptBoardInviteSchema = z.object({
  token: z.string().min(10, 'Invitation token is required'),
});
