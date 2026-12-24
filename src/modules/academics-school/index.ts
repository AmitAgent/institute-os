// Public surface of the school academic structure module (Phase 12, ADR-0011). Server pages and actions import from here.
export * from "./classes";
export * from "./class-subjects";
export * from "./constants";
export * from "./errors";
export * from "./format";
export * from "./options";
export * from "./placements";
export * from "./promotion";
export * from "./sections";
export * from "./subjects";
export * from "./years";
export type {
  AcademicYearInput,
  CopySectionsInput,
  CreateClassInput,
  CreateSectionInput,
  CreateSubjectInput,
  PlaceEnrollmentInput,
  PromoteSectionInput,
  RemovePlacementInput,
  UpdateClassInput,
  UpdateSectionInput,
  UpdateSubjectInput,
} from "./validators";
