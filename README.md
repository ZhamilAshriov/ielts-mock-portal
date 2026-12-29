# High Score mock test portal

A website for IELTS mock tests. No building or installing: the files run as they are.

| Page | Who uses it |
| --- | --- |
| `index.html` | Everybody logs in here with full name and password |
| `hub.html` | Students: planned tests and published results |
| `exam.html` | Students: Listening, Reading, Writing |
| `teacher.html` | Teachers: cabinets, timers, extra time, bans, recordings, marking |
| `admin.html` | Zhamil only: students, teachers, exams, variants |

On the marking page, likely spelling and grammar mistakes in essays are underlined. The checker is [Harper](https://github.com/automattic/harper) 3.2.0 (Apache 2.0 license, in `vendor/harper`). It runs in the teacher's browser and sends the essay nowhere.

## First setup

**1. Create a Firebase project** at https://console.firebase.google.com. Use a new project, so the old website keeps working. The free plan is enough to start.

- **Authentication**: get started, then turn on **Email/Password**.
- **Firestore Database**: create a database in **production mode**.

**2. Connect the site.** In Project settings, under Your apps, add a **Web** app. Copy `apiKey`, `authDomain`, `projectId` and `appId` into `js/config.js`. These four values are not secret.

**3. Publish the rules.** Open Firestore Database, then **Rules**. Replace everything there with the content of `firestore.rules` and press **Publish**. Without this step nobody can log in. The rules are what protect the questions, answer keys and results.

**4. Make yourself the admin.**

1. In Authentication, under Users, add a user with your email and a strong password. Copy its **User UID**.
2. In Firestore, under Data, start a collection called `users`. Use the UID as the Document ID and add three fields:

   | Field | Type | Value |
   | --- | --- | --- |
   | role | string | admin |
   | name | string | Zhamil |
   | active | boolean (not string) | true |

   Type them without quotes or other marks. The collection name must be users, all small letters.

**5. Put the site online.** Upload the files to GitHub and turn on Pages for the repository, or use Firebase Hosting.

**6. Log in** with your email and password. In Admin add variants, then students and teachers, then an exam.

> Never upload real variant files to a public GitHub repository: they contain the answers. Add them on the Admin page only. Files in `media` are public to anyone who knows the address.

## Exam day

1. On the Control page, press **Open for students** and tell them the exam password shown there.
2. Students log in, press **Enter**, type the password, and choose the cabinet and variants. In headphone cabinets they check the sound.
3. Each teacher chooses **My cabinet** at the top of the Control page. The other cabinets stay locked until **Unlock** is pressed. Press **Begin** for the section the cabinet starts with. The whole cabinet starts together. In speaker cabinets the recording plays on the computer where Begin was pressed.
4. When time is up, begin the next section. The buttons wait about 10 seconds so all answers arrive.
5. After all sections press **Finish exam**, then mark and publish the results.

## Variant files

One `.json` file per variant. See `samples` for complete examples.

- `section`, `title`, `durationMin`, `parts`, `key`. Listening also needs `audio`, for example `media/january.mp3`. Set its `durationMin` to the length of the recording plus checking time.
- A Reading part has `title`, `passage` and `groups`. A Writing part has `title`, `text` and, if needed, `image`.
- In texts, `**word**` is bold, `# ` starts a heading, `- ` a bullet, and `[[14]]` is the gap for question 14.
- Group types: `gap`, `tfng`, `ynng`, `single`, `multi`, `match`. Any group can have an `image`, such as a map.
- In `key`, a list means any of the answers is accepted: `"6": ["three", "3"]`.

## Limits

- A website cannot switch off a browser extension. It blocks pasting and automatic correction, covers the exam when the text is changed, refuses Yandex Browser and warns the teacher. Teachers should still watch the screens.
- Firebase limits how many accounts can be created per hour from one place. Add large groups before exam day.
- Exams older than 12 months are listed on the Admin page with one button to delete them. They are not deleted by themselves yet.

## Practice exams

Variants whose title starts with "Practice" are kept apart from real ones. In **Admin → Exams**, tick **Practice exam** to use only them. The portal refuses an exam that mixes practice and real variants.
