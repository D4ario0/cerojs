import { Http } from "cerojs/http";
import * as z from "zod";

const User = z.object({ name: z.string() });

// fetch, with a timeout and retries, and the body checked by your schema
const user = await Http.get("https://api.example.com/users/1", {
  timeoutMs: 5_000,
  retry: { times: 3 },
}).json(User);

// every way it can fail is in the type, so forgetting one does not compile
const message = user.match({
  Ok: (user) => `Hello ${user.name}`,
  StatusError: (e) => `The server answered ${e.status}`,
  TimeoutError: () => "The server took too long",
  FetchError: () => "There is no connection",
  AbortError: () => "Cancelled",
  JsonError: () => "The answer is not JSON",
  SchemaError: () => "The answer is not a user",
});

console.log(message);
