import { TaggedEnum } from "cerojs";

type Customer = { expiresAt: number };

export function createPlans<const Plans extends Record<string, { seats: number }>>(plans: Plans) {
  const variants = Object.fromEntries(
    Object.entries(plans).map(([name, plan]) => [
      name,
      (customer: Customer) => ({ ...plan, expiresAt: customer.expiresAt }),
    ]),
  );
  return TaggedEnum(
    variants as { [Name in keyof Plans]: (customer: Customer) => Plans[Name] & Customer },
  );
}

export type PlanOf<Plans> = Plans extends { is(value: unknown): value is infer Plan }
  ? Plan
  : never;
