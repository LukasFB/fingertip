import { renderModelKeyDataUrl, type ModelKeyRenderInput } from "../rendering/model-key-renderer.ts";

// A quick rise and a softer fade, followed by the exact original key image.
const PULSE = [0.35, 0.82, 1, 0.92, 0.76, 0.56, 0.38, 0.22, 0.1, 0.03];
const FRAME_MS = 40;

interface ModelKeyPort {
  setImage(image: string): Promise<void>;
  showAlert(): Promise<void>;
}

export class ModelKeyAnimator {
  readonly #action: ModelKeyPort;
  #input: ModelKeyRenderInput | null = null;
  #stable = "";
  #timer: ReturnType<typeof setTimeout> | undefined;
  #pending: string | null = null;
  #writing = false;

  constructor(action: ModelKeyPort) {
    this.#action = action;
  }

  render(input: ModelKeyRenderInput): void {
    const image = renderModelKeyDataUrl(input);
    if (image === this.#stable) return;
    this.dispose();
    this.#input = input;
    this.#stable = image;
    void this.#send(image);
  }

  confirm(): void {
    const input = this.#input;
    if (!input?.active || input.offline) return;
    clearTimeout(this.#timer);
    let frame = 0;
    const advance = () => {
      const pulse = PULSE[frame++];
      if (pulse === undefined) {
        this.#timer = undefined;
        void this.#send(this.#stable);
        return;
      }
      this.#timer = setTimeout(advance, FRAME_MS);
      void this.#send(renderModelKeyDataUrl({ ...input, pulse }));
    };
    advance();
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#pending = null;
    this.#input = null;
    this.#stable = "";
  }

  async #send(image: string): Promise<void> {
    // Drop intermediate frames if the device is slow. A change of selection
    // must always replace a pending pulse with the new key image.
    this.#pending = image;
    if (this.#writing) return;
    this.#writing = true;
    try {
      while (this.#pending !== null) {
        const next = this.#pending;
        this.#pending = null;
        try {
          await this.#action.setImage(next);
        } catch {
          if (next === this.#stable && !this.#timer) {
            this.#stable = "";
            await this.#action.showAlert().catch(() => undefined);
          }
        }
      }
    } finally {
      this.#writing = false;
    }
  }
}
