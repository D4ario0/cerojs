import { TaggedEnum } from "cerojs";

export const Payment = TaggedEnum({
  Cash: () => ({}),
  Card: (last4: string) => ({ last4 }),
  Transfer: (fields: { bank: string; reference?: string }) => fields,
});
export type Payment = TaggedEnum.Infer<typeof Payment>;

export const label = (payment: Payment) =>
  payment.match({
    Cash: () => "Cash",
    Card: (card) => `Card ${card.last4}`,
    Transfer: (transfer) => transfer.bank,
  });
