/** Minimal zero-network MCP Widget for ticket-box (strict ARCH-008 & ARCH-005). */
import { countActiveTickets, type TicketWorld } from '../../domain/box_office.js';

export const BOX_OFFICE_WIDGET = {
  id: 'box-office-status',
  uri: 'ui://ticket-box/status',
  title: 'Ticket Box Status',
  mimeType: 'text/html;profile=mcp-app',
  allowedDomains: [] as const,
  canonicalStates: ['idle', 'pending', 'settled', 'rejected', 'ambiguous_timeout'] as const,
  hasTextFallback: true,
} as const;

export function renderBoxOfficeText(state: unknown): string {
  const world = state as TicketWorld;
  const active = countActiveTickets(world);
  const total = Object.keys(world.tickets).length;
  const header = `Event ${world.event.eventId} (${world.event.orgId})`;
  return `${header}: ${active}/${world.event.capacity} seats held (${total} total ticket(s))`;
}
