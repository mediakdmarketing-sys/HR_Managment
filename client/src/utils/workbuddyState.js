/** Where a day's values come from: null for days WorkBuddy never sent. */
export const workbuddyState = (record) => {
  if (!record?.workbuddy) return null;
  return record.fromWorkbuddy && !record.updatedBy && !record.conflictReview ? "WorkBuddy" : "HR adjusted";
};
