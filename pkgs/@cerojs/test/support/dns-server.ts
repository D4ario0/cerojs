import * as packet from "dns-packet";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// Encoded by `dns-packet`, so the reader is not tested against its own idea of the format.
const zone: Record<string, packet.Answer[]> = {
  "example.com": [
    { type: "A", name: "example.com", data: "192.0.2.1" },
    { type: "A", name: "example.com", data: "192.0.2.2" },
    { type: "AAAA", name: "example.com", data: "2001:db8::1" },
    { type: "CAA", name: "example.com", data: { flags: 128, tag: "issue", value: "pki.goog" } },
    { type: "MX", name: "example.com", data: { preference: 10, exchange: "Mail.Example.com" } },
    { type: "NS", name: "example.com", data: "ns1.example.com" },
    {
      type: "SOA",
      name: "example.com",
      data: {
        mname: "ns1.example.com",
        rname: "admin.example.com",
        serial: 4_000_000_000,
        refresh: 2,
        retry: 3,
        expire: 4,
        minimum: 5,
      },
    },
    { type: "TXT", name: "example.com", data: ["v=spf1 ", "-all é"] },
    { type: "TXT", name: "example.com", data: ["second"] },
  ],
  "www.example.com": [
    { type: "CNAME", name: "www.example.com", data: "example.com" },
    { type: "A", name: "example.com", data: "192.0.2.1" },
  ],
  "_sip._tcp.example.com": [
    {
      type: "SRV",
      name: "_sip._tcp.example.com",
      data: { priority: 1, weight: 2, port: 5060, target: "sip.example.com" },
    },
  ],
  "nomail.example.com": [
    { type: "MX", name: "nomail.example.com", data: { preference: 0, exchange: "." } },
  ],
  "local.example.com": [{ type: "AAAA", name: "local.example.com", data: "fe80::1" }],
  "twice.example.com": [
    { type: "A", name: "twice.example.com", data: "192.0.2.1" },
    { type: "A", name: "twice.example.com", data: "192.0.2.1" },
    { type: "AAAA", name: "twice.example.com", data: "fe80::1" },
  ],
  "1.2.0.192.in-addr.arpa": [{ type: "PTR", name: "1.2.0.192.in-addr.arpa", data: "example.com" }],
};

const CODES: Record<string, number> = { "broken.example.com": 2, "refused.example.com": 5 };

export function answer(query: Uint8Array): Buffer {
  const { id, questions } = packet.decode(Buffer.from(query));
  const question = questions![0]!;
  const name = question.name.toLowerCase();
  const all = zone[name];
  const answers = (all ?? []).filter(
    (record) => record.type === question.type || record.type === "CNAME",
  );
  const code = CODES[name] ?? (all ? 0 : 3);
  return packet.encode({
    type: "response",
    id,
    flags: packet.RECURSION_DESIRED | packet.RECURSION_AVAILABLE | code,
    questions,
    answers,
  });
}

/** The same zone over UDP and over HTTPS, without the S. */
export async function startDns() {
  const udp = createSocket("udp4");
  udp.on("message", (message, from) => udp.send(answer(message), from.port, from.address));
  await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));

  const seen: { url: string; accept: string | undefined }[] = [];
  const http = createServer((request, response) => {
    const url = new URL(request.url!, "http://localhost");
    seen.push({ url: request.url!, accept: request.headers.accept });
    if (url.pathname === "/html") return void response.end("<!DOCTYPE html><title>Log in</title>");
    if (url.pathname === "/503") return void response.writeHead(503).end();
    if (url.pathname === "/404") return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/dns-message" });
    response.end(answer(Buffer.from(url.searchParams.get("dns")!, "base64url")));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return {
    udp: `127.0.0.1:${udp.address().port}`,
    http: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    seen,
    close() {
      udp.close();
      http.closeAllConnections();
      http.close();
    },
  };
}
