# Feature guide with real examples

Office 10:00-18:00. A full day needs **7h 30m** of work (30 minutes of lunch is free). Red circle = Check In, blue circle = Check Out.

## Ordinary days
| What the person does | Result |
|---|---|
| In 10:00, Out 18:00 | Complete, no difference |
| In 09:40, Out 18:30 | Counted 10:00-18:00 only. Real times still shown |
| In 10:00, Out 17:59 | 1m short |
| In 10:30, Out 18:00 | 30m short (late) |
| Out 11:00, back 11:10; out 15:00, back 15:20 | Every break listed. 30m short |
| Lunch 13:00-13:45 | 30m free, 15m short |

## Half days
| What the person does | Result |
|---|---|
| First In 14:00, Out 18:00 | Half day, second half. Needs 3h 30m. Complete |
| First In 13:10 or 13:30, Out 18:00 | Second half, counted from 14:00 |
| In 10:00, Out 14:00, never returns | Half day, first half. Complete |
| In 10:00, Out 13:50, never returns | First half, 10m short |
| In 10:00, Out 14:55 | First half |
| In 10:00, Out 15:00 | **Full day**, 3h short |
| In 10:00, Out 16:00 | Full day, 2h short |
| In 10:00, Out 17:00 | Full day, 1h short |
| Out 14:00, back 15:00, Out 18:00 | Full day (came back), 30m short |

The 13:00 and 15:00 limits can be changed in Settings. 15:00 is a sharp line: 14:55 shows nothing short, 15:00 shows 3h short.
An admin can also mark any day as a half day (first or second) or as a full day: press **Edit**.

## Wrong punches
| Mistake | What you see | Fix |
|---|---|---|
| In 10:00, no Out | Needs fix: no Check Out | **Fix**, add the time they left |
| In 10:00, In 12:00, Out 18:00 | Two Check Ins in a row | Add the missing Out, or change one punch |
| First punch is Out 13:00 | Check In is missing | Change it to Check In, or add the arrival |

A day that needs fixing is left out of totals until fixed, so nobody loses pay because of a guess. Every fix asks for a reason and is kept in **History**. A later device pull does not bring the old wrong punch back.

## Screens
- **Day**: everyone on one date, with filters.
- **Person**: each day as a line of circles; the total difference for your dates stays at the bottom.
- **Needs fix**: all wrong punches from the last 31 days.
- **Monthly report**: each person's month, with Excel download.
- **Add for several people**: for a power cut or a forgotten device.

## Choosing dates (Person screen)
| You want | Press |
|---|---|
| This month so far | **This month** |
| All of November, when today is in December | **Last month** |
| Last month plus this month | **2 months** |
| The last 45 days | type 45, press **Show** |
| Any other dates | set **From** and **To** (up to 366 days) |

Days are grouped by month, each month with its own difference, and the total for all your dates stays at the bottom. With the BS calendar on, the months are Nepali months. The **Monthly report** screen shows everyone for one month at a time.

## Many punches in one day
There is no working limit: a day with 160 punches was saved and calculated in testing. The line of circles wraps onto new rows. (A request with more than 1,000 punches for one day is rejected as broken.)

## Email alerts
Sunita forgets to check out on Monday. Once the day is over and the mistake appears, she (and the admins) get one email with her name, employee ID, the mistake and what to do. It is sent once. If it is fixed before sending, nothing is sent. Failed sends are retried and listed under **Sent emails**. Only mistakes from the day you switch alerts on are sent.

## Device (IoT)
Pulling the same logs twice creates no duplicates. A second touch of the same kind within 2 minutes is ignored. Deleting or clearing data on the physical terminal stays disabled for safety.
