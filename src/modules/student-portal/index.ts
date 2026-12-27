// Public surface of the student portal (Phase 47, ADR-0055). Every function starts from the signed-in student.
export { whoAmI, type Me } from "./me";
export {
  myActivities,
  myAttendance,
  myClassChanges,
  myLearning,
  myLearningFile,
  myReportCardLink,
  myResults,
  myTimetable,
  myUpcomingExams,
} from "./portal";
export type { UpcomingExam } from "./exams";
export { weekdayIn, type TimetablePeriod } from "./timetable";
export { clockIn, homeworkDue, nowAndNext, type NowNext } from "./now-next";
export { classChangesForGroups, type ClassChange } from "./cover";
export {
  askMyHint,
  moveMyAttempt,
  myAttempt,
  myHandedInAttempts,
  myPractice,
  saveMyAnswer,
  startMyPractice,
  submitMyAttempt,
} from "./practice";
export {
  myFeedbackForm,
  myOpenFeedbackForms,
  submitMyFeedback,
} from "./feedback";
export { myLearningHistory, handInMyHomework } from "./history";
export { myGrowth } from "./growth";
export { mySupport } from "./support";
export {
  addMyInterest,
  deleteMyInterest,
  deleteMyReflection,
  myAttemptReflection,
  myInterests,
  writeMyReflection,
} from "./experience";
