import { getLang } from './i18n.js';

const words = {
  newPrivate: ['新建', 'New'],
  privateHint: ['加密保存在本机的安全笔记，可附原图。要收集待发布的内容，请用 Social Hub。', 'Encrypted notes kept on this Mac, with optional images. To collect content for publishing, use Social Hub.'],
  privateSearch: ['按标题查找收藏', 'Find private entries by title'],
  clearSearch: ['清除搜索', 'Clear search'],
  returnPrivate: ['返回收藏列表', 'Back to private entries'],
  legacyDraft: ['旧草稿', 'Old draft'], legacyShare: ['旧分享卡片', 'Old share card'], legacyFeedback: ['旧反馈', 'Old feedback'],
  legacyNote: ['这是旧版 Ky 留下的内容，仍可查看和删除。想法草稿和分享已移到 Social Hub。', 'Saved by an earlier Ky. You can still read and delete it. Idea drafts and sharing moved to Social Hub.'],
  imageHint: ['可选择或拖入 PNG、JPEG、WebP 原图（最大 8 MiB，最长边 16384 像素、总计最多 4000 万像素）。', 'Choose or drop an original PNG, JPEG or WebP (up to 8 MiB and 16384 pixels per side, 40 megapixels total).'],
  empty_private: ['还没有私密收藏。点「新建」写一条只存在本机的加密笔记。', 'No private entries yet. Choose New to write an encrypted note that stays on this Mac.'],
  cancel: ['取消', 'Cancel'],
  edit: ['编辑', 'Edit'], save: ['保存', 'Save'],
  title: ['标题', 'Title'], body: ['正文', 'Text'], image: ['配图', 'Image'],
  attach: ['选择图片', 'Choose image'], remove: ['移除图片', 'Remove image'],
  noMatches: ['没有匹配的标题', 'No matching titles'], loading: ['正在读取…', 'Loading…'],
  error: ['操作失败，请重试。', 'Operation failed. Please try again.'],
  invalid: ['请填写标题，并添加正文或图片。', 'Add a title and some text or an image.'],
  size: ['标题限 512 字节且不能含控制字符，正文限 1 MiB。', 'Use a title up to 512 bytes without control characters and text up to 1 MiB.'],
  badImage: ['请选择 8 MiB 以内、最长边不超过 16384 像素、总计最多 4000 万像素的有效 PNG、JPEG 或 WebP 图片。', 'Choose a PNG, JPEG or WebP image up to 8 MiB and 16384 pixels per side, 40 megapixels total.'],
  delete: ['删除', 'Delete'], deleteQuestion: ['永久删除这条记录？', 'Permanently delete this entry?'],
  discardAction: ['放弃更改', 'Discard changes'],
  discard: ['放弃未保存的更改？', 'Discard unsaved changes?'],
  retry: ['重试', 'Retry'],
};
export const w = (key) => words[key][getLang() === 'en' ? 1 : 0];
