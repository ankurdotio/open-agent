import { parseChatGptExport } from './parseChatGptExport.ts';

type WorkerResult =
  | { success: true; conversations: ReturnType<typeof parseChatGptExport> }
  | { success: false; message: string };

self.addEventListener('message', (event: MessageEvent<File>) => {
  void (async () => {
    let result: WorkerResult;
    try {
      result = { success: true, conversations: parseChatGptExport(await event.data.text()) };
    } catch (error) {
      result = {
        success: false,
        message: error instanceof Error ? error.message : 'Unable to read or parse this export file.',
      };
    }
    self.postMessage(result);
  })();
});
