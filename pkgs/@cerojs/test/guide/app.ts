import { createPlans, type PlanOf } from "./plans.ts";

export const Plan = createPlans({
  Free: { seats: 1 },
  Pro: { seats: 5, support: "email" },
});
export type Plan = PlanOf<typeof Plan>;

export const badge = (plan: Plan) =>
  plan.match({
    Free: () => "Free",
    Pro: (pro) => `Pro, ${pro.seats} seats, support by ${pro.support}`,
  });
