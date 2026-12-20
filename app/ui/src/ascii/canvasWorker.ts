type CanvasLayer = { worker: Worker; canvas: HTMLCanvasElement };

/** Un moteur peut exposer les API puis refuser le transfert ou le chargement du module. */
export function startCanvasWorker<T extends object>(host: HTMLElement, create: () => Worker, settings: T): CanvasLayer | null {
  const canvas = document.createElement("canvas");
  let worker: Worker | undefined;
  try {
    const surface = canvas.transferControlToOffscreen();
    worker = create();
    worker.postMessage({ ...settings, type: "init", canvas: surface }, [surface]);
  } catch {
    worker?.terminate();
    return null;
  }
  host.appendChild(canvas);
  return { worker, canvas };
}

/** Libère le décor et ses abonnements une seule fois, sur panne ou démontage React. */
export function stopOnCanvasError({ worker, canvas }: CanvasLayer, detach: () => void): () => void {
  let stopped = false;
  const stop = (error?: Event) => {
    if (stopped) return;
    stopped = true;
    error?.preventDefault();
    worker.removeEventListener("error", stop);
    worker.removeEventListener("messageerror", stop);
    worker.terminate();
    canvas.remove();
    detach();
  };
  worker.addEventListener("error", stop);
  worker.addEventListener("messageerror", stop);
  return stop;
}
