# Jupygrader Cloud

AI-assisted grading for Jupyter notebooks and other student work, running entirely on Cloudflare.

Teachers set up an assignment with instructions, a rubric and an optional answer key, drop in the students' files (or a `.zip`), and AI grades each file in the background. Graders review the results next to the notebook, change any score, and send each student a private link. Feedback can be downloaded as the original notebook with the comments inserted as cells.

## Features

- **Courses and roles.** Per-course Teacher and Grader roles, site-wide Admins. Instructors request an account, confirm their email address through a link, and an admin approves it. Graders and TAs join through email invitations. The first account on a new site becomes the admin. Admins can deactivate an account (it can't sign in, and keeps its course roles) or delete it. Teachers and admins can reset a course, deleting its assignments, files and grades while keeping the course and its people. The courses page shows each course's dates and week of term, its people, and how many files are graded, in progress or waiting for review.
- **Assignments.** Instructions as text or a document (PDF, DOCX, Markdown, text). Rubrics can be skipped (the AI splits the points from the instructions), pasted or uploaded and itemized by the AI, or built by hand. Answer keys are sent to the AI but never shown to students. Grading style (from Completion, which gives full points for every part a student attempted, to Strict), feedback tone and length, notes for the AI, and how many notebook plots and interactive outputs the AI sees (the site's default or the assignment's own).
- **Uploads.** Drag and drop anywhere on the page, or a `.zip` (unpacked in the browser). Exact duplicates are detected by SHA-256 before upload. Near-identical submissions (MinHash over the code) are both flagged for review, whichever came first, with a side-by-side comparison that marks the lines two files share. An assignment can have a starter file, the template students began from, whose code is left out of the comparison so work that only shares the starter isn't flagged.
- **Background grading.** Files wait in the database and are graded a few at a time, oldest first, so the page can be closed. Cloudflare Queues wakes the graders, and each one wakes the next when it finishes. Rate limits and transient errors are retried. Admins set how many files are graded at once.
- **Review.** Each file's feedback opens in a new tab, as a split view with the notebook on the left (with its feedback, as nbconvert HTML when available) and the scores on the right. Low-confidence grades and close matches are flagged. Edit any rubric line (the AI's score stays visible and every change is in the history), override the total, mark files reviewed. Keyboard shortcuts: <kbd>J</kbd>/<kbd>K</kbd> next and previous, <kbd>R</kbd> reviewed, <kbd>E</kbd> edit total.
- **Feedback into the notebook.** Downloads insert a summary cell at the top and a `> **Feedback:**` Markdown cell after each commented cell, keeping every original cell, output and piece of metadata. Feedback cells are tagged (`jupygrader-feedback`), so grading a notebook that already has feedback replaces it instead of stacking it. Code files get feedback as comments in the file's own comment syntax; Markdown and text files get it after each paragraph. HTML, plain-text and JSON exports are available too, for one file or a `.zip` of many, plus a grades CSV.
- **Student links.** A private page per file with the score, rubric, and the work with its feedback (the same nbconvert HTML as the feedback page, for notebooks). Links can be turned off or replaced, and the link for a file that's flagged for review opens once someone has marked it reviewed. Students don't need accounts.
- **Canvas.** Link a course to its Canvas course, and each assignment to a Canvas assignment, or create an assignment from one (title, points and instructions). Import the files students submitted, including new attempts and `.zip` files, then post grades back, each with an optional comment (score, summary and rubric) and the file with feedback attached. Scores are scaled to the Canvas assignment's points. Each person connects their own Canvas account with an access token, so Canvas's permissions apply. See [Canvas](#canvas).
- **Admin.** Overview of what needs attention, users and roles, invitations, an activity log, and site settings (AI connection with an encrypted API key, plots and interactive outputs sent to the AI, concurrency, data retention).
- **Public home page.** `/` introduces Jupygrader to instructors, graders and students and links to sign-in and account requests. The signed-in app lives under `/app`; old `/courses`, `/admin`, `/account`, `/help` and `/submissions` links redirect there. Student links (`/r/...`) and invitations (`/invite/...`) keep their addresses.
- **Works on phones.** The sidebar becomes a slide-in menu, tables become cards, and the feedback page switches between Feedback and File tabs.

## Stack

| Part | Choice |
| --- | --- |
| Framework | [vinext](https://github.com/cloudflare/vinext) (Next.js App Router on Vite) on Cloudflare Workers |
| UI | React 19, [Base UI](https://base-ui.com) components, plain CSS (no Tailwind) |
| Auth | [better-auth](https://better-auth.com) with D1: email and password, magic links, password reset |
| Data | Cloudflare D1 (SQLite) |
| Files | Cloudflare R2: submissions, instruction and rubric documents, answer keys |
| Jobs | Cloudflare Queues for grading, Cron Triggers for recovery and retention |
| AI | An AI API called with structured outputs (a JSON schema), so every reply can be validated |
| Email | [Cloudflare Email Service](https://developers.cloudflare.com/email-service/), optional |
| Notebook HTML | [nbconvert](https://nbconvert.readthedocs.io) in a [Cloudflare Container](https://developers.cloudflare.com/containers/), optional |

```
Browser ──> Worker (worker/index.ts)
              ├─ fetch:     vinext pages, server components and /api routes
              │               ├─ D1  (users, courses, assignments, submissions, activity, usage)
              │               ├─ R2  (files)
              │               ├─ Queue producer (one message per file to grade)
              │               └─ Durable Object + Container (nbconvert, for notebook HTML downloads)
              ├─ queue:     grading consumer ──> AI API
              └─ scheduled: every minute, requeue interrupted jobs (or grade directly
                            when no queue is bound); daily, delete files past retention
```

## Local development

Requirements: Node 22+.

```bash
npm install
cp .dev.vars.example .dev.vars          # set BETTER_AUTH_SECRET to a long random string
npm run db:migrate:local                # creates the local D1 database
npm run dev                             # http://localhost:5173
```

Open the site: the public home page links to sign-in. On a new site, choose **Set up Jupygrader** to create the first account, which becomes the administrator. Then open **Admin > Settings**, fill in the AI connection (API address and key), and click **Test saved settings**.

Local D1, R2 and the queue are simulated by Miniflare and stored in `.wrangler/state`. Cron handlers can be triggered with:

```bash
curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=*+*+*+*+*"     # recovery tick
curl "http://localhost:5173/cdn-cgi/handler/scheduled?cron=17+3+*+*+*"    # retention sweep
```

With `APP_URL` on localhost, emails (invitations, sign-in links, password resets) are printed to the terminal instead of being sent. Invite links can also be copied from the course member list or **Admin > Invitations**.

## Deploying to Cloudflare

You need a Cloudflare account. If Queues aren't available on your plan, see [without a queue](#without-a-queue).

1. Sign in and create the resources:

   ```bash
   npx wrangler login
   npx wrangler d1 create jupygrader
   npx wrangler r2 bucket create jupygrader-files
   npx wrangler queues create jupygrader-grading
   ```

2. In `wrangler.jsonc`, paste the `database_id` printed by `d1 create`, and set `vars.APP_URL` to the URL the app will be served from (for example `https://grader.example.edu` or `https://jupygrader-cloud.<you>.workers.dev`). It's used for links in emails.

3. Set the secrets:

   ```bash
   npx wrangler secret put BETTER_AUTH_SECRET   # required: a long random string, e.g. openssl rand -base64 32
   npx wrangler secret put AI_API_KEY           # optional: a default key; admins can also set one in Settings
   ```

4. Create the tables and deploy:

   ```bash
   npm run db:migrate:remote
   npm run deploy        # builds with Vite, then deploys with Wrangler
   ```

5. Open the app, create the first (admin) account, and configure AI grading in **Admin > Settings**.

To send email, [onboard the domain in `APP_URL`](https://developers.cloudflare.com/email-service/configuration/domains/) under **Compute > Email Service > Email Sending** in the dashboard (it has to use Cloudflare DNS). Emails come from `noreply@` that domain. To send from another address, add `"EMAIL_FROM": "Jupygrader <grader@example.edu>"` to `vars` in `wrangler.jsonc`, on an onboarded domain. Sending needs the Workers Paid plan, which includes 3,000 emails a month, then $0.35 per 1,000. Without an onboarded domain, sends fail and are logged as `E_SENDER_DOMAIN_NOT_AVAILABLE`; with a `workers.dev` `APP_URL` and no `EMAIL_FROM`, emails are written to the Worker logs.

When you update a deployment, run `npm run db:migrate:remote` before `npm run deploy` if there are new files in `migrations/`.

To serve the app on your own domain, add a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) to the Worker and update `APP_URL`.

### Pull request previews

With Workers Builds connected to the repository and **Builds for Preview branches** turned on (Settings > Builds > Previews Base, Preview command `npx wrangler preview`), every push to a branch other than `main` deploys a [Worker Preview](https://developers.cloudflare.com/workers/previews/) and posts its URL on the pull request.

On a new pull request, Cloudflare's comment can arrive 15 minutes or more after the pull request opens, because the branch was pushed before the pull request existed. The **Preview URL** workflow (`.github/workflows/preview-url.yml`) comments the URL as soon as the Preview is deployed, and deletes its comment when Cloudflare's arrives. It needs two repository secrets: `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_PREVIEWS_API_TOKEN`, an account API token with the **Workers Scripts Read** permission. Its clean-up job only runs once the workflow is on `main`.

Previews use the staging resources in the `previews` block of `wrangler.jsonc` (the `jupygrader-preview` D1 database and the `jupygrader-preview-files` R2 bucket), never production data. To set up your own:

1. Create the staging database and bucket, and put their names and the database ID in the `previews` block and in `wrangler.preview-migrations.jsonc`:

   ```bash
   npx wrangler d1 create jupygrader-preview
   npx wrangler r2 bucket create jupygrader-preview-files
   ```

2. Apply the migrations to the staging database, and again whenever there are new files in `migrations/`:

   ```bash
   npm run db:migrate:preview
   ```

3. Under Settings > Builds > Previews Base in the dashboard, add a `BETTER_AUTH_SECRET` secret for previews (any long random string, different from production).

What differs in a preview:
- Uploaded files are not graded. Queue consumers and Cron Triggers only run in production.
- `APP_URL` is not set, so links in emails use the preview's own address.
- Emails are written to the Worker logs, not sent. To send them, add the `send_email` binding and an `EMAIL_FROM` var to the `previews` block.
- Notebook HTML uses the built-in renderer, because the nbconvert container is not bound.
- All previews share the staging database. On a new staging database, open any preview and create the first account; it becomes the administrator for every preview.

### Without a queue

The queue is optional. Remove the `queues` block from `wrangler.jsonc` and the every-minute Cron Trigger grades waiting files instead, up to the "Files graded at once" setting per minute. Grading is slower to start but nothing else changes.

### nbconvert container

Graded notebooks are rendered as HTML by Jupyter's own nbconvert (the JupyterLab template) running in a [Cloudflare Container](https://developers.cloudflare.com/containers/). When a notebook finishes grading, the graded notebook, with its feedback cells, is sent to the container and the HTML is stored in R2 next to the file. The feedback page and students' links show it, and "Notebook as HTML" downloads, for graders and through student links, use it without waiting for the container. A stored copy is used only while the grade, feedback, assignment title and points it was made from are unchanged; otherwise it's made again in the background when the feedback page opens, or when it's downloaded. Markdown and outputs are sanitized: scripts, frames, event handlers and `javascript:` links from student work are removed, and both pages show the HTML in a frame that runs no scripts. If the container can't be reached, downloads use the built-in HTML and the pages show their own rendering instead. Bulk `.zip` downloads always use the built-in HTML: nbconvert's is about 300 KB per file, mostly styles, and a `.zip` of hundreds of them wouldn't fit in a Worker's memory.

- **Plan:** Containers need the [Workers Paid plan](https://developers.cloudflare.com/workers/platform/pricing/) ($5 per month).
- **Scheduling policy:** the container uses the [`durable_object` scheduling policy](https://developers.cloudflare.com/containers/configuration/scheduling-policy/) (accounts can be limited to it), so `worker/nbconvert.ts` chooses the image and the instance size when it starts the container.
- **Deploying:** the image is built ahead of time and pushed to your account's Cloudflare registry, and `wrangler.jsonc` pins it by digest (`registry.cloudflare.com/<account-id>/jupygrader-nbconvert@sha256:<digest>`). Deploys, including [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/), only reference it, so they don't need Docker. To deploy without the container, remove the `containers` block from `wrangler.jsonc`.
- **Changing the image:** edit `containers/nbconvert`, choose a new tag (for example `7.17.2-3`), and push the image under that tag before you merge, in one of two ways:
  - From a machine with Docker, after `npx wrangler login`: `npx wrangler containers build containers/nbconvert -t jupygrader-nbconvert:<tag> -p`, then `docker image inspect registry.cloudflare.com/<account-id>/jupygrader-nbconvert:<tag> --format '{{json .RepoDigests}}'` and use the entry that starts with `registry.cloudflare.com/`.
  - From GitHub: run the **nbconvert image** workflow (**Actions** tab, **Run workflow**) with the tag. Its summary shows the digest-pinned reference. It needs two repository secrets: `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN` with the Workers Containers Edit permission.

  Then put the new reference in `wrangler.jsonc` and merge. If the image isn't pushed first, the deploy's container step fails.
- **Local development:** `npm run dev` doesn't start the container (`dev.enable_containers` is `false`), so downloads use the built-in HTML and the feedback page its own rendering. To run nbconvert locally, set it to `true` and replace the image's `"image"` with `"dockerfile": "./containers/nbconvert/Dockerfile"`; this needs Docker, and WSL on Windows.
- **Size:** the container runs as a `standard-1` instance (1/2 vCPU, 4 GiB memory, 8 GB disk). It starts on the first conversion and stops after 5 idle minutes. Measured at that size, starting takes about 4 seconds (plus a few seconds for Cloudflare to start the VM), the first conversion about 1.5 seconds and later ones under half a second. The smaller `lite` size (1/16 vCPU) takes about 45 seconds for the first download, and the `basic` size isn't available with this policy.
- **Cost:** memory and disk are billed while the container runs and CPU only while it works. It runs while notebooks are being graded, and for 5 idle minutes after the last one, so a grading batch counts as one session. A session (a start, some conversions, then 5 idle minutes) uses about 0.35 GiB-hours of memory and 0.7 GB-hours of disk. The Workers Paid plan includes 25 GiB-hours and 200 GB-hours a month, so about 70 sessions a month cost nothing extra. Each further session costs about $0.003: 1,000 sessions a month is about $3, and a container that never went idle would be about $27 a month.

### Configuration

| Name | Kind | Purpose |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | secret, required | Signs sessions and encrypts the AI API key and Canvas access tokens stored in D1. Changing it signs everyone out and makes the stored API key and tokens unreadable (enter the key again in Settings; everyone reconnects Canvas). |
| `APP_URL` | var | Public URL of the app. |
| `EMAIL` | `send_email` binding | Sends email with Cloudflare Email Service. Without it, emails are written to the Worker logs. |
| `EMAIL_FROM` | var, optional | Sender, such as `Jupygrader <grader@example.edu>`, on a domain onboarded in Email Service. Defaults to `noreply@` the `APP_URL` domain. |
| `AI_BASE_URL`, `AI_API_KEY` | optional | Defaults for the AI connection. Values saved in Admin > Settings take precedence. |

Everything else (registration, allowed email domains, concurrency, retention, reasoning effort, sending plots and interactive outputs to the AI, the Canvas address) is set by an admin in the app.

### Accounts and security

- **Email addresses are confirmed.** A new account request, and a change of address on the Account page, each send a link to the address, and nothing changes until it's opened. Admins see whether a request's address was confirmed, and are asked before approving one that wasn't. Only someone with a confirmed address is added to a course straight away when invited; anyone else gets the invitation by email. When email isn't set up the links are written to the Worker logs like every other email, and requests show as unconfirmed.
- **Rate limits** are counted in D1 (`rate_limit` table, `lib/server/rate-limit.ts`), so they hold across Worker instances: sign-in and the other auth routes through better-auth, plus account requests (5 an hour per address) and confirmation links. The client's address comes from `CF-Connecting-IP`.
- **Security headers** are added to every response in `worker/index.ts` (`lib/server/security-headers.ts`): a content security policy, `X-Content-Type-Options`, `X-Frame-Options`, HSTS, and a referrer policy that sends nothing from pages whose address holds a secret, such as student links. The only script allowed from another site is Cloudflare Web Analytics, which Cloudflare adds to pages when it's turned on for the domain. It records page addresses without what follows the `?`, so it's blocked on the pages whose address holds a secret.
- **Changing an account's email** takes the current password as well as the link sent to the new address.
- **Deleted data doesn't linger.** Deleting an assignment or resetting a course deletes its uploaded instructions, rubric, starter file and answer keys, unless a copy of the assignment still uses them. A nightly job removes documents uploaded on forms that were never saved, and trims the activity log to the retention period (it names files and people, so it's kept no longer than the files).
- **The AI API key** is only sent to the site it was saved for. Changing the API address to another site needs the key entered again, so the saved key can't be read by pointing the address elsewhere. Plain `http://` addresses are only accepted for `localhost`.

### Canvas

1. An admin enters the school's Canvas address (for example `https://canvas.university.edu`) in **Admin > Settings > Canvas**. Leaving it blank turns Canvas off.
2. Each teacher or grader connects their own Canvas account on the **Account** page with a personal access token, made in Canvas under **Account > Settings > New access token**. Jupygrader stores it encrypted and acts as that person, so it only sees the courses they teach or assist in. No Canvas developer key or admin approval is needed.
3. A teacher links the course to its Canvas course in **Course settings**, then links each assignment from the assignment's **Canvas** menu, or chooses a Canvas assignment when creating one.
4. From the assignment's **Canvas** menu, **Import submissions** copies each student's latest files in and queues them for grading. Files are named the way Canvas's own bulk download names them (`lastfirst_userid_file.ipynb`) and keep the student's name, which is shown to staff and included in exports. Canvas is the only place a name comes from: for files uploaded any other way, Jupygrader doesn't ask for one or guess it from the file name. Running it again imports only new attempts.
5. **Post grades** sends each student's grade, scaled to the Canvas assignment's points, optionally with a comment and the file with feedback attached. Only a student's latest attempt can be posted, and only when it has one graded file. Students see grades when Canvas releases them for that assignment.

Imports and posting run a few students per request, driven by the page, so large classes stay within Worker limits. The code is in `lib/server/canvas.ts` (API client and tokens) and `lib/server/canvas-sync.ts` (import and posting).

## How grading works

1. Each uploaded file is stored in R2, fingerprinted (SHA-256 for exact duplicates, MinHash for close matches, without the assignment's starter code) and queued.
2. A queue message is a wake-up, not a job. Its consumer claims the file that has waited longest, in one statement that also checks the concurrency limit (so a file is never graded twice and the limit holds), and wakes the next consumer when it finishes. The every-minute cron wakes consumers too whenever files wait while slots are free, so a lost message only costs a minute. The consumer builds the prompt: instructions, rubric, answer key (marked confidential), notes, and the file rendered with markers. Notebook cells are `[C1]`, `[C2]`…; code files are numbered lines (`L12-18`); documents are paragraphs (`[P3]`). Notebook plots and interactive outputs (widgets, Plotly, Bokeh, Vega) are replaced with a short note by default; admins can send all, some or none of the plots as images, and the text form of interactive outputs, for the whole site or per assignment. The file name is not sent. Everything before the file is the same for each file of an assignment, so it can be cached across a batch.
3. The AI returns JSON matching a schema: a score, comment and cited markers for each rubric item, inline comments, a summary, and a confidence signal. The reply is validated: scores are clamped to each item's maximum in half points, unknown markers are dropped, and the total is scaled to the assignment's points.
4. Each grade stores the settings it was graded with, such as the rubric version and grading style, so changing the setup marks older grades as "graded with earlier settings" until they're regraded.

The notebook logic lives in `lib/shared/notebook.ts` and `lib/shared/document.ts`; the prompt and validation in `lib/server/grading.ts`.

## Project layout

```
app/                    routes (App Router)
  (auth)/               sign in, register, password reset, invitations
  app/(shell)/          signed-in screens: courses, assignments, admin, account, help
  r/[token]/            public student feedback page
  api/                  JSON routes used by the UI
components/             UI (Base UI wrappers in components/ui)
lib/shared/             code shared by browser and Worker: rubric, notebook, exports
lib/server/             Worker-only code: auth, access control, grading, storage
migrations/             D1 schema
worker/index.ts         Worker entry: fetch (vinext), queue and scheduled handlers
worker/nbconvert.ts     Durable Object that runs the nbconvert container
containers/nbconvert/   nbconvert container: Dockerfile and HTTP server
test/                   unit tests (Vitest); test/helpers runs routes against an in-memory D1 and R2
```

## Tests and checks

`npm test` runs the unit tests. Most cover pure modules. `test/access.test.ts` and `test/pipeline.test.ts` run the real route handlers and server modules against an in-memory database (Node's built-in SQLite with the migrations applied) and file store, with only the session and the AI API stood in for: who can reach which route, the grading flow, the clean-up jobs and the similarity checks. The **CI** workflow (`.github/workflows/ci.yml`) runs lint, the type-check and the tests on every pull request.

## Scripts

| Command | |
| --- | --- |
| `npm run dev` | Dev server with local D1, R2 and queue |
| `npm run build` | Production build into `dist/` |
| `npm start` | Run the production build locally with Wrangler |
| `npm run deploy` | Build and deploy to Cloudflare |
| `npm run db:migrate:local` / `db:migrate:remote` | Apply D1 migrations |
| `npm run db:migrate:preview` | Apply D1 migrations to the staging database used by pull request previews |
| `npm test` | Unit tests |
| `npm run lint` | ESLint, with the React hooks rules |
| `npm run typecheck` | Generate binding types and type-check |

## Generated images

The bird illustrations in `public/home` and the mascot poses in `public/mascot` were generated with OpenAI's GPT Image 2.5 at `quality: "low"` on a transparent background, some from reference drawings through the image edit endpoint, and saved as WebP. They stay as they are and do not need regenerating.

Any new pose or illustration is generated with GPT Image 2.6 (`gpt-image-2.6-sunburst` or `gpt-image-2.6-flare`, one release at one price) at `quality: "low"` with `background: "transparent"`, on the generations or the edit endpoint, and saved the same way. Three things to know about 2.6:

- OpenAI's Batch API does not accept either 2.6 model (it answers `model_not_found`), so send each request synchronously.
- At `low` it is 664 image output tokens at 1536x1024 or 1024x1536 and 824 at 1024x1024, about $0.02-0.025 an image at $30 per 1M (2.5 used 158 and 196). An edit also pays for the reference as image input.
- A subject comes back at alpha 254, not 255, so count 250 and above as opaque when checking a cut-out.

2.6 can also return an animated GIF (`output_format: "gif"`, with `frame_count` and `frame_duration_ms`). Every bird on the home page moves this way: `public/home/animated` holds a looping animated WebP for each one, shown through `components/home/AnimatedArt.tsx`, and visitors who prefer reduced motion see the still instead. Each was made by sending its still (from `public/mascot` or `public/home`) to the edit endpoint with a short description of the motion, using `gpt-image-2.6-sunburst`, `quality: "low"`, `background: "transparent"`, `frame_count: 8` and `complexity: "low"`. The frame `size` matched the still's aspect ratio in multiples of 16: `512x512` for the mascot poses, up to `960x640` for `celebrate`. Then:

- A GIF's transparency is all or nothing, so the frames were scaled down (premultiplied, which softens the edges) to about 1.5 times the largest size the bird is shown at, at the still's exact aspect ratio, and saved as WebP at quality 80.
- Calm loops (blinks, nods) hold their first frame, which matches the still, for 0.6 to 1.4 seconds before playing the rest; continuous motion (flapping, confetti, falling paper) plays evenly at 110 to 120 ms a frame.
- A 512x512 GIF of 8 frames was 555 image output tokens, and `960x640` was 1,395. With the reference image as input, each cost $0.02 to $0.06, and the twelve about $0.32. The WebPs come to about 1.4 MB, and all but the hero's two load lazily.

## Not included yet

The design prototype also covers an admin "view as" mode, which isn't implemented here.
