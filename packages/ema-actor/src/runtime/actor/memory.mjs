// Conversation history already belongs to the actor session. A World may
// supply its own notebook; without one there is no extra source to replay.
export const autonomous = ({prior}) => prior();

export function bindMemory(loop, make=autonomous, notebook) {
  return make?.({id:loop.binding?.persona??"offline",prior:()=>notebook?.(loop)})??null;
}
