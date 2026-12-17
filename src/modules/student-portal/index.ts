// Public surface of the student portal (Phase 47, ADR-0055). Every function starts from the signed-in student.
export { whoAmI, type Me } from "./me";
export {
  myLearning,
  myLearningFile,
  myReportCardLink,
  myResults,
  myTimetable,
} from "./portal";
export { weekdayIn, type TimetablePeriod } from "./timetable";
