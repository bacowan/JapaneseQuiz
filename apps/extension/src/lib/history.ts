import type { HistorySource } from '@jlt/core';

/** chrome.history adapter. Visits synced from other devices have isLocal: false. */
export const chromeHistory: HistorySource = {
  async search(startTime, endTime, maxResults) {
    const items = await chrome.history.search({ text: '', startTime, endTime, maxResults });
    return items.flatMap((i) => (i.url ? [{ url: i.url, title: i.title ?? '', lastVisitTime: i.lastVisitTime ?? 0 }] : []));
  },
  async visits(url) {
    const visits = await chrome.history.getVisits({ url });
    return visits.map((v) => ({ visitId: v.visitId, visitTime: v.visitTime ?? 0, isLocal: v.isLocal }));
  },
};
