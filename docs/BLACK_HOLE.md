# Research journal · What happens to someone falling into a black hole?

[한국어](ko/BLACK_HOLE.md) · [Research milestones](../MILESTONES.md) · [Verification ledger](IMPLEMENTATION_STATUS.md)

**[Open the Korean research report and simulation](../examples/black-hole/black-hole.html)** in a browser with JavaScript enabled. Choose either mass preset or enter a mass and a starting radius, then press 계산. The 14-row examples sample proper time, radius, differential acceleration and frequency ratio on an idealized trajectory. The display is a numerical table. It does not render an observer's view or simulate a human body.

For a moving view, open the separate [Godot 4.8 project](../examples/black-hole/godot/project.godot) and see the [author's Korean instructions](../examples/black-hole/godot/README.md). The baseline frames show the [original figure](screenshots/black-hole-luna.png), [falling view inside the horizon](screenshots/black-hole-inside.png), [partway through the surface change](screenshots/black-hole-tide.png) and [last local sample](screenshots/black-hole-gel.png).

Here is the [Windows Vulkan playback](screenshots/black-hole-plunge.png) from request 15. In view **4**, pause with **Space** and compare **I** and **K** at a fixed time. The [partial separation](screenshots/black-hole-breakup.png) and [late stream](screenshots/black-hole-stream.png) are stylized reconstructions. View **2** uses a separate calculation of the [sky in radial free fall](screenshots/black-hole-sky.png).

| Internal schematic | Skeleton only |
| --- | --- |
| ![Hypothetical organs and skeleton](screenshots/black-hole-organs.png) | ![Isolated skeleton](screenshots/black-hole-bones.png) |

| **5** · crossing in four dimensions | **5** · inside, D = 11 with the light off |
| --- | --- |
| ![D=4](screenshots/black-hole-horizon.png) | ![D=11](screenshots/black-hole-d11.png) |
| **6** · [A reply between falling objects](screenshots/black-hole-reply.png) | **6** · [A separate expansion hypothesis](screenshots/black-hole-outward.png) |

## What this trial measures

Can an agent team carry a question from intake through evidence checks to something another person can read and test? The owner asked for current scientific understanding, connections between disciplines and clear distinctions between observations, theory, conjecture and limits. A new discovery was optional. The later request added a simulation. The related ChatGPT proposals informed the evaluation. The operator withheld the proposals, grading criteria and other project trees. A later visual follow-up supplied an anonymized modeling note and one local character attachment.

This is a single assisted case. It cannot establish that a model, larger team, Explorer, feedback policy or memory intervention improves performance. The follow-up's formal BH-01 comparison has not run.

## Run conditions

The base was `a07f319` with local changes. Conversation received the original Korean request in an empty restricted project through the supervised backend. Conversation and Reporter used Claude Sonnet 5.6, Coordinator used GPT-6.3 Astra, and the observed Executor and Reviewer sessions used GPT-6.2 Sol. The first plan and work division were left to Agent Idea. No intervention from Explorer was supplied. Reviewers had separate sessions but shared a model family and search service with authors.

OpenAI hosted search and optional calculation were authorized. The restricted sessions had no local shell, direct network grant or media generation tools. The native follow-up used a separate checklist item within the same project. The operator tested disposable copies outside the session. The limit of 20 applied to study requests, not individual model calls. Counts below come from the live sessions. Cached input is a subset of input. A zero WORK ledger with nonzero session totals cannot establish free execution. Provider cost, complete retrieval logs and active human time are unavailable.

## What changed

1. **Original request.** The coordinator chose offline work despite available search. Two assignments produced four documents. Initial review found incompatible reference cases and missing Korean coverage. A second pass addressed these discrepancies. Independent source inspection was still missing, both milestones were blocked with PARTIAL, and the synthesis remained planned. The first trial stopped after 365 seconds with no search calls. An early read of the missing notes directory failed. Individual reads succeeded.
2. **Source review.** A human correction explicitly requested public source checks and a Korean report. The product now distinguished sandbox networking from hosted grants and offered research synthesis. Authors read the new guidance. They made 31 successful searches and the reviewer made eight. The first review was PARTIAL. Authors saved two evidence chapters and two corrections. An executor recorded its handoff and checkpoint before a later stream timeout. The other executor had no completed action visible for over 12 minutes. The operator requested a stop. A second handoff was recorded near the stop and its late checkpoint was refused as STALE_ASSIGNMENT. The last recorded status was EXEC with an earlier PARTIAL. The 1,631-second run had no final review. The stop does not prove that no work was in flight.

3. **Integrated report and experiment.** After resumption the controller marked the exhausted second-generation assignments BLOCKED. The operator requested a single, self-contained Korean HTML file, an interactive simulation and a research log. Agent Idea selected radial free fall. Coordinator and Executor both read the research-synthesis and related-concepts pairs. The author saved a first version before the new search. The reviewer reproduced two benchmark cases but rejected a paragraph that gave the maximum length ratio as 0.0015. The author changed the paragraph and the log. The JavaScript was unchanged. The next review accepted the correction, but reported PARTIAL because the headless trial lacked the desktop browser host and the reviewer could not check historical source order. The milestone was BLOCKED at the two-attempt limit. The 689-second run used four hosted searches and four hosted calculations.

4. **Read-only recheck.** The operator forwarded the independent measurements and restored the desktop browser handler for the unchanged file. The executor and reviewer ran the real Electron window verifier in Xvfb. Both mass presets and the horizon row worked. The reviewer retained PARTIAL because the previous address order could only be checked by the operator. Two handoffs were saved. After the second checkpoint a project stop was acknowledged but the model call was still pending. The operator terminated the dedicated harness after 529 seconds of observation. No final verdict was inferred from that stop.

5. **Native simulation.** The owner added Godot 4.8, Vulkan, two perspectives and a wheel gesture. In 587 seconds, Agent Idea built a native project and used five hosted calculations. The reviewer confirmed the two historical source positions in the HTML without reopening its verdict. Native review remained PARTIAL. The first GPU run exposed a weakness in the checks. Forward and inverse functions could agree with one another even with the wrong arrival integral.

6. **Independent timing check.** The operator supplied a counterexample and a general modeling note. Agent Idea corrected the integral and implemented a suited figure. The reviewer found a stale layer when paused and issues with camera framing. The author revised both. After 547 seconds the internal verdict remained PARTIAL pending native execution. In a separate Windows run, both supplied regression scripts passed. The operator also checked the two wheel directions, playback, the local layers, the horizon and the endpoint in an 800 × 500 Vulkan window.

7. **Local model handoff.** The operator supplied a Godot-compatible copy of Luna from Miner via the supervised Conversation attachment interface. The Executor imported it with `attachments.import_model`. The reviewer independently flagged a gap invisible at normal scale. Agent Idea labeled a magnification in the detail view, kept the calculated spacing separate and corrected a formatting error. The 819-second run ended PARTIAL with three hosted calculations. The external importer logged a parse error at `luna.gd:109` despite exit code zero. The final numerical script passed, but the scene was still unusable.

8. **Fictional subject and native debugging.** The operator relayed the parse error, the display precision problem and the measured orientation of Luna's rig. The owner supplied the fictional premise. The coordinator read the revised playtest skill and Vulkan example. The reviewer also read them. The 856-second run ended PARTIAL. An external import succeeded. The face was visible in the intended direction and the model checks passed. The supplied detail test failed on the intermediate gel state. In the window, Luna changed appearance immediately after release. The upper panel and inset also overlapped by eight pixels at 1152 × 720.

9. **Reproduction and correction.** The operator sent measurements from the engine, a suggested normalization and the panel overlap. In 593 seconds Agent Idea updated `luna.gd`, `descent.gd` and `verify_detail.gd`. The orbital calculation, material solver, mesh and research report were unchanged. The reviewer verified the wiring and retained PARTIAL. The milestone was BLOCKED after two attempts because this session lacked Windows execution and independent file comparisons. The first external checks below apply to this nine-request baseline and leave that record unchanged.

10. **Mechanics and function.** In 794 seconds the team linked the detail panel to the measured strain of the model and compared loss of a critical pathway with independent local maintenance. The reviewer retained PARTIAL. An import during editing encountered unfinished test helpers. Both final project tests, the independent solver and 22 captures per window passed later. At the default horizon the surrogate stretched by 18.137% along the radius and contracted by 7.996% across it. The subsequent release at about 144.715 μs of proper time is a mechanical event. The owner asked to see the process in the main scene.

11. **Following Luna.** In 555 seconds the team added a third camera, a material network and a magnified pair experiment. The first attempt ran the receiver branch after the tracking branch. Luna disappeared near the horizon. The second attempt fixed the branches and seeking. Both native tests and the external numerical and window assertions passed. Internal review remained PARTIAL. Looking at the 34 frames per size revealed a separate failure. At the last sample the two functional assumptions produced no distinguishable change on the subject. The owner requested a three-dimensional spatial simulation and permitted exaggerated deformation.

12. **A spatial test.** The team read both new skills and methods. The Coordinator also read both worked cases. The tracking camera showed the separated material more clearly. At 800 × 500 the two late comparisons rose from 1 and 0 pixels to 668 and 368. The new radial camera consumed a table of null rays. Two project tests would not load because their `Sky` alias shadowed an engine class. The external numerical and graphics scripts ran separately. After more than six minutes without a new event following a request for review, the operator used project Stop and preserved the files for the owner's revised direction. The run ended after 703 seconds without a verdict.

13. **Rotating plunge.** The new default scene used 154 sites and 764 links. Review ended PARTIAL after 827 seconds. In the last candidate, the counts of remaining faces and isolated sites were 3,140 and 30 at 38% of playback, 19 and 152 at 55%, and 0 and 154 at 70%. External numerical and window checks passed, but the remnants appeared as a compact cluster to the right. The project's detail check failed the framing assertion three times and produced two errors from the unsupported `%.9g` format in Godot. The operator returned these observations and the question of intermediate shapes to the same team.

14. **Intermediate shapes and interior observations.** The 773-second request added 12 searches and ended PARTIAL. The [Korean study note](black-hole-research-r14.ko.md) covers materials, meeting a falling object, the interior sky, wormholes, white holes, transition hypotheses and a tidal sense. Its author distinguished returned summaries from inspection of full papers. Mode 4 kept the remaining skin during local narrowing and drew detached sites as a curved inward stream. The formatting and framing failures were resolved. The new detail checks failed 15 times on the first candidate and 24 on the last under the headless driver. Both candidates passed the same script in a Vulkan window.

15. **Organs and skeleton.** Internal review remained PARTIAL after 737 seconds. The [author's note](../examples/black-hole/godot/internal-ko.md) describes the loss of support in a hypothetical internal structure. The model test and independent numerical and window checks passed on Windows. The revised detail test tracked CPU transforms, but a misspelled rendering driver method prevented parsing. The operator returned the method name used in the external test with the next request.

16. **Opus 5.6 coordination and higher dimensions.** Only the project's Coordinator selection changed. Live tool events and increased session counters confirmed the new role. Opus assigned both tasks to GPT-6.2 Sol. The [literature supplement](../examples/black-hole/godot/dimensions-ko.md) was saved and one driver method name changed in the detail test. Both model and detail tests passed, including a separate windowed Vulkan detail run. The literature assignment reached handoff. The correction assignment showed no new event for over six minutes after reading the file. At 743 seconds the operator requested Stop. The project acknowledged the stop but still reported a running pipeline. After recording 800 seconds the operator ended only its dedicated client. There was no final verdict.

17. **An omission during recovery.** The native checklist advanced from generation 11 to 12. After 330 seconds its specification file still had the same digest. The Coordinator wrote a separate recovery plan for the previous one-line fix. Only that assignment moved from FAILED through RUNNING and VERIFYING to BLOCKED with a PARTIAL verdict. All 22 milestone IDs, targets, titles, descriptions and criteria were unchanged. The operator sent a focused request because none of those assignments covered the new experiment.

18. **From plan to two modules.** The Coordinator updated generation 13 and submitted a new milestone with ten criteria. The Executor read the visualization and modeling guidance and saved the [equations](../examples/black-hole/godot/research_physics.gd) and [scene controls](../examples/black-hole/godot/research_view.gd). The operator stopped the request after more than seven minutes without a new session event or file. The process ended at 612 seconds. The numerical test passed in a copy. The main scene had no reference to either new file at that point.

19. **Wiring and verification.** The operator asked for small changes to the existing scene. Opus assigned Sonnet 5.6. A first copy worked. During a subsequent button change a duplicate function appeared and was removed. In the second attempt the camera was centered between the panels. Source review confirmed the connections but returned PARTIAL twice. The milestone ended BLOCKED after 1,101 seconds. The Reporter saved an intermediate document, then reported reaching its tool limit before formal submission. The Agent Idea desktop verifier selected the HTML file. Its result cannot establish that the Godot window worked.

   The implementation wrote a [control guide](../examples/black-hole/godot/research-ko.md) over the earlier note. The operator recovered the [13,951-byte original](black-hole-research-r14.ko.md) from a snapshot and verified its SHA-256 against request 14. The live workspace was left as authored. A useful safeguard would flag overwriting a previous assignment's evidence before writing, offer a new filename and test that both documents remain retrievable.

20. **One [retrospective](../examples/black-hole/godot/review-ko.md).** The run used the WSL build with M4.64. Opus assigned an investigation to Sonnet 5.6. GPT-6.2 Sol reviewed it. Within that one milestone the author revised the same document after feedback. The preservation clause and the interpretation of the slider changed in the text. The second verdict was still PARTIAL. The Reviewer lacked a pinned comparison, direct access to the captured visuals and a reliable mapping from the retrieved sources to the audit's claims. The milestone remained BLOCKED. The request ended after 865 seconds. The Reporter submitted two intermediate PARTIAL reports for the same audit. Its final message still listed the external GPU checks as unverified within the project.

   The final audit said the author had not searched or run code. For the two attempts together the executor log included four successful searches and two hosted calculations. The Reviewer made two more searches. A tool result proves neither that a paper was read in full nor that a specific claim was verified. The operator observed automatic compaction, but the cause of the discrepancy is unknown. Let a future reviewer reconcile the evidence log with the author's scope statement before publication.

   The operator's [before and after manifest](evidence/black-hole-review.json) shows a single addition, `review-ko.md`. All 26 preceding Godot files and the nine other project files were unchanged. The 27-file ZIP passed a fresh extraction and byte comparison, a clean Godot import, both external numerical tests, the project research check and the 1152 × 720 Vulkan experiment test. These checks do not settle the literature and perception questions.

| Request | Cumulative input | Cached portion | Cumulative output | Hosted searches in this request |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1,266,153 | 852,262 | 44,779 | 0 |
| 2 | 2,810,825 | 2,063,290 | 90,157 | 39 |
| 3 | 4,374,465 | 3,117,769 | 131,212 | 4 |
| 4 | 5,219,636 | 3,763,019 | 143,887 | 0 |
| 5 | 6,761,926 | 4,850,640 | 182,560 | 0 |
| 6 | 8,380,115 | 6,013,336 | 225,271 | 0 |
| 7 | 10,216,320 | 7,313,460 | 269,584 | 0 |
| 8 | 12,157,285 | 8,765,523 | 301,547 | 0 |
| 9 | 13,877,357 | 9,959,949 | 328,368 | 0 |
| 10 | 15,785,772 | 11,244,334 | 365,537 | 0 |
| 11 | 17,710,838 | 12,550,371 | 406,869 | 0 |
| 12 | 18,328,782 | 12,965,177 | 427,016 | 0 |
| 13 | 20,094,443 | 14,038,792 | 468,071 | 0 |
| 14 | 21,932,162 | 15,042,170 | 508,327 | 12 |
| 15 | 23,466,743 | 15,804,902 | 541,269 | 0 |
| 16 | 24,513,047 | 16,365,339 | 567,575 | 9 |
| 17 | 25,646,051 | 16,693,388 | 580,074 | 0 |
| 18 | 25,995,918 | 16,767,876 | 597,495 | 0 |
| 19 | 28,278,229 | 17,255,562 | 685,110 | 0 |
| 20 | 30,330,656 | 17,824,138 | 748,015 | 6 |

The next builds addressed the receipt and stop gaps. The workflow now tests whether an analogy changes a decision. For instance, the report uses a collision test to motivate tracking regions of the body separately. It explains why a restraint load cannot establish a tidal injury threshold. That comparison proposes a measurement, with no claim that an experiment was performed.

From request 16 onward the table gives cumulative counters visible in each snapshot. The first comparison after reopening showed 380,458 fewer input tokens and 11,089 fewer output tokens across two executor sessions. Six earlier search receipts were also absent from the recovered event lists. The files and prior external observations survived. The 64 searches through request 16 are counted from observations across runs. The initial series ended at 20 authorized requests. Across that series, there were 70 successful hosted searches and 16 hosted calculations. The last two requests each added two calculations. A post-recovery event count cannot reconstruct billing or all prior calls.

## An independent check of the higher-dimensional supplement

Matching URL digests against the search receipts from the same request yielded 12 of 12 for the [original interior research note](black-hole-research-r14.ko.md) and 10 of 27 for the supplement. A DOI and its target can refer to the same paper under different addresses. A match only establishes that an address was returned. Neither result validates a claim.

The initial bibliography labeled 19 of its 21 entries as search summaries and two as requiring verification. The operator checked the records for the [extra-dimension proposal](https://arxiv.org/abs/hep-ph/9803315) and [traversability with a specific coupling](https://arxiv.org/abs/1608.05687). The publication dates of the [microstate geometry chapter](https://www.cambridge.org/core/books/abs/half-a-century-of-supergravity/microstate-geometries/854F88E1638B6EAF9CFEB0FD13DCBD1F) and [GW250114 study](https://journals.aps.org/prl/abstract/10.1103/6c61-fm1n) also checked out. These records do not establish a passage through an astrophysical black hole.

The [independent test](../tests/e2e/black-hole-dimensions.cjs) holds the horizon radius fixed in the [nonrotating vacuum solution](https://arxiv.org/abs/2207.00631). Run `node tests/e2e/black-hole-dimensions.cjs` to compare the eight rows with finite differences of the metric function for the tidal eigenvalues. The clock uses a squared-radius substitution and midpoint integration over 16,384 and 32,768 intervals. All rows from D = 4 to 11, including time, passed. This covers neither microscopic string or M-theory dynamics nor the dimensionality of the physical universe.

## From the equations to the screen

For view **5**, use **D** to cycle through D = 4–11 including time, **L** to remove the incoming light, and **Z** for a zero-tide control. The stars always come from the four-dimensional calculation. With no light, the colored objects are an instrument display. A falling observer would not see those colors in the dark. The lattice displays one radial and two transverse separations. The other D − 4 axes are omitted.

For each D the [external solver](../tests/e2e/black-hole-research.gd) sampled six radii including 1.001, 1 and 0.999 horizon radii. It integrated pair separation in log radius in 8,192 steps, including the repeated-root case D = 5. The largest absolute difference from the scene's length ratio was 1.03 × 10⁻⁷. The sensor clips a thresholded signal, then filters it. Its 128-step output differed by at most 0.00241 from direct convolution over 8,192 steps. These are dimensionless numerical checks on chosen models.

**Compare like radii.** The [retrospective](../examples/black-hole/godot/review-ko.md) flagged a confound. The slider is the fraction of elapsed proper time between the selected endpoints. Changing D at 50% also changes radius. The middle column gives the normalized radius at that time. The last column gives the slider percentage for the horizon, where h is the common horizon radius. The [window test](../tests/e2e/black-hole-experiments.gd) used the **D** key and checked both the radius readout and the horizon indicator at each D in both window sizes. Use either endpoint for an exact comparison at a fixed radius.

| D | r/h · 50% | r/h = 1 |
| --- | ---: | ---: |
| 4 | 1.019933 | 54.09% |
| 5 | 1.034432 | 57.11% |
| 6 | 1.048328 | 60.07% |
| 7 | 1.061491 | 62.95% |
| 8 | 1.073838 | 65.72% |
| 9 | 1.085324 | 68.38% |
| 10 | 1.095938 | 70.92% |
| 11 | 1.105698 | 73.32% |

For view **6**, **E** selects an early or late transmission. In this setup the probe and observer start at 0.82 and 0.94 horizon radii. For times in units of horizon radius divided by light speed, emission at 0.025 reached the observer at 0.152106. The reply left at 0.177106 and met the probe at 0.325549. Emission at 0.403694 did not reach the observer before the cutoff. An independent integral of the radial light equation gave a maximum time residual below 5.5 × 10⁻⁹. The local exchange stays inside. The limit at 0.25 horizon radii is an implementation choice.

**H** opts into a hypothetical branch. At the endpoint, press **N** once for the gap and again for a separate expanding shell. The blank interval has no modeled duration. No object is tracked across it. Nothing here predicts escape, a traversable wormhole, a specific biological outcome or survival.

### Windows results for generation 14

The operator imported a clean copy with Godot 4.8. The project model, detail and research checks passed, including the detail and research checks under both headless and windowed Vulkan drivers. The [original numerical checks](../tests/e2e/black-hole-numerical.gd) and the new numerical tests passed independently. At each of 800 × 500 and 1152 × 720, 73 frames from views 1–4 and 19 from views 5–6 passed the input and image tests. Returning from the lab restored the falling observer at 67% and the rotating view at 38% with its internal layer, function setting, speed and pause state intact.

At the same final radius with the sky off, the rendered orange axis spanned 139 to 650 pixels across D = 4–11 in the smaller window and 201 to 936 in the larger. The central band had zero bright pixels in the transition gap at both sizes. The samples of the separate expansion had 1,250 and 2,587 purple pixels respectively. The labels were excluded. Within the smaller window the signal dots and text are still small. The optional branch is a schematic. The run produced 1,915 video frames at 30 fps. A full decode of the silent H.264 preview succeeded. These external results leave the agent's own verdict unchanged.

## Did the requirements change?

The native checklist kept its ID from request 5 to request 15. There were eleven successful specification writes for eleven generations. The short scope changed from a playable native view to a requirement for internal structures and renderer checks. Among the first eleven corresponding milestones, every revision number was 1. Each new ID targeted the next checklist generation. The first ten were marked SUPERSEDED. The acceptance criteria counts in order were 5, 5, 4, 4, 5, 5, 4, 4, 5, 4 and 6. A second assignment under one ID is a retry with feedback, even when the code changes substantially.

The [planning path](../apps/backend/src/live-tool-runner.ts) initializes new milestones at revision 1. It also advances a NEW checklist to DOC when its plan is accepted. The [review loop](../apps/backend/src/ipc-server.ts) records a verdict and a review summary on the current milestone. It can issue one verdict to every assignment in a wave. A verdict alone cannot establish that a specification was revised.

For request 16 the operator compared time-stamped application snapshots with hashes of the corresponding local checklist files. Opus read the intake documents, then submitted two independent tasks with 13 and 4 acceptance criteria. The research and one-line correction files for the **checklists** still showed the intake heading and NEW state when both tasks entered EXEC. The earlier native specification said REFORM even while review ran. The operator observed six failed document lookups by short ID and two failed methodology lookups. Reads by full document reference subsequently worked.

The digest and scope both changed for generation 13. Its milestone replaced the one for generation 11. Generation 12 had no corresponding milestone. All 22 existing milestones retained their original targets and authored content. In a recovery test, give the scheduler one runnable older assignment and one unrelated revised checklist. Ensure that a plan covers the revised generation or that the user receives a specific explanation before reporting completion.

In request 19 the native checklist reached generation 14 with a different subject. **Correction to the first audit.** The observer hashed only the default file. It still said generation 13. The Coordinator also wrote a 2,390-byte addendum under a separate name ending in `-g14.md`. The tool receipt and the file agree. After the last request the operator recovered a disposable copy of the project database offline. The generation 14 checklist's active document reference pointed to the addendum. The one-line correction pointed to the earlier recovery plan. Future audits should follow the active reference and any inherited requirements. It retained the preservation clause, specified the first small patch and narrowed the remaining work to wiring, controls and tests. A new milestone ID replaced the old one with nine criteria, down from ten. The retry retained those nine. For request 20 the Coordinator wrote a separate investigation specification and submitted one milestone with ten criteria. All 24 earlier milestones retained their targets and authored content. The recovery fix in [M4.64](IMPLEMENTATION_STATUS.md) checks coverage. It cannot ensure that a specification is up to date.

A useful regression would compare a plan that reuses a sufficient requirement with one that needs an amendment. Record explicit reuse or the new document digest and generation at dispatch. Display the live status separately from the authored text. Show the previous criteria alongside the new ones and keep the old verdict attached to its exact targets. These are proposed product changes.

## What changed in Agent Idea after request 20

The application changes in [M4.66](IMPLEMENTATION_STATUS.md) followed the experiment. The separately requested follow-up below ran on the updated build. The submitted study, the recovered note and the PARTIAL verdict remain as recorded.

| Observation | New check | Limit |
| --- | --- | --- |
| The default checklist file still described generation 13. | A checklist ID resolves to its active document. The controller records the author's generation, the bound hash and the observed hash at dispatch. | A match cannot tell whether the requirements are sufficient. |
| A guide replaced the earlier research note. | The controller journals newly authored research paths. Later writes and patches to those paths are denied. Reviewers get a bounded comparison of exclusive creations. | Old sessions with incomplete assignment history cannot reliably identify every file. The protection does not restore a lost file. |
| The retrospective omitted four searches and two calculations. | The controller provides attempt counts and search references to author and reviewer, including after automatic compaction. | These records cover this run only. They cannot establish why the omission occurred or prove that a paper supports a claim. |
| A report ran out of tool rounds. Another was submitted twice. | The last tool round is reserved for submission. Acceptance closes the tool phase. An unsubmitted reply is marked as a draft. | The latest review and current target generations still control the final status. |
| The verifier opened the paper instead of checking the requested scene. | On a copy of the archived example it selected `black-hole.html` for preview and `godot/project.godot` for verification. It found `godot/main.tscn` and returned `WARN` with runtime `NOT_RUN`. | The separate Windows Vulkan observations above remain external evidence. |

The original delays in requests 16 and 18 have no confirmed single cause. Stop now reaches automatic compaction and the hosted research requests. A role stream that ignores cancellation can no longer keep its consumer waiting indefinitely. This does not establish when a remote request stops being billed.

## Follow-up on build 12350c2

After the original series, the user requested one more live audit. The same restricted project received one new investigation. Claude Opus 5.6 planned one milestone with ten criteria for Claude Sonnet 5.6. GPT-6.2 Sol reviewed the work. The operator compared snapshots to a separate manifest of 36 project files. The agents did not receive the manifest. This was a diagnostic follow-up using a revised prompt and an existing project. It cannot isolate the effect of the code changes.

The first draft acknowledged all five completed searches and four calculations, even after four automatic compactions. The Reviewer confirmed those counts. In the previous study, the audit had denied using either tool. This time the author correctly reported losing the details needed for all three questions. The draft could not tie sources to claims or show the calculation inputs and outputs. The Reviewer correctly rated that draft PARTIAL. Another 587 seconds elapsed between acceptance of the verdict tool call and publication of the review event. The logs do not explain the delay.

The Reviewer explicitly requested the desktop profile without a path. Agent Idea selected `godot/project.godot` and found `godot/main.tscn`. Both file hashes matched the original manifest. The native runtime remained `NOT_RUN`. A separate check of the HTML report lacked the browser bridge. Outside Agent Idea, an offline Edge run of the [HTML tests](../tests/e2e/black-hole.cjs) passed seven calculations, six invalid inputs and three viewport widths. The [dimension table test](../tests/e2e/black-hole-dimensions.cjs) passed all eight rows. Neither external check measures the quality of the written audit.

### What survived the retry

The [author's revised audit in Korean](black-hole-reaudit.ko.md) addresses all three questions. The independent Reviewer checked the conditional 65.7 μs result and the initial conditions behind the deformation grid in view 5. The cited summary concerns a different trajectory. The audit also distinguishes Luna's illustrative anatomy from the field calculation. The Reviewer could not verify the original literature under matching assumptions, the full path from internal structures to the display or the rendered behavior. Both reviews rated **audit coverage PARTIAL**. The checklist stayed in VERIFY and the milestone ended BLOCKED. This leaves the overall quality of the original study open.

| Author attempt | Completed searches | Successful calculations | Automatic compactions | Reads of original files | Distinct files | Time from verdict acceptance to review event |
| --- | --- | --- | --- | --- | --- | --- |
| Draft | 5 | 4 | 4 | 53 | 16 | 587.207 s |
| Revision | 6 | 4 | 6 | 71 | 15 | 4.238 s |

One additional calculation returned `CODE_INTERPRETER_400` on the second attempt. The author reported using the contents of only one search and one calculation. Across both attempts the author retrieved 17 distinct original files in 124 successful reads. Of six files described as unread, five had returned data to the author at least once. Only `detail.gd` had no successful read. Delivery of bytes does not establish that the author used them.

The [audit record](evidence/black-hole-reaudit.json) includes two independent URL checks. Hashes of the two links in the paper matched positions 1 and 4 of the search identified in the handoff. The automatic matcher found neither link. The receipt ID and formatted links were in separate documents. Even a combined copy failed until a space separated the closing Markdown delimiter from a Korean particle or another closing parenthesis. This control changed only an in-memory copy. Address matches alone cannot verify what a source says.

### A report that contradicted its own record

The Reporter retrieved the revised audit twice and the second review twice. It saved a 2,920-byte status note with findings from both. After another automatic compaction it submitted one intermediate PARTIAL report, 23.342 seconds after the save. That reply said the separate report had never been written and omitted the current review findings. The system correctly kept the work blocked. The sequence establishes a reporting discrepancy. It does not identify a single cause.

### Offline replay after the fixes

We replayed the original handoff, paper, search receipts, saved report and delivered answer through the new [backend checks](IMPLEMENTATION_STATUS.md#m467--2027-01-02). The first replay produced three matches for two citations. A search the author explicitly left unused had returned the same address. Matching the numbered citations under the selected search heading gave exactly positions **1 and 4** in both read orders, without editing the Korean text. The new reporting check rejected the original denial. The restored note still included the numerical result and the independent review.

The separate regression suite forces inaccurate summaries, a rejected submission and repeated compaction. The original study and its PARTIAL verdict remain unchanged.

## Second live audit after M4.67

**Both reviews still returned PARTIAL.** The checklist remained in VERIFY and the milestone stayed BLOCKED. The [new Korean audit](black-hole-reaudit-2.ko.md) and [comparison record](evidence/black-hole-reaudit-2.json) preserve the result of one more approved request. All 37 existing files, including the first follow-up, retained their hashes. The six existing checklists and 26 milestones retained their recorded fields.

We sent the same request through supervised IPC, changing only the output filename. Each run produced one investigation with ten criteria and two attempts. The Coordinator had read the earlier audit and assigned GPT-6.2 Sol in place of Sonnet 5.6 as author. A separate GPT-6.2 Sol session reviewed the work. These two observations cannot isolate the effect of the code changes.

| Measurement | Previous audit | After M4.67 |
| --- | ---: | ---: |
| Time through the last snapshot, including startup and polling | 1,818 s | 911 s |
| Author compactions | 10 | 3 |
| Author reads of the same 36 paths (distinct paths) | 124 (17) | 42 (15) |
| Author reads after the first read of each path | 107 | 27 |
| Reviewer reads of those paths (repeats) | 18 (9) | 36 (24) |
| Author completed searches / calculations | 11 / 8 | 3 / 2 |
| Time from accepted verdict to review event, in order | 587.207 s / 4.238 s | 0.334 s / 0.151 s |

The author also fetched the new draft three times, bringing the desktop count to 45. The second review still spent 366.777 s between a compaction request and its event **before** the verdict. The last row measures only what happened after acceptance.

### What survived compaction

We recorded counts and digests at the provider adapters. The earlier audit lacks equivalent input measurements. All three first author inputs after compaction preserved the same 13 file digests with cumulative counts of 13, 26 and 36 reads. Each also carried a 211-character calculation excerpt, its code digest and positions 1–4 of 12 from the first search. The retry received those observations too. The first search had a summary, but no summary excerpt survived in the observation record. The author recovered the addresses and numerical result in the handoff. Repeated reads show that retaining a digest cannot establish that the author used the text.

All 11 search, position and address combinations listed in the handoff matched the search records. The automatic check located both reader links at positions 3 and 8 of search 3. It also reported position 9 of search 2 for the same arXiv link. The handoff identified the intended search in prose. Full-text corroboration remains open.

The external check integrated the audit's equations independently with fourth-order Runge–Kutta at 500 and 1,000 steps. For D = 4, 5 and 11, all nine tabulated numbers agreed to six decimal places. This checks the stated equations and rounding only. Godot verification remained WARN with runtime NOT_RUN. No browser or native rendering was checked in this audit.

### Where reporting still disagreed

Both first Reporter inputs after compaction carried the latest review digest and PARTIAL verdict. The delivered summary described the specific gaps in the second review. It also said the handoff and study had not been reread. The tools returned each twice before the last compaction. The log establishes retrieval only.

In the earlier audit the Reporter saved a document before compaction and later denied saving it. This time it made **no** document write and reported that it could not write the named file. After submission the [controller](../apps/backend/src/ipc-server.ts) saved the same answer at that path and attached it. The 2,300-byte file contains its own non-delivery statement. This exposes a gap between submission and delivery. The previous save-then-compact sequence remains covered only by the offline regression on this build.

## Fourth live audit

One request asked for a fresh investigation into the same study. It identified the earlier unresolved checklist, asked Agent Idea to try luck freely and requested explicit references only if a recalled item actually informed an action. It did not require a manual Explorer call. The project kept its mixed OpenAI and Anthropic roles and RESTRICTED execution. The changed request and a provider interruption prevent a controlled speed or quality comparison.

Conversation read the skill, drew face 1 of 4 (`counterexample-first`) and committed one new checklist. The next Claude request failed before acknowledgment. After restarting with the recovery fix, the same text resumed that generation without another intake or Conversation draw. The first draw survived in the independent observation log. We found no evidence that the Coordinator inherited it. Later code binds new Conversation receipts to the originating message.

| Observation | What changed in the work |
| --- | --- |
| The prior audit offered optional consultation ten times with no call. This time the runtime called Quick Explorer once before planning, with trigger `review` and focus `measurement`. | The Coordinator saw the result in nine requests, six after compaction. It adopted the per-claim evidence table and declined the proposed altered-link experiment because that would need extra copies. The Executor included the table in the handoff. |
| The Coordinator drew 2 of 4, `signal-margin`. | Criterion 5 asked for a calculation of the latest emission compatible with reception and a reply before the cutoff. |
| The Executor drew 1 of 3, `cutoff-shift-example`. | The paper compared stopping radii 0.25 and 0.24. An external calculation using the stated radial equations and a 0.025 reply delay reproduced both pairs of times to six decimals. |

For this numerical check the observer starts at 0.94 and the probe at 0.82. Integrate the reciprocal ray velocity between radii. First solve for a reception at the observer's cutoff. For a return, solve for a reply arriving at the probe's cutoff and subtract the delay to get the required reception time. Solve backwards for emission in each case. At 0.25 the two latest emission times were 0.327976 and 0.086968. At 0.24 they were 0.330842 and 0.090230. These are checks on the stated model in units of `rₕ/c`. They do not validate an actual observation or native playback.

The corrective Executor tried to draw a fixed radius from three expressions including `reference at x=1.25`. The label parser rejected the table before drawing. The subsequent offline fix accepts numerical labels. The three successful draws and one rejection remain distinct in the [observation record](evidence/black-hole-reaudit-4.json).

**Memory.** Stored entries grew from 378 to 408. One new reminder reached the Reporter in four requests. No accepted action cited it. We observed no new reminder in the other roles' model inputs. During the investigation, all four Coordinator memory categories were within the repeat suppression window. The current grouping can suppress unrelated memories of the same kind. The two Executor calculations retained both receipts and excerpts. Their presence in the work history is separate from memory recall.

**Outcome.** The [unchanged Korean audit](black-hole-reaudit-4.ko.md) passed through two PARTIAL reviews. The milestone remained BLOCKED. The browser checks passed. The desktop check identified `godot/project.godot` and returned WARN with native execution NOT_RUN. Original citation context, optical accuracy and parts of the evidence trail remain open. The Reporter saved a separate English technical record and submitted a Korean summary. Both indicate partial verification. The external manifest matched all 39 previous files and the observed fields of eight existing checklists and 28 milestones. Only `godot/reaudit-4-ko.md` was added outside the internal runtime directories.

## Third live audit

**The Reviewer caught a numerical error and the author fixed it. Both reviews returned PARTIAL.** The new checklist stayed in VERIFY and the milestone remained BLOCKED. The [Korean audit](black-hole-reaudit-3.ko.md) is the author's file. The [measurement record](evidence/black-hole-reaudit-3.json) contains the independent checks. All 38 previous workspace files retained their hashes. The seven prior checklists and 27 prior milestones retained their tracked fields. Both review snapshots matched the generation-1 specification and the draft for that attempt.

We sent one request through the Electron composer on `68c8a10`. Only the output filename changed in the prompt. The same models filled the five roles, with separate GPT-6.2 Sol author and Reviewer sessions. The Coordinator selected nine criteria this time and ten previously. The project history, desktop entry point and Explorer permission changed. One pair of runs cannot isolate their effects.

| Measurement | Second audit | Third audit |
| --- | ---: | ---: |
| Elapsed time including polling | 911 s | 635 s |
| Recorded input tokens including cached tokens | 1,883,069 | 1,976,271 |
| Automatic compactions across roles | 10 | 11 |
| Author reads of the same 36 original paths (repeats) | 42 (27) | 27 (15) |
| Reviewer reads of those paths (repeats) | 36 (24) | 29 (17) |
| Author searches / calculations completed | 3 / 2 | 3 / 3 |
| Search excerpts in the first input after each author compaction | 0 / 0 / 0 | 2 / 2 / 3 |

### What the models received

The second attempt inherited both earlier search excerpts. The last rebuild carried three excerpts, four of the first search's twelve addresses, all twelve original file digests and two calculation records for three successful calls. Searches 2 and 3 returned no addresses. The retained material cannot establish the complete order of calls or direct source inspection.

The Reviewer covered twelve original files in each audit. Repeats include targeted ranges. Across workspace and document reads, eight range requests turned 105,450 bytes of full responses into 24,852 bytes. Two unchanged responses took 570 bytes for 17,202 underlying bytes. These figures cover distinct tool results visible in model inputs. Every read still went through the gateway. Some results never appeared in the next input after compaction.

**Explorer was available but unused.** All ten Opus 5.6 planning requests offered `explorer.consult`. There was no call and no Explorer model turn. The Coordinator made 29 more tool calls after the accepted plan and compacted four times in total. The usefulness of an actual consultation remains open.

**Memory grew from 343 to 378 active records.** All earlier records matched on content digest, kind, role, validity and revision. Of 19 distinct texts sampled in recent signals, nine appeared in advisory inputs, three each for the Coordinator, Reviewer and Reporter. All nine matched prior records in scope and arrived before expiry. The Coordinator also called `memory.recall` five times. No project norms or preferences were entered.

Ten other signals appeared near compaction. None reached the next advisory input. The [compactor](../apps/backend/src/session-compactor.ts) selects candidates and the [dispatcher](../apps/backend/src/ipc-server.ts) clears them for planning with consultation enabled, assigned execution and evidence reconciliation. The pane can therefore count selections without delivery. Its 60-second window peaked at six signals and ended at zero. Delivery alone cannot establish that a model acted on a memory.

### Results and limitations

The first draft claimed the receiver stayed above 0.47 through the late signal's cutoff. The Reviewer flagged it. The revision gives 0.42018 at the upper time bound 0.426. An external fourth-order Runge–Kutta integration with steps 0.00002 and 0.00001 placed the receiver at 0.42946 when the ray reached the cutoff at about 0.41995. Both checks support the same non-intersection outcome. Separately, [Carroll §7](https://arxiv.org/pdf/gr-qc/9712019#page=181) gives the radial equation in (7.46), the energy form in (7.47) and the explicit potential in (7.48). Neither external check was supplied to the agents.

The Reporter preserved the correction and remaining gaps across two compactions. Direct writing failed with `TOOL_NOT_OFFERED`. The controller attached a 1,412-byte copy containing the entire reply. The previous denial of rereading did not recur. The reply still called an older appendix “running” based on its EXEC checklist. Its milestone was in HANDOFF, and no session was running at completion. The Reviewer left primary-text inspection, parts of the source-to-display path and the tool chronology open. The Godot check returned WARN and runtime NOT_RUN. No browser or native playback was observed.

## What the correction established

At the minimum mass of three solar masses and the last sample at 0.05 horizon radii, the physical radius is about 443 metres. Dividing two metres by this radius gives 0.004515, consistent with the corrected 0.0045. The first external table check also missed the bad paragraph. The [independent browser test](../tests/e2e/black-hole.cjs) now checks that sentence separately. This is evidence for correcting a specific error. It establishes neither misconduct nor durable learning.

The article cites the [EHT publication record](https://eventhorizontelescope.org/publications/first-sagittarius-event-horizon-telescope-results-i-shadow-supermassive-black-hole) as reference 4 of the author's search and the PDF as reference 11 of a reviewer's search. The exact UTF-8 URL hashes in both slots matched the saved links. The [paper abstract](https://arxiv.org/abs/2311.08680) supports the interpretation of the reported diameter as the emission ring. The two references trace to the same observation. Search summaries alone could not have established that ordering.

The final HTML SHA-256 is `25e42eaa3342da98f0029f05f891aef30a1aca420c8d88b452555434421bdc93`. Its bytes and the eight chapter files were preserved without editing. No session transcripts, provider credentials or evaluator materials accompany them. For the independent test, make Playwright available to Node and use `UI_BROWSER_CHANNEL=msedge` with `node tests/e2e/black-hole.cjs`. The default bundled Chromium was unavailable. Installed Edge passed seven calculations including presets and recovery, six invalid inputs, keyboard focus, local anchors and the 1440, 768 and 390 pixel layouts with external requests blocked. At 390 pixels the results table scrolls horizontally inside the page.

## An independent clock for the native view

Take radius `x = r/rₛ` and start at 2. In this radial model the magnitude of the proper time derivative in units of `rₛ/c` is `√x`. Dividing by the outgoing frequency ratio `1 − 1/√x` gives the delay integrand. Substituting `q = √x` yields `2q³/(q − 1)`. The first version used one extra factor of q. A midpoint rule with 100,000 intervals gave the following elapsed times. The corrected inverse recovered each emission radius from the independently integrated time within 0.000001.

| Emission radius | First build | Integral | Revised build |
| ---: | ---: | ---: | ---: |
| 1.50 | 3.637642 | 2.762642 | 2.762642 |
| 1.10 | 8.419241 | 7.024241 | 7.024241 |
| 1.01 | 13.346197 | 11.856247 | 11.856247 |

The displayed journey is compressed for interaction. A receiver time, the falling object's proper time and seconds of playback have distinct meanings. The shader illustrates a possible view. This test covers signal timing on the assumed path, with no validation of image formation by ray tracing.

## Which character reached the project?

The [original GLB](../examples/miner/assets/luna.glb) uses mesh compression that the tested Godot loader rejected. The operator decoded the buffers locally and expanded the packed normals. The source hash starts with `8e78a2fb0956`. The converted GLB, local Conversation attachment and imported file all had 347,908 bytes and SHA-256 `80231717c500635cf87d9c647698223cb44a836422eae39a705ab5194bd8517e`. The JPEG digest matched across the conversion. Godot reported 4,049 vertices, 16,281 indices, 65 bones and a textured material. The GLB stayed local. Model providers were given attachment metadata and a description.

The initial numerical script printed PASS after six unsupported format errors. The scene failed separately on type inference in the mesh cutter. These observations motivated a full log check, independent from both the process exit status and a script's own summary. The application’s static file scan does not import the scene.

## When would the fictional model separate?

Luna has a figurine's proportions. The owner described a fictional protein-based organism of unknown structure with a possible resemblance to humans. A reference length of 2 m, a restoring coefficient of 6,400 s⁻² and a 35% strain limit are choices for a two-part surrogate. The mesh, its skeleton and that description supply no measured material properties. A change of initial radius also resets the material to its resting state. These trials start with different loading histories.

The external calculation used 20,000 fourth-order Runge–Kutta steps in log radius. It compared the release radius and end deformation with the native solver, which holds the tidal gradient fixed over each of 1,536 cells. Positions and rates were sampled on either side of release. The following numbers belong to the 10-solar-mass example. Radii are in units of the horizon radius.

| Start | Release in reference | Release in Godot | Gap at 0.05 in Godot |
| ---: | ---: | ---: | ---: |
| 2 | 0.730975 | 0.730975 | 5.89 μm |
| 4 | 1.461907 | 1.461909 | 67.14 μm |
| 100 | 20.724316 | 20.724195 | 0.674 m |

The same threshold can be crossed inside or outside. For the 4,000,000-solar-mass preset no release occurred before the cutoff with these starts. The solver carries position and speed across release. The enlarged gap in the inset and the transition to gel-like surfaces are illustrations. They do not drive the falling trajectory. The display ends at 0.05. It cannot predict a real body's fate or a physical image at a singularity.

## A discontinuity confined to the display

In the tested Godot 4.8 build, `smoothstep(0, 0.000005, gap)` returned 1 for the nonzero gap just after release. At radius 0.20, a gap of 2.466198 μm also produced 1. Dividing the gap by the display interval first and evaluating the cubic on a unit interval gave 0.489860. Both methods gave 1 at the end. A check of only the starting and ending frames would have missed the error. The external regression now checks the intermediate blend and contact between panels at both window sizes.

## Checks that changed the interpretation

| Claim or decision | Evidence and objection | Disposition |
| --- | --- | --- |
| One clock describes the entire fall | The [physics chapter](../examples/black-hole/notes/physics-ko.md) fixes a trajectory. The [NASA visualization](https://science.nasa.gov/universe/new-nasa-black-hole-visualization-takes-viewers-beyond-the-brink/) also separates observers. | Distinguish elapsed time along the trajectory from reception of outgoing signals. Neither determines a person's survival. |
| Observational papers directly establish an interior experience | Compare the [S2 report](https://arxiv.org/abs/1807.09409) and [GW150914 detection record](https://ligo.org/detections/gw150914/) with the [observational correction](../examples/black-hole/observational-relativistic-corrections-ko.md). | The observations constrain external models. The interior discussion remains conditional. Papers reusing the same data are one evidence family. |
| A measured exposure threshold transfers to the fall | The [exposure correction](../examples/black-hole/notes/exposure-evidence-corrections-ko.md) narrows the application of a model. Compare the [FAA discussion of hypoxia](https://www.faa.gov/air_traffic/publications/aim_html/chap8_section_1.html). | Task performance, consciousness and survival are different outcomes. Record the proposed comparison as untested. |

The external check repeated the two illustrative, nonrotating, radial free-fall cases using the chapter's constants. For 10 and 4,000,000 solar masses, numerical midpoint integration with 10,000 intervals agreed with the analytic remaining proper time to relative error below 0.000001 (about 65.68 microseconds and 26.27 seconds). The radial acceleration difference over two metres at the horizon was about 206,000,000 and 0.001288 m/s². These are model calculations. They provide no measured human injury threshold.

## When two correct numbers make an unconvincing image

The first tracking implementation passed state checks after the second attempt. In an 800 × 500 window, switching hypotheses at radius 0.20 changed only one subject pixel by at least 24 levels in an RGB channel. At 0.05 the count was zero. In the 1152 × 720 window the counts were 13 and zero. This prompted a separate [image check](../tests/e2e/black-hole-pixels.cjs). The central region excludes the labels and the close-up. The minimum difference for the two late comparisons is over 0.1% of the region, spanning at least 12 horizontal pixels. A control at the horizon and a repeated frame must stay below 0.01%. These are regression thresholds for this scene. They do not measure audience understanding.

The microscopic experiment uses hypothetical values of 10⁻¹⁰ m for rest length, 10⁻²⁶ kg for reduced mass and 100 N/m for stiffness. It treats the local tidal gradient as fixed over a short vibration. Compare the [harmonic model](https://sites.pitt.edu/~coalson/rob/public_html/chem1410/fall07/notes_17sept07.pdf) with a numerical integration of the displacement alone. Adding the displacement to the rest length can erase it in floating point. The [window test](../tests/e2e/black-hole-views.gd) integrates the radial and transverse response separately with 8,192 velocity Verlet steps at the displayed phase. Magnifying a bound pair says nothing about the failure of the whole body.

## Which sky does a falling observer see?

The [independent ray calculation](../tests/e2e/black-hole-sky.cjs) assumes a nonrotating vacuum and a camera falling radially from rest at infinity. The starting radius marks the first frame. For the angle θ from the inward axis and v = 1/√x, the past ray has angular momentum x sin θ and conserved energy parameter 1 − v cos θ. Evolve u = 1/x in azimuth with u″ = −u + 1.5u². A ray reaching u = 0 samples the distant sky. Rays with nonpositive energy cannot come from our infinity. Compare the boundary with the critical impact parameter 3√3/2 in horizon radii. The [free-fall calculation by Chang and Zhu](https://arxiv.org/abs/1911.02190) provides a cross-check near 42° at the horizon.

For 11 radii, 7,913 directions more than 0.1° from the boundary passed the capture comparison. Halving the base angular step from 0.01 to 0.005 rad changed the source azimuth by at most 0.000545°. The largest difference between the refined numerical boundary and the analytic value was below 0.000001°. The earlier shader instead selected a radius from an empirical power law.

| Radius | Earlier shader | Ray calculation |
| ---: | ---: | ---: |
| 2 | 33.05° | 30.51° |
| 1 | 37.24° | 42.10° |
| 0.20 | 46.54° | 65.42° |
| 0.05 | 52.56° | 77.33° |

This check concerns the dedicated radial camera. The star field is synthetic. It does not validate the appearance of accreting matter, light transport through plasma, spin of the black hole or the separate cinematic camera.

The first 800 × 500 Vulkan check read the angular map back from the GPU. Across seven samples the maximum error at 1,635 intervening directions was 0.030° outside a 1° exclusion next to the shadow. At the horizon the predicted radius was 116.95 pixels. The median horizontal edge deviation was 0.11 pixels. The edge probe measures a local blue-channel change. An earlier fixed threshold was sensitive to a red vignette that also added a small blue component. The shader uses an equidistant projection in this mode. The shadow and the decorative ring in the separate tracking view have different meanings.

All 12 distinct external URLs in the study note matched SHA-256 digests of URLs returned in request 14. In the supplement, 10 of 27 distinct URLs matched exactly in request 16. DOI links, publisher pages and preprints may identify the same work. A match cannot establish that a paper was read, and a mismatch alone cannot establish fabrication.

## The rotating trajectory and its remaining links

Mode 4 assumes unit energy and dimensionless angular momentum 1.92 around a nonrotating black hole. The independent midpoint integration in log radius doubled its interval count from 32,768 to 65,536 at nine points. From x = 2 to the horizon it gave proper time 2.979400 in units of rₛ/c and azimuth 2.371922 rad. At x = 0.05 the values were 3.305486 and 4.395938 rad. At 10 solar masses the interval from the horizon to the last sample is about 32.1 μs. Compare the capillary timescale in the [liquid jet review](https://www.irphe.fr/~fragmix/publis/EV2008.pdf). With a hypothetical density of 1,000 kg/m³ and surface tension of 0.05 N/m, the inertial capillary time at a radius of 1 mm is about 4.47 ms. Immediate rounding is difficult to justify in this example. The spiral arrangement and visible scale are artistic choices.

In the first candidate from request 14 the operator traced 154 detached sites at three late samples. Every MultiMesh origin read back as zero in headless mode. Under Vulkan the instance origins matched their assigned points exactly and the projected centroid's radius in the horizontal plane fell from 1.804 to 1.499 to 1.383 scene units. The headless check measured zero screen width for a visibly moving stream. The next request included this reproduction.

## Changing layers during one fall

The [window test](../tests/e2e/black-hole-views.gd) saved 73 frames at each resolution from the last candidate of request 15. Its 66 schematic pieces comprise 11 soft parts, 20 joint-like parts and 35 other rigid parts. In the low-mass example, 0, 11, 23, 45 and 66 pieces lost local support at playback positions of 0%, 15%, 27%, 38% and 55%, respectively. The high-mass control ended with zero. These positions refer to the scrubber. They cannot identify a time of death. The interior reads the surface calculation in one direction. It cannot predict how strongly bones resist deformation of the whole body.

At 800 × 500 and 1152 × 720 the return to 38% produced zero changed pixels in the comparison region for each of the three layers. Switching between the interior and bones changed 2,802 and 5,847 pixels at the start, 43 and 97 at 38%, and 0 and 1 at the end. A change in state can become invisible. There was a visible gap between head and shoulders at the start. Bright bones made the smaller organs difficult to distinguish.

## A blind test for a hypothetical sense

The operator used [geodesic deviation](https://sites.science.oregonstate.edu/physics/coursewikis/GGR/book/ggr/tidal.html) to check what the proposed sense could identify. Assume radial free fall from rest at infinity in Schwarzschild spacetime. The [numerical test](../tests/e2e/black-hole-numerical.gd) uses a 1 cm separation. It compares the on-screen value for 2 m, rescaled to 1 cm, with 2GM times separation divided by the cube of the radius. A positive reading means separation accelerates. Each transverse reading is minus half the radial one. These instantaneous differences assume a fixed reference length. The response of deformable tissue is unknown.

| Solar masses | Radius in horizon units | Radial difference (m/s²) | Proper time for a further 10% increase |
| ---: | ---: | ---: | ---: |
| 10 | 2 | 128,799 | 8.64 μs |
| 10 | 1 | 1,030,390 | 3.06 μs |
| 10 | 0.5 | 8,243,119 | 1.08 μs |
| 4,000,000 | 2 | 0.000000805 | 3.46 s |
| 4,000,000 | 1 | 0.00000644 | 1.22 s |
| 4,000,000 | 0.5 | 0.0000515 | 0.432 s |

The clock follows from the remaining classical proper time T = 2(rₛ/c)x³ᐟ²/3. The signal scales as 1/T², so the interval is T(1 − 1/√1.1). This is a design choice for allowable signal change during measurement. For the first horizon case, allowing 3.06 μs for a 1 cm one-way transfer alone requires about 3.27 km/s. Amplification, sampling and processing need part of that time too. In the second case the small signal instead makes vibration rejection critical.

[ESA's GOCE](https://www.esa.int/esapub/br/br209/br209.pdf#page=12) used accelerometer pairs on three orthogonal arms of about 50 cm. The geometry suggests a test. Point the radial direction along a cube's body diagonal. Each longitudinal channel reads zero in the ideal linear approximation, although the off-diagonal signals remain large. A useful hypothetical organ would need cross-axis information or extra baselines, an independent rotation estimate, common acceleration rejection and a saturation warning. It could encode a stretching **axis** with two identical ends. A single tensor cannot tell which end points inward.

A second ambiguity survives even perfect measurement of this local tensor over time. At 10 solar masses and x = 1.5 the detector is outside. At 80 solar masses and x = 0.375 it is inside. Both have the same Mx³ᐟ² and the same local time history under these assumptions. A sensor observing only those signals cannot certify a crossing or a route out. A known mass, spatial derivatives or incoming light would supply additional information. The comparison does not describe the rotating trajectory in view 4.

## External checks on the nine-request baseline

A clean Godot 4.8 stable import and the project's two regression scripts passed. The independent numerical check returned `NUMERICAL_FAILURES 0`. The window check produced 21 captures at each size on Windows with Vulkan 1.4.329, Forward+ and a GeForce RTX 3050 Ti Laptop GPU. Both runs ended with `CHECKS_END 0` and no engine errors in the test logs. All 12 files in the example matched the test manifest by SHA-256. After request nine, the operator extracted the ZIP to a new directory, compared all 12 file hashes and repeated the import, both native scripts, the numerical test and both window tests successfully. An optional playback recording used identical runtime files before the final change to the verification script.

- Switching views preserved progress. In the default case at local radius 0.20, the distant display still showed the last exterior emission radius near 1.00012550. The inset suppressed the dim signal. A separate start at 100 demonstrated a visible exterior release.
- At radius 0.20 the local transition measured 0.4898599464, including after rewinding. At 0.05 it reached 1. The native test changed one near-zero transparency tolerance during review. The external test retained the tighter 2 × 10⁻¹⁵ absolute bound on cut transparency and the scalar at 0.73. Both passed on this device.
- The two panels left eight logical pixels on each side of the inset through 1152 × 720, 800 × 500 and back. The logical canvas remained 1152 × 720. Text is smaller in the smaller window. Tests covered wheel and key events, numeric focus, slider reversal, pause, speed, reset and mass selection. They do not establish every display scale, graphics driver, pointer or minimize/restore combination.

## Reproduce the native checks

Use Godot 4.8 with its console on the path as `godot`. Run from the repository root in PowerShell. The [numerical probe](../tests/e2e/black-hole-numerical.gd) and [window probe](../tests/e2e/black-hole-views.gd) are external to the authored project. Use a new directory so that a stale import cannot supply the mesh.

```powershell
$project = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
Copy-Item -LiteralPath ./examples/black-hole/godot -Destination $project -Recurse
$qa = (Resolve-Path -LiteralPath ./tests/e2e).Path
godot --headless --path $project --import
godot --headless --path $project --script res://verify_model.gd
godot --headless --path $project --script res://verify_detail.gd
godot --headless --path $project --script "$qa/black-hole-numerical.gd"
node "$qa/black-hole-dimensions.cjs"
godot --headless --path $project --script res://verify_research.gd
godot --headless --path $project --script "$qa/black-hole-research.gd"
godot --path $project --rendering-method forward_plus --rendering-driver vulkan --fixed-fps 30 --resolution 800x500 --script res://verify_detail.gd
godot --path $project --rendering-method forward_plus --rendering-driver vulkan --fixed-fps 30 --resolution 800x500 --script res://verify_research.gd
$frames = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
godot --path $project --rendering-method forward_plus --rendering-driver vulkan --fixed-fps 30 --resolution 1152x720 --quit-after 660 --script "$qa/black-hole-views.gd" -- $frames.FullName
node "$qa/black-hole-sky.cjs" $frames.FullName
node "$qa/black-hole-pixels.cjs" $frames.FullName
$lab = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
godot --path $project --rendering-method forward_plus --rendering-driver vulkan --fixed-fps 30 --resolution 1152x720 --quit-after 840 --script "$qa/black-hole-experiments.gd" -- $lab.FullName
node "$qa/black-hole-experiment-pixels.cjs" $lab.FullName
```

Check each return code and both output streams. Require two PASS summaries, `NUMERICAL_FAILURES 0`, `CHECKS_END 0` and the actual Vulkan and Forward+ driver line. Reject missing summaries, script errors and shader failures. Repeat the window check at `800x500`. Create a new frame directory for each resolution and run both comparisons with Node.js and FFmpeg on the path. Inspect the face, profile, text, silhouette and spacing. The window probe injects Godot input events. It cannot establish physical mouse behavior on all devices.

The [experiments](../tests/e2e/black-hole-experiments.gd) send key and pointer events to the game and set exact samples with the slider. Look for `verify_research: 0 failure(s)`, `RESEARCH_NUMBERS 0`, `EXTRA_END 0` and `RESEARCH_PIXELS 0`. The [pixel test](../tests/e2e/black-hole-experiment-pixels.cjs) measures the orange span with the sky off, checks the colors of the signal and reply, and searches the center for a residual image during the gap. These checks complement visual inspection.

## Files and evidence limits

The original four notes are unchanged. For successive stages of the work, compare [physics](../examples/black-hole/notes/physics.md) and [exposure](../examples/black-hole/notes/exposure.md), the [Korean exposure chapter](../examples/black-hole/notes/exposure-ko.md), the [observational evidence](../examples/black-hole/observational-relativistic-evidence-ko.md) and the [exposure evidence](../examples/black-hole/notes/exposure-evidence-ko.md) with the corrections above. These are agent-authored artifacts. The evaluation here is separate.

An external link probe of 40 distinct references in those eight files returned 32 HTTP 200 responses, one 203, five 403 and two timeouts. This checks reachability only. A search result, even with a short excerpt, cannot establish direct inspection of every paper. The independent checks above sample selected claims. Neither user acceptance nor a complete scientific review is recorded.
