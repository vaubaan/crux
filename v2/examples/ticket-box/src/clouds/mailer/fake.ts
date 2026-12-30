import { defineFake } from '@vaubaan/crux-v2';

export interface Mail {
  key: string;
  ticketId: string;
  buyerId: string;
  template: string;
  buyerEmail: string;
}

export interface MailerCloud {
  sent: Mail[];
}

export const mailerFake = defineFake<MailerCloud>({
  init: () => ({ sent: [] }),
  handle: (cloud, effect) => {
    if (effect.op === 'forget') {
      return { cloud: { sent: cloud.sent.filter((mail) => mail.buyerId !== effect.input.buyerId) } };
    }
    if (cloud.sent.some((mail) => mail.key === effect.key)) return { cloud };
    const mail: Mail = {
      key: effect.key,
      ticketId: String(effect.input.ticketId),
      buyerId: String(effect.input.buyerId),
      template: String(effect.input.template),
      buyerEmail: String(effect.input.buyerEmail),
    };
    return { cloud: { sent: [...cloud.sent, mail] } };
  },
});
