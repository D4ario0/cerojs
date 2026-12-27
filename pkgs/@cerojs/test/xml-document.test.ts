import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { Result, type Schema } from "cerojs";
import { Xml } from "cerojs/encoding";
import { expectError, expectOk } from "cerojs/testing";

// Shaped like an electronic invoice of the SRI, the tax authority of Ecuador: order matters there.
const Party = Xml.element({
  ruc: Xml.text(),
  razonSocial: Xml.text(),
  nombreComercial: Xml.optional(Xml.text()),
});
const Factura = Xml.document("factura", {
  id: Xml.attribute(),
  version: Xml.optional(Xml.attribute()),
  emisor: Party,
  infoFactura: Xml.element({
    fechaEmision: Xml.text(),
    dirEstablecimiento: Xml.optional(Xml.text()),
    importeTotal: Xml.text(),
    pagos: Xml.element({
      pago: Xml.list({
        formaPago: Xml.text(),
        total: Xml.text(),
      }),
    }),
  }),
  nota: Xml.list(Xml.text()),
  infoAdicional: Xml.optional(
    Xml.element({
      campoAdicional: Xml.list({
        nombre: Xml.attribute(),
        valor: Xml.content(),
      }),
    }),
  ),
});
type Factura = Xml.Infer<typeof Factura>;

const factura: Factura = {
  // Not in document order, on purpose.
  infoFactura: {
    importeTotal: "1.10",
    pagos: {
      pago: [
        { total: "1.00", formaPago: "19" },
        { formaPago: "20", total: "0.10" },
      ],
    },
    fechaEmision: "21/10/2026",
  },
  emisor: { razonSocial: "Ñandú & <Hijos>", ruc: "1790000000001" },
  nota: ["uno", "dos"],
  infoAdicional: { campoAdicional: [{ nombre: 'El "evento"', valor: "Concierto <Acústico>" }] },
  id: "comprobante",
};
const xml =
  '<factura id="comprobante">' +
  "<emisor><ruc>1790000000001</ruc><razonSocial>Ñandú &amp; &lt;Hijos&gt;</razonSocial></emisor>" +
  "<infoFactura><fechaEmision>21/10/2026</fechaEmision><importeTotal>1.10</importeTotal>" +
  "<pagos><pago><formaPago>19</formaPago><total>1.00</total></pago><pago><formaPago>20</formaPago><total>0.10</total></pago></pagos></infoFactura>" +
  "<nota>uno</nota><nota>dos</nota>" +
  '<infoAdicional><campoAdicional nombre="El &quot;evento&quot;">Concierto &lt;Acústico&gt;</campoAdicional></infoAdicional>' +
  "</factura>";

const messages = (result: Result<unknown, Xml.XmlError | Schema.SchemaError>) =>
  expectError(result, "SchemaError").message.split("; ");

describe("types", () => {
  it("come from the definition", () => {
    expectTypeOf<Factura>().toEqualTypeOf<{
      id: string;
      version?: string | undefined;
      emisor: { ruc: string; razonSocial: string; nombreComercial?: string | undefined };
      infoFactura: {
        fechaEmision: string;
        dirEstablecimiento?: string | undefined;
        importeTotal: string;
        pagos: { pago: { formaPago: string; total: string }[] };
      };
      nota: string[];
      infoAdicional?: { campoAdicional: { nombre: string; valor: string }[] } | undefined;
    }>();
    expectTypeOf<Xml.Infer<typeof Party>>().toEqualTypeOf<{
      ruc: string;
      razonSocial: string;
      nombreComercial?: string | undefined;
    }>();
    expectTypeOf(Factura.decode("")).toEqualTypeOf<
      Result<Factura, Xml.XmlError | Schema.SchemaError>
    >();
  });
});

