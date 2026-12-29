import { TaggedClass, TaggedUnion } from "cerojs";

export class Free extends TaggedClass("Free") {}
export class Pro extends TaggedClass("Pro")<{ seats: number }> {
  get priceCents() {
    return this.seats * 1_200;
  }
}
export class Enterprise extends TaggedClass("Enterprise")<{
  seats: number;
  contractCents: number;
}> {}

export const Plan = TaggedUnion([Free, Pro, Enterprise]);
export type Plan = TaggedUnion.Infer<typeof Plan>; // Free | Pro | Enterprise

export const invoice = (plan: Plan) =>
  plan.match({
    Free: () => "Nothing to pay",
    Pro: (pro) => `${pro.seats} seats, ${pro.priceCents} cents`,
    Enterprise: ({ contractCents }) => `By contract, ${contractCents} cents`,
  });

export const invoiceOf = (row: unknown) =>
  Plan.from(row).match({
    Ok: invoice,
    UnknownVariant: (e) => e.message,
  });
