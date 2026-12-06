// Public surface of the school academic structure module (Phase 12, ADR-0011). Server pages and actions import from here.
export * from "./classes";
export * from "./constants";
export * from "./errors";
export * from "./format";
export * from "./sections";
export * from "./subjects";
export * from "./years";
export type {
  AcademicYearInput,
  CreateClassInput,
  CreateSectionInput,
  CreateSubjectInput,
  UpdateClassInput,
  UpdateSectionInput,
  UpdateSubjectInput,
} from "./validators";
