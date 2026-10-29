// Builds are serialized; a successful artifact replaces the old process only
// after its shutdown completes. A failed build leaves the current app running.
export function createDevelopmentLoop({ build, launch, onError, onClose = () => {} }) {
  let pending = false, closing = false, flight, active, closeFlight;
  async function drain() {
    while (pending && !closing) {
      pending = false;
      let artifact;
      try { artifact = await build(); }
      catch (error) { onError(error); continue; }
      if (closing || pending) { await artifact.close(); continue; }
      try {
        if (active) {
          const previous = active;
          active = undefined;
          await previous.process.close();
          await previous.artifact.close();
        }
        if (closing) { await artifact.close(); break; }
        const process = await launch(artifact);
        active = { process, artifact };
        process.exited.then(result => {
          if (!closing && active?.process === process) onClose(result.code === 0 ? undefined : new Error(`Electron exited with ${result.code ?? result.signal}`));
        }, onClose);
      } catch (error) {
        await artifact.close();
        onError(error);
        // A failed stop must never race a replacement process.
        closing = true;
        onClose(error);
      }
    }
  }
  return {
    rebuild() {
      if (closing) return Promise.resolve();
      pending = true;
      if (!flight) flight = drain().finally(() => { flight = undefined; });
      return flight;
    },
    close() {
      return closeFlight ??= (async () => {
        closing = true;
        try { await flight; }
        finally {
          if (active) {
            const owned = active;
            active = undefined;
            try { await owned.process.close(); } finally { await owned.artifact.close(); }
          }
        }
      })();
    },
  };
}
