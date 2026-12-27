import { between, pick, rnd } from "./lib";

/** Invented names only. Nobody here is a real person. */
const BOYS =
  "Aarav Vivaan Aditya Vihaan Arjun Sai Reyansh Krishna Ishaan Shaurya Atharv Dhruv Kabir Ritvik Aarush Kartik Yash Harsh Rohan Nikhil Mohit Sahil Ankit Deepak Gaurav Himanshu Jatin Kunal Lakshay Manish Naveen Parth Rahul Sachin Tarun Uday Varun Vikas Yuvraj Aman Ayush Chirag Dev Hardik Jai Keshav Lokesh Mayank Nakul Pranav".split(
    " ",
  );
const GIRLS =
  "Aadhya Ananya Diya Saanvi Pari Myra Anika Navya Kiara Riya Ishita Kavya Khushi Mahi Nandini Palak Prachi Radhika Sakshi Tanvi Vanshika Zoya Anjali Bhavna Chhavi Divya Ekta Garima Heena Isha Jyoti Kajal Lavanya Manisha Neha Payal Ritu Shreya Simran Sneha Swati Tanya Urvashi Vidhi Yashika Aarohi Avni Charvi Jiya Mansi".split(
    " ",
  );
const SURNAMES =
  "Sharma Verma Yadav Saini Jangra Sheoran Malik Dahiya Hooda Punia Sangwan Bansal Goyal Gupta Mittal Kumar Singh Rathee Phogat Kadian Lamba Soni Garg Arora Mehta Chauhan Tanwar Beniwal Grewal Khatri".split(
    " ",
  );
const FATHERS =
  "Rajesh Suresh Ramesh Mahesh Dinesh Sunil Anil Vinod Sanjay Ajay Vijay Pawan Satish Naresh Mukesh Rakesh Jagdish Krishan Balwan Surender Virender Dharmender Jitender Rajender Narender Ashok Subhash Parveen Joginder Kuldeep".split(
    " ",
  );
const MOTHERS =
  "Sunita Anita Kavita Savita Babita Geeta Seema Reena Meena Poonam Suman Kiran Rekha Usha Asha Nirmala Santosh Rajni Pooja Sarita".split(
    " ",
  );

export type Family = {
  guardian: string;
  relation: "father" | "mother";
  phone: string;
  surname: string;
};
export type Child = {
  name: string;
  dob: string;
  family: number;
  klass: number;
};

/** 13 classes x 100 children; about one family in ten has two children here. */
export function makePeople(classCount: number, perClass: number) {
  const used = new Set<string>();
  const usedGuardians = new Set<string>();
  const families: Family[] = [];
  const children: Child[] = [];
  const openFamilies: number[] = [];
  for (let k = 0; k < classCount; k++)
    for (let i = 0; i < perClass; i++) {
      const girl = i % 2 === 1;
      let family = -1;
      if (openFamilies.length > 20 && rnd() < 0.11)
        family = openFamilies.splice(
          Math.floor(rnd() * openFamilies.length),
          1,
        )[0]!;
      // A sibling is never in the same class.
      if (
        family >= 0 &&
        children.some((c) => c.family === family && c.klass === k)
      )
        family = -1;
      if (family < 0) {
        const surname = pick(SURNAMES);
        const father = rnd() < 0.72;
        let guardian = "";
        for (let n = 0; ; n++) {
          const first = pick(father ? FATHERS : MOTHERS);
          const middle = father
            ? pick(["", "Kumar ", "Singh "])
            : pick(["", "Devi ", "Rani "]);
          guardian = `${first} ${middle}${surname}`;
          if (!usedGuardians.has(guardian) || n > 60) break;
        }
        usedGuardians.add(guardian);
        family = families.length;
        families.push({
          guardian,
          relation: father ? "father" : "mother",
          // 90000 0xxxx: invented, and no message is ever sent.
          phone: `90000 ${String(10000 + family).padStart(5, "0")}`,
          surname,
        });
        openFamilies.push(family);
      }
      const surname = families[family]!.surname;
      let name = "";
      for (let n = 0; ; n++) {
        const first = pick(girl ? GIRLS : BOYS);
        name =
          n < 25
            ? `${first} ${surname}`
            : `${first} ${pick(girl ? ["Kumari", "Rani", "Devi"] : ["Kumar", "Singh", "Raj"])} ${surname}`;
        if (!used.has(name)) break;
        if (n > 400) throw new Error("ran out of names");
      }
      used.add(name);
      const birthYear = 2022 - k;
      children.push({
        name,
        dob: `${birthYear}-${String(between(1, 12)).padStart(2, "0")}-${String(between(1, 28)).padStart(2, "0")}`,
        family,
        klass: k,
      });
    }
  return { families, children };
}
