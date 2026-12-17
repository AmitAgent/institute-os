import type { AnswerLanguage } from "./prompt";

/**
 * The assistant's answers, in Hindi and English (Phase 48). Built by the server from fixed templates and real numbers;
 * the model never writes them.
 */
const en = {
  unknown:
    "I can answer about attendance, absent students, pending fees, fee collections, exam results, approvals and overdue tasks, and prepare an absence alert or a task for you to confirm.",
  refused:
    "You don't have access to that. I only show what you may already see.",
  groupNotFound:
    "I couldn't find a class or batch called “{name}” that you may see.",
  groupAmbiguous:
    "More than one class or batch matches “{name}”: {options}. Please say which one.",
  futureDay: "That date is in the future.",
  attendanceTitle: "Attendance on {day}",
  attendanceLine:
    "{present} present, {absent} absent, {late} late, {leave} on leave, from {registers} submitted registers.",
  attendanceNone: "No register has been submitted for {day} yet.",
  absentTitle: "Absent on {day}",
  absentLine: "{count} students absent.",
  absentNone: "Nobody is marked absent on {day} in submitted registers.",
  feesTitle: "Overdue fees",
  feesLine: "{count} accounts owe {total} past the due date.",
  feesNone: "No fees are overdue.",
  feesRow: "{amount} · due since {since}",
  collectionsTitle: "Fees collected, {from} to {to}",
  collectionsLine: "{total} from {count} payments.",
  examTitle: "Results: {exam}",
  examNone: "No published results found.",
  examRow: "{students} students · average {avg}% · passed {pass}%",
  approvalsTitle: "Waiting for a decision",
  approvalsLine:
    "{requests} requests and {leave} leave applications are waiting.",
  approvalsNone: "Nothing is waiting for a decision.",
  leaveRow: "Leave: {name}, {from} to {to}",
  tasksTitle: "Overdue tasks",
  tasksLine: "{count} tasks are past their due date.",
  tasksNone: "No tasks are overdue.",
  taskRow: "{assignee} · due {due}",
  alertTitle: "Absence alert for {group}, {day}",
  alertLine:
    "{count} students are absent. Check and confirm to message their parents.",
  alertNoRegister:
    "No submitted register for {group} on {day}, so there is nothing to send.",
  alertNoAbsent: "Nobody is absent in {group} on {day}.",
  taskProposalTitle: "New task",
  taskProposalLine: "Check the details, choose who does it, and confirm.",
  open: "Open {screen}",
  screens: {
    attendance: "attendance",
    register: "the register",
    fees: "fee reports",
    exam: "exam analysis",
    approvals: "approvals",
    leave: "leave",
    tasks: "tasks",
  },
};

const hi: typeof en = {
  unknown:
    "मैं हाज़िरी, अनुपस्थित बच्चों, बकाया फीस, फीस वसूली, परीक्षा परिणाम, अनुमोदन और देर से चल रहे कामों के बारे में बता सकता हूँ, और अनुपस्थिति संदेश या काम तैयार कर सकता हूँ जिसे आप पुष्टि करेंगे।",
  refused: "यह जानकारी आपकी पहुँच में नहीं है। मैं वही दिखाता हूँ जो आप पहले से देख सकते हैं।",
  groupNotFound: "“{name}” नाम की कोई कक्षा या बैच नहीं मिला जिसे आप देख सकें।",
  groupAmbiguous:
    "“{name}” से एक से ज़्यादा कक्षा या बैच मिलते हैं: {options}। कृपया बताइए कौन सा।",
  futureDay: "यह तारीख अभी आई नहीं है।",
  attendanceTitle: "{day} की हाज़िरी",
  attendanceLine:
    "{present} उपस्थित, {absent} अनुपस्थित, {late} देर से, {leave} छुट्टी पर; {registers} जमा रजिस्टरों से।",
  attendanceNone: "{day} का कोई रजिस्टर अभी जमा नहीं हुआ है।",
  absentTitle: "{day} को अनुपस्थित",
  absentLine: "{count} बच्चे अनुपस्थित हैं।",
  absentNone: "{day} के जमा रजिस्टरों में कोई अनुपस्थित नहीं है।",
  feesTitle: "बकाया फीस",
  feesLine: "{count} खातों पर नियत तारीख के बाद {total} बाकी है।",
  feesNone: "कोई फीस बकाया नहीं है।",
  feesRow: "{amount} · {since} से बाकी",
  collectionsTitle: "{from} से {to} तक आई फीस",
  collectionsLine: "{count} भुगतानों से {total}।",
  examTitle: "परिणाम: {exam}",
  examNone: "कोई प्रकाशित परिणाम नहीं मिला।",
  examRow: "{students} बच्चे · औसत {avg}% · उत्तीर्ण {pass}%",
  approvalsTitle: "निर्णय की प्रतीक्षा में",
  approvalsLine: "{requests} अनुरोध और {leave} छुट्टी आवेदन प्रतीक्षा में हैं।",
  approvalsNone: "कुछ भी निर्णय की प्रतीक्षा में नहीं है।",
  leaveRow: "छुट्टी: {name}, {from} से {to}",
  tasksTitle: "देर से चल रहे काम",
  tasksLine: "{count} कामों की नियत तारीख निकल चुकी है।",
  tasksNone: "कोई काम देर से नहीं है।",
  taskRow: "{assignee} · नियत {due}",
  alertTitle: "{group} का अनुपस्थिति संदेश, {day}",
  alertLine: "{count} बच्चे अनुपस्थित हैं। जाँच कर पुष्टि करें, तब अभिभावकों को संदेश जाएगा।",
  alertNoRegister:
    "{day} को {group} का कोई जमा रजिस्टर नहीं है, इसलिए भेजने को कुछ नहीं है।",
  alertNoAbsent: "{day} को {group} में कोई अनुपस्थित नहीं है।",
  taskProposalTitle: "नया काम",
  taskProposalLine: "विवरण जाँचें, किसे देना है चुनें, और पुष्टि करें।",
  open: "{screen} खोलें",
  screens: {
    attendance: "हाज़िरी",
    register: "रजिस्टर",
    fees: "फीस रिपोर्ट",
    exam: "परीक्षा विश्लेषण",
    approvals: "अनुमोदन",
    leave: "छुट्टी",
    tasks: "काम",
  },
};

export const ANSWER_TEXT = { en, hi } as const;
export type AnswerText = typeof en;

export function textFor(language: AnswerLanguage): AnswerText {
  return ANSWER_TEXT[language];
}

/** Fills {name} placeholders. */
export function fill(
  template: string,
  values: Record<string, string | number>,
) {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in values ? String(values[key]) : `{${key}}`,
  );
}
