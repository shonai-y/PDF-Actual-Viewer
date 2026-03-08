export interface BoxFile {
  id: string;
  name: string;
  type: 'file' | 'folder';
  size: number;
  modified_at: string;
  parent_id: string | null;
}

export const MOCK_BOX_FOLDERS: BoxFile[] = [
  { id: 'root', name: 'すべてのファイル', type: 'folder', size: 0, modified_at: '2026-03-01T10:00:00Z', parent_id: null },
  { id: 'f1', name: '印刷データ', type: 'folder', size: 0, modified_at: '2026-03-05T14:30:00Z', parent_id: 'root' },
  { id: 'f2', name: 'デザイン素材', type: 'folder', size: 0, modified_at: '2026-02-28T09:15:00Z', parent_id: 'root' },
  { id: 'f3', name: '納品データ', type: 'folder', size: 0, modified_at: '2026-03-07T16:45:00Z', parent_id: 'root' },
];

export const MOCK_BOX_FILES: BoxFile[] = [
  { id: 'p1', name: 'チラシ_A4_表面.pdf', type: 'file', size: 4500000, modified_at: '2026-03-07T11:20:00Z', parent_id: 'f1' },
  { id: 'p2', name: 'チラシ_A4_裏面.pdf', type: 'file', size: 3800000, modified_at: '2026-03-07T11:25:00Z', parent_id: 'f1' },
  { id: 'p3', name: 'ポスター_B2.pdf', type: 'file', size: 12000000, modified_at: '2026-03-06T15:00:00Z', parent_id: 'f1' },
  { id: 'p4', name: '名刺_デザインA.pdf', type: 'file', size: 850000, modified_at: '2026-03-05T10:30:00Z', parent_id: 'f1' },
  { id: 'p5', name: 'パンフレット_三つ折り.pdf', type: 'file', size: 7200000, modified_at: '2026-03-04T14:00:00Z', parent_id: 'f1' },
  { id: 'p6', name: 'ロゴガイドライン.pdf', type: 'file', size: 2100000, modified_at: '2026-02-27T09:00:00Z', parent_id: 'f2' },
  { id: 'p7', name: 'カラーパレット.pdf', type: 'file', size: 550000, modified_at: '2026-02-25T16:30:00Z', parent_id: 'f2' },
  { id: 'p8', name: '納品書_2026年3月.pdf', type: 'file', size: 320000, modified_at: '2026-03-07T17:00:00Z', parent_id: 'f3' },
  { id: 'p9', name: '請求書_2026年2月.pdf', type: 'file', size: 280000, modified_at: '2026-03-01T09:00:00Z', parent_id: 'f3' },
];

export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

export function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours().toString().padStart(2, '0');
  const minutes = d.getMinutes().toString().padStart(2, '0');
  return `${month}/${day} ${hours}:${minutes}`;
}
