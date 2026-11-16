import { ForbiddenException } from '@nestjs/common';
import type { Actor } from '@marsa/module-workflow';
import type { AuthedRequest } from './auth.guard.ts';

/** The person making the request, as the workflow package understands them. Service logins never work jobs. */
export function workflowActor(req: AuthedRequest): Actor {
  if (!req.session) throw new ForbiddenException('Jobs are worked by people, not service logins.');
  return { label: req.actor, userId: req.session.userId, role: req.session.role, department: req.session.department };
}
