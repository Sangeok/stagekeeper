export const announcementListPath = "/workflows/announcements";
export function announcementPath(id: string): string {
  return `${announcementListPath}/${encodeURIComponent(id)}`;
}
