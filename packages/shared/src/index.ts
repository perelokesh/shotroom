import { z } from 'zod';

const checkSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
});

export const livenessSchema = z.object({ status: z.literal('ok') });
export type Liveness = z.infer<typeof livenessSchema>;

export const readinessSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: checkSchema,
    storage: checkSchema,
  }),
});
export type Readiness = z.infer<typeof readinessSchema>;

export * from './image-files';
export * from './jobs';
export * from './uploads';
export * from './studios';
export * from './shares';
export * from './crm';
export * from './brand';
export * from './studio-profile';
export * from './activity';
export * from './home';
export * from './copy';
