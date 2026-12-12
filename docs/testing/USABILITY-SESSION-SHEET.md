# Usability session sheet (three Corporate marketing people, on the live server with the practice engine)

**Why** (premortem PM-11): Round 1 was a tester following a script, and it found six real defects, one of them High. That is the value of one real round. This sheet is the round with the people who will use DCC, **without anyone helping**. It completes part 2 of the [accessibility and usability test plan](ACCESSIBILITY-AND-USABILITY-TEST-PLAN.md) (L-19) and is the evidence for go/no-go condition 9.

## Set-up (the day before)

- The live DCC at `portal.examplecorp.com/dcc` on the **practice engine** (nothing is sent anywhere; every publication says Practice).
- Three people with the roles they will really hold: one **creator**, one **approver** (company marketing manager), one **publisher**; the three are different people. Their SSO accounts exist and they have App access to DCC.
- Each person has their own phone and computer. The observer sits beside them, **says nothing** except the script lines, and writes. A second person may record the screen with the person's agreement.
- Print this sheet, one copy per person.

## The script (read aloud; do not explain the screens)

> "This is a new tool for the Group's social media posts. We are testing the tool, not you. Please think aloud. I will not help; if you are stuck, say so and we will note it. You may stop at any time."

| #   | Task (say only this)                                                                                                             | Success means                                                                                             | Time started / ended | Questions asked (count) | Where they hesitated or erred | Their own words |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------- | ----------------------------- | --------------- |
| 1   | "Sign in to DCC from the Group portal."                                                                                          | In DCC, on their own, with the authenticator                                                              |                      |                         |                               |                 |
| 2   | (creator) "Write a post for the company's account saying Happy New Year, and send it for approval."                              | The post is in review                                                                                     |                      |                         |                               |                 |
| 3   | (approver) "Find the post that is waiting for you and approve it." Before this, ask: "How would you know something was waiting?" | Approved by a different person than the writer; **they found it from the mail or the bell**               |                      |                         |                               |                 |
| 4   | (creator) "You are told your post was decided. What happened to it? Make a small change and send it again."                      | Understands the decision; a new version is in review                                                      |                      |                         |                               |                 |
| 5   | (publisher) "Publish the approved post now."                                                                                     | The publication shows Practice, and the person says in their own words that nothing was sent to a network |                      |                         |                               |                 |
| 6   | (publisher) "Schedule one for tomorrow 9:00 morning."                                                                            | Scheduled for 9:00 company time                                                                           |                      |                         |                               |                 |
| 7   | (all) "Find who approved a post last week and when."                                                                             | Reaches the post or the audit trail                                                                       |                      |                         |                               |                 |
| 8   | (all) On the phone: repeat task 3 or 4                                                                                           | Done at phone width                                                                                       |                      |                         |                               |                 |

After the tasks ask: **What was confusing? What would you not trust? What would make you post on the network directly instead? How would you compare the time with posting directly?** Write the answers word for word.

## How to score

- **Success** = done unaided, within 10 minutes for tasks 1 to 4. **Every question asked is a defect in a screen or a word**, not in the person: write it as a defect.
- A task fails if the observer had to help, or the person believed something false (for example that a Practice post went to a network).
- **Gate:** three people complete tasks 1 to 4 unaided in under ten minutes each. Anything less: fix the screens named, repeat with other people.

## Record (copy to `docs/testing/results/YYYY-MM-DD-USABILITY-SESSION.md`; no names, use P1 to P3)

For each task: success yes/no, time, questions asked, defects found (screen, what they did, what they expected). Then the list of fixes made and the date of the repeat. Do not record anything private about the people.
