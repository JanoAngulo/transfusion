// Opens a page in a sandboxed frame and waits for its measurements.
const LIMIT_MS = 20000;

// The frame must be in view, or the browser slows the page down. It must never have
// `allow-same-origin`: the page could then reach this window.
export function measurePage(html: string, frame: HTMLIFrameElement, stop: AbortSignal): Promise<string> {
  let hear: (event: MessageEvent) => void, timer: ReturnType<typeof setTimeout>;
  return new Promise<string>((done, fail) => {
    const expect = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail(new Error("the page did not answer in 20 seconds. It may open another address, or be very large")), LIMIT_MS);
    };
    expect();
    hear = (event) => {
      if (event.source !== frame.contentWindow || typeof event.data?.w2f !== "string") return;
      const text: string = event.data.w2f;
      if (text === "busy") expect();
      else if (text.startsWith("error: ")) fail(new Error(text.slice(7)));
      else done(text);
    };
    addEventListener("message", hear);
    stop.addEventListener("abort", () => fail(stop.reason), { once: true });
    stop.throwIfAborted();
    // The page must see a light system. Without this, it gets the dark one of this window.
    frame.style.colorScheme = "light";
    // The same text would not load again, so every import has its own.
    frame.srcdoc = `${html}<!-- ${Date.now()} -->`;
  }).catch((error) => {
    frame.srcdoc = ""; // Stops the page.
    throw error;
  }).finally(() => {
    clearTimeout(timer);
    removeEventListener("message", hear);
  });
}
