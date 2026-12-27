/** The demo school's shape: classes, subjects, weekly periods, who teaches what. */
export const CLASSES = [
  "Nursery",
  "LKG",
  "UKG",
  ...Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`),
];
export const SUBJECTS = [
  "Hindi",
  "English",
  "Mathematics",
  "Surroundings",
  "EVS",
  "Science",
  "Social Science",
  "Sanskrit",
  "Computer Science",
  "General Knowledge",
  "Drawing",
  "Music and Dance",
  "Physical Education",
  "Moral Science",
];

/** Periods a week. Pre-primary has 5 periods a day (30), the rest 7 (42). */
export function weeklyPeriods(klass: string): Record<string, number> {
  const n = CLASSES.indexOf(klass) - 2;
  if (n <= 0)
    return {
      Hindi: 6,
      English: 6,
      Mathematics: 6,
      Surroundings: 4,
      Drawing: 3,
      "Music and Dance": 3,
      "Physical Education": 2,
    };
  if (n <= 5)
    return {
      Hindi: 7,
      English: 7,
      Mathematics: 7,
      EVS: 6,
      "Computer Science": 3,
      Drawing: 3,
      "General Knowledge": 3,
      "Music and Dance": 2,
      "Physical Education": 2,
      "Moral Science": 2,
    };
  if (n <= 8)
    return {
      Hindi: 5,
      English: 6,
      Mathematics: 7,
      Science: 7,
      "Social Science": 6,
      Sanskrit: 3,
      "Computer Science": 3,
      "General Knowledge": 1,
      Drawing: 2,
      "Physical Education": 2,
    };
  return {
    Hindi: 5,
    English: 7,
    Mathematics: 8,
    Science: 8,
    "Social Science": 7,
    "Computer Science": 3,
    Drawing: 2,
    "Physical Education": 2,
  };
}
const c = (a: number, b: number) =>
  Array.from({ length: b - a + 1 }, (_, i) => `Class ${a + i}`);
const PRE = [
  "Hindi",
  "English",
  "Mathematics",
  "Surroundings",
  "Music and Dance",
  "Physical Education",
];
export type TeacherPlan = {
  name: string;
  expertise: string;
  classTeacher?: string;
  teaches: [string, string[]][];
};
export const TEACHERS: TeacherPlan[] = [
  {
    name: "Sunita Sharma",
    expertise: "Nursery (all subjects), Moral Science",
    classTeacher: "Nursery",
    teaches: [
      ...PRE.map((s): [string, string[]] => [s, ["Nursery"]]),
      ["Moral Science", c(1, 3)],
    ],
  },
  {
    name: "Kavita Yadav",
    expertise: "LKG (all subjects), Moral Science, GK",
    classTeacher: "LKG",
    teaches: [
      ...PRE.map((s): [string, string[]] => [s, ["LKG"]]),
      ["Moral Science", c(4, 5)],
      ["General Knowledge", c(6, 8)],
    ],
  },
  {
    name: "Pooja Saini",
    expertise: "UKG (all subjects), GK",
    classTeacher: "UKG",
    teaches: [
      ...PRE.map((s): [string, string[]] => [s, ["UKG"]]),
      ["General Knowledge", c(1, 2)],
    ],
  },
  {
    name: "Rekha Jangra",
    expertise: "Hindi (primary)",
    classTeacher: "Class 1",
    teaches: [["Hindi", c(1, 5)]],
  },
  {
    name: "Mahender Shastri",
    expertise: "Hindi, Sanskrit",
    classTeacher: "Class 6",
    teaches: [
      ["Hindi", c(6, 10)],
      ["Sanskrit", c(6, 8)],
    ],
  },
  {
    name: "Neelam Arora",
    expertise: "English (primary)",
    classTeacher: "Class 2",
    teaches: [["English", c(1, 5)]],
  },
  {
    name: "Rohit Malhotra",
    expertise: "English (senior)",
    classTeacher: "Class 7",
    teaches: [["English", c(6, 10)]],
  },
  {
    name: "Suman Bansal",
    expertise: "Mathematics (primary)",
    classTeacher: "Class 3",
    teaches: [["Mathematics", c(1, 5)]],
  },
  {
    name: "Vikram Sheoran",
    expertise: "Mathematics (senior)",
    classTeacher: "Class 10",
    teaches: [["Mathematics", c(6, 10)]],
  },
  {
    name: "Anju Mehta",
    expertise: "EVS, GK",
    classTeacher: "Class 4",
    teaches: [
      ["EVS", c(1, 5)],
      ["General Knowledge", c(3, 3)],
    ],
  },
  {
    name: "Dr Praveen Kadian",
    expertise: "Science (Physics, Chemistry, Biology)",
    classTeacher: "Class 9",
    teaches: [["Science", c(6, 10)]],
  },
  {
    name: "Satbir Dahiya",
    expertise: "Social Science, GK",
    classTeacher: "Class 8",
    teaches: [
      ["Social Science", c(6, 10)],
      ["General Knowledge", c(5, 5)],
    ],
  },
  {
    name: "Manpreet Kaur",
    expertise: "Music, Dance, Physical Education",
    teaches: [
      ["Music and Dance", c(1, 5)],
      ["Physical Education", c(1, 10)],
    ],
  },
  {
    name: "Amit Goyal",
    expertise: "Computer Science, GK",
    classTeacher: "Class 5",
    teaches: [
      ["Computer Science", c(1, 10)],
      ["General Knowledge", c(4, 4)],
    ],
  },
  {
    name: "Ritu Verma",
    expertise: "Drawing and Craft",
    teaches: [["Drawing", CLASSES]],
  },
];
export const slug = (klass: string) => klass.toLowerCase().replace(/\s+/g, "");
