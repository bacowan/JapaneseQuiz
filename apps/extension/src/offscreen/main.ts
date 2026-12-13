import { PromptApiClassifier, promptApiAvailability } from '../lib/ai';
import type { Message, OffscreenReply } from '../lib/messages';

/** Hosts Gemini Nano for the service worker. Only answers messages addressed to it. */
const classifier = new PromptApiClassifier();

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse: (r: OffscreenReply) => void) => {
  if (!('target' in msg) || msg.target !== 'offscreen') return false;
  const run = async (): Promise<OffscreenReply> => {
    if (msg.type === 'ai-availability') return { ok: true, availability: await promptApiAvailability() };
    return { ok: true, verdicts: await classifier.classify(msg.batch) };
  };
  run().then(sendResponse, (e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});
