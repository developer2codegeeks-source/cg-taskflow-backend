import { z } from 'zod';

export const createCardSchema = z.object({
  listId: z.string().uuid('Valid listId is required'),
  title: z.string().trim().min(1, 'Card title is required').max(255),
  description: z.string().trim().max(5000).nullable().optional(),
  coverColor: z.string().trim().max(50).nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
});

export const updateCardSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    coverColor: z.string().trim().max(50).nullable().optional(),
    dueDate: z.string().datetime().nullable().optional(),
    dueComplete: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const moveCardSchema = z.object({
  targetListId: z.string().uuid('Valid targetListId is required'),
  position: z.number().int().min(0),
});

export const createLabelSchema = z.object({
  name: z.string().trim().max(60).default(''),
  color: z.string().trim().min(3).max(30).default('#0055cc'),
});

export const updateLabelSchema = z
  .object({
    name: z.string().trim().max(60).optional(),
    color: z.string().trim().min(3).max(30).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const toggleAssigneeSchema = z.object({
  userId: z.string().uuid('Valid userId is required'),
});

export const createChecklistItemSchema = z.object({
  title: z.string().trim().min(1, 'Checklist item title is required').max(255),
});

export const updateChecklistItemSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    isCompleted: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const createCommentSchema = z.object({
  content: z.string().trim().min(1, 'Comment cannot be empty').max(3000),
});

export const createAttachmentSchema = z.object({
  name: z.string().trim().min(1, 'Attachment name is required').max(255),
  url: z
    .string()
    .trim()
    .min(5, 'Valid image URL or data URL is required')
    .refine(
      (val) =>
        val.startsWith('https://') ||
        val.startsWith('http://') ||
        val.startsWith('data:image/'),
      'Only http(s) URLs or image uploads are allowed'
    ),
  mimeType: z.string().trim().max(100).nullable().optional(),
});
