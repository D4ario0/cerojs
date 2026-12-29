type Plan =
  | { _tag: "Free" }
  | { _tag: "Pro"; seats: number }
  | { _tag: "Enterprise"; seats: number; contractCents: number };

export function canInvite(plan: Plan, members: number): boolean {
  switch (plan._tag) {
    case "Free":
      return members < 1;
    case "Pro":
    case "Enterprise":
      return members < plan.seats;
    default:
      return plan satisfies never;
  }
}

type Tagged = { _tag: string };
type Cases<Value extends Tagged, Output> = {
  [Tag in Value["_tag"]]: (value: Extract<Value, { _tag: Tag }>) => Output;
};

function match<Value extends Tagged, Output>(value: Value, cases: Cases<Value, Output>): Output {
  return cases[value._tag as Value["_tag"]](value as never);
}

export const priceCents = (plan: Plan) =>
  match(plan, {
    Free: () => 0,
    Pro: ({ seats }) => seats * 1_200,
    Enterprise: ({ contractCents }) => contractCents,
  });
