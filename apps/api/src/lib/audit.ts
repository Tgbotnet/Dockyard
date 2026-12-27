import { query } from '../db.js';

export interface AuditInput {
  actor?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  targetName?: string;
  projectId?: string | null;
  environmentId?: string | null;
  detail?: Record<string, any> | null;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await query(
      `INSERT INTO audit_events (actor, action, target_type, target_id, target_name, project_id, environment_id, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        input.actor || 'admin',
        input.action,
        input.targetType || null,
        input.targetId || null,
        input.targetName || null,
        input.projectId || null,
        input.environmentId || null,
        input.detail ? JSON.stringify(input.detail) : null,
      ]
    );
  } catch {
    // Audit writes must never break the primary operation.
  }
}
