import { z } from 'zod';

export const createListSchema = z.object({
  boardId: z.string().uuid('Valid boardId is required'),
  title: z.string().trim().min(1, 'List title is required').max(150),
});

export const updateListSchema = z
  .object({
    title: z.string().trim().min(1).max(150).optional(),
    position: z.number().int().min(0).optional(),
    isArchived: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });
