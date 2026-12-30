import { defineCloud } from '@vaubaan/crux-v2';

export const mailer = defineCloud({
  name: 'mailer',
  about: 'Transactional e-mail',
  ops: ['send', 'forget'],
  fields: {
    ticketId: 'internal',
    template: 'public',
    buyerId: 'internal',
    buyerEmail: 'pii',
  },
});