describe("encode", () => {
  it("writes the elements in the order of the definition", () => {
    expect(expectOk(expectOk(Factura.encode(factura)).canonical())).toBe(xml);
  });

  it("returns an element, to sign or change before writing", () => {
    const element = expectOk(Factura.encode({ ...factura, version: "1.1.0" }));
    expectTypeOf(element).toEqualTypeOf<Xml.Element>();
    expect(element.add(Xml.Element.leaf("firma", "x")).getAttr("version")).toBe("1.1.0");
  });

  it("writes an empty string as an empty element, and leaves undefined out", () => {
    const Doc = Xml.document("d", { a: Xml.text(), b: Xml.optional(Xml.text()) });
    expect(expectOk(expectOk(Doc.encode({ a: "", b: undefined })).canonical())).toBe(
      "<d><a></a></d>",
    );
  });

  it("keeps prefixes, which the document declares itself", () => {
    const Doc = Xml.document("s:a", { "xmlns:s": Xml.attribute(), "s:b": Xml.text() });
    const text = expectOk(expectOk(Doc.encode({ "xmlns:s": "urn:s", "s:b": "1" })).canonical());
    expect(text).toBe('<s:a xmlns:s="urn:s"><s:b>1</s:b></s:a>');
    expect(expectOk(Doc.decode(text))).toEqual({ "xmlns:s": "urn:s", "s:b": "1" });
  });

  it("fails on a character XML cannot hold, when written", () => {
    const element = expectOk(Factura.encode({ ...factura, nota: ["a\u0001"] }));
    expect(expectError(element.canonical(), "XmlError").message).toContain("U+0001");
  });

  it("panics when an untyped value misses a part", () => {
    const broken = { ...factura, emisor: { ruc: "1" } } as unknown as Factura;
    expect(expectError(Factura.encode(broken), "NotWritable").message).toContain(
      "factura.emisor.razonSocial is missing",
    );
  });
});

describe("decode", () => {
  it("reads back what encode wrote", () => {
    expect(expectOk(Factura.decode(xml))).toEqual(factura);
  });

  it("reads formatted text, other prefixes and unknown elements", () => {
    const Doc = Xml.document("a", { b: Xml.text(), c: Xml.element({ d: Xml.list(Xml.text()) }) });
    const text = `<?xml version="1.0"?>
      <x:a xmlns:x="urn:x">
        <x:new>ignored</x:new>
        <x:b> 1 </x:b>
        <x:c>
          <x:d>2</x:d>
          <x:d/>
        </x:c>
      </x:a>`;
    expect(expectOk(Doc.decode(text))).toEqual({ b: "1", c: { d: ["2", ""] } });
  });

  it("takes an element that is already parsed", () => {
    const root = expectOk(Xml.parse(xml));
    expect(expectOk(Factura.decode(root)).emisor.ruc).toBe("1790000000001");
  });

  it("reports every missing or repeated part, with its path", () => {
    expect(
      messages(
        Factura.decode(
          "<factura><emisor><ruc>1</ruc><ruc>2</ruc></emisor><infoFactura><fechaEmision/><importeTotal/><pagos><pago><total/></pago></pagos></infoFactura></factura>",
        ),
      ),
    ).toEqual([
      "factura.id: missing attribute",
      "factura.emisor.ruc: expected one element, got 2",
      "factura.emisor.razonSocial: missing element",
      "factura.infoFactura.pagos.pago.0.formaPago: missing element",
    ]);
  });

  it("rejects another document, and malformed XML", () => {
    expect(messages(Factura.decode("<notaCredito/>"))).toEqual([
      "expected <factura>, got <notaCredito>",
    ]);
    expectError(Factura.decode("<factura>"), "XmlError");
    expectError(Factura.decode("<factura><a><b/></a></factura>", { maxDepth: 1 }), "XmlError");
  });
});

function checkTypes() {
  // @ts-expect-error id is missing
  Factura.encode({ emisor: factura.emisor, infoFactura: factura.infoFactura, nota: [] });
  // @ts-expect-error misspelled
  Factura.encode({ ...factura, emisor: { ruc: "1", razonSocal: "x" } });
  // @ts-expect-error values are text
  Factura.encode({ ...factura, id: 1 });
  // @ts-expect-error a list is already optional: it can be empty
  Xml.optional(Xml.list(Xml.text()));
}
