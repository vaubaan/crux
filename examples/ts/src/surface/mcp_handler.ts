/** Minimal MCP Surface Handler — routes strictly through src/app.ts (enforced by ARCH-010). */
import type { ExecutionContext } from '../../../../src/core/types.js';
import { app } from '../app.js';
import type { TicketWorld } from '../domain/box_office.js';
import type { TicketAction } from '../domain/policies.js';
import { BOX_OFFICE_WIDGET, renderBoxOfficeText } from './widgets/box_office_widget.js';

export const TICKET_BOX_WIDGET = BOX_OFFICE_WIDGET;

export function handleMcpCommand(
  ctx: ExecutionContext,
  action: TicketAction,
  targetOrgId: string,
  payload: Record<string, unknown>,
  state: TicketWorld,
) {
  return app.dispatch(ctx, { action, targetOrgId, payload }, state);
}

export function renderStatusFallback(state: TicketWorld): string {
  return renderBoxOfficeText(state);
}
