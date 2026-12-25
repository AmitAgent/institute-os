/**
 * What the public website may show (Phase 08, ADR-0007). Plain data, no ids, no internal fields: a visitor
 * reaches a branch or program by its code, never by a database id.
 */
export type PublicAddress = {
  line: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
};

export type PublicBranchRef = { code: string; name: string };
export type PublicProgramRef = { code: string; name: string };

export type PublicProgram = PublicProgramRef & {
  /** `school` or `coaching`: how the program is organised. Used for a label only. */
  academicModel: "school" | "coaching";
  summary: string | null;
  /** Listed branches that currently offer this program. */
  branches: PublicBranchRef[];
};

export type PublicBranch = PublicBranchRef & {
  address: PublicAddress;
  /** Present only when this branch's contact details were approved for the public. */
  phone: string | null;
  email: string | null;
  /** Listed programs this branch currently offers. */
  programs: PublicProgramRef[];
};

/** Present only when the owner approved showing the institute's contact details. */
export type PublicContact = {
  phone: string | null;
  email: string | null;
  address: PublicAddress;
};

export type PublicSite = {
  intro: string | null;
  about: string | null;
  contact: PublicContact | null;
  programs: PublicProgram[];
  branches: PublicBranch[];
};

/** A website photo (Phase 82). The address holds the file's hash, not a database id. */
export type PublicPhoto = { src: string; description: string };

/** A published website announcement (Phase 46). No ids: the newest are listed in order. */
export type PublicAnnouncement = {
  title: string;
  body: string;
  publishedAt: Date;
};
