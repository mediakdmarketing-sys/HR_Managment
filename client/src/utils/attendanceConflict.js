// An Absent day with clock times stays a conflict until HR decides it (the server says which).
export const CONFLICT_MESSAGE = "Attendance Conflict – Absent status with recorded working hours.";

export const isOpenConflict = (record) => record?.conflict?.state === "unresolved";
