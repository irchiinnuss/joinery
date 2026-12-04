import { outline } from "./outline";

self.onmessage = ({ data }: MessageEvent<{ text: string; path: string }>) => {
  self.postMessage(outline(data.text, data.path));
};
