// A symbol, not a method name: a Durable Object or service stub answers any string property with a
// function that makes a remote call.
export const toLog: unique symbol = /* @__PURE__ */ Symbol.for("cerojs/toLog");

export const REDACTED = "[Redacted]";
