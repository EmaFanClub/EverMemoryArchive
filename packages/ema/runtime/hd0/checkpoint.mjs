// The archive is one atomic checkpoint. Only physical fields cross to HD0;
// pending prevents migration in the middle of an interrupted transaction.
export const physical = {
  activity:"resting", last_web:0, last_shelf:0, history:[], notice:"",
  bili:"unverified", failed_until:0,
};
const fields=[...Object.keys(physical),"since","habitat","dwelling","worldState",
  "tab","edition","link","at","clock","end","bookmarks","pending"];
export const worldCheckpoint = saved => saved && Object.fromEntries(
  fields.filter(k=>Object.hasOwn(saved,k)).map(k=>[k,saved[k]]));
