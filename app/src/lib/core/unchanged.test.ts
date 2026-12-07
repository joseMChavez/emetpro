import { describe, expect, it } from "vitest";
import { assignChanged, sameValue } from "./unchanged";

describe("assignChanged", () => {
  it("lo que llega igual conserva su objeto; solo se reemplaza lo que cambió", () => {
    const content = { kind: "pdf", path: "/a.pdf", page: 1 };
    const style = { font: "x", logo: { opacity: 1 } };
    const output = { content, style, open: true };

    // Lo mismo, como objetos nuevos (así llega cada aviso del backend): nada se reemplaza.
    assignChanged(output, { content: { kind: "pdf", path: "/a.pdf", page: 1 }, style: { font: "x", logo: { opacity: 1 } }, open: true });
    expect(output.content).toBe(content);
    expect(output.style).toBe(style);

    // Otra página: cambia el contenido, el estilo sigue siendo el mismo objeto.
    assignChanged(output, { content: { kind: "pdf", path: "/a.pdf", page: 2 }, style: { font: "x", logo: { opacity: 1 } }, open: false });
    expect(output.content).not.toBe(content);
    expect(output.content.page).toBe(2);
    expect(output.style).toBe(style);
    expect(output.open).toBe(false);
  });

  it("sameValue compara por contenido", () => {
    expect(sameValue({ a: [1, 2] }, { a: [1, 2] })).toBe(true);
    expect(sameValue({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameValue(null, null)).toBe(true);
  });
});
