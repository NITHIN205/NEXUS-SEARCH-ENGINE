/// <reference lib="webworker" />
// Runs the local language model (WebLLM on WebGPU) off the main thread so the page stays smooth.
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg: MessageEvent) => {
  handler.onmessage(msg);
};
