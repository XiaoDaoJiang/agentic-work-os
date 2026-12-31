import type { Conversation } from './work-contract.js';

type Item = Pick<Conversation, 'id' | 'parentId' | 'project'>;

export function placementError(chats: Item[], chat: Item, parentId: string | undefined, limit: number) {
  let depth = 0;
  while (parentId !== undefined) {
    if (parentId === chat.id) return '不能循环归属，请选择其他上级。';
    const parent = chats.find((item) => item.id === parentId);
    if (!parent || parent.project !== chat.project) return '请选择同一项目内的上级。';
    depth++;
    parentId = parent.parentId;
  }
  function exceeds(id: string, level: number): boolean {
    return level > limit || chats.some((item) => item.parentId === id && exceeds(item.id, level + 1));
  }
  if (exceeds(chat.id, depth)) return '超过会话层级上限，请选择更浅的上级或新建对话。';
}
