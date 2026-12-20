# Phase 62 manual test: student practice (record on a real phone)

Use a throwaway institute with synthetic students. The owner switches on Features → Student practice.

Setup: a published question set (a choice, a fill-in and a short answer, with hints) for one class; a student login; a
parent login for a young child; a published offline worksheet.

| #   | Step                                                                     | Expected                                                                       | Result |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | ------ |
| 1   | Student opens Practice                                                   | Only their class's question activities; no printed worksheet                   |        |
| 2   | Start, answer question 1 wrongly, then close the browser                 | Reopen: Carry on returns to the same question with the answer saved            |        |
| 3   | Wrong choice                                                             | "Not yet: look at it again" and the teacher's reviewed feedback, never "wrong" |        |
| 4   | Show a hint                                                              | Hint appears only after pressing; no timer anywhere                            |        |
| 5   | Answer correctly                                                         | A short encouragement line; no points, ranks or streak                         |        |
| 6   | Short answer worded differently                                          | "Your teacher will read this"                                                  |        |
| 7   | Finish                                                                   | Summary with model answers; encouragement; no comparison                       |        |
| 8   | Practise again, improve                                                  | Encouragement mentions the child's own earlier try only                        |        |
| 9   | Slow network (throttle to 3G) and press Save twice                       | One attempt, one saved answer                                                  |        |
| 10  | Parent opens the child's page → Practice                                 | Same flow; the attempt shows as done with a parent                             |        |
| 11  | Teacher: Practice → worksheet → class → type answers → Save twice        | One attempt per child; second save adds nothing                                |        |
| 12  | Teacher comment "Wrong."                                                 | Refused; a comment naming a next step is saved and the child sees it           |        |
| 13  | Screen reader (TalkBack): every control labelled; radio options readable |                                                                                |        |
| 14  | Hindi activity                                                           | Hindi lines in the encouragement and the question text render correctly        |        |

Signed off by: ____________ date: ________
