import { afterEach, describe, expect, it, vi } from "vitest";
import { startCanvasWorker, stopOnCanvasError } from "./canvasWorker";

/** Reproduit séparément la création du Worker, le transfert et la livraison du message. */
function setup() {
  const host = document.createElement("div");
  const surface = {} as OffscreenCanvas;
  const transferControlToOffscreen = vi.fn(() => surface);
  const canvas = Object.assign(document.createElement("canvas"), { transferControlToOffscreen });
  vi.spyOn(document, "createElement").mockReturnValueOnce(canvas);
  const worker = Object.assign(new EventTarget(), { postMessage: vi.fn(), terminate: vi.fn() });
  const create = vi.fn(() => worker as unknown as Worker);
  return { host, canvas, surface, worker, create };
}

afterEach(() => vi.restoreAllMocks());

describe("décors facultatifs de l’interface", () => {
  it("supporte un moteur qui refuse le transfert avant la création du Worker", () => {
    const { host, canvas, create } = setup();
    canvas.transferControlToOffscreen.mockImplementation(() => { throw new DOMException("Transfert indisponible", "InvalidStateError"); });
    expect(startCanvasWorker(host, create, {})).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(host.childElementCount).toBe(0);
  });

  it("garde le contenu sans canevas si le chargement du module est refusé", () => {
    const { host, create } = setup();
    create.mockImplementation(() => { throw new DOMException("Module refusé", "SecurityError"); });
    expect(startCanvasWorker(host, create, {})).toBeNull();
    expect(host.childElementCount).toBe(0);
  });

  it("arrête le Worker en cas de refus du premier message", () => {
    const { host, worker, create } = setup();
    worker.postMessage.mockImplementation(() => { throw new DOMException("Canevas non transférable", "DataCloneError"); });
    expect(startCanvasWorker(host, create, {})).toBeNull();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);
  });

  it.each(["error", "messageerror"])("libère les ressources après %s, puis tolère le démontage React", (type) => {
    const { host, canvas, surface, worker, create } = setup();
    const layer = startCanvasWorker(host, create, { width: 720 })!;
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "init", width: 720, canvas: surface }, [surface]);
    expect(host.firstChild).toBe(canvas);
    const detach = vi.fn();
    const unmount = stopOnCanvasError(layer, detach);
    const error = new Event(type, { cancelable: true });
    worker.dispatchEvent(error);
    expect(error.defaultPrevented).toBe(true);
    expect(host.childElementCount).toBe(0);
    unmount();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(detach).toHaveBeenCalledOnce();
  });

  it("détache les gestionnaires sur un démontage normal", () => {
    const { host, worker, create } = setup();
    const layer = startCanvasWorker(host, create, {})!;
    const detach = vi.fn();
    stopOnCanvasError(layer, detach)();
    const late = new Event("error", { cancelable: true });
    worker.dispatchEvent(late);
    expect(late.defaultPrevented).toBe(false);
    expect(detach).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);
  });
});
